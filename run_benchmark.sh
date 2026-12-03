#!/usr/bin/env bash
# run_benchmark.sh — end-to-end driver for chess-llm-harness.
# Usage:
#   bash run_benchmark.sh curated               # the 5 hand-tuned models
#   bash run_benchmark.sh zoo [N]               # light zoo models (optional limit N)
#   bash run_benchmark.sh all                   # curated + light zoo (long!)
#   bash run_benchmark.sh minicpm5-2b hermes3-3b
#   bash run_benchmark.sh curated --skip-arena
# Heavy models (>3.5 GB, external_launch) are always skipped by the harness;
# run them by launching llama-server yourself and invoking run_suite directly.
set -u
cd "$(dirname "$0")"

SKIP_ARENA=false
ARGS=()
for a in "$@"; do
  [ "$a" = "--skip-arena" ] && SKIP_ARENA=true || ARGS+=("$a")
done
SELECT="${ARGS[0]:-curated}"

case "$SELECT" in
  curated)
    MODELS=$(node -e "const c=require('./config/models.json');console.log(c.models.filter(m=>m.group!=='zoo').map(m=>m.alias).join(' '))")
    ;;
  zoo)
    N="${ARGS[1]:-}"
    MODELS=$(node -e "
      const c=require('./config/models.json');
      let m=c.models.filter(x=>x.group==='zoo'&&!x.external_launch);
      if ('$N' != '') m=m.slice(0,'$N');
      console.log(m.map(x=>x.alias).join(' '));")
    ;;
  all)
    MODELS=$(node -e "const c=require('./config/models.json');console.log(c.models.filter(m=>!m.external_launch).map(m=>m.alias).join(' '))")
    ;;
  *)
    MODELS="${ARGS[*]}"
    ;;
esac

GUI=$(systemctl is-active gdm 2>/dev/null || true)
echo "[driver] gdm: ${GUI:-unknown} (the bench prefers the GUI OFF on 8 GB; stop it with: sudo systemctl stop gdm)"
echo "[driver] models: $MODELS"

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
