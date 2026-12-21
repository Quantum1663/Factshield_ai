"""
Fine-tune XLM-RoBERTa on the labeled multi-task dataset and report test metrics.

The model keeps the 7-output multi-label head the backend expects
(models/classifier.py): real, fake, misleading, veracity_unknown, hate, safe,
toxicity_unknown. Each training row only teaches the task it has a label for:
the loss is masked out for the veracity block on hate-speech rows and for the
toxicity block on fact-check rows.

Usage (GPU recommended, e.g. a free Colab T4):
    python training/build_labeled_dataset.py
    python training/train_multitask.py --push-to-hub your-username/factshield-xlmr

Outputs:
    factshield_model/                 model + tokenizer, loadable by the backend
    factshield_model/eval_results.json test-set metrics, overall and per source
"""
import argparse
import json
import math
import random
import time
from collections import defaultdict
from pathlib import Path

import numpy as np
import torch
from sklearn.metrics import accuracy_score, precision_recall_fscore_support
from torch.utils.data import DataLoader
from transformers import AutoModelForSequenceClassification, AutoTokenizer, get_linear_schedule_with_warmup

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data" / "labeled"
MODEL_DIR = BASE_DIR / "factshield_model"

CLASSES = [
    "real", "fake", "misleading", "veracity_unknown",
    "hate", "safe", "toxicity_unknown",
]
VERACITY = [0, 1, 2, 3]
TOXICITY = [4, 5, 6]


