import os
import math
import logging
import threading
from pathlib import Path

import torch
from transformers import AutoTokenizer, AutoModelForSequenceClassification

logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parent.parent
MODEL_PATH = BASE_DIR / "factshield_model"
# Optional Hugging Face Hub repo id (e.g. "user/factshield-xlmr"), used when the
# local folder is missing. Set FACTSHIELD_MODEL_PATH to point at another folder.
MODEL_ID_ENV = "FACTSHIELD_MODEL_ID"
MODEL_PATH_ENV = "FACTSHIELD_MODEL_PATH"
DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")

# Populated lazily by load_classifier(); None means the classifier is unavailable
# and the pipeline runs in retrieval + LLM-only mode.
tokenizer = None
model = None
_load_attempted = False
_load_error = None
_model_source = None
_load_lock = threading.Lock()


def _resolve_model_source():
    custom_path = os.environ.get(MODEL_PATH_ENV)
    if custom_path and Path(custom_path).exists():
        return custom_path
    if MODEL_PATH.exists():
        return str(MODEL_PATH)
    return os.environ.get(MODEL_ID_ENV) or None


def load_classifier():
    """Load the fine-tuned classifier once. Returns True if it is available."""
    global tokenizer, model, _load_attempted, _load_error, _model_source
    if _load_attempted:
        return model is not None

    with _load_lock:
        if _load_attempted:
            return model is not None

        source = _resolve_model_source()
        if source is None:
            _load_error = (
                f"No classifier found at {MODEL_PATH} and {MODEL_ID_ENV} is not set."
            )
            logger.warning(f"{_load_error} Running in retrieval + LLM-only mode.")
        else:
            try:
                logger.info(f"Loading classifier from {source} on {DEVICE}")
                loaded_tokenizer = AutoTokenizer.from_pretrained(source)
                loaded_model = AutoModelForSequenceClassification.from_pretrained(source)
                loaded_model = loaded_model.to(DEVICE)
                if DEVICE.type == "cpu":
                    loaded_model = loaded_model.float()
                    if hasattr(loaded_model, "config"):
                        loaded_model.config.torch_dtype = torch.float32
                loaded_model.eval()
                tokenizer, model, _model_source = loaded_tokenizer, loaded_model, source
            except Exception as e:
                _load_error = f"Could not load classifier from {source}: {e}"
                logger.error(f"{_load_error} Running in retrieval + LLM-only mode.")

        _load_attempted = True
        return model is not None


def classifier_status():
    available = load_classifier()
    return {
        "available": available,
        "source": _model_source,
        "error": _load_error,
        "device": str(DEVICE),
    }


CLASSES = [
    "real", "fake", "misleading", "veracity_unknown",
    "hate", "safe", "toxicity_unknown"
]

VERACITY_INDICES = [0, 1, 2, 3]
TOXICITY_INDICES = [4, 5, 6]


def _unavailable_result():
    return {
        "veracity": {"label": "unknown", "confidence": 0.0},
        "toxicity": {"label": "unknown", "confidence": 0.0},
        "model_available": False,
    }


def classify(text):
    if not load_classifier():
        return _unavailable_result()

    inputs = tokenizer(text, return_tensors="pt", truncation=True, max_length=128)
    inputs = {key: value.to(DEVICE) for key, value in inputs.items()}

    with torch.no_grad():
        outputs = model(**inputs)
        logits = torch.nan_to_num(outputs.logits, nan=0.0, posinf=0.0, neginf=0.0)

    probs = torch.sigmoid(logits)[0]

    veracity_probs = probs[VERACITY_INDICES]
    v_best_idx = torch.argmax(veracity_probs).item()
    v_confidence = float(veracity_probs[v_best_idx].item())

    if math.isnan(v_confidence) or math.isinf(v_confidence):
        v_confidence = 0.0

    v_label = CLASSES[VERACITY_INDICES[v_best_idx]]

    toxicity_probs = probs[TOXICITY_INDICES]
    t_best_idx = torch.argmax(toxicity_probs).item()
    t_confidence = float(toxicity_probs[t_best_idx].item())

    if math.isnan(t_confidence) or math.isinf(t_confidence):
        t_confidence = 0.0

    t_label = CLASSES[TOXICITY_INDICES[t_best_idx]]

    if v_label == "veracity_unknown": v_label = "unknown"
    if t_label == "toxicity_unknown": t_label = "unknown"

    return {
        "veracity": {
            "label": v_label,
            "confidence": v_confidence
        },
        "toxicity": {
            "label": t_label,
            "confidence": t_confidence
        },
        "model_available": True,
    }


if __name__ == "__main__":
    test_text = "I hate these people so much, they are secretly putting microchips in our water!"
    print(classify(test_text))
