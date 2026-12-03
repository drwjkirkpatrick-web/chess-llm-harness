#!/usr/bin/env python3
"""sync_zoo.py — register every LLM GGUF in ~/models with the chess-llm-harness.

Scan rules
  - walk ~/models recursively; register every *.gguf that is a CHAT/TEXT model:
    skip mmproj* (vision projectors), drafts (spec-decode draft models),
    embedding/audio/voice dirs, and the HF weights directories (*.safetensors).
  - merge validated launch settings from the jetson-zoo-rebench manifest
    (ctx, kv) when a file matches; defaults otherwise (ctx cap 8192 for chess).
  - files > 3.5 GB get external_launch=true (they can be served manually and
    the harness will connect; harness-side launch would risk the worker memcg).
  - aliases: filename stem; a parent-dir prefix disambiguates collisions
    (bench-gguf/hermes3-3b vs hermes3-3b-q4_k_m etc.).
  - curated entries already in config/models.json always win (group "curated").

Output: config/models.json (rewritten; previous version kept as
config/models.pre-zoo-sync.json) + a summary table on stdout.
"""
import json, os, sys, shutil
from pathlib import Path

HOME = Path.home()
ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = HOME / "models"
REBENCH = HOME / "projects" / "jetson-zoo-rebench-202611" / "data" / "manifest.json"
CFG_PATH = ROOT / "config" / "models.json"
BACKUP = ROOT / "config" / "models.pre-zoo-sync.json"
HEAVY_BYTES = 3_500_000_000  # 3.5 GB — memcg risk for harness-side launch

SKIP_DIRS = {"eagle3-drafts", "piper-voices", "neutts-air", "GroundingPI",
             "embeddinggemma-2", "drafts", "mmproj", "__pycache__"}
BASE_MODELS = ("gemma3-1b", "stablelm-zephyr",)  # served raw by rebench convention

curated = json.loads(CFG_PATH.read_text())
if not BACKUP.exists():
    shutil.copy(CFG_PATH, BACKUP)
rebench = {}
if REBENCH.exists():
    for e in json.loads(REBENCH.read_text()):
        rebench[os.path.basename(e["file"]).lower()] = e
curated_paths = {m["path"].replace("~", str(HOME)).lower() for m in curated["models"] if m.get("group") != "zoo"}
existing_paths = {m["path"].replace("~", str(HOME)).lower() for m in curated["models"]}  # idempotency: protect EVERY current entry's path

ggufs = []
for root, dirs, files in os.walk(MODELS_DIR):
    rel = Path(root).relative_to(MODELS_DIR)
    if any(part in SKIP_DIRS for part in rel.parts):
        dirs[:] = []
        continue
    for f in files:
        if not f.lower().endswith(".gguf"):
            continue
        if "mmproj" in f.lower():
            continue
        ggufs.append((rel, f))

# preference order for dedupe of identical basenames across dirs
PREF = {Path(".").as_posix(): 0, "zoo-v2": 1, "new-zoo": 1, "bench-gguf": 2}
def pref_key(rel_dir):
    s = rel_dir.as_posix()
    return next((v for k, v in PREF.items() if s == k), 3)

ggufs.sort(key=lambda t: (pref_key(t[0]), t[1].lower()))
entries = {m["alias"]: m for m in curated["models"]}
added, skipped_dupes, external_ct = [], [], 0
next_port = 8116

