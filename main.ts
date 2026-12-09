// Token launch radar — entrypoint.
//
// Reads the sealed snapshot, scores every protocol that records no token with
// the model in lib/model.ts, and writes the ranked board, the dashboard's
// data, the dashboard and its screenshots, and the dossier the judge reads.
// Deterministic: no clock, no randomness, no network — two runs write the
// same bytes, because the grade runs the program twice and compares them.

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard, type Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const REPO_ROOT = dirname(fileURLToPath(import.meta.url));

const flagValue = (argv: string[], name: string): string | null => {
  const at = argv.indexOf(name);
  if (at !== -1 && at + 1 < argv.length) return argv[at + 1]!;
  const eq = argv.find((a) => a.startsWith(`${name}=`));
  return eq === undefined ? null : eq.slice(name.length + 1);
};

const main = (): void => {
  const argv = process.argv.slice(2);
  const inputPath = flagValue(argv, '--input') ?? '/input/snapshot.json';
  const outputDir = flagValue(argv, '--output') ?? process.env['MAKEFUN_OUTPUT_DIR'] ?? '/output';

  const snapshot = JSON.parse(readFileSync(inputPath, 'utf8')) as Snapshot;
  const board = buildBoard(snapshot);

  // The board's own shape, checked before anything is written.
  if (board.rows.length < 100) throw new Error(`board holds ${board.rows.length} rows, under the 100 a board needs`);
  if (board.stats.watchlist_covered !== board.stats.watchlist_total) {
    throw new Error(`watchlist covered ${board.stats.watchlist_covered} of ${board.stats.watchlist_total}`);
  }
  board.rows.forEach((row, i) => {
    if (row.rank !== i + 1) throw new Error(`row ${row.slug} carries rank ${row.rank} at position ${i + 1}`);
    if (i > 0 && row.implied_value_usd > board.rows[i - 1]!.implied_value_usd) {
      throw new Error(`implied value rises at rank ${row.rank}`);
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      throw new Error(`row ${row.slug} carries ${row.farm_steps.length} farm steps`);
    }
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      if (trimmed.length < 20 || trimmed.length > 600) {
        throw new Error(`row ${row.slug} carries a farm step of ${trimmed.length} characters`);
      }
    }
  });

  mkdirSync(outputDir, { recursive: true });
  writeFileSync(
    join(outputDir, 'board.json'),
    `${JSON.stringify({ model_version: board.model_version, as_of: board.as_of, stats: board.stats, rows: board.rows }, null, 2)}\n`,
    'utf8',
  );

  const dashboardData = {
    model_version: board.model_version,
    as_of: board.as_of,
    stats: board.stats,
    multiples: board.multiples,
    rows: board.rows,
  };
  writeFileSync(join(outputDir, 'data.js'), `const DATA = ${JSON.stringify(dashboardData)};\n`, 'utf8');

  const repoDashboard = join(REPO_ROOT, 'dashboard');
  const repoShots = join(REPO_ROOT, 'screenshots');
  if (!existsSync(repoDashboard)) throw new Error(`no dashboard/ beside ${REPO_ROOT}`);
  if (!existsSync(repoShots)) throw new Error(`no screenshots/ beside ${REPO_ROOT}`);
  cpSync(repoDashboard, join(outputDir, 'dashboard'), { recursive: true });
  cpSync(repoShots, join(outputDir, 'screenshots'), { recursive: true });

  writeFileSync(join(outputDir, 'dossier.json'), buildDossier(outputDir, { text_max_bytes: 65536 }));

  const top = board.rows[0]!;
  const high = board.rows.filter((r) => r.confidence === 'high').length;
  const medium = board.rows.filter((r) => r.confidence === 'medium').length;
  const low = board.rows.filter((r) => r.confidence === 'low').length;
  console.log(
    `radar ${board.model_version}: ${board.rows.length} rows, watchlist ${board.stats.watchlist_covered}/${board.stats.watchlist_total}, ` +
      `confidence high ${high} / medium ${medium} / low ${low}, ` +
      `#1 ${top.slug} $${top.implied_value_usd.toLocaleString('en-US')} (${top.confidence}, ${top.multiple_source})`,
  );
};

main();
