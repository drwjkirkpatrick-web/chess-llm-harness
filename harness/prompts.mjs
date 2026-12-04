// prompts.mjs — prompt builders. The raw layout mirrors chess-scholar's
// scripts/chess_eval.py (the format the smollm2-135m-chess fine-tune was
// evaluated with): board ranks 8->1 with trailing space per row, files row,
// side to move + castling, "Best move:".
import { sideName } from './chess_bridge.mjs';

export function uciPrompt(game) {
  const rows = [];
  const board = game.board();
  // chess.js board() is top-down: index 0 = rank 8. Label rows by TRUE rank.
  for (let i = 0; i < 8; i++) {
    const rank = 8 - i;
    const cells = [];
    for (let f = 0; f < 8; f++) {
      const p = board[i][f];
      cells.push(p ? (p.color === 'w' ? p.type.toUpperCase() : p.type) : '.');
    }
    rows.push(`${rank} ${cells.join(' ')} `);
  }
  const castling = (game.fen().split(' ')[2]) || '-';
  return (
    'Chess puzzle. Find the best move. Answer in UCI (e.g. e2e4). \n' +
    rows.join('\n') +
    '\na b c d e f g h \n' +
    `${sideName(game)} to move. Castling: ${castling} \n` +
    'Best move:'
  );
}

export function gamePrompt(game) {
  return uciPrompt(game).replace('Chess puzzle. Find the best move.', 'Chess game in progress. Find the best move.');
}

export const CHAT_SYSTEM = 'You are a strong chess engine. Reply with ONLY the best move in UCI notation (like e2e4, or e7e8q for promotion). No explanation, no extra words.';

export { menuPrompt } from './legal_constraints.mjs';
