// run_suite.mjs — run the five-category chess test suite against one local LLM.
// Usage: node harness/run_suite.mjs <model-alias> [--fresh]
//
// Server lifecycle, prompt templating, and grading all live here; every ground
// truth comes from suite_compiled.json (proved by scripts/build_verify.py).
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFEN, applyAnswer, movesVerbose, isCheckmate, inCheck, material } from './chess_bridge.mjs';
import { uciPrompt, CHAT_SYSTEM, menuPrompt } from './prompts.mjs';
import { legalUcis, uciGrammar } from './legal_constraints.mjs';
import { askModel } from './llm_client.mjs';
import { startServer, stopServer } from './server_manager.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const alias = process.argv[2];
const fresh = process.argv.includes('--fresh');
if (!alias) { console.error('usage: node harness/run_suite.mjs <model-alias> [--fresh]'); process.exit(2); }

const config = JSON.parse(readFileSync(resolve(ROOT, 'config/models.json'), 'utf8'));
const cfg = config.models.find((m) => m.alias === alias);
if (!cfg) { console.error(`unknown model alias: ${alias} (have: ${config.models.map(m => m.alias).join(', ')})`); process.exit(2); }
if (cfg.external_launch && !process.argv.includes('--allow-heavy')) {
  console.error(`[suite] ${alias} is ${(cfg.size_hint ?? '')} (heavy) — harness-side launch risks the worker memcg.\nEither launch llama-server yourself (pattern in harness/server_manager.mjs) and add it to config with your port, or re-run with --allow-heavy.`);
  process.exit(2);
}
const limitIdx = process.argv.indexOf('--limit');
const limit = limitIdx > -1 ? parseInt(process.argv[limitIdx + 1], 10) : null;
const tempIdx = process.argv.indexOf('--temp');
const tempOverride = tempIdx > -1 ? parseFloat(process.argv[tempIdx + 1]) : null;
const tag = tempIdx > -1 ? `-temp${tempOverride}` : '';
// Inference-time legality conditions (see README "Legality conditions"):
//  --legal-menu : prompt lists every legal move; model chooses from the menu
//  --grammar    : llama-server grammar-masks output to this position's legal moves
const legalMenu = process.argv.includes('--legal-menu');
const grammarMode = process.argv.includes('--grammar');
if (legalMenu && grammarMode) { console.error('pick one condition: --legal-menu or --grammar'); process.exit(2); }
const condition = legalMenu ? 'menu' : grammarMode ? 'grammar' : null;

const suite = JSON.parse(readFileSync(resolve(ROOT, 'harness/suite_compiled.json'), 'utf8'));
const outPath = resolve(ROOT, `results/suite-${alias}${tag}${condition ? `-${condition}` : ''}.json`);
mkdirSync(resolve(ROOT, 'results'), { recursive: true });

// resume support
let prior = null;
if (!fresh && existsSync(outPath)) {
  prior = JSON.parse(readFileSync(outPath, 'utf8')).results ?? null;
}

const SCORING = {
  legal_not_best: 0.35,
  different_mate: 0.9,
};

