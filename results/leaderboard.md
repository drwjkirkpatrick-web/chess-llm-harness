# Chess LLM Harness — Leaderboard

Suite: 20 verified tests, 5 categories (mate-in-1 · tactics · check/legality · openings · promotion)

## Suite quality (0–100, all 20 tests incl. traps)

| Model | Quality | Mate-in-1 | Tactics | Check/Legal | Openings | Promotion | Parse % | Legal % | tok/s |
|---|---|---|---|---|---|---|---|---|---|
| chess-smol360-chess-Q4_K_M | **55.5** | 52 | 51 | 75 | 57 | 35 | 100% | 95% | 30.7 |
| Agents-A1-4B-Q4_K_M | **52.8** | 44 | 51 | 75 | 35 | 68 | 100% | 95% | 3.3 |
| Agents-A1-4B-Q4_K_M | **49.5** | 54 | 35 | 75 | 35 | 35 | 100% | 95% | 3.8 |
| gemma-4-e2b | **49.5** | 44 | 35 | 75 | 35 | 68 | 100% | 95% | 10.5 |
| chess-smol360-chess-40k-Q4_K_M | **47.7** | 44 | 51 | 50 | 57 | 35 | 100% | 90% | 31 |
| chess-smol360-chess-40k-Q4_K_M | **46.2** | 44 | 35 | 75 | 35 | 35 | 100% | 95% | 25.4 |
| chess-smol360-chess-Q4_K_M | **46.2** | 44 | 35 | 75 | 35 | 35 | 100% | 95% | 24.6 |
| gemma-4-e2b | **46** | 39 | 43 | 75 | 35 | 35 | 100% | 85% | 12.9 |
| gemma-4-E4B-it-qat-UD-Q4_K_XL | **8.5** | 14 | 0 | 0 | 23 | 0 | 50% | 15% | 7.7 |
| gemma-4-e2b | **7** | 0 | 9 | 0 | 35 | 0 | 100% | 20% | 12.4 |
| Ornith-1.0-9B-MTP-IQ3_M | **6.8** | 0 | 0 | 0 | 12 | 50 | 100% | 10% | 3.4 |
| hermes3-3b-q5_k_m | **6.8** | 0 | 25 | 0 | 12 | 0 | 90% | 10% | 9.9 |
| hermes3-3b | **6.8** | 0 | 25 | 0 | 12 | 0 | 100% | 10% | 10.2 |
| Qwen2.5-Coder-7B-Instruct-Q4_K_M | **5.2** | 0 | 9 | 0 | 23 | 0 | 100% | 15% | 5.8 |
| Agents-A1-4B-Q4_K_M | **5** | 0 | 0 | 25 | 0 | 0 | 80% | 5% | 4.8 |
| Qwen3.5-4B-UD-Q3_K_XL | **3.5** | 0 | 0 | 0 | 23 | 0 | 100% | 10% | 5.3 |
| Qwen_Qwen3.5-9B-Q3_K_S | **3.5** | 0 | 0 | 0 | 35 | — | 100% | 12% | 3.1 |
| decider-4b-Q4_K_M | **3.5** | 0 | 18 | 0 | 0 | 0 | 100% | 10% | 5.7 |
| gemma-4-E4B-it-Q4_K_M | **3.5** | 0 | 0 | 0 | 23 | 0 | 50% | 10% | 6.5 |
| botpsy-0.8b-q8_0 | **1.7** | 0 | 9 | 0 | 0 | 0 | 100% | 5% | 13 |
| chess-smol360-chess-40k-Q4_K_M | **1.7** | 0 | 9 | 0 | 0 | 0 | 100% | 5% | 36.2 |
| chess-smol360-chess-Q4_K_M | **1.7** | 0 | 9 | 0 | 0 | 0 | 100% | 5% | 34.9 |
| decider-2b-Q4_K_M | **1.7** | 0 | 18 | 0 | 0 | — | 63% | 13% | 10.6 |
| minicpm5-2b | **1.7** | 0 | 9 | 0 | 0 | 0 | 100% | 5% | 12.8 |
| botpsy-0.8b-q4_k_m-imat | **0** | 0 | 0 | 0 | 0 | 0 | 100% | 0% | 12.6 |
| chess-smol135m-smoke-Q4_K_M | **0** | 0 | — | — | — | — | 100% | 0% | 132.2 |
| clef-flash-9b-Q3_K_M | **0** | 0 | 0 | 0 | 0 | — | 100% | 0% | 4.6 |
| clef-flash-9b-decision-iq3m | **0** | — | — | — | — | — | 0% | 0% | — |
| clef-flash-9b-decision-q3km | **0** | — | — | — | — | — | 0% | 0% | — |
| smallthinker-3b-q4_k_m | **0** | — | — | — | — | — | 0% | 0% | — |
| smollm2-chess-135m-f16 | **0** | 0 | 0 | 0 | 0 | 0 | 100% | 0% | 91.4 |
| smollm2-chess-135m | **0** | 0 | 0 | 0 | 0 | 0 | 100% | 0% | 179.8 |

## Arena Elo (comparison rating)

6 head-to-head games played (forfeit on illegal/unparseable move; draw by ply cap unless up a rook).

| Rank | Model | Elo |
|---|---|---|
| 1 | minicpm5-2b | **1031** |
| 2 | gemma-4-e2b | **1028** |
| 3 | hermes3-3b | **996** |
| 4 | smollm2-chess-135m | **945** |
