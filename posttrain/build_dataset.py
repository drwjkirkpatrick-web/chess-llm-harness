#!/usr/bin/env python3.10
"""build_dataset.py — build SFT data for chess post-training, EXACTLY matching
the harness prompt layout (harness/prompts.mjs uciPrompt + legal_constraints).

Stream-decompresses Lichess PGN.zst monthlies, Elo-filters teachers, samples
positions, and writes JSONL {prompt, completion, task, fen, meta}. Three task
types mirror the plan: menu_choice (55%), free_uci (32%), list_legal (13%).

Usage (smoke):  python3.10 posttrain/build_dataset.py --max-pairs 800 --max-bytes 200000000
Usage (full):   python3.10 posttrain/build_dataset.py --max-pairs 120000 \
                  --url https://database.lichess.org/standard/lichess_db_standard_rated_2013-01.pgn.zst
"""
import argparse, io, json, random, subprocess, sys, os
from pathlib import Path

# The Hermes shell injects a Python-3.14 venv into PYTHONPATH; its numpy C-extensions
# shadow our 3.10 ones (documented pitfall). Re-exec in a clean env before ANY import
# that touches compiled wheels.
if os.environ.get("PYTHONPATH"):
    _clean = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
    os.execve(sys.executable, [sys.executable] + sys.argv, _clean)

import chess, chess.pgn

BASE_URL = "https://database.lichess.org/standard/lichess_db_standard_rated_2016-01.pgn.zst"


def format_board(fen: str) -> str:
    """Byte-for-byte the same layout as harness uciPrompt (prompts.mjs)."""
    board = chess.Board(fen)
    rows = []
    for r in range(7, -1, -1):  # ranks 8 -> 1
        cells = []
        for f in range(8):
            p = board.piece_at(chess.square(f, r))
            cells.append(p.symbol() if p else ".")
        rows.append(f"{r + 1} " + " ".join(cells) + " ")
    castling = fen.split(" ")[2] or "-"
    side = "White" if board.turn == chess.WHITE else "Black"
    return (
        "Chess puzzle. Find the best move. Answer in UCI (e.g. e2e4). \n"
        + "\n".join(rows)
        + "\na b c d e f g h \n"
        + f"{side} to move. Castling: {castling} \n"
        + "Best move:"
    )


def menu_suffix(moves):
    return (
        f"Legal moves (choose exactly one): {', '.join(moves)}\n"
        + "Answer with exactly one move from this list, in UCI. Best move:"
    )


def open_pgn_zst(url_or_path: str, max_bytes: int):
    """Stream zst -> text, working for both URLs (curl, optional byte Range) and local .zst files."""
    if url_or_path.startswith("http"):
        cmd = ["curl", "-sL", "--max-time", "7200", url_or_path]
        if max_bytes:
            cmd = ["curl", "-sL", "--max-time", "7200", "-r", f"0-{max_bytes - 1}", url_or_path]
        curl = subprocess.Popen(cmd, stdout=subprocess.PIPE)
        z = subprocess.Popen(["zstd", "-dc"], stdin=curl.stdout, stdout=subprocess.PIPE)
        return io.TextIOWrapper(z.stdout, encoding="utf-8", errors="replace"), curl, z
    z = subprocess.Popen(["zstd", "-dc", url_or_path], stdout=subprocess.PIPE)
    return io.TextIOWrapper(z.stdout, encoding="utf-8", errors="replace"), None, z


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default=BASE_URL)
    ap.add_argument("--out", default="posttrain/data")
    ap.add_argument("--max-pairs", type=int, default=100000)
    ap.add_argument("--val-frac", type=float, default=0.02)
    ap.add_argument("--max-bytes", type=int, default=0, help="cap curl Range for smoke runs")
    ap.add_argument("--elo", type=int, default=2000)
    ap.add_argument("--min-tc-seconds", type=int, default=60)
    ap.add_argument("--max-per-game", type=int, default=8)
    ap.add_argument("--start-ply", type=int, default=6)
    ap.add_argument("--end-ply", type=int, default=48)
    ap.add_argument("--step-ply", type=int, default=2)
    ap.add_argument("--seed", type=int, default=1234)
    ap.add_argument("--fov", action="store_true", help="duplicate samples with flipped colors")
    args = ap.parse_args()
    rng = random.Random(args.seed)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    stream, curl_proc, zst_proc = open_pgn_zst(args.url, args.max_bytes)
    games_seen = 0
    n_train = n_val = 0
    mix = {"menu_choice": 0.55, "free_uci": 0.32, "list_legal": 0.13}
    train_f = open(out / "train.jsonl", "w")
    val_f = open(out / "val.jsonl", "w")
    # hash-based streaming split: a long build is crash-safe without an end shuffle
    # (Trainer shuffles per epoch anyway)

    def emit(rec):
        nonlocal n_train, n_val
        tgt, n = (val_f, "val") if (hash(rec["fen"]) % 1000) < int(args.val_frac * 1000) else (train_f, "train")
        tgt.write(json.dumps(rec, ensure_ascii=True) + "\n")
        if n == "val":
            n_val += 1
        else:
            n_train += 1
    try:
        while n_train < args.max_pairs:
            try:
                game = chess.pgn.read_game(stream)
            except Exception:
                break
            if game is None:
                break
            games_seen += 1
            if games_seen % 2000 == 0:
                print(f"  games={games_seen} train={n_train} val={n_val}", flush=True)
            # teacher quality gates
            try:
                if int(game.headers.get("WhiteElo", 0)) < args.elo or int(game.headers.get("BlackElo", 0)) < args.elo:
                    continue
                tc = (game.headers.get("TimeControl", "") or "").split("+")[0]
                if tc.isdigit() and int(tc) < args.min_tc_seconds:
                    continue
            except ValueError:
                continue
            board = game.board()
            plies = 0
            taken = 0
            pv = game.mainline_moves()
            sampled = []
            for move in pv:
                if plies >= args.start_ply and plies < args.end_ply and (plies - args.start_ply) % args.step_ply == 0 and taken < args.max_per_game and not board.is_checkmate() and not board.is_stalemate():
                    legal = [m.uci() for m in board.legal_moves]
                    target = move.uci()
                    if target in legal and len(legal) >= 3:
                        sampled.append((board.fen(), target, legal))
                        taken += 1
                board.push(move)
                plies += 1
            for fen, target, legal in sampled:
                base = format_board(fen)
                task = rng.choices(list(mix), weights=list(mix.values()))[0]
                b = chess.Board(fen)
                side = "White" if b.turn == chess.WHITE else "Black"
                if task == "menu_choice":
                    prompt = base.replace("Best move:", "") + menu_suffix(legal)
                    completion = " " + target
                elif task == "free_uci":
                    prompt, completion = base, " " + target
                else:  # list_legal
                    prompt = (
                        base.replace("Chess puzzle. Find the best move. Answer in UCI (e.g. e2e4).",
                                     f"List every legal move for {side} in UCI, comma separated. No commentary.")
                        .replace("Best move:", "Legal moves:")
                    )
                    completion = " " + ", ".join(legal)
                emit({
                    "prompt": prompt,
                    "completion": completion,
                    "task": task,
                    "fen": fen,
                    "meta": {"elo": args.elo, "url": args.url},
                })
    finally:
        for p in (zst_proc, curl_proc):
            if p:
                p.kill()
        train_f.close()
        val_f.close()

    print(f"games={games_seen} | train={n_train} val={n_val}")


if __name__ == "__main__":
    main()
