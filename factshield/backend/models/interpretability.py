import logging
import torch
import numpy as np
from models import classifier as _clf
from models.classifier import CLASSES, VERACITY_INDICES, DEVICE

logger = logging.getLogger(__name__)

VERACITY_LABEL_TO_INDEX = {
    CLASSES[idx].replace("veracity_", ""): idx for idx in VERACITY_INDICES
}


def _resolve_target_class_index(logits, target_label=None):
    if target_label:
        normalized_label = str(target_label).strip().lower()
        mapped_index = VERACITY_LABEL_TO_INDEX.get(normalized_label)
        if mapped_index is not None:
            return mapped_index

    v_logits = logits[VERACITY_INDICES]
    return VERACITY_INDICES[torch.argmax(v_logits).item()]


def _clean_token(token):
    if token.startswith("##"):
        return token[2:]
    if token.startswith("\u2581") or token.startswith("\u0120"):
        return token[1:]
    return token


def _token_starts_new_word(token):
    return token.startswith("\u2581") or token.startswith("\u0120")


IG_STEPS = 32
IG_INTERNAL_BATCH_SIZE = 8


def _compute_token_scores(input_ids, attention_mask, token_type_ids, target_class_idx):
    """
    Signed per-token attributions with Captum Layer Integrated Gradients.

    Integrates gradients of the target logit along a straight path from a
    baseline (every content token replaced by <pad>, special tokens kept) to
    the real input, at the embedding layer, then sums over the embedding
    dimension to get one score per token.
    """
    from captum.attr import LayerIntegratedGradients

    model, tokenizer = _clf.model, _clf.tokenizer

    def forward_logit(ids, mask):
        return model(input_ids=ids, attention_mask=mask).logits[:, target_class_idx]

    special_ids = {token_id for token_id in [
        tokenizer.cls_token_id,
        tokenizer.sep_token_id,
        tokenizer.bos_token_id,
        tokenizer.eos_token_id,
    ] if token_id is not None}
    pad_id = tokenizer.pad_token_id if tokenizer.pad_token_id is not None else 0

    baseline_ids = input_ids.clone()
    for position in range(baseline_ids.shape[1]):
        if int(baseline_ids[0, position].item()) not in special_ids:
            baseline_ids[0, position] = pad_id

    lig = LayerIntegratedGradients(forward_logit, model.get_input_embeddings())
    attributions = lig.attribute(
        inputs=input_ids,
        baselines=baseline_ids,
        additional_forward_args=(attention_mask,),
        n_steps=IG_STEPS,
        internal_batch_size=IG_INTERNAL_BATCH_SIZE,
    )
    scores = attributions.sum(dim=-1)[0].detach().cpu().numpy()
    scores = np.nan_to_num(scores, nan=0.0, posinf=0.0, neginf=0.0)

    special_or_pad = special_ids | {pad_id}
    return [
        0.0 if int(input_ids[0, i].item()) in special_or_pad else float(score)
        for i, score in enumerate(scores)
    ]


def explain_prediction(text, target_label=None):
    """
    Explainability for the XLM-RoBERTa classifier.
    Uses Captum Layer Integrated Gradients for signed token attribution.
    Maps subword attributions back to whole words.
    """
    if not _clf.load_classifier():
        logger.info("Classifier unavailable; skipping token attribution.")
        return []
    model, tokenizer = _clf.model, _clf.tokenizer

    logger.info(f"Starting XAI Calculation for: {text[:50]}...")
    model.eval()

    inputs = tokenizer(text, return_tensors="pt", truncation=True, max_length=128)
    input_ids = inputs['input_ids'].to(DEVICE)
    attention_mask = inputs['attention_mask'].to(DEVICE)
    token_type_ids = inputs.get('token_type_ids')
    if token_type_ids is not None:
        token_type_ids = token_type_ids.to(DEVICE)

    with torch.no_grad():
        outputs = model(input_ids, attention_mask=attention_mask)
        logits = outputs.logits[0]
        target_class_idx = _resolve_target_class_index(logits, target_label=target_label)

    logger.info(f"Attributing for class index {target_class_idx} (Logits Mode)")

    attributions = _compute_token_scores(input_ids, attention_mask, token_type_ids, target_class_idx)

    tokens = tokenizer.convert_ids_to_tokens(input_ids[0])

    word_attributions = []
    current_word = None
    current_score = 0.0
    force_new_word = False

    for token, score in zip(tokens, attributions):
        clean_score = float(score)
        if np.isnan(clean_score) or np.isinf(clean_score):
            clean_score = 0.0

        if token in [tokenizer.cls_token, tokenizer.sep_token, tokenizer.pad_token, '<s>', '</s>', '<pad>']:
            continue

        if token in {"\u2581", "\u0120"}:
            if current_word is not None:
                final_word = current_word.strip()
                if final_word:
                    word_attributions.append({
                        "word": final_word,
                        "attribution_score": float(current_score)
                    })
            current_word = None
            current_score = 0.0
            force_new_word = True
            continue

        clean_token = _clean_token(token)
        if not clean_token:
            continue

        if force_new_word or _token_starts_new_word(token):
            if current_word is not None:
                final_word = current_word.strip()
                if final_word:
                    word_attributions.append({
                        "word": final_word,
                        "attribution_score": float(current_score)
                    })
            current_word = clean_token
            current_score = clean_score
            force_new_word = False
        else:
            if current_word is None:
                current_word = clean_token
                current_score = clean_score
            elif token.startswith("##"):
                current_word += clean_token
                current_score += clean_score
            else:
                current_word += clean_token
                current_score += clean_score

    if current_word is not None:
        final_word = current_word.strip()
        if final_word:
            word_attributions.append({
                "word": final_word,
                "attribution_score": float(current_score)
            })

    logger.info(f"XAI Complete. Results: {len(word_attributions)} words.")
    return word_attributions
