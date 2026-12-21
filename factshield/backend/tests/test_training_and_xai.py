"""Offline tests for the multi-task training helpers and Captum attributions."""
import pytest
import torch

from training.build_labeled_dataset import deduplicate, map_hindi_label
from training.train_multitask import CLASSES, encode_targets, evaluate, masked_bce


def test_map_hindi_label():
    assert map_hindi_label("Fake") == "fake"
    assert map_hindi_label("not fake") == "real"
    assert map_hindi_label("Real") == "real"
    assert map_hindi_label("something else") is None


def test_deduplicate_keeps_test_copy_over_train():
    records = [
        {"text": "Same  claim", "split": "train"},
        {"text": "same claim", "split": "test"},
        {"text": "other", "split": "train"},
    ]
    kept = deduplicate(records)
    assert len(kept) == 2
    assert {r["split"] for r in kept if r["text"].lower().startswith("same")} == {"test"}


def test_encode_targets_masks_the_unlabeled_task():
    labels, mask = encode_targets({"veracity_label": "fake", "toxicity_label": "unknown"})
    assert labels[CLASSES.index("fake")] == 1.0
    assert mask[:4] == [1.0] * 4 and mask[4:] == [0.0] * 3

    labels, mask = encode_targets({"veracity_label": "unknown", "toxicity_label": "hate"})
    assert labels[CLASSES.index("hate")] == 1.0
    assert mask[:4] == [0.0] * 4 and mask[4:] == [1.0] * 3


def test_masked_bce_ignores_masked_outputs():
    logits = torch.tensor([[5.0, -5.0, 0.0, 0.0, 100.0, -100.0, 0.0]])
    labels = torch.tensor([[1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]])
    mask = torch.tensor([[1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0]])
    # Huge wrong toxicity logits must not affect the loss when masked out.
    assert masked_bce(logits, labels, mask).item() < 1.0


def test_evaluate_reports_per_source_metrics():
    records = [
        {"veracity_label": "fake", "toxicity_label": "unknown", "source": "liar", "language": "en"},
        {"veracity_label": "real", "toxicity_label": "unknown", "source": "liar", "language": "en"},
        {"veracity_label": "unknown", "toxicity_label": "hate", "source": "hate_speech", "language": "en"},
    ]
    logits = [
        [0.0, 1.0, 0, 0, 0, 0, 0],   # fake
        [1.0, 0.0, 0, 0, 0, 0, 0],   # real
        [0, 0, 0, 0, 1.0, 0.0, 0],   # hate
    ]
    results = evaluate(records, logits)
    assert results["source:liar"]["veracity (fake = positive)"]["accuracy"] == 1.0
    assert results["overall"]["toxicity (hate = positive)"]["accuracy"] == 1.0


@pytest.fixture
def tiny_classifier(tmp_path, monkeypatch):
    """A tiny random XLM-R classifier built offline, swapped into models.classifier."""
    from transformers import BertTokenizerFast, XLMRobertaConfig, XLMRobertaForSequenceClassification
    from models import classifier as clf

    words = "the moon is made of cheese vaccines contain chips".split()
    vocab_file = tmp_path / "vocab.txt"
    vocab_file.write_text("\n".join(["[PAD]", "[UNK]", "[CLS]", "[SEP]", "[MASK]"] + words))
    tokenizer = BertTokenizerFast(vocab_file=str(vocab_file))
    config = XLMRobertaConfig(
        vocab_size=tokenizer.vocab_size, hidden_size=16, num_hidden_layers=1,
        num_attention_heads=2, intermediate_size=32, max_position_embeddings=140,
        pad_token_id=tokenizer.pad_token_id, num_labels=len(CLASSES),
    )
    model = XLMRobertaForSequenceClassification(config).eval()

    monkeypatch.setattr(clf, "tokenizer", tokenizer)
    monkeypatch.setattr(clf, "model", model)
    monkeypatch.setattr(clf, "_load_attempted", True)
    return clf


def test_captum_attributions_cover_each_word(tiny_classifier):
    from models.interpretability import explain_prediction

    result = explain_prediction("the moon is made of cheese", target_label="fake")
    assert result, "expected at least one attributed word"
    for item in result:
        assert set(item) == {"word", "attribution_score"}
        assert isinstance(item["attribution_score"], float)


def test_classify_uses_loaded_model(tiny_classifier):
    result = tiny_classifier.classify("vaccines contain chips")
    assert result["model_available"] is True
    assert result["veracity"]["label"] in {"real", "fake", "misleading", "unknown"}
    assert 0.0 <= result["veracity"]["confidence"] <= 1.0
