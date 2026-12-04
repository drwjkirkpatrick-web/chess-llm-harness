env -u PYTHONPATH /usr/bin/python3.10 -m pip install --quiet "numpy==1.26.4"  # NVIDIA torch 2.5 wheel needs the numpy-1.x bridge
#!/usr/bin/env bash
# setup_env.sh — Jetson training env for chess post-training (python3.10).
# Installs torch (JetPack 6 / CUDA 12.6 wheel index preferred, PyPI fallback),
# then transformers/peft/accelerate/sentencepiece (+ bitsandbytes + gguf if available).
set -euo pipefail
P=/usr/bin/python3.10
# every python/pip call must run with PYTHONPATH unset (Hermes shell injects a
# py3.14 venv whose numpy C-extensions poison 3.10 imports)
P="env -u PYTHONPATH $P"
$P -m pip install --quiet --upgrade pip wheel

JET=torch
if $P -c "import torch" 2>/dev/null; then
  echo "torch already present: $($P -c 'import torch;print(torch.__version__)')"
else
  echo "installing torch from pypi.jetson-ai-lab.dev (jp6/cu126)..."
  $P -m pip install --index-url https://pypi.jetson-ai-lab.dev/jp6/cu126 "torch" \
    || { echo "jetson index failed; trying PyPI"; $P -m pip install torch; }
  $P -c "import torch; print('torch', torch.__version__, 'cuda', torch.cuda.is_available())"
fi

$P -m pip install --quiet "transformers>=4.51" "peft>=0.14" "accelerate>=1.4" sentencepiece safetensors
$P -m pip install --quiet gguf || true
$P -m pip install --quiet "bitsandbytes" || echo "WARN: bitsandbytes unavailable — falling back to bf16 LoRA (needs a small-enough base model)"
$P - <<'PY'
import importlib
for m in ("torch", "transformers", "peft", "accelerate", "chess"):
    try:
        mod = importlib.import_module(m)
        print(f"OK {m} {getattr(mod, '__version__', '?')}")
    except Exception as e:
        print(f"MISSING {m}: {e}")
PY
echo "env ready — next: build_dataset.py, then train_sft.py (see posttrain/README.md)"
