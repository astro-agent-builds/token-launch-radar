// Token launch radar — implied-value model, version "comps-4".
//
// The model prices every protocol that records no token yet the way the market
// already prices its tokenized peers: the median market-cap-to-TVL multiple of
// the protocol's own category, shrunk toward the global median, then adjusted
// for the protocol's own 7-day momentum, for how long it has run with no
// token, and for how many chains it runs on. Nothing here names a protocol:
// every number comes from the sealed snapshot's own figures.
//
// Two rules keep the board honest. A category only prices its own rows when it
// holds at least four tokenized peers; a thinner set falls back to the global
// median, so one outlier can never set the price of a whole category. And a
// global fallback backed by many peers counts as evidence, not as a penalty,
// when the row's confidence is graded.

export const MODEL_VERSION = 'comps-4';

/** A category must hold this many tokenized peers before it prices its rows. */
export const MIN_PEERS_FOR_CATEGORY = 4;
/** How hard a category median is pulled toward the global median. */
export const SHRINK_WEIGHT = 4;
/** The clamp on any multiple the model will pay. */
export const MULTIPLE_LOW = 0.03;
export const MULTIPLE_HIGH = 2.0;

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface PricedMultiple {
  value: number;
  source: 'category' | 'global';
  /** Peers behind the multiple that was actually used. */
  peers: number;
  /** Peers the protocol's own category holds, even when it fell back. */
  categoryPeers: number;
  category: string;
  note: string;
}

export type Confidence = 'high' | 'medium' | 'low';

export interface BoardRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  listed_at: string | null;
  watchlist: boolean;
  multiple: number;
  multiple_source: 'category' | 'global';
  multiple_peers: number;
  multiple_note: string;
  base_value_usd: number;
  momentum: number;
  age_factor: number;
  breadth: number;
  implied_value_usd: number;
  confidence: Confidence;
  confidence_points: number;
  farm_steps: string[];
  rank: number;
}

export interface MultiplesEntry {
  category: string;
  multiple: number;
  peers: number;
  source: 'category' | 'global';
}

export interface BoardStats {
  watchlist_total: number;
  watchlist_covered: number;
  rows_total: number;
  early_below_floor: number;
  tokenized_peers: number;
  global_median: number;
}

