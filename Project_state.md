# Project State: chess-llm-harness

> **Last updated:** 2026-12-04
> **Current phase:** build (post-training working; paused by user)
> **Overall health:** green

---

## 1. Goal (1–2 sentences)
Benchmark local llama.cpp LLMs on chess skill (chess.js sole runtime engine, python-chess build-time proof, chess.js re-check), plus a post-training pipeline (`posttrain/`) that fixes the ~85% illegal-move rate: Lichess SFT data → QLoRA-scaffold SFT → GGUF → re-score in the same harness.

## 2. Current Status
### Done
- [x] Two-engine-verified 20-test suite (5 categories); harness runtime; arena Elo; 176-model zoo registry (sync_zoo.py)
- [x] Legality conditions wired + verified: `--legal-menu` (prompt menu) and `--grammar` (per-position GBNF, top-level `grammar` field, build 2570)
- [x] **Board-rank-flip bug found & fixed** (chess.js board() is top-down); pre-fix results archived in `results/pre-renderfix/`; leaders re-baselined
- [x] Zoo sweep paused at 31/176 attempted (15 complete suites); ramblers excluded via `exclude_sweep: rambler_gas`; sweep script honors completes
- [x] 14K-token answer budget + native-ctx guard everywhere; best-settings field guide `docs/best-settings.pdf` (2 pp)
- [x] Dataset: 120,007 train / 2,520 val pairs from 226,785 games (Lichess 2016-01, Elo ≥2000 both sides, TC ≥60 s; mix 55% menu / 32% free_uci / 13% list_legal; byte-parity with harness prompts tested)
- [x] Training env bring-up (the hard part — see Env notes) and full smoke cycle: 135M SFT → GGUF → registered → scored
- [x] **First real result: chess-smol360-chess (360M, 16K pairs, 4h) scores 55.5 under `--legal-menu` — beats zoo leader Agents-A1-4B (52.8) at ~1/10 the params**; grammar 46.2, free-gen 1.7
- [x] Scaling probe: 40K pairs ≈ no gain (menu 47.7; free/grammar identical) → 360M saturates ~16K pairs

### In Progress
- [ ] (project paused 2026-12-04 by user)

### Not Started
- [ ] 1.7B SFT at the stable bs2×ga16 recipe (capacity is the proven lever; ~8h)
- [ ] GRPO/RLVR trainer on top of the SFT checkpoint (chess.js verifier; unbuilt)
- [ ] Resume zoo sweep (29/176 attempted, only 15 complete)
- [ ] Stockfish centipawn-loss quality mode (optional)

## 3. Architecture & Key Decisions
| Decision | Rationale | Date |
|---|---|---|
| chess.js is the ONLY runtime rules engine | User request; python-chess is build-time-only | 2026-12-02 |
| Corrected top-down board rendering everywhere | Rank-flip invalidated pre-fix visuals; archive keeps provenance | 2026-12-03 |
| temp 0.0 / top_p 1.0 / top_k 40 defaults | Published consensus (Acher/ChessArena/LLM-Chess); greedy ↑ legality | 2026-12-03 |
| 14,000-token answer budget + native-ctx guard | "A truncated test isn't useful" — refuse over-context launches (exit 3) | 2026-12-03 |
| Menu-majority SFT mix (55/32/13) | Menu conditions measure evaluation reliably; free-gen is aspiration | 2026-12-03 |
| bf16-LoRA (no 4-bit) + bs2×ga16 on this board | bnb kernels fail on JP6.1 torch; allocator assert at bs8+; bs2 is proven stable | 2026-12-04 |

## 4. Blockers & Risks
- **Blocker:** GitHub token expired again — 15 local commits unpushed since `1ea61c8` (incl. `ac7e8b0`, results + README findings). Re-run `gh auth login`, then `git push origin main`.
- **Risk:** JWT-ish FLAKY tools aside, the JP6.1 torch wheel's CUDACachingAllocator asserts at bs8+; always launch trainings with the stable recipe (below).
- **Risk:** 1.7B training OOMs at any bs with libc allocator pressure; use bs2·ga16·len768 + expandable_segments + TORCHDYNAMO_DISABLE=1, GUI off.

## 5. Next Step (only ONE)
> **Next:** On resume: `git push origin main` after re-auth, then launch the 1.7B SFT (16K pairs, bs2 ga16 len768, TORCHDYNAMO_DISABLE=1, expandable_segments, GUI off) → export → score the three conditions vs the 360M bars (55.5/46.2/1.7).

## 6. Environment & Tooling Notes
- **Training env recipe (working, hard-won):** NVIDIA JP6.1 wheel `torch-2.5.0a0+872d972e41.nv24.08-cp310` (NOT PyPI aarch64 — it's CUDA-13), `numpy==1.26.4` (torch bridge breaks on numpy 2), transformers 4.51.3 + peft 0.15.2 + accelerate 1.6.0 + hub 0.32.4; UNINSTALL torchao/torchdata/torchaudio/torchtune/datasets; bnb 4-bit broken → bf16-LoRA.
- **Every posttrain entry script self-heals** (`env` re-exec) because the Hermes shell's PYTHONPATH points at a py3.14 venv whose numpy C-extensions poison py3.10.
- Launch trainings: `TORCHDYNAMO_DISABLE=1 PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True /usr/bin/python3.10 posttrain/train_sft.py ... --no-4bit --bs 2 --ga 16 --max-len 768`.
- Export: `bash posttrain/export_gguf.sh posttrain/out/<run>/merged <alias>` → auto-registers via `scripts/sync_zoo.py`.
- llama.cpp build 2570; GGML_CUDA_ENABLE_UNIFIED_MEMORY=1, GGML_CUDA_NO_PINNED=1; GDM off for tests.
- Models produced: `chess-smol360-chess`, `chess-smol360-chess-40k` (zoo 180).
- Hermes skills: chess-llm-eval, jetson-llm-launch, project-state-management, github-workflows.

## 7. Recent Session Log
- 2026-12-03: Legality conditions shipped (`--legal-menu`, `--grammar`; probe verified enforcement). Board rank-flip found/fixed; leaders re-baselined (free 5.0/7.0; menu 52.8/46.0; grammar 49.5).
- 2026-12-03: posttrain/ scaffold built (dataset builder, SFT trainer w/ prompt-masked loss, export, setup); parity byte-verified. GitHub re-auth died again mid-push (1ea61c8 last remote).
- 2026-12-04: Dataset 120K built from 2016 archive after 2013 starved the Elo gate (45% vs 0.3% yield). Training env fully brought up (torch wheel/numpy/torchao/PYTHONPATH battles); smoke 135M end-to-end OK.
- 2026-12-04: **360M 16K-pair run beats the zoo leader under menu (55.5 vs 52.8, 95% legal)**; exported as chess-smol360-chess; README + leaderboard updated (physics of the result: menu-format SFT teaches selection far cheaper than scale).
- 2026-12-04: 40K scaling probe — plateau confirmed (menu 47.7, free/grammar identical). User paused the project.

## 8. References
- `docs/best-settings.pdf` — per-model chess settings field guide
- `results/leaderboard.md` — machine-managed by aggregate.mjs (narrative lives in README "Post-training first results")
- Training env fact store #218 (the recipe above, memorized)
- Source: ~/projects/chess-scholar (chess_eval.py seed pattern)
