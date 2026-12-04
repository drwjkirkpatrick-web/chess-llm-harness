# Post-Training Scaffold (menu-condition chess SFT → GGUF)

Turns the harness's legality findings into a train→convert→evaluate loop. The
dataset speaks the **exact byte layout** the harness serves (`uciPrompt` +
legal-move menu), so there is no train/eval distribution shift — the model is
trained for `run_suite.mjs --legal-menu` and `--grammar` conditions.

```
                   ┌──────────────────────────────────────────────────┐
Lichess PGN.zst ──▶│ build_dataset.py                                 │
(stream, Elo-gate) │ 55% menu_choice · 32% free_uci · 13% list_legal  │
                   └──────────────┬───────────────────────────────────┘
                                  ▼ JSONL (prompt/completion, loss-masked)
                   ┌──────────────────────────────────────────────────┐
   HF base model ─▶│ train_sft.py  (LoRA r32 · bf16 · 4-bit if bnb)   │
                   └──────────────┬───────────────────────────────────┘
                                  ▼ merged HF dir
                   ┌──────────────────────────────────────────────────┐
                   │ export_gguf.sh → F16 → Q4_K_M → ~/models         │
                   └──────────────┬───────────────────────────────────┘
                                  ▼
        python3 scripts/sync_zoo.py && node harness/run_suite.mjs <alias> --legal-menu
```

## 1. Environment (once)

```bash
bash posttrain/setup_env.sh
# torch (jetson-ai-lab jp6 wheel index, PyPI fallback) + transformers/peft/accelerate
# + gguf + bitsandbytes-if-available. No bitsandbytes → bf16 LoRA: keep --base small.
```

## 2. Dataset

```bash
# smoke (first 200 MB of the archive slice, ~800 pairs):
/usr/bin/python3.10 posttrain/build_dataset.py --max-pairs 800 --max-bytes 200000000
# full (~120K pairs, Elo >= 2100, TC >= 2min):
/usr/bin/python3.10 posttrain/build_dataset.py
```

Output: `posttrain/data/{train,val}.jsonl`. Task mix per record in `task`:
- `menu_choice` (55%) — legal-move menu in prompt; target is an elite player's actual move.
- `free_uci` (32%) — plain harness layout; target = played move.
- `list_legal` (13%) — "list every legal move" auxiliary task (legality-IoU style;
  arXiv 2604.05134 found these datasets lift board binding).

Teachers: Lichess standard-rated ≥ 2100 Elo both sides, TC ≥ 2 min, plies 8–48.
Parity with harness prompts is asserted by `tests: prompts match JS layout byte-for-byte`
(checked on castling + black-to-move cases).

## 3. Train

```bash
# smoke first (proves gradients flow end-to-end in minutes):
/usr/bin/python3.10 posttrain/train_sft.py --base <HF-id> --data posttrain/data \
    --out posttrain/out/smoke --smoke
# real run (agents-A1-4B-class base; ~120K pairs ÷ (bs2·ga16) ≈ 3.7K steps/epoch):
/usr/bin/python3.10 posttrain/train_sft.py --base <HF-id> --data posttrain/data \
    --out posttrain/out/<name> --epochs 2 --lr 1e-4 --save-merged
```

- `--base` must be an **HF safetensors** id, never a GGUF. Known good on this box:
  `NousResearch/Hermes-3-Llama-3.2-3B` (mirrors zoo `hermes3-3b`), or a 0.8–2B pilot first.
- Memory: 4-bit NF4 (`bitsandbytes`) fits 4B-class bases in ~6 GB with grad ckpt;
  without bnb, bf16 LoRA is the fallback — stay ≤ 2B on this 8 GB board.
- Loss-masked: prompt tokens get `-100` labels; only the answer tokens train.

## 4. Convert + register + evaluate

```bash
bash posttrain/export_gguf.sh posttrain/out/<name>/merged chess-<name>-3b
/usr/bin/python3.10 scripts/sync_zoo.py          # picks up ~/models/chess-<name>*.gguf
node harness/run_suite.mjs chess-<name>-3b --legal-menu --fresh   # the metric that matters
node harness/run_suite.mjs chess-<name>-3b --grammar --fresh
node harness/run_suite.mjs chess-<name>-3b --fresh               # free-gen: the stretch goal
```

Reference scores to beat (2026-12-03, menu/grammar conditions):
Agents-A1-4B 56.0/49.5, gemma-4-e2b 46.0/49.5 (baseline free-gen 8.5/5.2).

## RL next (documented, not built)

After SFT: GRPO with verifier rewards (legality/menu-conformance/material delta/exact),
8 rollouts at temp 1.0, lr 1e-6 — the recipes in arXiv 2604.05134 (Dr. GRPO on veRL)
and 2603.20510 (DAPO) map directly; use `sweep_temp.mjs`-style rollouts against chess.js.
