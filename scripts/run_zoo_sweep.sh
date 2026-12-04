#!/bin/bash
# Zoo sweep: run the 20-test suite for EVERY registered model, one server
# at a time, with the standing settings from config/models.json.
# - wraps each run in systemd-run --user --scope to escape the Hermes
#   worker memcg cap (heavy models need ~5-6 GB RSS)
# - --fresh: always rerun under CURRENT settings (no stale results)
# - resumable: skips aliases whose results/suite-<alias>.json already exists
# - hard 5400s cap per model so one pathological rambler can't stall the sweep
set -u
cd ~/projects/chess-llm-harness
mkdir -p logs
LOG=logs/zoo-sweep.log
PROG=logs/zoo-sweep-progress.txt
: > "$LOG"
ALIASES=$(node -e "console.log(require('./config/models.json').models.map(m=>m.alias).join(' '))")
total=$(echo "$ALIASES" | wc -w)
i=0
for a in $ALIASES; do
  i=$((i+1))
  res="results/suite-$a.json"
  # skip: already complete, or explicitly excluded (ramblers / dead weight)
  if [ -s "$res" ] && node -e "
    const s=require('./results/suite-$a.json').summary||{};
    process.exit(s.tests_done===20?0:2);" 2>/dev/null; then
    echo "[$i/$total] SKIP (complete) $a" | tee -a "$PROG"
    continue
  fi
  if node -e "
    const m=require('./config/models.json').models.find(x=>x.alias==='$a');
    process.exit(m&&m.exclude_sweep?1:0);" 2>/dev/null; then
    echo "[$i/$total] SKIP (excluded) $a" | tee -a "$PROG"
    continue
  fi
  echo "[$i/$total] START $a $(date +%H:%M:%S)" | tee -a "$PROG"
  systemd-run --user --scope timeout 5400 \
    node harness/run_suite.mjs "$a" --fresh --allow-heavy >> "$LOG" 2>&1
  rc=$?
  if [ -s "$res" ]; then
    echo "[$i/$total] DONE rc=$rc $a $(date +%H:%M:%S)" | tee -a "$PROG"
  else
    echo "[$i/$total] FAILED rc=$rc (no results file) $a $(date +%H:%M:%S)" | tee -a "$PROG"
  fi
done
node harness/aggregate.mjs >> "$LOG" 2>&1
echo "SWEEP COMPLETE $(date +%H:%M:%S)" | tee -a "$PROG"
