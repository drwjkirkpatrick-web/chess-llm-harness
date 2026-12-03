# Chess LLM Harness — Leaderboard

Suite: 20 verified tests, 5 categories (mate-in-1 · tactics · check/legality · openings · promotion)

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
