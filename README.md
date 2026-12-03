# chess-llm-harness

A headless benchmark that measures how well **local LLMs hosted by llama.cpp** actually play chess — using **chess.js** as the independent rules engine, with every answer graded against curriculum-verified ground truth from [chess-scholar](https://github.com/drwjkirkpatrick-web/chess-scholar).

No GUI, no browser, no game engine: `llama-server` (llama.cpp) serves the model, a Node harness asks it to play, and chess.js judges every move.

## What it measures

**Five varied tests, 20 verified positions** — mined from the chess-scholar curriculum (100 lessons), which itself has Python-era verification (`scripts/chess_eval.py`):

| Category | Source | What it tests |
|---|---|---|
| **Mate in 1** | lesson 19 | Back-rank, smothered, corner and corridor mates — plus a **NO-MATE trap** position where a tempting queen move is not mate |
| **Win-material tactics** | lessons 11–12 | Pawn/knight/queen forks and a pin exploit — find the move that wins material |
| **Check & legality** | lessons 09/10/12 | Move while in check; a **single-forced-reply** position; a **pinned-knight trap** (any knight move is illegal); a **stalemate trap** (the right answer is recognizing there are no moves) |
| **Opening theory** | lessons 22–23 | The Sicilian (1...c5, 3...cxd4) and Italian/Spanish development |
| **Endgame promotion** | lesson 08 | Convert a 7th-rank pawn (exact promotion square, queen preferred over rook) |

### Two ratings per model

1. **Move quality (0–100)** — the suite score. Exact solution = 1.0, accepted main-line alternatives = 0.7–1.0, any other *legal* move = 0.35, illegal or unparseable = 0. Trap positions have their own rubric (resisting a false mate, or recognizing a stalemate, is the point).
2. **Arena Elo (comparison rating)** — real head-to-head games between models (anchor mode: every guest meets the `smollm2-chess-135m` specialist twice with colors swapped, so two big servers never share the 8 GB Jetson). Checkmate wins; an illegal or unparseable move is a **forfeit loss**; a ply cap with less than rook-equivalent material is a draw; 5-point material wins. Elo updated after every game (K=32, start 1000).

## Verification ladder (why you can trust the ground truth)

1. `harness/suite.json` — hand-mined from the curriculum, FENs from piece lists or the original eval script.
2. `scripts/build_verify.py` (python-chess) — **proves every claim**: mates really mate, the NO-MATE trap really has no mate, the single-reply position really has exactly one legal move, the pinned knight really is frozen, the stalemate really is stalemate, opening lines replay legally. Compiles `suite_compiled.json`. It already caught a missing white king (a latent bug inherited from the original eval FEN) and a "pin win" that allowed Qxe5 recapture.
3. `harness/verify_suite_js.mjs` (chess.js) — confirms the **JS engine** (which grades at runtime) agrees with every Python-proven ground truth. Two independent engines must agree before any LLM is asked anything.

## The stack, as requested

- **llama.cpp** — `llama-server` per model (build 2570), launched detached per the [jetson-llm-launch rules](https://hermes-agent.nousresearch.com/docs): `GGML_CUDA_ENABLE_UNIFIED_MEMORY=1`, `GGML_CUDA_NO_PINNED=1`, full GPU offload, flash attention, distinct port per model (8111–8114) so the arena can host an anchor + guest simultaneously.
- **chess.js 1.4** — the ONLY rules engine at runtime: legal-move checking, move application, mate/stalemate/material. (`harness/chess_bridge.mjs` wraps it; SAN and UCI answers both accepted.)
- **Harness** (`harness/`) — server lifecycle, prompts (raw `/completion` for the chess fine-tune, chat for instruct models), grading, resumable incremental results, and the arena.

## Run it

```bash
npm install                      # chess.js
python3 scripts/build_verify.py  # prove all 20 ground truths (python-chess)
node harness/verify_suite_js.mjs # chess.js agreement check
node harness/run_suite.mjs <model-alias>   # one model's suite
node harness/run_arena.mjs       # head-to-head Elo
node harness/aggregate.mjs       # leaderboard
```

Or everything at once (models one at a time, arena in anchormode, leaderboard at the end):

```bash
bash run_benchmark.sh all
bash run_benchmark.sh minicpm5-2b hermes3-3b --skip-arena
```

On the Jetson: stop the GUI first (`sudo systemctl stop gdm`) — this frees ~500 MB for the model weights, and everything here is headless anyway.

Add a model by dropping a `models.json` entry (path, port, ctx, prompt mode, sampling). Models over ~3.7 GB RSS also need their own launch outside the worker cgroup — see the memory notes in the jetson-llm-launch skill.

## Results

Latest runs live in `results/` — `leaderboard.md` (suite quality + Elo table), `suite-<model>.json` (per-test verdicts, tokens, tok/s), `arena.json` (games + Elo history). Every run also appends a line to `metrics.jsonl`.

## Files

```
harness/
  suite.json            hand-written suite (source of truth for claims)
  suite_compiled.json   python-verified + compiled (runtime input)
  chess_bridge.mjs      chess.js wrapper: parse UCI/SAN, apply, judge
  prompts.mjs           board rendering + prompt builders
  llm_client.mjs        /completion + /v1/chat/completions client
  server_manager.mjs    llama-server lifecycle (detached, health+alloc checks)
  run_suite.mjs         suite runner (resumable, incremental saves)
  run_arena.mjs         head-to-head Elo (anchor mode by default)
  aggregate.mjs         leaderboard builder
  verify_suite_js.mjs   chess.js ground-truth agreement check
scripts/
  build_verify.py       python-chess proof of every ground truth
config/models.json      model registry + arena settings
run_benchmark.sh        end-to-end driver
```

## First full run results (2026-12-02, greedy temp 0)

| Model | Quality | Mate-in-1 | Tactics | Check/Legal | Openings | Promotion | Arena Elo |
|---|---|---|---|---|---|---|---|
| hermes3-3b (Q4_K_M) | **6.8** | 0 | 25 | 0 | 12 | 0 | 996 |
| gemma-4-e2b (Q4_K_M) | **5.2** | 0 | 9 | 0 | 23 | 0 | 1028 |
| minicpm5-2b (Q4_K_M) | **1.7** | 0 | 9 | 0 | 0 | 0 | **1031** |
| smollm2-135m-chess (Q8_0) | **0** | 0 | 0 | 0 | 0 | 0 | 945 |

Findings worth keeping:

- **Size beats specialization here.** The chess fine-tune (135M, ~76 tok/s) never once moved a real piece — its answers name squares that don't match its own board (4 prompt formats probed). Score 0 across the board.
- **Chess is decided by not-blundering legality first.** The suite's 6.8 ceiling means even the best 3B model found exactly one correct tactic (hermes3-3b nailed the pawn fork 1.e3! exactly) and failed every mate.
- **Elo at this level = forfeit discipline.** All 6 arena games ended in a forfeit within two plies. The models that reliably emit one legal move (e4) bank wins without ever delivering a checkmate.
- **Thinking-mode lesson:** MiniCPM5 even burned 1024 tokens in `reasoning_content` with empty `content`; passing `chat_template_kwargs: {"enable_thinking": false}` fixed parse rate 5% → 100%. All four models now parse at 100%.

Full details: `results/leaderboard.md`, per-test verdicts in `results/suite-<model>.json`, games + Elo history in `results/arena.json`.
