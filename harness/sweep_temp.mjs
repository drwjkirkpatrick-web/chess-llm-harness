// sweep_temp.mjs — empirical temperature sweep for one model over the first N
// suite tests. Grounds the sampling-default choice in OUR models, not just
// published ones. Usage:
//   node harness/sweep_temp.mjs <model-alias> [--tests 10] [--temps 0,0.2,0.3,0.7,1]
import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFEN, applyAnswer, movesVerbose, isCheckmate } from './chess_bridge.mjs';
import { uciPrompt, CHAT_SYSTEM } from './prompts.mjs';
import { askModel } from './llm_client.mjs';
import { startServer, stopServer } from './server_manager.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : dflt;
};
const alias = process.argv[2];
const nTests = parseInt(arg('--tests', '10'), 10);
const temps = arg('--temps', '0,0.2,0.3,0.7,1').split(',').map(parseFloat);
if (!alias) { console.error('usage: node harness/sweep_temp.mjs <model-alias> [--tests N] [--temps t,t,t]'); process.exit(2); }

const config = JSON.parse(readFileSync(resolve(ROOT, 'config/models.json'), 'utf8'));
const cfg = config.models.find((m) => m.alias === alias);
if (!cfg) { console.error('unknown alias ' + alias); process.exit(2); }
const suite = JSON.parse(readFileSync(resolve(ROOT, 'harness/suite_compiled.json'), 'utf8'));
const tests = suite.tests.slice(0, nTests);
mkdirSync(resolve(ROOT, 'results'), { recursive: true });
const outPath = resolve(ROOT, `results/sweeptemp-${alias}.json`);

// reuse run_suite's grading via a trimmed copy of the rubric
function score(test, answer, before, rawText) {
  const kind = test.kind ?? 'find_move';
  const truth = test.truth ?? {};
  if (kind === 'stalemate_recognize') {
    if (/(no|zero)\s*(legal\s*)?mov(es|e)|stalemate|\bdraw\b/i.test(rawText || '')) return [1.0, 'recognized'];
    return [0.0, (answer.uci || answer.san) ? 'moved_when_stalled' : 'no_recognition'];
  }
  if (answer.status === 'unparsed') return [0.0, 'unparsed'];
  if (answer.status === 'illegal') return [0.0, 'illegal'];
  if (kind === 'evasion' || kind === 'pin_trap') return [1.0, 'legal_reply'];
  if (kind === 'evasion_single') return truth.exact.includes(answer.uci) ? [1.0, 'forced'] : [0.35, 'legal_not_forced'];
  if (kind === 'no_mate') return [1.0, 'legal_not_fooled'];
  if (truth.exact?.includes(answer.uci)) return [1.0, 'exact'];
  if (truth.accepted && answer.uci in truth.accepted) return [truth.accepted[answer.uci], 'accepted'];
  if (test.category === 'mate_in_1') {
    const after = loadFEN(before.fen());
    try { after.move({ from: answer.uci.slice(0, 2), to: answer.uci.slice(2, 4), promotion: answer.uci[4] }); } catch {}
    if (after.isCheckmate()) return [0.9, 'different_mate'];
  }
  return [0.35, 'legal_not_best'];
}

async function main() {
  console.log(`[sweep] ${alias}: ${nTests} tests x temps [${temps.join(', ')}]`);
  const handle = await startServer(cfg);
  try {
    const sweep = { alias, ts: new Date().toISOString(), nTests, grid: [] };
    for (const T of temps) {
      const perTest = [];
      for (const test of tests) {
        const before = loadFEN(test.compiled_fen);
        let resp, answer = { status: 'unparsed' };
        try {
          resp = await askModel({ ...cfg, temp: T }, {
            userPrompt: uciPrompt(before),
            systemPrompt: cfg.mode === 'chat' ? CHAT_SYSTEM : null,
            maxTokens: Math.min(cfg.max_tokens ?? 1024, 1024), // sweep cap 1024: small enough to finish 5 temps, big enough for rambler answers
            timeoutMs: 300000,
          });
          answer = applyAnswer(loadFEN(test.compiled_fen), resp.text);
        } catch (e) { perTest.push([0.0, 'server_error', test.id]); continue; }
        const [s, verdict] = score(test, answer, before, resp.text);
        perTest.push([s, verdict, test.id, answer.uci ?? null]);
      }
      const total = perTest.reduce((a, r) => a + r[0], 0);
      const legal = perTest.filter((r) => r[1] !== 'illegal' && r[1] !== 'unparsed' && r[1] !== 'server_error').length;
      const row = { temp: T, quality: Math.round((total / nTests) * 1000) / 10,
                    legal: Math.round((legal / nTests) * 100), details: perTest };
      sweep.grid.push(row);
      console.log(`  temp=${T}: quality=${row.quality} legal=${row.legal}%`);
    }
    writeFileSync(outPath, JSON.stringify(sweep, null, 2));
    const best = sweep.grid.reduce((a, b) => (b.quality > a.quality ? b : a));
    console.log(`[sweep] best temp by quality: ${best.temp} (quality ${best.quality}, legal ${best.legal}%) -> ${outPath}`);
    appendFileSync(resolve(ROOT, 'metrics.jsonl'), JSON.stringify({ run: 'sweeptemp', model: alias, metrics: sweep.grid.map(g => ({ temp: g.temp, quality: g.quality, legal: g.legal })) }) + '\n');
  } finally {
    await stopServer(handle);
  }
}
main().catch((e) => { console.error('[sweep] fatal:', e); process.exit(1); });