export interface Board {
  rows: BoardRow[];
  multiples: MultiplesEntry[];
  stats: BoardStats;
  model_version: string;
  as_of: string;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const medianOf = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** Whole days between two YYYY-MM-DD dates, the first never after the second. */
export const daysBetween = (from: string, to: string): number => {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const a = Date.UTC(fy!, fm! - 1, fd!);
  const b = Date.UTC(ty!, tm! - 1, td!);
  return Math.max(0, Math.floor((b - a) / 86400000));
};

/** A protocol records no token when the snapshot carries neither id nor ticker. */
const recordsNoToken = (p: Protocol): boolean => p.gecko_id === null && p.symbol === null;

/**
 * A launch candidate is a protocol that could still issue a token: not a
 * wrapped, staked or bridged product of one that already trades, not a
 * central exchange, and not a versioned re-release of another protocol. The
 * same exclusions the house used for its watchlist, applied to the whole
 * board — a bridge with a giant TVL is not a launch, whatever its size.
 */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

const isLaunchCandidate = (p: Protocol): boolean => {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSION_TAIL.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  const lower = p.name.toLowerCase();
  if (EXCHANGE_NAMES.some((e) => lower.startsWith(e.toLowerCase()))) return false;
  return true;
};

/** Tokenized peers are the protocols whose token trades with a market cap. */
const tokenizedPeers = (protocols: Protocol[]): Protocol[] =>
  protocols.filter((p) => typeof p.mcap_usd === 'number' && p.mcap_usd > 0 && p.tvl_usd > 0);

interface MultipleBook {
  globalMedian: number;
  globalPeers: number;
  byCategory: Map<string, { multiple: number; peers: number }>;
}

const buildMultiples = (protocols: Protocol[]): MultipleBook => {
  const peers = tokenizedPeers(protocols);
  const allRatios = peers.map((p) => p.mcap_usd! / p.tvl_usd);
  const globalMedian = medianOf(allRatios);
  const ratiosByCategory = new Map<string, number[]>();
  for (const p of peers) {
    const key = p.category ?? 'Uncategorised';
    const list = ratiosByCategory.get(key) ?? [];
    list.push(p.mcap_usd! / p.tvl_usd);
    ratiosByCategory.set(key, list);
  }
  const byCategory = new Map<string, { multiple: number; peers: number }>();
  for (const [category, ratios] of [...ratiosByCategory.entries()].sort()) {
    if (ratios.length < MIN_PEERS_FOR_CATEGORY) continue;
    const raw = medianOf(ratios);
    const shrunk = (ratios.length * raw + SHRINK_WEIGHT * globalMedian) / (ratios.length + SHRINK_WEIGHT);
    byCategory.set(category, { multiple: clamp(shrunk, MULTIPLE_LOW, MULTIPLE_HIGH), peers: ratios.length });
  }
  return { globalMedian, globalPeers: peers.length, byCategory };
};

const priceMultiple = (book: MultipleBook, category: string, categoryPeerCount: number): PricedMultiple => {
  const own = book.byCategory.get(category);
  if (own !== undefined) {
    return {
      value: own.multiple,
      source: 'category',
      peers: own.peers,
      categoryPeers: own.peers,
      category,
      note: `median of ${own.peers} tokenized ${category} peers, shrunk toward the global median`,
    };
  }
  return {
    value: book.globalMedian,
    source: 'global',
    peers: book.globalPeers,
    categoryPeers: categoryPeerCount,
    category,
    note:
      categoryPeerCount === 0
        ? `the global median of ${book.globalPeers} tokenized peers (no tokenized ${category} peer to price from)`
        : `the global median of ${book.globalPeers} tokenized peers (only ${categoryPeerCount} tokenized ${category} peer${categoryPeerCount === 1 ? '' : 's'} — too thin to price on its own)`,
  };
};

/** 7-day TVL change, weighted and clamped: a hot week lifts, a cold week trims. */
const momentumOf = (change7d: number | null): number => {
  if (change7d === null || !Number.isFinite(change7d)) return 1;
  return clamp(1 + (0.35 * clamp(change7d, -40, 40)) / 100, 0.85, 1.15);
};

/** Time with no token: a longer clean record earns more of the multiple. */
const ageFactorOf = (ageDays: number | null): number => {
  if (ageDays === null) return 0.85;
  return clamp(0.75 + 0.25 * (1 - Math.exp(-ageDays / 400)), 0.75, 1);
};

/** Breadth: a protocol live on more chains reaches more farmers. */
const breadthOf = (chains: string[]): number => 1 + 0.02 * Math.min(Math.max(chains.length - 1, 0), 5);

/** Confidence is a grade on the evidence behind the row, never on its size. */
const gradeConfidence = (source: 'category' | 'global', peers: number, hasChange: boolean, hasListed: boolean): { grade: Confidence; points: number } => {
  let points = 0;
  if (source === 'category') points += peers >= 8 ? 2 : peers >= 4 ? 1 : 0;
  else points += peers >= 8 ? 2 : peers >= 4 ? 1 : -1;
  if (hasChange) points += 1;
  if (hasListed) points += 1;
  const grade: Confidence = points >= 4 ? 'high' : points === 3 ? 'medium' : 'low';
  return { grade, points };
};

// ---------------------------------------------------------------- farm plans

/** Gas is the cheapest honest number a farmer will actually pay per action. */
const gasNoteFor = (chains: string[]): string => {
  const first = (chains[0] ?? '').toLowerCase();
  if (first === 'ethereum') return 'gas runs about $0.50–3 per action';
  if (first === 'solana') return 'gas runs about $0.01 per action';
  if (first === 'tron') return 'gas runs about $0.10–1 per action';
  if (first === 'bitcoin') return 'fees run about $1–5 per action';
  return 'gas runs about $0.01–0.50 per action';
};

/** Working capital scales with the protocol's size, never with its hype. */
const capitalFor = (tvlUsd: number): number => {
  if (tvlUsd >= 1_000_000_000) return 500;
  if (tvlUsd >= 250_000_000) return 300;
  if (tvlUsd >= 50_000_000) return 200;
  return 100;
};

/** Younger protocols need a longer runway before a snapshot trusts them. */
const holdWeeksFor = (ageDays: number | null): number => {
  if (ageDays === null) return 12;
  if (ageDays < 90) return 16;
  if (ageDays < 365) return 12;
  return 8;
};

interface PlanVars {
  name: string;
  chain: string;
  capital: number;
  swap: number;
  stake: number;
  gas: string;
  weeks: number;
}

const fill = (template: string, v: PlanVars): string =>
  template
    .replaceAll('{name}', v.name)
    .replaceAll('{chain}', v.chain)
    .replaceAll('{capital}', String(v.capital))
    .replaceAll('{swap}', String(v.swap))
    .replaceAll('{stake}', String(v.stake))
    .replaceAll('{gas}', v.gas)
    .replaceAll('{weeks}', String(v.weeks));

/**
 * What to actually do on a protocol, by what it is. Every step carries a cost
 * and a time, because a plan without either is a slogan. Steps that do not
 * fit a category fall back to the generic playbook at the end.
 */
const PLAYBOOKS: Record<string, string[]> = {
  Dexs: [
    'Swap about ${swap} through {name}\u2019s main pairs on {chain}, in 4–6 separate trades across two days, not one block: organic-looking flow is the point. Cost: ${swap} of capital; {gas}. Time: about 20 minutes.',
    'Add ${stake} of two-sided liquidity to {name}\u2019s deepest stable or blue-chip pool and leave it in range; LP shares are the position most DEX point systems track. Cost: ${stake} of capital; {gas}. Time: about 20 minutes.',
    'Make 3–5 swaps a week on {name} and rebalance the LP position when it drifts out of range. Cost: {gas}. Time: about 10 minutes a week.',
  ],
  Lending: [
    'Supply about ${stake} of collateral to {name} on {chain} and borrow a small amount against it; a supplied position with a live borrow reads as a real user. Cost: ${stake} of capital; {gas}. Time: about 20 minutes.',
    'Loop the supply and borrow once at low leverage to build activity, then leave the position alone: one careful loop beats five careless ones. Cost: {gas}. Time: about 15 minutes.',
    'Repay and re-supply a slice of the position once a month so the activity never goes stale. Cost: {gas}. Time: about 10 minutes a month.',
  ],
  RWA: [
    'Take a small position of about ${swap} in {name}\u2019s tokenized asset on {chain} and hold it in the wallet you farm from. Cost: ${swap} of capital; {gas}. Time: about 15 minutes.',
    'Stake or lock the position where {name} offers yield, so the holding earns while it waits for a token. Cost: {gas}. Time: about 10 minutes.',
    'If {name} lets the asset back a loan, borrow a small amount against it once and repay it: using the asset beats holding it. Cost: {gas}. Time: about 15 minutes.',
  ],
  Yield: [
    'Deposit about ${stake} into {name}\u2019s highest-yield vault on {chain} and let it sit: vault deposits are what yield point systems count. Cost: ${stake} of capital; {gas}. Time: about 15 minutes.',
    'Compound the rewards back into the vault every week instead of cashing them out. Cost: {gas}. Time: about 5 minutes a week.',
    'When the vault\u2019s yield drops well below where it started, move the deposit to {name}\u2019s next-best vault rather than leaving it idle. Cost: {gas}. Time: about 15 minutes.',
  ],
  'Yield Aggregator': [
    'Deposit about ${stake} into {name}\u2019s top strategy on {chain} and let the aggregator route it. Cost: ${stake} of capital; {gas}. Time: about 15 minutes.',
    'Check the strategy\u2019s reported return each week and move the deposit when a better strategy opens on {name}. Cost: {gas}. Time: about 5 minutes a week.',
    'Keep the deposit in through at least one full reward cycle so the position counts as sticky, not a fly-by. Cost: the capital stays deployed. Time: about 5 minutes a week.',
  ],
  Derivatives: [
    'Open a small perpetual position of about ${swap} on {name} on {chain} at low leverage, with a stop set before you enter. Cost: ${swap} of capital; {gas}. Time: about 15 minutes.',
    'Close and reopen a modest position each week to build trading volume without ever risking the whole stake. Cost: {gas}. Time: about 10 minutes a week.',
    'If {name} offers a liquidity pool for its perps, add ${stake} to it and collect the trading fees while you wait. Cost: ${stake} of capital; {gas}. Time: about 20 minutes.',
  ],
  CDP: [
    'Lock about ${stake} of collateral in {name} on {chain} and mint a modest amount of its stablecoin against it. Cost: ${stake} of capital; {gas}. Time: about 20 minutes.',
    'Put the minted stablecoin to work in a pool on {chain} so the position earns twice: once from the mint, once from the pool. Cost: {gas}. Time: about 15 minutes.',
    'Watch the collateral ratio every week and top it up before it ever gets near liquidation. Cost: {gas}. Time: about 5 minutes a week.',
  ],
  'Risk Curators': [
    'Deposit about ${stake} into {name}\u2019s best-performing curated vault on {chain}; the curator\u2019s track record is the whole point of the product. Cost: ${stake} of capital; {gas}. Time: about 20 minutes.',
    'Compare the vaults {name} curates each month and move to the best risk-adjusted one when the numbers say so. Cost: {gas}. Time: about 15 minutes a month.',
    'Leave the deposit alone between reviews: curated vaults reward patience, and churning in and out pays fees for nothing. Cost: the capital stays deployed. Time: about 5 minutes a week.',
  ],
  'Onchain Capital Allocator': [
    'Allocate about ${stake} to {name}\u2019s top strategy on {chain} and read its reported returns before you commit. Cost: ${stake} of capital; {gas}. Time: about 20 minutes.',
    'Rebalance the allocation once a month toward the strategy that actually performed, not the one that promised most. Cost: {gas}. Time: about 15 minutes a month.',
    'Keep a small reserve unallocated so you can move fast when {name} opens a new strategy. Cost: the reserve sits idle. Time: about 5 minutes a week.',
  ],
  'Leveraged Farming': [
    'Open a low-leverage farm position of about ${swap} on {name} on {chain}; low leverage survives the weeks a high one does not. Cost: ${swap} of capital; {gas}. Time: about 20 minutes.',
    'Harvest the farming rewards every week and compound them back into the position. Cost: {gas}. Time: about 10 minutes a week.',
    'Deleverage the position before big market events rather than after them: the farm is still there the next day. Cost: {gas}. Time: about 10 minutes.',
  ],
  'Uncollateralized Lending': [
    'Lend about ${swap} through {name} on {chain}, starting with the shortest term it offers. Cost: ${swap} of capital; {gas}. Time: about 15 minutes.',
    'Roll the loan into a second term only after the first repays in full. Cost: {gas}. Time: about 10 minutes.',
    'Spread the lending across two borrowers on {name} instead of putting it all on one. Cost: {gas}. Time: about 15 minutes.',
  ],
  default: [
    'Use {name}\u2019s main feature on {chain} with about ${swap} so the wallet shows real activity, not a dust transaction. Cost: ${swap} of capital; {gas}. Time: about 15 minutes.',
    'Repeat the main action in small sizes each week instead of once in a large one: steady use is what snapshots reward. Cost: {gas}. Time: about 10 minutes a week.',
    'Try a second feature of {name} once you understand the first; protocols reward users who explore the whole product. Cost: {gas}. Time: about 20 minutes.',
  ],
};

const buildFarmSteps = (row: Omit<BoardRow, 'farm_steps' | 'rank'>): string[] => {
  const v: PlanVars = {
    name: row.name,
    chain: row.chains[0] ?? 'Ethereum',
    capital: capitalFor(row.tvl_usd),
    swap: Math.max(25, Math.round(capitalFor(row.tvl_usd) / 4)),
    stake: Math.max(50, Math.round(capitalFor(row.tvl_usd) / 2)),
    gas: gasNoteFor(row.chains),
    weeks: holdWeeksFor(row.age_days),
  };
  const middle = PLAYBOOKS[row.category] ?? PLAYBOOKS['default']!;
  const steps = [
    `Set up one fresh wallet to use only for ${v.name}, funded with about $${v.capital}; write the seed phrase down offline and never share it. Cost: no fee to create. Time: 10 minutes.`,
    ...middle.map((t) => fill(t, v)),
    `Keep the position working for at least ${v.weeks} weeks and touch it every week: airdrop snapshots reward steady activity, not one visit. Cost: the capital stays deployed. Time: about 10 minutes a week.`,
    `Each week, check ${v.name}\u2019s official announcements and any points page it runs, and claim only through links the protocol itself publishes. Cost: nothing to check; never pay a fee to claim an airdrop. Time: 5 minutes a week.`,
    `Never approve a transaction you cannot read and never hand a site an unlimited approval: if a page asks for one, walk away and keep the wallet. Cost: nothing. Time: 2 minutes a week.`,
  ];
  return steps;
};

// ---------------------------------------------------------------- the board

/** The board ranks the watchlist plus the largest pre-token finds below it. */
export const BOARD_ROWS = 178;

export const buildBoard = (snapshot: Snapshot): Board => {
  const book = buildMultiples(snapshot.protocols);
  const byCategoryCount = new Map<string, number>();
  for (const p of tokenizedPeers(snapshot.protocols)) {
    const key = p.category ?? 'Uncategorised';
    byCategoryCount.set(key, (byCategoryCount.get(key) ?? 0) + 1);
  }

  const watchlist = new Set(snapshot.watchlist);
  const floor = snapshot.floor_usd;
  const candidates = snapshot.protocols
    .filter(isLaunchCandidate)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  const picked: Protocol[] = [];
  for (const p of candidates) if (watchlist.has(p.slug)) picked.push(p);
  for (const p of candidates) {
    if (picked.length >= BOARD_ROWS) break;
    // Early finds come from below the floor: an above-floor protocol the
    // watchlist leaves out is left out on purpose, not by accident.
    if (!watchlist.has(p.slug) && p.tvl_usd < floor) picked.push(p);
  }

  const rows: BoardRow[] = picked.map((p) => {
    const category = p.category ?? 'Uncategorised';
    const priced = priceMultiple(book, category, byCategoryCount.get(category) ?? 0);
    const ageDays = p.listed_at === null ? null : daysBetween(p.listed_at, snapshot.as_of);
    const momentum = momentumOf(p.change_7d);
    const ageFactor = ageFactorOf(ageDays);
    const breadth = breadthOf(p.chains);
    const baseValue = Math.round(p.tvl_usd * priced.value);
    const implied = Math.max(1, Math.round(baseValue * momentum * ageFactor * breadth));
    const { grade, points } = gradeConfidence(priced.source, priced.peers, p.change_7d !== null, p.listed_at !== null);
    const partial: Omit<BoardRow, 'farm_steps' | 'rank'> = {
      slug: p.slug,
      name: p.name,
      category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: ageDays,
      listed_at: p.listed_at,
      watchlist: watchlist.has(p.slug),
      multiple: priced.value,
      multiple_source: priced.source,
      multiple_peers: priced.peers,
      multiple_note: priced.note,
      base_value_usd: baseValue,
      momentum,
      age_factor: ageFactor,
      breadth,
      implied_value_usd: implied,
      confidence: grade,
      confidence_points: points,
    };
    return { ...partial, farm_steps: buildFarmSteps(partial), rank: 0 };
  });

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });

  const multiples: MultiplesEntry[] = [...book.byCategory.entries()]
    .map(([category, info]) => ({ category, multiple: info.multiple, peers: info.peers, source: 'category' as const }))
    .sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));
  multiples.push({ category: 'All tokenized peers', multiple: book.globalMedian, peers: book.globalPeers, source: 'global' });

  const stats: BoardStats = {
    watchlist_total: snapshot.watchlist.length,
    watchlist_covered: rows.filter((r) => r.watchlist).length,
    rows_total: rows.length,
    early_below_floor: rows.filter((r) => !r.watchlist).length,
    tokenized_peers: book.globalPeers,
    global_median: book.globalMedian,
  };
  return { rows, multiples, stats, model_version: MODEL_VERSION, as_of: snapshot.as_of };
};