for rel_dir, fname in ggufs:
    full = MODELS_DIR / rel_dir / fname
    if str(full).lower() in existing_paths:
        skipped_dupes.append("(path registered) " + fname)
        continue
    stem = fname[:-5] if fname.lower().endswith(".gguf") else fname
    key = fname.lower()
    rb = rebench.get(key)
    if rb is None:  # loose match: manifest stem contained in file stem
        for k, v in rebench.items():
            if Path(k).stem and Path(k).stem.lower() in stem.lower() and stem.lower() in k or stem.lower() == Path(k).stem.lower():
                rb = v
                break

    alias = stem
    if rel_dir.as_posix() not in (".",):
        alias = f"{rel_dir.as_posix().split('/')[0]}--{stem}" if any(
            m["alias"] == stem for m in entries.values()) else stem
        # ensure uniqueness even after prefixing
        base_alias, n = alias, 2
        while alias in entries:
            alias = f"{base_alias}-{n}"
            n += 1
    if alias in entries:
        skipped_dupes.append(fname)
        continue

    size = full.stat().st_size
    heavy = size > HEAVY_BYTES
    external_ct += heavy
    ctx = min(int(rb.get("ctx", 4096)) if rb else 4096, 16384)
    if ctx < 3072:
        ctx = max(ctx, 3072)  # room for prompt + the 2048-token answer floor
    kv = rb.get("kv", "f16") if rb else "f16"
    # raw only for known base models; everything else goes chat — if a zoo
    # model turns out to lack a chat template, llm_client falls back to raw
    # (/completion) automatically, so mis-classification costs one extra probe.
    # STANDING RULES (Walker, 2026-12-03): thinking OFF on every entry,
    # max_tokens 14000 MINIMUM ("a truncated test isn't useful") ->
    # ctx 15360 to hold prompt + 14K, capped by the rebench-validated max.
    # KNOWN KV-geometry stragglers (head_dim % 32 != 0) can't take big KV:
    # they get ctx-limited entries and kv_limited=true (harness warns).
    mode = "raw" if stem.lower() in BASE_MODELS else "chat"
    kv_hungry = any(s in stem.lower() for s in ("stablelm", "orca-mini"))
    if kv_hungry:
        ctx, kv = 4096, "f16"
    else:
        ctx = max(ctx, 15360)
    # raw-completion models can't be told to stop; their answers are ~6 tokens
    # (one UCI move), so 512 is the truncation valve required by their format —
    # documented exception to the 14K floor, which would be meaningless here.
    max_tokens = 512 if mode == "raw" else (min(14000, ctx - 512) if kv_hungry else 14000)
    entry = {
        "alias": alias,
        "path": "~" + str(full)[len(str(HOME)):],
        "size_hint": f"{size / 1e9:.2f} GB",
        "port": next_port, "ctx": ctx, "kv": kv, "batch": 256,
        "mode": mode, "temp": 0.0,
        "max_tokens": max_tokens,
        "group": "zoo",
        "heavy": heavy,
        "comment": "zoo sync (rebench settings)" if rb else "zoo sync (defaults)",
    }
    if kv_hungry:
        entry["kv_limited"] = True
    if heavy:
        entry["external_launch"] = True
    if mode == "chat":
        entry["chat_template_kwargs"] = {"enable_thinking": False}
    entries[alias] = entry
    next_port += 1
    added.append((alias, entry["size_hint"], mode, ctx, "RB" if rb else "--", "H" if heavy else "."))

for i, m in enumerate(curated["models"]):
    m.setdefault("port", 8111 + i if m.get("port") is None else m["port"])
    # normalization: thinking off; 14K min budget when native ctx allows it
    if m.get("mode") == "chat":
        tkw = m.setdefault("chat_template_kwargs", {})
        tkw["enable_thinking"] = False
    if m.get("mode") == "raw":
        # raw completion models: bounded valve + modest ctx; documented
        # exception to the 14K floor (no EOS discipline to trust for 14K)
        m["ctx"] = 3072
        m["max_tokens"] = 512
    elif m.get("kv_limited"):
        m["ctx"] = min(m.get("ctx", 4096), 4096)
        m["max_tokens"] = m["ctx"] - 512
    else:
        m["ctx"] = max(m.get("ctx", 0), 15360)
        m["max_tokens"] = 14000
out = dict(curated)
out["models"] = list(entries.values())
CFG_PATH.write_text(json.dumps(out, indent=2))

print(f"curated kept: {len(curated['models'])}  |  zoo added: {len(added)}  |  dupes skipped: {len(skipped_dupes)}  |  heavy(>3.5GB): {external_ct}")
print(f"{'alias':52s} {'size':9s} mode  ctx   src")
for alias, size, mode, ctx, src, heavy in sorted(added):
    print(f"{alias:52s} {size:9s} {mode:5s} {ctx:<5d} {src}{' ' + heavy if heavy == 'H' else ''}")
print(f"\nwrote {CFG_PATH} (backup at {BACKUP.name})")