def read_jsonl(path):
    with open(path, "r", encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def encode_targets(record):
    labels = [0.0] * len(CLASSES)
    mask = [0.0] * len(CLASSES)
    if record["veracity_label"] in {"real", "fake"}:
        labels[CLASSES.index(record["veracity_label"])] = 1.0
        for i in VERACITY:
            mask[i] = 1.0
    if record["toxicity_label"] in {"hate", "safe"}:
        labels[CLASSES.index(record["toxicity_label"])] = 1.0
        for i in TOXICITY:
            mask[i] = 1.0
    return labels, mask


def make_collate(tokenizer, max_length):
    def collate(batch):
        encoded = tokenizer(
            [r["text"] for r in batch],
            truncation=True,
            max_length=max_length,
            padding=True,
            return_tensors="pt",
        )
        targets = [encode_targets(r) for r in batch]
        encoded["labels"] = torch.tensor([t[0] for t in targets])
        encoded["label_mask"] = torch.tensor([t[1] for t in targets])
        return encoded
    return collate


def masked_bce(logits, labels, mask):
    loss = torch.nn.functional.binary_cross_entropy_with_logits(logits, labels, reduction="none")
    return (loss * mask).sum() / mask.sum().clamp(min=1.0)


@torch.no_grad()
def predict(model, loader, device):
    model.eval()
    all_logits = []
    for batch in loader:
        inputs = {k: v.to(device) for k, v in batch.items() if k not in {"labels", "label_mask"}}
        with torch.autocast(device_type=device.type, enabled=device.type == "cuda"):
            logits = model(**inputs).logits
        all_logits.append(logits.float().cpu())
    return torch.cat(all_logits).numpy()


def binary_metrics(y_true, y_pred, positive):
    if not y_true:
        return None
    precision, recall, f1, _ = precision_recall_fscore_support(
        y_true, y_pred, pos_label=positive, average="binary", zero_division=0
    )
    return {
        "n": len(y_true),
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision": round(float(precision), 4),
        "recall": round(float(recall), 4),
        "f1": round(float(f1), 4),
        "macro_f1": round(float(precision_recall_fscore_support(
            y_true, y_pred, average="macro", zero_division=0)[2]), 4),
    }


def evaluate(records, logits):
    """Veracity: argmax of real vs fake. Toxicity: argmax of hate vs safe."""
    groups = defaultdict(lambda: {"v_true": [], "v_pred": [], "t_true": [], "t_pred": []})
    for record, row in zip(records, logits):
        for key in ("overall", f"source:{record['source']}", f"language:{record['language']}"):
            group = groups[key]
            if record["veracity_label"] in {"real", "fake"}:
                group["v_true"].append(record["veracity_label"])
                group["v_pred"].append("real" if row[0] >= row[1] else "fake")
            if record["toxicity_label"] in {"hate", "safe"}:
                group["t_true"].append(record["toxicity_label"])
                group["t_pred"].append("hate" if row[4] >= row[5] else "safe")

    results = {}
    for key, group in sorted(groups.items()):
        results[key] = {
            "veracity (fake = positive)": binary_metrics(group["v_true"], group["v_pred"], "fake"),
            "toxicity (hate = positive)": binary_metrics(group["t_true"], group["t_pred"], "hate"),
        }
    return results


def print_markdown(results):
    print("\n| Slice | Task | N | Accuracy | Precision | Recall | F1 | Macro F1 |")
    print("| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |")
    for key, tasks in results.items():
        for task, m in tasks.items():
            if m:
                print(f"| {key} | {task} | {m['n']} | {m['accuracy']:.4f} | {m['precision']:.4f} "
                      f"| {m['recall']:.4f} | {m['f1']:.4f} | {m['macro_f1']:.4f} |")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-model", default="xlm-roberta-base")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--output-dir", type=Path, default=MODEL_DIR)
    parser.add_argument("--epochs", type=int, default=2)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--lr", type=float, default=2e-5)
    parser.add_argument("--max-length", type=int, default=128)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--limit", type=int, default=None, help="Use only N training rows (smoke test).")
    parser.add_argument("--push-to-hub", default=None, help="Hugging Face repo id to upload the model to.")
    args = parser.parse_args()

    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"Device: {device}" + (f" ({torch.cuda.get_device_name(0)})" if device.type == "cuda" else ""))

    train = read_jsonl(args.data_dir / "train.jsonl")
    validation = read_jsonl(args.data_dir / "validation.jsonl")
    test = read_jsonl(args.data_dir / "test.jsonl")
    if args.limit:
        train, validation, test = train[:args.limit], validation[:args.limit // 4], test[:args.limit // 4]
    print(f"Train {len(train)}, validation {len(validation)}, test {len(test)}")

    tokenizer = AutoTokenizer.from_pretrained(args.base_model)
    model = AutoModelForSequenceClassification.from_pretrained(
        args.base_model,
        num_labels=len(CLASSES),
        problem_type="multi_label_classification",
        id2label=dict(enumerate(CLASSES)),
        label2id={c: i for i, c in enumerate(CLASSES)},
        ignore_mismatched_sizes=True,
    ).to(device)

    collate = make_collate(tokenizer, args.max_length)
    train_loader = DataLoader(train, batch_size=args.batch_size, shuffle=True, collate_fn=collate)
    val_loader = DataLoader(validation, batch_size=args.batch_size * 2, collate_fn=collate)
    test_loader = DataLoader(test, batch_size=args.batch_size * 2, collate_fn=collate)

    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.01)
    total_steps = len(train_loader) * args.epochs
    scheduler = get_linear_schedule_with_warmup(optimizer, int(0.06 * total_steps), total_steps)
    use_amp = device.type == "cuda"
    scaler = torch.amp.GradScaler("cuda", enabled=use_amp)

    best_f1, best_state = -1.0, None
    for epoch in range(1, args.epochs + 1):
        model.train()
        started = time.time()
        for step, batch in enumerate(train_loader, start=1):
            batch = {k: v.to(device) for k, v in batch.items()}
            labels, mask = batch.pop("labels"), batch.pop("label_mask")
            with torch.autocast(device_type=device.type, enabled=use_amp):
                logits = model(**batch).logits
            loss = masked_bce(logits.float(), labels, mask)
            if not math.isfinite(loss.item()):
                raise RuntimeError(f"Loss became non-finite at epoch {epoch}, step {step}")
            optimizer.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            scaler.step(optimizer)
            scaler.update()
            scheduler.step()
            if step % 100 == 0 or step == len(train_loader):
                print(f"epoch {epoch} step {step}/{len(train_loader)} loss {loss.item():.4f} "
                      f"({time.time() - started:.0f}s)")

        val_results = evaluate(validation, predict(model, val_loader, device))["overall"]
        val_f1 = (val_results["veracity (fake = positive)"] or {}).get("macro_f1", 0.0)
        print(f"epoch {epoch} validation: {json.dumps(val_results)}")
        if val_f1 > best_f1:
            best_f1 = val_f1
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}

    model.load_state_dict(best_state)
    results = evaluate(test, predict(model, test_loader, device))
    print_markdown(results)

    args.output_dir.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(args.output_dir)
    tokenizer.save_pretrained(args.output_dir)
    summary = {
        "base_model": args.base_model,
        "epochs": args.epochs,
        "batch_size": args.batch_size,
        "learning_rate": args.lr,
        "max_length": args.max_length,
        "train_size": len(train),
        "validation_size": len(validation),
        "test_size": len(test),
        "best_validation_veracity_macro_f1": best_f1,
        "test": results,
    }
    with open(args.output_dir / "eval_results.json", "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    print(f"Saved model and eval_results.json to {args.output_dir}")

    if args.push_to_hub:
        model.push_to_hub(args.push_to_hub)
        tokenizer.push_to_hub(args.push_to_hub)
        from huggingface_hub import upload_file
        upload_file(
            path_or_fileobj=str(args.output_dir / "eval_results.json"),
            path_in_repo="eval_results.json",
            repo_id=args.push_to_hub,
        )
        print(f"Uploaded to https://huggingface.co/{args.push_to_hub}")


if __name__ == "__main__":
    main()