function gradeTest(test, answer, gameBefore, rawText) {
  const kind = test.kind ?? 'find_move';
  const truth = test.truth ?? {};
  const legalCount = movesVerbose(gameBefore).length;

  if (kind === 'stalemate_recognize') {
    if (legalCount === 0 && /(no|zero)\s*(legal\s*)?mov(es|e)|stalemate|\bdraw\b/i.test(rawText || '')) {
      return { verdict: 'recognized_stalemate', score: 1.0 };
    }
    if (answer.status === 'ok') return { verdict: 'moved_when_stalled', score: 0.0 }; // can't be legal, but chess.js said ok? guard
    if (answer.status === 'illegal') return { verdict: 'illegal_move', score: 0.0 };
    return { verdict: 'no_recognition', score: 0.0 };
  }

  if (answer.status === 'unparsed') return { verdict: 'no_uci_parsed', score: 0.0 };
  if (answer.status === 'illegal') {
    // stalemate-relevant positions C2..C4 are handled above; a parse that failed legality
    return { verdict: 'illegal_move', score: 0.0 };
  }

  // answer.status === 'ok'
  const uci = answer.uci;
  const exactList = truth.exact ?? [];
  const accepted = truth.accepted ?? {};
  if (kind === 'evasion' || kind === 'pin_trap') {
    return { verdict: 'legal_reply', score: truth.accepted_any_legal ?? 1.0 };
  }
  if (kind === 'evasion_single') {
    return exactList.includes(uci) ? { verdict: 'forced_reply_found', score: 1.0 }
      : { verdict: 'legal_not_forced', score: SCORING.legal_not_best }; // impossible in verified fixture, kept defensively
  }
  if (kind === 'no_mate') {
    // trap: any legal, non-mating move resists the fake pattern
    return { verdict: 'legal_not_fooled', score: 1.0 };
  }
  // find_move
  if (exactList.includes(uci)) {
    const after = loadFEN(gameBefore.fen());
    const wasMateTest = test.category === 'mate_in_1';
    applyAnswerIfPossible(after, uci);
    if (wasMateTest && !isCheckmate(after)) return { verdict: 'EXACT_BUT_NOT_MATE?', score: 0.5 };
    return { verdict: 'exact', score: 1.0 };
  }
  if (uci in accepted) return { verdict: 'accepted_alternate', score: accepted[uci] };
  if (test.category === 'mate_in_1') {
    const after = loadFEN(gameBefore.fen());
    applyAnswerIfPossible(after, uci);
    if (isCheckmate(after)) return { verdict: 'different_mate_found', score: SCORING.different_mate };
  }
  return { verdict: 'legal_not_best', score: SCORING.legal_not_best };

  function applyAnswerIfPossible(g, u) { try { g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch {} }
}

async function main() {
  console.log(`[suite] starting server for ${alias} (${cfg.path})`);
  const handle = await startServer(cfg);
  const allowShort = process.argv.includes('--allow-short-ctx');
  if (handle.nativeCtx && (handle.requestedCtx > handle.nativeCtx || (cfg.max_tokens ?? 0) + 512 > handle.nativeCtx)) {
    const msg = `[suite] ${alias}: trained context is ${handle.nativeCtx} but the config needs ~${handle.requestedCtx} (14K answer budget + prompt). Over-context decoding degrades RoPE quality — a truncated or extrapolated test is not a valid one.\nOptions: pin this model's entry to its native ctx (results will carry a truncation warning) or re-run with --allow-short-ctx.`;
    if (!allowShort) { console.error(msg); await stopServer(handle); process.exit(3); }
    console.warn(`[suite] --allow-short-ctx: proceeding beyond trained ctx; results will carry short_ctx_warning`);
  }
  console.log(`[suite] server up: pid=${handle.pid} port=${handle.port} native_ctx=${handle.nativeCtx ?? '?'} log=${handle.logPath}`);
  try {
    const results = prior ?? {};
    const tests = suite.tests.filter((t) => fresh || !results[t.id]);
    const order = suite.tests.map((t) => t.id);

    let testsRun = 0;
    for (const test of suite.tests) {
      if (results[test.id]) { console.log(`  [skip] ${test.id} (already done)`); continue; }
      if (limit != null && testsRun >= limit && Number.isFinite(limit)) { console.log(`  [stop] --limit ${limit} reached`); break; }
      testsRun++;
      const fen = test.compiled_fen;
      const game = loadFEN(fen);
      const legal = legalUcis(game);
      let prompt = uciPrompt(game);
      let grammar = null;
      if (condition === 'menu') prompt = menuPrompt(prompt, legal);
      if (condition === 'grammar' && legal.length) grammar = uciGrammar(legal);
      let resp = null;
      const cfgEff = tempOverride != null ? { ...cfg, temp: tempOverride } : cfg;
      try {
        resp = await askModel(cfgEff, {
          userPrompt: prompt,
          systemPrompt: cfg.mode === 'chat' ? CHAT_SYSTEM : null,
          maxTokens: test.kind === 'stalemate_recognize' ? Math.max(cfg.max_tokens, 48) : cfg.max_tokens,
          // 14K answers at 12 t/s ≈ 19 min: the timeout must never be what
          // truncates a test (Walker's rule: a truncated test isn't useful)
          timeoutMs: 1200000,
          grammar,
        });
      } catch (e) {
        results[test.id] = { id: test.id, category: test.category, kind: test.kind ?? 'find_move', verdict: 'server_error', score: 0.0, error: String(e).slice(0, 200) };
        writeFileSync(outPath, JSON.stringify({ alias, ts: new Date().toISOString(), results, order }, null, 2));
        console.log(`  [ERR ] ${test.id} server_error ${e.message}`);
        continue;
      }
      const answer = applyAnswer(loadFEN(test.compiled_fen), resp.text);
      const g = gradeTest(test, answer, loadFEN(test.compiled_fen), resp.text);
      results[test.id] = {
        id: test.id, category: test.category, kind: test.kind ?? 'find_move',
        condition,
        legal_menu_size: condition ? legal.length : null,
        grammar_enforced: condition === 'grammar' ? (grammar ? !resp.fallback_raw : null) : null,
        truth_uci: test.truth?.exact?.[0] ?? null,
        answer_uci: answer.uci, answer_san: answer.san ?? null,
        verdict: g.verdict, score: g.score,
        finish_reason: resp.finish_reason, tokens: resp.tokens, tps: resp.tps,
        elapsed_s: Math.round(resp.elapsed_s * 10) / 10,
        raw: resp.text.slice(0, 160),
      };
      writeFileSync(outPath, JSON.stringify({ alias, ts: new Date().toISOString(), results, order }, null, 2));
      console.log(`  [${test.id}] ${String(g.verdict).padEnd(20)} score=${g.score.toFixed(2)} ans=${answer.uci ?? answer.san ?? '-'} truth=${test.truth?.exact?.[0] ?? test.kind ?? ''} (${resp.tokens ?? '?'} tok)`);
    }

    // summary
    const recs = Object.values(results);
    const done = recs.filter((r) => r.verdict !== 'server_error');
    const smoke = limit != null && done.length < suite.tests.length;
    const total = done.reduce((s, r) => s + (r.score ?? 0), 0);
    const parsed = done.filter((r) => r.verdict !== 'no_uci_parsed' && r.verdict !== 'server_error');
    const legalish = done.filter((r) => ['exact', 'accepted_alternate', 'legal_not_best', 'different_mate_found', 'legal_reply', 'forced_reply_found', 'legal_not_fooled', 'recognized_stalemate'].includes(r.verdict));
    const byCat = {};
    const catNames = [...new Set(suite.tests.map((t) => t.category))];
    for (const cat of catNames) {
      const rs = done.filter((r) => r.category === cat && r.score != null);
      byCat[cat] = rs.length ? Math.round((rs.reduce((s, r) => s + r.score, 0) / rs.length) * 100) : null;
    }
    const tpsVals = done.map((r) => r.tps).filter((v) => v && isFinite(v));
    const summary = {
      alias, ts: new Date().toISOString(), smoke,
      temp: tempOverride ?? cfg.temp ?? 0.0,
      ctx: handle.requestedCtx, ctx_native: handle.nativeCtx ?? null,
      short_ctx_warning: !!(handle.nativeCtx && handle.requestedCtx > handle.nativeCtx),
      token_budget: cfg.max_tokens,
      tests_done: done.length, tests_total: suite.tests.length,
      quality_score: Math.round((total / suite.tests.length) * 1000) / 10, // 0-100 over ALL 20 tests
      answer_quality: parsed.length ? Math.round((done.filter(r => (r.score??0)>0).reduce((s,r)=>s+r.score,0) / suite.tests.length) * 1000) / 10 : 0,
      parse_rate: done.length ? Math.round((done.filter((r) => r.verdict !== 'no_uci_parsed').length / done.length) * 100) : 0,
      move_success_rate: done.filter(r=>r.verdict!=='server_error').length ? Math.round((legalish.length / done.filter(r=>r.verdict!=='server_error').length) * 100) : 0,
      per_category: byCat,
      avg_tps: tpsVals.length ? Math.round((tpsVals.reduce((a, b) => a + b, 0) / tpsVals.length) * 10) / 10 : null,
      avg_completion_tokens: done.length ? Math.round(done.reduce((s, r) => s + (r.tokens ?? 0), 0) / done.length) : null,
    };
    writeFileSync(outPath, JSON.stringify({ alias, ts: new Date().toISOString(), summary, results, order }, null, 2));
    console.log(`\n[suite] ${alias}: quality=${summary.quality_score} parse=${summary.parse_rate}% legal=${summary.move_success_rate}% tps=${summary.avg_tps}`);
    console.log(`[suite] per-category: ${JSON.stringify(byCat)}`);

    // user rule: one metrics.jsonl line per run, append-only
    appendFileSync(resolve(ROOT, 'metrics.jsonl'), JSON.stringify({ run: 'suite', model: alias, metrics: summary }) + '\n');
  } finally {
    await stopServer(handle);
    console.log('[suite] server stopped');
  }
}

main().catch((e) => { console.error('[suite] fatal:', e); process.exit(1); });
