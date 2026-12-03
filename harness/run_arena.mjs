// run_arena.mjs — head-to-head arena producing an Elo comparison rating.
// Default: anchor mode (every guest plays the anchor twice, colors swapped) so
// no two >2 GB servers ever co-reside on the 8 GB Jetson.
// Usage: node harness/run_arena.mjs [--games N] [--plies N] [--all-pairs]
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFEN, applyAnswer, isCheckmate, isStalemate, isDraw, material } from './chess_bridge.mjs';
import { uciPrompt, CHAT_SYSTEM } from './prompts.mjs';
import { askModel } from './llm_client.mjs';
import { startServer, stopServer } from './server_manager.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const argInt = (name) => {
  const i = process.argv.indexOf(name);
  if (i === -1 || process.argv[i + 1] == null) return null;
  const v = parseInt(process.argv[i + 1], 10);
  return Number.isFinite(v) ? v : null;
};
const config = JSON.parse(readFileSync(resolve(ROOT, 'config/models.json'), 'utf8'));
const gamesPerPair = argInt('--games');
const plyCap = argInt('--plies');
const allPairs = process.argv.includes('--all-pairs');

const arenaCfg = { ...config.arena, games_per_pair: gamesPerPair ?? config.arena.games_per_pair, ply_cap: plyCap ?? config.arena.ply_cap };
mkdirSync(resolve(ROOT, 'results'), { recursive: true });
const outPath = resolve(ROOT, 'results/arena.json');

let state = existsSync(outPath) ? JSON.parse(readFileSync(outPath, 'utf8')) : { elo: {}, games: [] };
const aliases = config.models.map((m) => m.alias);
for (const a of aliases) if (!(a in state.elo)) state.elo[a] = arenaCfg.elo_init;

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function updateElo(wAlias, lAlias, scoreW, scoreL) {
  const Ra = state.elo[wAlias], Rb = state.elo[lAlias];
  const Ea = 1 / (1 + 10 ** ((Rb - Ra) / 400));
  state.elo[wAlias] = Math.round(Ra + arenaCfg.elo_k * (scoreW - Ea));
  state.elo[lAlias] = Math.round(Rb + arenaCfg.elo_k * (scoreL - (1 - Ea)));
}

async function playOneGame(pair) {
  const [white, black] = pair;
  const game = loadFEN(START_FEN);
  const rec = { white, black, moves: [], result: null, reason: null };
  const cfgByAlias = Object.fromEntries(config.models.map((m) => [m.alias, m]));

  for (let ply = 0; ply < arenaCfg.ply_cap * 2; ply++) {
    const side = game.turn() === 'w' ? white : black;
    const cfg = cfgByAlias[side];
    let resp, answer;
    try {
      resp = await askModel(cfg, {
        userPrompt: uciPrompt(game),
        systemPrompt: cfg.mode === 'chat' ? CHAT_SYSTEM : null,
        maxTokens: cfg.mode === 'raw' ? 8 : Math.max(cfg.max_tokens ?? 96, 48),
        timeoutMs: 600000, // arena moves: 10 min covers 14K-class budgets at slow t/s
      });
    } catch (e) {
      rec.result = `${side === white ? '0-1' : '1-0'}`;
      rec.reason = `server_error_for_${side}: ${String(e).slice(0, 120)}`;
      return rec;
    }
    const scratch = loadFEN(game.fen());
    answer = applyAnswer(scratch, resp.text);
    if (answer.status !== 'ok') {
      // engine-forfeit rule: illegal or unparseable move loses the game
      rec.result = side === white ? '0-1' : '1-0';
      rec.reason = `${side} forfeit (${answer.status}: ${(resp.text || '').slice(0, 40)}) on ply ${ply + 1}`;
      return rec;
    }
    rec.moves.push(answer.san);
    // apply the accepted move to the real game
    try {
      game.move({ from: answer.uci.slice(0, 2), to: answer.uci.slice(2, 4), promotion: answer.uci[4] });
    } catch {
      rec.result = side === white ? '0-1' : '1-0';
      rec.reason = `apply failed for ${side} (${answer.uci}) on ply ${ply + 1}`;
      return rec;
    }
    if (game.isCheckmate()) {
      rec.result = side === white ? '1-0' : '0-1';
      rec.reason = `checkmate by ${side} (${answer.san})`;
      return rec;
    }
    if (game.isStalemate() || game.isDraw()) {
      rec.result = '1/2-1/2';
      rec.reason = 'stalemate/draw';
      return rec;
    }
    if (ply + 1 >= arenaCfg.ply_cap * 2) {
      const m = material(game);
      const diff = m.w - m.b;
      rec.result = diff > arenaCfg.material_win_margin ? '1-0' : diff < -arenaCfg.material_win_margin ? '0-1' : '1/2-1/2';
      rec.reason = `ply cap (${arenaCfg.ply_cap * 2} half-moves), material diff ${diff}`;
      return rec;
    }
  }
  rec.result = '1/2-1/2';
  rec.reason = 'loop guard';
  return rec;
}

