// legal_constraints.mjs — inference-time legality support (condition #1 of the
// post-training plan): legal-move menus and GBNF grammar masking built from
// chess.js, the same single rules engine that grades the harness.
// Published support: Hwang et al. (2025) — explicit legal-move lists matter;
// VAM (arXiv 2602.16833) — menu-choice chess beats free generation for small LLMs.
import { movesVerbose } from './chess_bridge.mjs';

// All legal moves of the position in UCI (lowercase, promotions as e7e8q).
export function legalUcis(game) {
  return movesVerbose(game).map((m) => m.from + m.to + (m.promotion ?? '')).filter((u) => u.length >= 4);
}

// Prompt suffix for menu-condition runs. Replace the bare "Best move:" cue
// with an explicit choice menu (model picks among enumerated legal moves).
export function menuPrompt(basePrompt, moves) {
  if (!moves.length) return basePrompt + '\nThere are NO legal moves in this position (stalemate).';
  return (
    basePrompt.replace(/Best move:\s*$/, '') +
    `Legal moves (choose exactly one): ${moves.join(', ')}\n` +
    'Answer with exactly one move from this list, in UCI. Best move:'
  );
}

// GBNF alternation over THIS position's legal moves only — makes illegal
// output impossible at decode time. Empty position -> no grammar (the model
// must SAY stalemate).
export function uciGrammar(moves) {
  if (!moves.length) return null;
  return `root ::= ${moves.map((m) => `"${m}"`).join(' | ')}`;
}

// OpenAI-style response_format forcing one of the legal moves; identical
// semantics, supported natively by llama-server on /v1/chat/completions.
export function uciJsonSchemaFormat(moves) {
  if (!moves.length) return null;
  return {
    type: 'json_schema',
    json_schema: { name: 'legal_move', strict: true, schema: { type: 'string', enum: moves } },
  };
}
