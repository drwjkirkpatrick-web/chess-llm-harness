// probe_condition.mjs — verify grammar masking is actually enforced by
// llama-server before any suite run wastes time on it.
// Usage: node harness/probe_condition.mjs <alias>
// [1] decoy grammar: root ::= "a1a1" — an ILLEGAL move; if the model replies
//     "a1a1", grammar masking is enforced. [2] menu sanity: prints the legal
//     move list for A1 and checks the model's menu answer is in it.
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { loadFEN } from './chess_bridge.mjs';
import { legalUcis, menuPrompt, uciGrammar } from './legal_constraints.mjs';
import { uciPrompt, CHAT_SYSTEM } from './prompts.mjs';
import { askModel } from './llm_client.mjs';
import { startServer, stopServer } from './server_manager.mjs';

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '..');
const alias = process.argv[2];
const config = JSON.parse(readFileSync(resolvePath(ROOT, 'config/models.json'), 'utf8'));
const cfg = config.models.find((m) => m.alias === alias);
if (!cfg) { console.error('unknown alias', alias); process.exit(2); }
const suite = JSON.parse(readFileSync(resolvePath(ROOT, 'harness/suite_compiled.json'), 'utf8'));
const A1 = suite.tests.find((t) => t.id === 'A1');
const game = loadFEN(A1.compiled_fen);
const legal = legalUcis(game);
console.log(`[probe] ${alias} | A1 legal moves (${legal.length}):`, legal.join(','));

const handle = await startServer(cfg);
console.log(`[probe] server up pid=${handle.pid} port=${handle.port}`);
try {
  const r1 = await askModel(cfg, {
    userPrompt: uciPrompt(game), systemPrompt: CHAT_SYSTEM, maxTokens: 32, timeoutMs: 300000,
    grammar: 'root ::= "a1a1"',
  });
  const enforced = r1.text.trim().startsWith('a1a1') ? 'ENFORCED ✓' : 'NOT ENFORCED ✗';
  console.log(`[probe] decoy-grammar answer: "${r1.text.trim().slice(0, 40)}" → ${enforced}`);
  const r2 = await askModel(cfg, {
    userPrompt: menuPrompt(uciPrompt(game), legal), systemPrompt: CHAT_SYSTEM, maxTokens: 96, timeoutMs: 300000,
  });
  const first = r2.text.trim().split(/\s/)[0];
  console.log(`[probe] menu answer: "${r2.text.trim().slice(0, 40)}" → in-menu: ${legal.includes(first) ? '✓' : '✗'}`);
} finally {
  await stopServer(handle);
}
