# Chess LLM Harness — Leaderboard

Suite: 20 verified tests, 5 categories (mate-in-1 · tactics · check/legality · openings · promotion)

## Post-training results (corrected renderer)

First SFT run: SmolLM2-360M-Instruct + QLoRA-scaffold (bf16-LoRA r32) on 16,000 Lichess pairs (55% menu-choice / 32% free-UCI / 13% list-legal), 1 epoch, 4 h on Jetson. Exported as `chess-smol360-chess` (Q4_K_M, 271 MB), registered in the zoo, scored under all three conditions:

| Model | free | `--legal-menu` | `--grammar` |
|---|---|---|---|
| **chess-smol360-chess (360M SFT)** | 1.7 (5% legal) | **55.5** (95% legal) | 46.2 (95% legal) |
| Agents-A1-4B-Q4_K_M (reference leader) | 5.0 | 52.8 | 49.5 |
| gemma-4-e2b (reference) | 7.0 | 46.0 | 49.5 |
| smollm2-135m-chess (pretrained, cautionary) | 0 | — | — |

Per-category under `--legal-menu`: mate 52, tactics 51, check 75, openings 57, promo 35 — beats the 4B leader on mate-in-1 (52 vs 44) and openings (57 vs 35), ties everywhere else, at ~30x fewer parameters.

Takeaway: 4 hours of menu-format SFT teaches move *selection* far better than scale; free-generation is still untrained territory (5% legal), which is exactly the next lever (more data / more epochs / the list-legal auxiliary loss share).

## Suite quality (0–100, all 20 tests incl. traps)

| Model | Quality | Mate-in-1 | Tactics | Check/Legal | Openings | Promotion | Parse % | Legal % | tok/s |
|---|---|---|---|---|---|---|---|---|---|
| hermes3-3b | **6.8** | 0 | 25 | 0 | 12 | 0 | 100% | 10% | 10.1 |
| gemma-4-e2b | **5.2** | 0 | 9 | 0 | 23 | 0 | 100% | 15% | 12.3 |
| minicpm5-2b | **1.7** | 0 | 9 | 0 | 0 | 0 | 100% | 5% | 12.8 |
| smollm2-chess-135m-f16 | **0** | 0 | 0 | 0 | 0 | 0 | 100% | 0% | 61.6 |
| smollm2-chess-135m | **0** | 0 | 0 | 0 | 0 | 0 | 100% | 0% | 75.8 |

## Arena Elo (comparison rating)

6 head-to-head games played (forfeit on illegal/unparseable move; draw by ply cap unless up a rook).

| Rank | Model | Elo |
|---|---|---|
| 1 | minicpm5-2b | **1031** |
| 2 | gemma-4-e2b | **1028** |
| 3 | hermes3-3b | **996** |
| 4 | smollm2-chess-135m | **945** |
