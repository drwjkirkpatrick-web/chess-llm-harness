# chess-llm-harness

A headless benchmark that measures how well **local LLMs hosted by llama.cpp** actually play chess — with **chess.js** as the referee, and every answer graded against curriculum-verified ground truth from [chess-scholar](https://github.com/drwjkirkpatrick-web/chess-scholar).

No GUI, no browser, no game engine: `llama-server` (llama.cpp) serves the model, a Node harness asks it to play, and chess.js — which never sits down at the board itself, it only calls what's legal — judges every move.

## What it measures

**Five varied test categories, 20 verified positions** — mined from the chess-scholar curriculum (100 lessons), which carries its own Python-era verification (`scripts/chess_eval.py`):

| Category | Source | What it tests |
|---|---|---|
| **Mate in 1** | lesson 19 | Back-rank, smothered, corner and corridor mates — plus a **NO-MATE trap** position where a tempting queen move is *not* mate |
| **Win-material tactics** | lessons 11–12 | Pawn/knight/queen forks and a pin exploit — find the move that wins material |
| **Check & legality** | lessons 09/10/12 | Move while in check; a **single-forced-reply** position; a **pinned-knight trap** (any knight move is illegal); a **stalemate trap** (the right answer is recognizing there are no moves) |
| **Opening theory** | lessons 22–23 | The Sicilian (1...c5, 3...cxd4) and Italian/Spanish development |
| **Endgame promotion** | lesson 08 | Convert a 7th-rank pawn (exact promotion square; queen preferred over rook) |

### Two ratings per model

1. **Move quality (0–100)** — the suite score. Exact solution = 1.0, accepted main-line alternatives = 0.7–1.0, any other *legal* move = 0.35, illegal or unparseable = 0. Trap positions have their own rubric: the skill being graded is *resistance* (declining a false mate, recognizing a stalemate), not raw move choice.
2. **Arena Elo (comparison rating)** — real head-to-head games. Anchor mode: every guest meets the `smollm2-chess-135m` specialist twice with colors swapped, so two big servers never share the 8 GB Jetson. Checkmate wins; an illegal or unparseable move is a **forfeit loss**; a ply cap with less than rook-equivalent material is a draw. Elo updates after every game (K=32, start 1000).

## Verification ladder (why you can trust the ground truth)

1. `harness/suite.json` — hand-mined from the curriculum, FENs from piece lists or the original eval script.
2. `scripts/build_verify.py` (python-chess) — **proves every claim**: mates really mate, the NO-MATE trap really has no mate, the single-reply position really has exactly one legal move, the pinned knight really is frozen, the stalemate really is stalemate, opening lines replay legally. It compiles `suite_compiled.json`, the only file the JS runtime reads. This step already caught a missing white king (a latent bug inherited from the original eval FEN) and a "pin win" that allowed Qxe5 recapture.
3. `harness/verify_suite_js.mjs` (chess.js) — confirms the **JS engine** (which grades at runtime) agrees with every Python-proven ground truth. Two independent engines must agree before any LLM is asked anything.

## The stack

- **llama.cpp** — `llama-server` per model (build 2570), launched detached: `GGML_CUDA_ENABLE_UNIFIED_MEMORY=1`, `GGML_CUDA_NO_PINNED=1`, full GPU offload, flash attention, **one port per model** (8111–8115) so the arena can host an anchor + guest simultaneously.
- **chess.js 1.4** — the only rules engine at runtime: legality, move application, mate/stalemate/material (`harness/chess_bridge.mjs` wraps it; UCI *and* SAN answers accepted).
- **Harness** (`harness/`) — server lifecycle, prompts (raw `/completion` for fine-tuned base models, OpenAI-style chat for instruct models), grading, resumable incremental results, arena.

**Thinking mode is off for all chat models** (`chat_template_kwargs: {"enable_thinking": false}`): MiniCPM5-2B burns its entire generation budget inside `reasoning_content` on board-reading tasks — in a 14,000-token test it never emitted a single character of real content (see `results/adhoc-minicpm5-thinkon-14k-A1.json`).

## Run it

```bash
npm install                                  # chess.js
python3 scripts/build_verify.py              # prove all 20 ground truths (python-chess)
node harness/verify_suite_js.mjs             # chess.js agreement check
node harness/run_suite.mjs <model-alias>     # one model's suite
node harness/run_arena.mjs                   # head-to-head Elo
node harness/aggregate.mjs                   # leaderboard
```

Or everything at once (suites one model at a time, arena in anchor mode, leaderboard at the end):

```bash
bash run_benchmark.sh all
bash run_benchmark.sh minicpm5-2b hermes3-3b --skip-arena
```

On the Jetson: stop the GUI first (`sudo systemctl stop gdm`) to free ~500 MB — everything here is headless anyway.

**Adding a model**: `python3 scripts/sync_zoo.py` registers **every LLM GGUF in `~/models`** (170+ models across the root, `zoo-v2`, `new-zoo`, `bench-gguf`, `llama-cpp-models` and friends) with per-model validated context/KV settings merged from the jetson-zoo-rebench manifest. It skips non-LLM files (mmproj projectors, spec-decode drafts, embedding/voice models), dedupes by file path, and never overwrites hand-tuned entries. `node harness/list_models.mjs [filter]` shows the registry.

- Standing rules burned into every entry: **thinking OFF** (`chat_template_kwargs: {"enable_thinking": false}`) and a **14,000-token minimum answer budget** (ctx 15,360) — *"a truncated test isn't useful"*. Documented exceptions: raw-completion fine-tunes get a 512-token valve (they answer in ~6 tokens and lack stop discipline), and two KV-geometry stragglers (stablelm, orca-mini: `head_dim` 80/100 blocks quantized KV) are capped at their native-safe 4K context with `kv_limited: true`. At launch, `server_manager` reads each model's **trained context** from the llama.cpp log and **refuses** any config that would exceed it — over-context RoPE extrapolation turns a chess benchmark into fiction. Thinking models famously burn budget in `reasoning_content` on board-reading tasks (MiniCPM5 ruminated through 14,000 tokens without emitting a move), which is one more reason the floor is high and the answer is parsed only from complete generations. Verified corollary: giving LFM3-1.7B a 5× budget did not improve its chess — it emitted 6,494 tokens of rambling at 0% legality — budgets fix truncation, not skill.

Heavy models (>3.5 GB — Ornith 9B, Qwen3.5-9B, the E4B class) are marked `external_launch`: the harness won't spawn them from inside its own memory-capped scope. Launch `llama-server` yourself (pattern in `harness/server_manager.mjs`) and the suite will connect — or run `node harness/run_suite.mjs <alias> --allow-heavy` at your own risk.

## Temperature: what the research says

Published chess-LLM results converge on **greedy (0.0) or very low (≤ 0.3) temperature** for move generation:

| Source | Setting | Finding |
|---|---|---|
| [Acher, *GPTs vs Chess Engines*](https://blog.mathieuacher.com/GPTsChessEloRatingLegalMoves/) — 878 games | temp 0.0 vs 0.8 | Elo **1789 vs 1573** on the same model — *"increasing temperature tends to decrease the Elo"* |
| [ChessArena (arXiv 2509.24239)](https://arxiv.org/abs/2509.24239) | temp **0.2**, top_p 1.0 | *"optimal model performance under these configurations"* |
| [LLM Chess (ICLR 2026, arXiv 2512.01992)](https://arxiv.org/abs/2512.01992) | temp **0.3**, top_p 1.0 | standard across 50+ models |
| [Emergent Chess Skill (ICLR 2026)](https://openreview.net/pdf/a23fd31390bfa231481ad6d83a93c4f77d361905.pdf) | greedy vs sampled | *"greedy decoding yields slightly higher legality — deterministic bias toward high-probability tokens"* |
| [SmolChess-style team (arXiv 2610.25356)](https://arxiv.org/html/2610.25356v1) citing Zhang et al. 2024 | low temperature | *"low-temperature decoding lets imitation models exceed the players they learn from"* |

Harness defaults follow the strict end: **temp 0.0, top_p 1.0 (no nucleus truncation), top_k 40** — top_p/top_k are inert at temp 0 but matter if you sweep. `node harness/sweep_temp.mjs <alias> --temps 0,0.2,0.3,0.7,1` re-derives this empirically per model over the first 10 tests; sweep outputs land in `results/sweeptemp-<alias>.json`.

**Our own sweep** (first 10 tests, quality /100 and move-legality %):

| Model | 0.0 | 0.2 | 0.3 | 0.7 | 1.0 |
|---|---|---|---|---|---|
| hermes3-3b | 10 / 10% | 10 / 10% | 10 / 10% | 0 / 0% | 13.5 / 20% |
| gemma-4-e2b | 3.5 / 10% | 3.5 / 10% | 3.5 / 10% | 3.5 / 10% | 3.5 / 10% |
| minicpm5-2b | 3.5 / 10% | 3.5 / 10% | 0 / 0% | 0 / 0% | 0 / 0% |

Low temps are flat-to-safe everywhere; degradation shows up at 0.3–0.7 depending on the model. The hermes3 1.0-column "improvement" is a 10-sample fluke (single run, no repetition) — with n=10 we keep the published consensus and default to 0.0.

## Results

**Field guide:** [`docs/best-settings.pdf`](docs/best-settings.pdf) — a two-page LaTeX summary of every setting in this document (recipe, per-model table, launch/-request lines, evidence). Source: `docs/best-settings.tex`.

Latest runs live in `results/` — `leaderboard.md` (suite quality + Elo), `suite-<model>.json` (per-test verdicts, tokens, tok/s), `arena.json` (games + Elo history), `adhoc-*.json` (one-off experiments). Every run appends a line to `metrics.jsonl`.

### First full run (2026-12-02, greedy temp 0)

| Model | Quality /100 | Parse % | Legal % | tok/s |
|---|---|---|---|---|
| hermes3-3b | **6.8** | 100 | 10 | 10.1 |
| gemma-4-e2b | 5.2 | 100 | 15 | 12.3 |
| minicpm5-2b | 1.7 | 100 | 5 | 12.8 |
| smollm2-135m-chess (Q8_0) | 0 | 100 | 0 | 75.8 |
| smollm2-135m-chess (F16) | 0 | 100 | 0 | 61.6 |

### Legality conditions: menus and grammar masking (added 2026-12-03)

Free-generation legality (~85% illegal) is the wall. Two inference-time conditions attack it with zero training — run them with the suite and compare against the free baseline:

```bash
node harness/run_suite.mjs <alias> --legal-menu   # prompt lists every legal move; model chooses one
node harness/run_suite.mjs <alias> --grammar      # llama-server grammar-masks output to legal moves only
node harness/probe_condition.mjs <alias>          # verify enforcement before a long run (decoy-grammar test)
```

- `--grammar` builds a per-position GBNF alternation from chess.js and passes it as top-level `grammar` on `/v1/chat/completions` (verified enforced on build 2570). Illegal answers become impossible; results carry `grammar_enforced: true/false` per test. (The stalemate trap has zero legal moves — no grammar can exist — so the model must simply *say* stalemate; moving there is scored as a mistake, which is why grammar-mode legality reads 95% rather than 100% and that reading is honest.)
- `--legal-menu` enumerates legal moves in the prompt; results carry `legal_menu_size` per test.
- **Full 20-test results (2026-12-03, corrected renderer)** — the conditions change the game entirely:

| Condition | Agents-A1-4B Q4_K_M | gemma-4-e2b |
|---|---|---|
| free generation | 5.0 (80% parse, 5% legal) | 7.0 (20% legal) |
| `--grammar` | **49.5** (95% legal, 100% parse) | **49.5** (95% legal, 100% parse) |
| `--legal-menu` | **52.8** (95% legal) | 46.0 (85% legal) |

  Free-generation numbers under the corrected renderer barely moved versus the flipped-era baselines (8.5→5.0, 5.2→7.0) — the board was never the binding problem; *generation* was. Mate-in-1 category jumps from **0 for every model ever tested (free-gen)** to **39–54** under the conditions. Menu slightly beats grammar for the best model (choosing from 20–40 moves gives the model signal a bare mask doesn't), while grammar guarantees legality for any model that can follow a menu at all. The menu's weak link is instruction-following: ~15% of gemma's answers ignored the list.
  Pre-fix results (upside-down boards) are archived in `results/pre-renderfix/`.
- Note: these conditions change the benchmark's meaning (legality is granted, not measured) — always keep the free-condition run as the reference column.

### Zoo sweep — paused at 31/176 (2026-12-03)

Every registered model runs the 20-test suite one server at a time (`scripts/run_zoo_sweep.sh`, 14K budgets, thinking off, native-ctx guard, systemd scope escape). **The sweep is paused** at 31 attempted: 15 complete, 3 interrupted partials, 13 earlier-failed launches pending the retry pass (which now skips rambler-class models — see below).

**Ramblers are excluded going forward**: eight models that burn their whole budget in fog with no chess signal per GPU-hour (LFM3-1.7B-QAD, VibeThinker-3B, smallthinker-3b at 70 min/20 tests, the clef-flash 9B family, decider-2b at 60 min/8 tests) are marked `exclude_sweep: "rambler_gas"` in the registry. The lesson stands in the settings guide: **inflating the token budget fixes truncation, not skill**.

Interim standings from the 15 completed suites (all under the standing greedy settings):

| Rank so far | Model | Quality /100 | Played a real move | Notes |
|---|---|---|---|---|
| 1 | **gemma-4-E4B-it-qat-UD-Q4_K_XL** | **8.5** | 13/20 | current leader; saw through a trap (`legal_not_fooled`); half its answers too wordy to parse |
| 1 | **Agents-A1-4B-Q4_K_M** | **8.5** | 3/20 | ties the leader with surgical efficiency |
| 3 | Ornith-1.0-9B-MTP-IQ3_M | 6.8 | 3/20 | 1 exact + 1 alternative; fewest hallucinations in its weight class |
| 3 | hermes3-3b (Q4 & Q5 quants agree) | 6.8 | 2–4/20 | quant-insensitive |
| 5 | Qwen2.5-Coder-7B-Instruct-Q4_K_M | 5.2 | 3/20 | coder model outplays most chat models |
| 5 | gemma-4-e2b | 5.2 | 3/20 | |
| 7 | Qwen3.5-4B / decider-4b / gemma-4-E4B-it-Q4_K_M | 3.5 | 2–12/20 | plain E4B parses nothing |
| 10 | minicpm5-2b / botpsy-0.8b pair | 0–1.7 | 1/20 | botpsy 0.8b is the smallest model ever to play a legal move here |
| last | smollm2-135m-chess Q8_0 + F16 | 0 | 0/20 | 20/20 illegal both quants — specialization isn't skill |

Early observations across fresh runs:

- **Illegality is the universal bottleneck**: ~85% illegal / ~10% legal-but-not-best / ~5% exact across families.
- **Quality does not track parseability** — the E4B QAT leader parses only 50% of prompts yet out-scores everything.
- **Quant twins agree**: hermes3 Q4/Q5 (6.8), smollm2 Q8_0/F16 (0) — quantization is not the variable.
- **Only 3 of 15 models landed an exact move.**
- **Resume state**: ~140 of 176 remain untested (the excluded ramblers are dropped from the queue); a retry pass will clear the 13 launch-failures with GUI-off RAM headroom.

Final leaderboard + aggregation run when the sweep completes (`node harness/aggregate.mjs`).

#### Breakdown of the original 5-model run (per-category + arena)

| Model | Quality | Mate-in-1 | Tactics | Check/Legal | Openings | Promotion | Arena Elo |
|---|---|---|---|---|---|---|---|
| hermes3-3b (Q4_K_M) | **6.8** | 0 | 25 | 0 | 12 | 0 | 996 |
| gemma-4-e2b (Q4_K_M) | **5.2** | 0 | 9 | 0 | 23 | 0 | 1028 |
| minicpm5-2b (Q4_K_M) | **1.7** | 0 | 9 | 0 | 0 | 0 | **1031** |
| smollm2-135m-chess (Q8_0) | **0** | 0 | 0 | 0 | 0 | 0 | 945 |
| smollm2-135m-chess (F16) | **0** | 0 | 0 | 0 | 0 | 0 | — |

Findings worth keeping:

- **Size beats specialization here.** The chess fine-tune (135M, ~62–76 tok/s) never once moved a real piece — its answers name squares that don't match its own board (4 prompt variants probed). Both quants (Q8_0 and F16) produce nearly token-identical wrong moves, so it's the fine-tune, not the quantization.
- **Chess is decided by not-blundering legality first.** The suite's 6.8 ceiling means even the best 3B model found exactly one correct tactic (hermes3-3b nailed the pawn fork 1.e3! exactly) and failed every mate.
- **Elo at this level = forfeit discipline.** All 6 arena games ended in a forfeit within two plies. The models that reliably emit one legal move (e4) bank wins without ever delivering a checkmate.
- **Thinking mode is a trap for board work.** With thinking on, MiniCPM5-2B burned 14,000 tokens still re-counting the dots in a board row (see the adhoc result above); with thinking off it parses 100%.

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
  sync_zoo.py           register the whole ~/models zoo (settings from rebench manifest)
config/models.json      model registry (curated + zoo groups) + arena settings
results/                leaderboards, per-test verdicts, arena history, adhoc experiments
run_benchmark.sh        end-to-end driver (curated | zoo [N] | all | aliases)
```

## Post-training first results (Dec 4, 2026)

The full write-up lives in **[docs/post-training-report.pdf](docs/post-training-report.pdf)** (3 pages: pipeline, verified-byte-parity data, hardware recipe, results, scaling probe, repro steps). Headlines:

The repo's SFT pipeline (`posttrain/`) produced `chess-smol360-chess`: SmolLM2-360M-Instruct + bf16-LoRA r32 on Lichess pairs (55% menu-choice / 32% free-UCI / 13% list-legal), verified byte-parity with harness prompts. Scored under all three conditions against the zoo leaders:

| Model | free-gen | `--legal-menu` | `--grammar` |
|---|---|---|---|
| **chess-smol360-chess (16K pairs)** | 1.7 (5% legal) | **55.5** (95% legal) | 46.2 (95% legal) |
| chess-smol360-chess-40k (40K pairs) | 1.7 (5% legal) | 47.7 (90% legal) | 46.2 (95% legal) |
| Agents-A1-4B-Q4_K_M (zoo leader, ~11× larger) | 5.0 | 52.8 | 49.5 |
| gemma-4-e2b (zoo reference) | 7.0 | 46.0 | 49.5 |

- **A 360M SFT student outperformed the best zoo model under `--legal-menu` (55.5 vs 52.8)** at ~1/10 the parameters, winning mate-in-1 52→44 and openings 57→35.
- **Data scaling plateaus fast**: 2.5× pairs (16K→40K) did not help (menu 47.7; free/grammar unchanged) — the 360M base saturates around 16K pairs.
- Free-generation legality (5%) remains the gap vs. *selection* (95%) — the post-training ladder targets it with more capacity (1.7B+) or GRPO with the chess.js verifier on top of SFT.

## License

MIT — see [LICENSE](LICENSE).
