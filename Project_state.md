# Project State: chess-llm-harness

> **Last updated:** 2026-12-02
> **Current phase:** build (first full run)
> **Overall health:** green

---

## 1. Goal (1–2 sentences)
Benchmark local llama.cpp LLMs on chess skill with chess.js as the rules engine: five verified test categories from the chess-scholar curriculum, per-move quality scoring, and a head-to-head Elo comparison rating. Headless by design (no GUI).

## 2. Current Status
### Done
- [x] Suite mined from chess-scholar (lessons 08/09/10/11/12/19/22/23) — 20 tests, 5 categories
- [x] `scripts/build_verify.py` proves every ground truth with python-chess (caught A1 missing white king + B4 Qxe5 recapture)
- [x] `verify_suite_js.mjs` — chess.js agrees with all 20 (two-engine verification)
- [x] Harness runtime: server_manager, llm_client (raw + chat + thinking switch), prompts, chess_bridge, run_suite (resumable), run_arena (Elo, anchor mode), aggregate
- [x] Distinct ports per model (8111-8114) for arena co-residence
- [x] GUI turned off (user request; standard for this box)
- [x] First full benchmark: 4 models, suite + 6-game arena + leaderboard

### In Progress
- [ ] (none)

### Not Started
- [ ] Optional: Stockfish centipawn-loss mode (richer quality metric than exact/alt/blunder)
- [ ] Optional: bigger models (Ornith 9B, Qwen3.5-4B) need launches outside the worker memcg cap

## 3. Architecture & Key Decisions
| Decision | Rationale | Date |
|---|---|---|
| chess.js is the ONLY runtime rules engine | User request; python-chess stays build-time-only (defense in depth) | 2026-12-02 |
| Suite source → python verify → compile → JS re-check | chess-scholar's harness-first discipline; hand-built FENs are the #1 silent-corruption vector | 2026-12-02 |
| Anchor-mode arena (guests play smollm2 twice) | Two >2GB servers can't co-reside on 8 GB; anchor pairs always fit | 2026-12-02 |
| Forfeit rule: illegal/unparseable move loses | Standard engine-arena practice; measures reliability as chess strength | 2026-12-02 |
| smollm2 raw `/completion`, chat models via OpenAI endpoint | Fine-tune was evaluated raw in chess-scholar/scripts/chess_eval.py; /completion returns FLAT json (content, not choices) | 2026-12-02 |

## 4. Blockers & Risks
- **Risk:** smollm2-chess-135m plays incoherent moves at any prompt format tried (76 t/s but wrong squares) — not a harness bug; recorded honestly.
- **Risk:** two 2.9GB+ models in an `--all-pairs` arena could OOM in the worker memcg (~3.99GB). Anchor mode avoids this by construction.

## 5. Next Step (only ONE)
> **Next:** (idle — benchmark complete; optionally add Stockfish centipawn-loss quality or bigger models)

## 6. Environment & Tooling Notes
- Node 22, chess.js 1.4.0; python3.10 with python-chess 1.11.2 for build verification only
- llama.cpp build 2570 (ee467158); GGML_CUDA_ENABLE_UNIFIED_MEMORY=1 + GGML_CUDA_NO_PINNED=1 mandatory
- GDM off for the run
- Hermes skills used: chessboard-web-apps (chess.js pitfalls), jetson-llm-launch (server ops), project-state-management

## 7. Recent Session Log
- 2026-12-02: Project created from chess-scholar's test repertoire; two-engine-verified 20-test suite; harness built.
- 2026-12-02: First full 4-model benchmark complete (thinking-mode fix for MiniCPM5/Gemma; arena NaN bug fixed). Final: quality hermes3 6.8 / gemma 5.2 / minicpm5 1.7 / smollm2-chess 0; Elo minicpm5 1031, gemma 1028, hermes3 996, smollm2 945. Committed + GitHub setup.
- 2026-12-03: Full-zoo suite sweep launched (scripts/run_zoo_sweep.sh, resumable: skip-if-results, per-model 5400s cap, systemd-run scope escape, --fresh --allow-heavy; old-era suites archived in results/pre-14k/). Sanity-verified on smollm2-chess-135m (20 tests, 512 valve, 179.8 t/s, parse 100%).
- 2026-12-03: Zoo-wide sync (176 models registered: curated 5 + zoo 171; thinking off + context-filling max_tokens 2048-8192; heavy models gated behind --allow-heavy; chat->raw fallback in client). Temperature research incorporated (Acher/ChessArena/LLM-Chess/ICLR26: greedy-0.3 optimum; defaults temp 0.0/top_p 1.0/top_k 40; sweep_temp.mjs + our 3-model sweep in results/sweeptemp-*).)
- 2026-12-03: F16 chess quant verified (near-identical to Q8_0, both 0/100 — fine-tune not quant); MiniCPM5 thinking-ON experiment: 14K tokens, still loops (results/adhoc-…14k-A1.json); README polished + MIT LICENSE; repo PUBLIC at drwjkirkpatrick-web/chess-llm-harness (remote main 538d80e).

## 8. References
- Source project: ~/projects/chess-scholar (scripts/chess_eval.py = the seed eval pattern)
- Launch/safety rules: jetson-llm-launch skill (memcg caps, setsid, port hygiene)