async function main() {
  const anchor = arenaCfg.anchor;
  const pairs = [];
  if (!allPairs && anchor && aliases.includes(anchor)) {
    for (const a of aliases) if (a !== anchor) pairs.push([a, anchor]);
  } else {
    for (let i = 0; i < aliases.length; i++)
      for (let j = i + 1; j < aliases.length; j++) pairs.push([aliases[i], aliases[j]]);
  }
  console.log(`[arena] pairs: ${pairs.map((p) => p.join(' vs ')).join(', ')} (${arenaCfg.games_per_pair} games each, ply cap ${arenaCfg.ply_cap * 2})`);
  const heavy = aliases.filter((a) => config.models.find((m) => m.alias === a)?.external_launch);
  if (heavy.length && !process.argv.includes('--allow-heavy')) {
    console.log(`[arena] skipping heavy models (external_launch): ${heavy.join(', ')} — run with --allow-heavy to include`);
    for (const h of heavy) aliases.splice(aliases.indexOf(h), 1);
    const before = pairs.length;
    pairs.length = 0;
    const kept = aliases.filter((a) => !heavy.includes(a));
    if (anchor && kept.includes(anchor)) for (const a of kept) if (a !== anchor) pairs.push([a, anchor]);
    else for (let i = 0; i < kept.length; i++) for (let j = i + 1; j < kept.length; j++) pairs.push([kept[i], kept[j]]);
    if (pairs.length !== before) console.log(`[arena] ${pairs.length} pairs remain after exclusion`);
  }

  for (const pair of pairs) {
    for (let g = 0; g < arenaCfg.games_per_pair; g++) {
      const ordered = g % 2 === 0 ? pair : [pair[1], pair[0]];
      const [host, guest] = ordered;
      console.log(`[arena] game: ${host} (White) vs ${guest} (Black)`);
      // host and guest are both launched — anchor_mode pairs are small enough to co-reside
      const hHandle = await startServer(config.models.find((m) => m.alias === host));
      const gHandle = await startServer(config.models.find((m) => m.alias === guest));
      try {
        const rec = await playOneGame(ordered);
        rec.ts = new Date().toISOString();
        state.games.push(rec);
        const [sW, sB] = rec.result === '1-0' ? [1, 0] : rec.result === '0-1' ? [0, 1] : [0.5, 0.5];
        updateElo(host, guest, sW, sB);
        writeFileSync(outPath, JSON.stringify(state, null, 2));
        console.log(`  result: ${rec.result} (${rec.reason}); Elo: ${JSON.stringify(state.elo)}`);
        if (rec.moves.length) console.log(`  moves: ${rec.moves.join(' ').slice(0, 220)}`);
      } finally {
        await stopServer(hHandle);
        await stopServer(gHandle);
      }
    }
  }

  writeFileSync(outPath, JSON.stringify(state, null, 2));
  const standings = Object.entries(state.elo).sort((a, b) => b[1] - a[1]);
  console.log('\n[arena] final Elo standings:');
  for (const [a, r] of standings) console.log(`  ${a}: ${r}`);
  appendFileSync(resolve(ROOT, 'metrics.jsonl'), JSON.stringify({ run: 'arena', metrics: { elo: state.elo, games: state.games.length } }) + '\n');
}

main().catch((e) => { console.error('[arena] fatal:', e); process.exit(1); });
