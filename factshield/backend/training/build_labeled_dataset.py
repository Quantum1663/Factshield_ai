"""
Build the labeled multi-task dataset used to fine-tune the FactShield classifier.

The original training data (data/clean_dataset.json) only carries hate/safe labels:
every row's veracity label is "unknown", so it cannot teach the model to separate
real from fake claims. This script combines it with public fact-checking datasets
that do carry real/fake labels:

  Source              Language  Hugging Face location
  LIAR                English   ComplexDataLab/Misinfo_Datasets  (liar/)
  FEVER (sampled)     English   ComplexDataLab/Misinfo_Datasets  (fever/)
  IFND (sampled)      English   ComplexDataLab/Misinfo_Datasets  (IFND/)  Indian news
  Hindi fake news     Hindi     QCRI/LlamaLens-Hindi             (fake-news/)
  Hate speech         English   data/clean_dataset.json (bundled)

Output: data/labeled/{train,validation,test}.jsonl with one record per line:
  {"text", "veracity_label": real|fake|unknown, "toxicity_label": hate|safe|unknown,
   "language", "source"}

"unknown" means "this source has no label for that task"; the trainer masks the
loss for that task instead of teaching the model a fake "unknown" class.

Needs network access to huggingface.co (run it in Colab or on your machine):
    python training/build_labeled_dataset.py
"""
import argparse
import json
import random
from collections import Counter
from pathlib import Path

import pandas as pd
from huggingface_hub import hf_hub_download, list_repo_files

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
HATE_FILE = DATA_DIR / "clean_dataset.json"
OUTPUT_DIR = DATA_DIR / "labeled"

MISINFO_REPO = "ComplexDataLab/Misinfo_Datasets"
HINDI_REPO = "QCRI/LlamaLens-Hindi"
SPLITS = ("train", "validation", "test")

# Per-source caps keep the mix balanced and training under ~1 hour on a free T4.
DEFAULT_CAPS = {
    "liar": None,
    "fever": 20000,
    "ifnd": 20000,
    "hindi_fake_news": None,
    "hate_speech": None,
}


def normalize_split(value):
    value = str(value or "").strip().lower()
    if value in {"dev", "val", "valid", "validation"}:
        return "validation"
    if value in {"train", "test"}:
        return value
    return None


def assign_random_split(rng):
    roll = rng.random()
    if roll < 0.8:
        return "train"
    if roll < 0.9:
        return "validation"
    return "test"


def load_misinfo_subset(folder, source_name, rng):
    """Load one subset of ComplexDataLab/Misinfo_Datasets as true/false claims."""
    files = [
        f for f in list_repo_files(MISINFO_REPO, repo_type="dataset")
        if f.startswith(f"{folder}/") and f.endswith(".parquet")
    ]
    if not files:
        raise FileNotFoundError(f"No parquet files under {MISINFO_REPO}/{folder}/")

    records = []
    for filename in files:
        path = hf_hub_download(MISINFO_REPO, filename, repo_type="dataset")
        frame = pd.read_parquet(path)
        keep = [c for c in ("claim", "veracity", "split") if c in frame.columns]
        file_split = next((s for s in ("train", "validation", "test") if s in filename.lower()), None)
        for row in frame[keep].to_dict("records"):
            text = str(row.get("claim") or "").strip()
            veracity = str(row.get("veracity") or "").strip().lower()
            if not text or text == "na" or veracity not in {"true", "false"}:
                continue
            split = normalize_split(row.get("split")) or file_split or assign_random_split(rng)
            records.append({
                "text": text,
                "veracity_label": "real" if veracity == "true" else "fake",
                "toxicity_label": "unknown",
                "language": "en",
                "source": source_name,
                "split": split,
            })
    return records


def map_hindi_label(value):
    value = str(value or "").strip().lower()
    if value.startswith("not") or value in {"real", "true", "legit"}:
        return "real"
    if "fake" in value or "false" in value:
        return "fake"
    return None


def read_json_records(path):
    try:
        return pd.read_json(path, lines=True)
    except ValueError:
        return pd.read_json(path)


def load_hindi_fake_news(rng):
    records = []
    unmapped = Counter()
    for split_file, split in (("train", "train"), ("dev", "validation"), ("test", "test")):
        path = hf_hub_download(HINDI_REPO, f"fake-news/{split_file}.json", repo_type="dataset")
        frame = read_json_records(path)
        for row in frame.to_dict("records"):
            text = str(row.get("input") or "").strip()
            label = map_hindi_label(row.get("output"))
            if label is None:
                unmapped[str(row.get("output"))] += 1
                continue
            if text:
                records.append({
                    "text": text,
                    "veracity_label": label,
                    "toxicity_label": "unknown",
                    "language": "hi",
                    "source": "hindi_fake_news",
                    "split": split,
                })
    if unmapped:
        print(f"  Hindi fake news: skipped unmapped labels {dict(unmapped.most_common(5))}")
    return records


def load_hate_speech(rng):
    with open(HATE_FILE, "r", encoding="utf-8") as f:
        raw = json.load(f)
    records = []
    for item in raw:
        text = str(item.get("text") or item.get("claim") or "").strip()
        toxicity = str(item.get("toxicity_label") or "").strip().lower()
        if not text or toxicity not in {"hate", "safe"}:
            continue
        records.append({
            "text": text,
            "veracity_label": "unknown",
            "toxicity_label": toxicity,
            "language": item.get("language") or "en",
            "source": "hate_speech",
            "split": assign_random_split(rng),
        })
    return records


def cap_records(records, cap, rng):
    if cap is None or len(records) <= cap:
        return records
    by_split = {s: [r for r in records if r["split"] == s] for s in SPLITS}
    kept = []
    for split, items in by_split.items():
        share = max(1, round(cap * len(items) / len(records)))
        rng.shuffle(items)
        kept.extend(items[:share])
    return kept


def deduplicate(records):
    """Drop duplicate texts, and never let a test/validation text appear in train."""
    priority = {"test": 0, "validation": 1, "train": 2}
    seen = {}
    for record in sorted(records, key=lambda r: priority[r["split"]]):
        key = " ".join(record["text"].lower().split())
        if key not in seen:
            seen[key] = record
    return list(seen.values())


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--output-dir", type=Path, default=OUTPUT_DIR)
    args = parser.parse_args()

    rng = random.Random(args.seed)
    loaders = {
        "liar": lambda: load_misinfo_subset("liar", "liar", rng),
        "fever": lambda: load_misinfo_subset("fever", "fever", rng),
        "ifnd": lambda: load_misinfo_subset("IFND", "ifnd", rng),
        "hindi_fake_news": lambda: load_hindi_fake_news(rng),
        "hate_speech": lambda: load_hate_speech(rng),
    }

    all_records = []
    for name, loader in loaders.items():
        print(f"Loading {name}...")
        records = cap_records(loader(), DEFAULT_CAPS[name], rng)
        print(f"  {len(records)} records, labels: {dict(Counter(r['veracity_label'] + '/' + r['toxicity_label'] for r in records))}")
        all_records.extend(records)

    all_records = deduplicate(all_records)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for split in SPLITS:
        items = [r for r in all_records if r["split"] == split]
        rng.shuffle(items)
        out_path = args.output_dir / f"{split}.jsonl"
        with open(out_path, "w", encoding="utf-8") as f:
            for record in items:
                record = {k: v for k, v in record.items() if k != "split"}
                f.write(json.dumps(record, ensure_ascii=False) + "\n")
        print(f"Wrote {len(items)} records to {out_path} ({dict(Counter(r['source'] for r in items))})")


if __name__ == "__main__":
    main()
