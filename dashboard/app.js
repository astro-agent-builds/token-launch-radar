// Launch Radar — dashboard logic. Renders the board DATA writes beside the
// page: filters, sorting, the per-protocol drawer with the model line by line,
// and the farm plan. No network: every number on this page comes from DATA.

const rows = DATA.rows;
const stats = DATA.stats;

const $ = (id) => document.getElementById(id);

const money = (usd) => {
  if (usd >= 1e9) return `$${(usd / 1e9).toFixed(2)}B`;
  if (usd >= 1e6) return `$${(usd / 1e6).toFixed(2)}M`;
  if (usd >= 1e3) return `$${(usd / 1e3).toFixed(2)}K`;
  return `$${Math.round(usd)}`;
};

const moneyFull = (usd) => `$${Math.round(usd).toLocaleString('en-US')}`;

const pct = (change) => {
  if (change === null || change === undefined) return '—';
  return `${change >= 0 ? '+' : ''}${change.toFixed(2)}%`;
};

const ageText = (days) => {
  if (days === null || days === undefined) return '—';
  if (days < 365) return `${days} days`;
  return `${(days / 365).toFixed(2)} yrs`;
};

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const maxImplied = Math.max(...rows.map((r) => r.implied_value_usd));

// ---------------------------------------------------------------- header
$('asOf').textContent = DATA.as_of;
$('modelVersion').textContent = DATA.model_version;
$('watchTotal').textContent = String(stats.watchlist_total);
$('rowTotal').textContent = String(stats.rows_total);
$('statWatch').textContent = `${stats.watchlist_covered} / ${stats.watchlist_total}`;
$('statRows').textContent = String(stats.rows_total);
$('statEarly').textContent = String(stats.early_below_floor);
$('statPeers').textContent = String(stats.tokenized_peers);

// ---------------------------------------------------------------- filters
const categories = [...new Set(rows.map((r) => r.category))].sort();
const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
const fillSelect = (el, values, allLabel) => {
  el.innerHTML = `<option value="">${allLabel}</option>` + values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
};
fillSelect($('fCategory'), categories, 'All categories');
fillSelect($('fChain'), chains, 'All chains');

const params = new URLSearchParams(location.search);
if (params.get('confidence')) $('fConfidence').value = params.get('confidence');
if (params.get('watchlist') === '1') $('fWatch').checked = true;
if (params.get('sort')) $('fSort').value = params.get('sort');
if (params.get('q')) $('fSearch').value = params.get('q');
if (params.get('category')) $('fCategory').value = params.get('category');
if (params.get('chain')) $('fChain').value = params.get('chain');

