#!/usr/bin/env bash
# run_benchmark.sh — end-to-end driver for chess-llm-harness.
# Usage:
#   bash run_benchmark.sh all                 # suite for every model + arena + leaderboard
#   bash run_benchmark.sh minicpm5-2b hermes3-3b
#   bash run_benchmark.sh all --skip-arena
set -u
cd "$(dirname "$0")"

MODELS_ARG="${*:-all}"
SKIP_ARENA=false
for a in "$@"; do [ "$a" = "--skip-arena" ] && SKIP_ARENA=true; done

if [ "$MODELS_ARG" = "all" ]; then
  MODELS=$(node -e "const c=require('./config/models.json'); console.log(c.models.map(m=>m.alias).join(' '))")
else
  MODELS="$*"
fi

GUI=$(systemctl is-active gdm 2>/dev/null || true)
echo "[driver] gdm: ${GUI:-unknown} (the bench prefers the GUI OFF on 8 GB; stop it with: sudo systemctl stop gdm)"

for alias in $MODELS; do
  echo; echo "=========================================================="
  echo "[driver] SUITE: $alias"
  echo "=========================================================="
  node harness/run_suite.mjs "$alias" || echo "[driver] suite FAILED for $alias (continuing)"
done

if [ "$SKIP_ARENA" = "false" ]; then
  echo; echo "[driver] ARENA (Elo comparison rating)"
  node harness/run_arena.mjs || echo "[driver] arena FAILED (continuing)"
fi

echo; echo "[driver] AGGREGATE"
node harness/aggregate.mjs
