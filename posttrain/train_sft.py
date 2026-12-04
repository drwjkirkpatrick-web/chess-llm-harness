#!/usr/bin/env python3.10
"""train_sft.py — QLoRA/bf16 LoRA SFT on the chess dataset with prompt-masked loss.

The prompt/completion split comes straight from build_dataset.py's JSONL, so the
trained layout is token-identical to what the harness serves at eval time
(board render + Best move: cue, optional legal-move menu).

Quick start:
  python3.10 posttrain/train_sft.py --base NousResearch/Hermes-3-Llama-3.2-3B \
      --data posttrain/data --out posttrain/out/hermes3-chess --save-merged

Fits 8 GB: 4-bit NF4 when bitsandbytes is importable, else bf16 + LoRA
(small models) with gradient checkpointing.
"""
import argparse, json, random, sys, os
from pathlib import Path

# Clean-env re-exec: the Hermes shell's PYTHONPATH points at a Python-3.14 venv whose
# numpy C-extensions are unusable under 3.10 (see posttrain/README "PYTHONPATH poison").
if os.environ.get("PYTHONPATH"):
    _clean = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
    os.execve(sys.executable, [sys.executable] + sys.argv, _clean)

import torch
from torch.utils.data import Dataset
from transformers import (AutoModelForCausalLM, AutoTokenizer, Trainer,
                          TrainingArguments, set_seed)
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training

try:
    import bitsandbytes  # noqa: F401
    HAS_BNB = True
except Exception:
    HAS_BNB = False


class PromptCompletion(Dataset):
    def __init__(self, path, tokenizer, max_len):
        self.recs = []
        with open(path) as f:
            for line in f:
                r = json.loads(line)
                if r.get("prompt") and r.get("completion"):
                    self.recs.append(r)
        self.tok, self.max_len = tokenizer, max_len

    def __len__(self):
        return len(self.recs)

    def __getitem__(self, i):
        r = self.recs[i]
        p_ids = self.tok(r["prompt"], add_special_tokens=False)["input_ids"]
        c_ids = self.tok(r["completion"], add_special_tokens=False)["input_ids"]
        c_ids = c_ids + [self.tok.eos_token_id]
        full = (p_ids + c_ids)[: self.max_len]
        labels = ([-100] * min(len(p_ids), self.max_len) + c_ids)[: self.max_len]
        pad = self.max_len - len(full)
        return {
            "input_ids": full + [self.tok.pad_token_id or 0] * pad,
            "attention_mask": [1] * len(full) + [0] * pad,
            "labels": labels + [-100] * pad,
        }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True, help="HF model id (safetensors, NOT gguf)")
    ap.add_argument("--data", default="posttrain/data")
    ap.add_argument("--out", default="posttrain/out/model")
    ap.add_argument("--max-train", type=int, default=0, help="cap train pairs (0 = all); wall-clock throttle")
    ap.add_argument("--max-len", type=int, default=1024)
    ap.add_argument("--epochs", type=float, default=2.0)
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--bs", type=int, default=2)
    ap.add_argument("--ga", type=int, default=16)
    ap.add_argument("--lora-r", type=int, default=32)
    ap.add_argument("--smoke", action="store_true", help="tiny run to prove the pipeline")
    ap.add_argument("--no-4bit", action="store_true", help="force bf16-LoRA even if bitsandbytes is importable")
    ap.add_argument("--save-merged", action="store_true")
    args = ap.parse_args()
    set_seed(42)

    tok = AutoTokenizer.from_pretrained(args.base)
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token
    load_kwargs = dict(torch_dtype=torch.bfloat16, device_map="cuda:0", use_cache=False)
    if HAS_BNB and not args.no_4bit:
        load_kwargs.update(load_in_4bit=True, bnb_4bit_compute_dtype=torch.bfloat16,
                           bnb_4bit_quant_type="nf4", bnb_4bit_use_double_quant=True)
    model = AutoModelForCausalLM.from_pretrained(args.base, **load_kwargs)
    if HAS_BNB and not args.no_4bit:
        model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=True)
    model.gradient_checkpointing_enable()
    model.enable_input_require_grads()
    lora = LoraConfig(r=args.lora_r, lora_alpha=2 * args.lora_r, lora_dropout=0.05,
                      task_type="CAUSAL_LM",
                      target_modules=["q_proj", "k_proj", "v_proj", "o_proj",
                                      "gate_proj", "up_proj", "down_proj"])
    model = get_peft_model(model, lora)
    model.print_trainable_parameters()

    train = PromptCompletion(Path(args.data) / "train.jsonl", tok, args.max_len)
    val = PromptCompletion(Path(args.data) / "val.jsonl", tok, args.max_len)
    if args.smoke:
        train.recs = train.recs[: 8 * args.bs]
        val.recs = val.recs[:4]
        args.epochs = 1.0
    elif args.max_train:
        train.recs = train.recs[: args.max_train]
    print(f"train={len(train)} val={len(val)} | 4bit={HAS_BNB and not args.no_4bit}")

    out_dir = Path(args.out)
    targs = TrainingArguments(
        output_dir=str(out_dir), num_train_epochs=args.epochs,
        per_device_train_batch_size=args.bs, gradient_accumulation_steps=args.ga,
        per_device_eval_batch_size=args.bs, eval_strategy="no",
        save_strategy="no", logging_steps=10, learning_rate=args.lr,
        lr_scheduler_type="cosine", warmup_ratio=0.03, bf16=True, optim="paged_adamw_8bit" if (HAS_BNB and not args.no_4bit) else "adamw_torch",
        report_to=[], remove_unused_columns=False, seed=42,
    )
    trainer = Trainer(model=model, args=targs, train_dataset=train, eval_dataset=val)
    trainer.train()

    out_dir.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(out_dir / "adapter")
    tok.save_pretrained(out_dir / "adapter")
    if args.save_merged:
        merged = out_dir / "merged"
        model = model.merge_and_unload()
        model.save_pretrained(str(merged), safe_serialization=True)
        tok.save_pretrained(str(merged))
        print(f"merged model saved to {merged}")


if __name__ == "__main__":
    main()
