// chess_bridge.mjs — chess.js bridge: the single rules engine for the harness.
// All legality, FEN, move parsing, and board rendering goes through chess.js.
import { Chess } from 'chess.js';

export function loadFEN(fen) {
  // chess.js 1.x THROWS on invalid FEN — let it, and wrap with context.
  return new Chess(fen);
}

export function sideName(game) {
  return game.turn() === 'w' ? 'White' : 'Black';
}

export function movesVerbose(game) {
  return game.moves({ verbose: true });
}

export function isCheckmate(game) { try { return game.isCheckmate(); } catch { return false; } }
export function isStalemate(game) { try { return game.isStalemate(); } catch { return false; } }
export function isDraw(game) { try { return game.isDraw(); } catch { return false; } }
export function inCheck(game) { try { return game.inCheck(); } catch { return false; } }

// ASCII board with file/rank labels (same layout the LLM sees; matches
// chess-scholar eval renders: ranks 8->1, dots for empties).
// chess.js board()[0] is rank 8 — label rows by their TRUE rank.
export function boardAscii(game) {
  const rows = [];
  const board = game.board();
  for (let i = 0; i < 8; i++) {
    const rank = 8 - i;
    const cells = [];
    for (let f = 0; f < 8; f++) {
      const p = board[i][f];
      cells.push(p ? (p.color === 'w' ? p.type.toUpperCase() : p.type) : '.');
    }
    rows.push(`${rank} ${cells.join(' ')}`);
  }
  rows.push('  a b c d e f g h');
  return rows.join('\n');
}

// Pull the first UCI-looking token from free text. Accepts e7e8q / e7e8=q.
export function extractUCI(text) {
  if (!text) return null;
  const m = String(text).match(/([a-h][1-8])[\s\-]?([a-h][1-8])(?:\s*=?\s*([qrbn]))?/i);
  if (!m) return null;
  return m[1] + m[2] + (m[3] ? m[3].toLowerCase() : '');
}

// Pull a SAN-looking token (Qd8, Rxe5+, e3, O-O, a8=Q#).
export function extractSAN(text) {
  if (!text) return null;
  const m = String(text).match(/\b((?:[KQRBNP]?[a-h]?[1-8]?x)?[a-h][1-8](?:=[QRBN])?[+#]?|O-O-O|O-O)\b/);
  return m ? m[1] : null;
}

// Try to apply a model's answer token to the position.
// Returns { status: 'ok'|'illegal'|'unparsed', uci, san, moveObj? }
export function applyAnswer(game, rawText) {
  const uci = extractUCI(rawText);
  if (uci) {
    const mv = { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
    try {
      const applied = game.move(mv); // throws on illegal
      return { status: 'ok', uci, san: applied.san };
    } catch { /* fall through to SAN */ }
  }
  const san = extractSAN(rawText);
  if (san) {
    try {
      const applied = game.move(san); // SAN string only — Move objects fail in chess.js 1.x
      return { status: 'ok', uci: applied.from + applied.to + (applied.promotion || ''), san: applied.san };
    } catch { /* illegal or wrong SAN */ }
    // SAN existed as text but was refused — count as illegal attempt
    return { status: 'illegal', uci: uci || null, san };
  }
  if (uci) return { status: 'illegal', uci, san: null };
  return { status: 'unparsed', uci: null, san: null };
}

// Simple material count in pawns (P1 N3 B3 R5 Q9), per side.
export function material(game) {
  const val = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  let w = 0, b = 0;
  for (const row of game.board()) {
    for (const sq of row) {
      if (!sq) continue;
      if (sq.color === 'w') w += val[sq.type]; else b += val[sq.type];
    }
  }
  return { w, b };
}
