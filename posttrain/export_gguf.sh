#!/usr/bin/env bash
# export_gguf.sh — convert a merged HF checkpoint into an llama.cpp-ready GGUF
# and quantize it, then drop it into ~/models so sync_zoo can register it.
# Usage: bash posttrain/export_gguf.sh posttrain/out/hermes3-chess/merged chess-hermes3-3b
set -euo pipefail
MERGED="${1:?path to merged model dir}"
NAME="${2:?output alias/name, e.g. chess-hermes3-3b}"
LLAMA_DIR="$HOME/llama.cpp"
# the Hermes shell's PYTHONPATH poisons numpy imports (py3.14 venv); drop it
unset PYTHONPATH
P=/usr/bin/python3.10

"$P" -m pip install --quiet gguf sentencepiece
"$P" "$LLAMA_DIR/convert_hf_to_gguf.py" "$MERGED" --outfile "$HOME/models/$NAME-F16.gguf" --outtype f16
"$LLAMA_DIR/build/bin/llama-quantize" "$HOME/models/$NAME-F16.gguf" "$HOME/models/$NAME-Q4_K_M.gguf" Q4_K_M
ls -la "$HOME/models" | grep "$NAME"
echo "registered name suggestion: $NAME (raw-mode entries stay 'chat' for instruct bases)"
