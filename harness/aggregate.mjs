// aggregate.mjs — build the leaderboard from all result files.
// Usage: node harness/aggregate.mjs
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const resultsDir = resolve(ROOT, 'results');
const config = JSON.parse(readFileSync(resolve(ROOT, 'config/models.json'), 'utf8'));
const suite = JSON.parse(readFileSync(resolve(ROOT, 'harness/suite_compiled.json'), 'utf8'));
const CATS = Object.keys(suite.categories ?? {
  mate_in_1: 1, tactics_material: 1, check_legality: 1, opening_theory: 1, endgame_promotion: 1,
});

const summaries = [];
for (const f of readdirSync(resultsDir)) {
  if (!f.startsWith('suite-') || !f.endsWith('.json')) continue;
  const d = JSON.parse(readFileSync(resolve(resultsDir, f), 'utf8'));
  if (d.summary) summaries.push(d.summary);
}

// arena Elo
let elo = null, games = 0;
const arenaPath = resolve(resultsDir, 'arena.json');
if (existsSync(arenaPath)) {
  const a = JSON.parse(readFileSync(arenaPath, 'utf8'));
  elo = a.elo; games = a.games?.length ?? 0;
}

summaries.sort((a, b) => (b.quality_score ?? 0) - (a.quality_score ?? 0));

const lines = [];
lines.push('# Chess LLM Harness — Leaderboard');
lines.push('');
lines.push(`Suite: ${suite.tests.length} verified tests, 5 categories (mate-in-1 · tactics · check/legality · openings · promotion)`);
lines.push('');
lines.push('## Suite quality (0–100, all 20 tests incl. traps)');
lines.push('');
lines.push('| Model | Quality | Mate-in-1 | Tactics | Check/Legal | Openings | Promotion | Parse % | Legal % | tok/s |');
lines.push('|---|---|---|---|---|---|---|---|---|---|');
for (const s of summaries) {
  const c = s.per_category ?? {};
  const v = (x) => (x == null ? '—' : String(x));
  lines.push(`| ${s.alias} | **${s.quality_score}** | ${v(c.mate_in_1)} | ${v(c.tactics_material)} | ${v(c.check_legality)} | ${v(c.opening_theory)} | ${v(c.endgame_promotion)} | ${s.parse_rate}% | ${s.move_success_rate}% | ${s.avg_tps ?? '—'} |`);
}
if (elo) {
  lines.push('');
  lines.push('## Arena Elo (comparison rating)');
  lines.push('');
  lines.push(`${games} head-to-head games played (forfeit on illegal/unparseable move; draw by ply cap unless up a rook).`);
  lines.push('');
  lines.push('| Rank | Model | Elo |');
  lines.push('|---|---|---|');
  Object.entries(elo).sort((a, b) => b[1] - a[1]).forEach(([a, r], i) => lines.push(`| ${i + 1} | ${a} | **${r}** |`));
}
lines.push('');

writeFileSync(resolve(resultsDir, 'leaderboard.md'), lines.join('\n'));
writeFileSync(resolve(resultsDir, 'summary.json'), JSON.stringify({ ts: new Date().toISOString(), suite_summaries: summaries, arena_elo: elo, arena_games: games }, null, 2));
console.log(lines.join('\n'));
console.log('\n[aggregate] wrote results/leaderboard.md + results/summary.json');