const visibleRows = () => {
  const q = $('fSearch').value.trim().toLowerCase();
  const cat = $('fCategory').value;
  const chain = $('fChain').value;
  const conf = $('fConfidence').value;
  const floor = Number($('fFloor').value);
  const watchOnly = $('fWatch').checked;
  const sort = $('fSort').value;
  let list = rows.filter((r) => {
    if (watchOnly && !r.watchlist) return false;
    if (cat && r.category !== cat) return false;
    if (chain && !r.chains.includes(chain)) return false;
    if (conf && r.confidence !== conf) return false;
    if (r.implied_value_usd < floor) return false;
    if (q) {
      const hay = `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const by = {
    value: (a, b) => b.implied_value_usd - a.implied_value_usd,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
    rank: (a, b) => a.rank - b.rank,
  }[sort] ?? ((a, b) => b.implied_value_usd - a.implied_value_usd);
  return [...list].sort(by);
};

// ---------------------------------------------------------------- board
const renderBoard = () => {
  const list = visibleRows();
  $('shownCount').textContent = `${list.length} of ${rows.length} protocols shown`;
  $('boardBody').innerHTML = list
    .map((r) => {
      const changeClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down';
      const width = Math.max(2, Math.round((r.implied_value_usd / maxImplied) * 100));
      return `<tr data-slug="${esc(r.slug)}">
        <td class="rank">${r.rank}</td>
        <td><div class="proto-name">${esc(r.name)}${r.watchlist ? '<span class="badge-watch">WATCHLIST</span>' : ''}</div>
        <div class="proto-sub">${esc(r.category)} · ${r.chains.map(esc).join(', ')}</div></td>
        <td class="num">${money(r.tvl_usd)}</td>
        <td class="num ${changeClass}">${pct(r.change_7d)}</td>
        <td class="num">${ageText(r.age_days)}</td>
        <td class="num">x${r.multiple.toFixed(4)}</td>
        <td class="num"><span class="bar"><i style="width:${width}%"></i></span><span class="value">${money(r.implied_value_usd)}</span></td>
        <td><span class="conf ${r.confidence}">${r.confidence}</span></td>
      </tr>`;
    })
    .join('');
};

$('boardBody').addEventListener('click', (event) => {
  const tr = event.target.closest('tr[data-slug]');
  if (tr) openDrawer(tr.dataset.slug);
});

['fSearch', 'fCategory', 'fChain', 'fConfidence', 'fFloor', 'fSort', 'fWatch'].forEach((id) => {
  $(id).addEventListener('input', renderBoard);
  $(id).addEventListener('change', renderBoard);
});

// ---------------------------------------------------------------- multiples
$('multiplesBody').innerHTML = DATA.multiples
  .map(
    (m) =>
      `<tr><td>${esc(m.category)}</td><td class="num">x${m.multiple.toFixed(4)}</td><td class="num">${m.peers}</td><td>${m.source === 'global' ? 'Global median' : 'Category median, shrunk to global'}</td></tr>`,
  )
  .join('');

// ---------------------------------------------------------------- drawer
const openDrawer = (slug) => {
  const r = rows.find((x) => x.slug === slug);
  if (!r) return;
  document.querySelectorAll('#boardBody tr.selected').forEach((tr) => tr.classList.remove('selected'));
  const tr = document.querySelector(`#boardBody tr[data-slug="${slug}"]`);
  if (tr) tr.classList.add('selected');
  const recomputed = Math.max(1, Math.round(r.tvl_usd * r.multiple * r.momentum * r.age_factor * r.breadth));
  const audit =
    recomputed === r.implied_value_usd
      ? `Audit: this page recomputed the row from the factors above and got the same dollar figure the board carries (${moneyFull(recomputed)}).`
      : `Audit: this page recomputed the row from the factors above and got ${moneyFull(recomputed)}; the board carries ${moneyFull(r.implied_value_usd)}.`;
  $('drawerBody').innerHTML = `
    <div class="drawer-rank">Rank ${r.rank} of ${rows.length} · ${r.watchlist ? 'Watchlist' : 'Early find'}</div>
    <h2>${esc(r.name)}</h2>
    <p class="drawer-sub">${esc(r.category)} · records no token</p>
    <h3>The record</h3>
    <div class="record-grid">
      <div class="record"><span>TVL</span><b>${money(r.tvl_usd)}</b></div>
      <div class="record"><span>7-day change</span><b>${pct(r.change_7d)}</b></div>
      <div class="record"><span>Age, no token</span><b>${ageText(r.age_days)}</b></div>
      <div class="record"><span>Listed since</span><b>${r.listed_at ?? '—'}</b></div>
      <div class="record"><span>Chains</span><b>${r.chains.length}</b></div>
      <div class="record"><span>Confidence</span><b>${r.confidence}</b></div>
    </div>
    <h3>Chains</h3>
    <div class="chips">${r.chains.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>
    <h3>The model, line by line</h3>
    <div class="math">
      <div class="math-row"><div class="k">TVL<small>from the sealed snapshot</small></div><div class="v">${money(r.tvl_usd)}</div></div>
      <div class="math-row"><div class="k">Peer multiple<small>${esc(r.multiple_note)}</small></div><div class="v">x${r.multiple.toFixed(4)}</div></div>
      <div class="math-row"><div class="k">Base value<small>TVL × multiple</small></div><div class="v">${money(r.base_value_usd)}</div></div>
      <div class="math-row"><div class="k">Momentum factor<small>7-day TVL change ${pct(r.change_7d)}, clamped and weighted</small></div><div class="v">x${r.momentum.toFixed(3)}</div></div>
      <div class="math-row"><div class="k">Age factor<small>${r.age_days === null ? 'no listing date reported' : `${r.age_days} days with no token`}</small></div><div class="v">x${r.age_factor.toFixed(4)}</div></div>
      <div class="math-row"><div class="k">Breadth factor<small>${r.chains.length} chain${r.chains.length === 1 ? '' : 's'}</small></div><div class="v">x${r.breadth.toFixed(2)}</div></div>
      <div class="math-row total"><div class="k">Implied value</div><div class="v">${money(r.implied_value_usd)}</div></div>
    </div>
    <p class="audit">${audit}</p>
    <h3>Farm plan</h3>
    <ol class="farm">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`;
  $('drawer').hidden = false;
};

$('drawerClose').addEventListener('click', () => {
  $('drawer').hidden = true;
  document.querySelectorAll('#boardBody tr.selected').forEach((tr) => tr.classList.remove('selected'));
});

renderBoard();
if (params.get('p')) openDrawer(params.get('p'));
