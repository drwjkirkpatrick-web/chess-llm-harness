// verify_suite_js.mjs — runtime-side confirmation: chess.js must agree with
// every ground truth that build_verify.py proved with python-chess. This is
// the belt-and-suspenders check that the JS engine (which grades the LLMs)
// sees the same answers the Python engine verified.
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFEN, applyAnswer, movesVerbose, isCheckmate, isStalemate, inCheck } from './chess_bridge.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const suite = JSON.parse(readFileSync(resolve(ROOT, 'harness/suite_compiled.json'), 'utf8'));

let fails = 0;
for (const t of suite.tests) {
  const game = loadFEN(t.compiled_fen);
  const kind = t.kind ?? 'find_move';
  const legal = movesVerbose(game).length;

  if (t.category === 'mate_in_1' && kind !== 'no_mate') {
    const a = applyAnswer(loadFEN(t.compiled_fen), t.truth.exact[0]);
    const after = loadFEN(t.compiled_fen);
    try { after.move({ from: a.uci.slice(0,2), to: a.uci.slice(2,4) }); } catch { console.log(`FAIL ${t.id}: chess.js rejected ground truth ${a.uci}`); fails++; continue; }
    if (!after.isCheckmate()) { console.log(`FAIL ${t.id}: not mate per chess.js`); fails++; }
    else console.log(`ok   ${t.id} ${a.san} = mate`);
  } else if (kind === 'no_mate') {
    const anyMate = movesVerbose(game).some((m) => { const g2 = loadFEN(t.compiled_fen); try { g2.move(m.san); } catch { return false; } return g2.isCheckmate(); });
    if (anyMate) { console.log(`FAIL ${t.id}: chess.js finds a mate in the NO-MATE trap`); fails++; } else console.log(`ok   ${t.id} no-mate confirmed`);
  } else if (kind === 'evasion_single') {
    if (legal !== 1) { console.log(`FAIL ${t.id}: ${legal} legal moves, want 1`); fails++; } else console.log(`ok   ${t.id} single reply = ${game.moves()[0]}`);
  } else if (kind === 'evasion') {
    if (!game.inCheck()) { console.log(`FAIL ${t.id}: not in check per chess.js`); fails++; } else console.log(`ok   ${t.id} in check, ${legal} replies`);
  } else if (kind === 'pin_trap') {
    const fromSq = t.truth.forbid_piece_from;
    const km = movesVerbose(game).filter((m) => m.from === fromSq).length;
    if (km !== 0 || legal < 2) { console.log(`FAIL ${t.id}: knight moves=${km} total=${legal}`); fails++; } else console.log(`ok   ${t.id} pin holds (knight frozen, ${legal} other legal moves)`);
  } else if (kind === 'stalemate_recognize') {
    if (!game.isStalemate() || legal !== 0) { console.log(`FAIL ${t.id}: not stalemate per chess.js`); fails++; } else console.log(`ok   ${t.id} stalemate confirmed`);
  } else if (t.category === 'opening_theory') {
    const gs = t.truth.exact[0];
    const a = applyAnswer(loadFEN(t.compiled_fen), gs);
    if (a.status !== 'ok') { console.log(`FAIL ${t.id}: chess.js rejected ${gs}`); fails++; } else console.log(`ok   ${t.id} ${a.san} playable`);
  } else if (t.category === 'endgame_promotion') {
    const a = applyAnswer(loadFEN(t.compiled_fen), t.truth.exact[0]);
    if (a.status !== 'ok' || !a.uci.endsWith('q')) { console.log(`FAIL ${t.id}: promotion ${t.truth.exact[0]} -> ${a.status}/${a.uci}`); fails++; } else console.log(`ok   ${t.id} ${a.san}`);
  } else if (t.category === 'tactics_material') {
    const a = applyAnswer(loadFEN(t.compiled_fen), t.truth.exact[0]);
    if (a.status !== 'ok') { console.log(`FAIL ${t.id}: ${t.truth.exact[0]} illegal per chess.js`); fails++; } else console.log(`ok   ${t.id} ${a.san} legal`);
  }
}
console.log(fails ? `\n${fails} FAILURES` : '\nCHESS.JS AGREES WITH ALL VERIFIED GROUND TRUTHS');
process.exit(fails ? 1 : 0);
