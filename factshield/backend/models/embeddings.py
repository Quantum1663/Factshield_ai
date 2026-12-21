import threading

EMBEDDING_MODEL_NAME = "sentence-transformers/paraphrase-multilingual-mpnet-base-v2"

_model = None
_lock = threading.Lock()


def get_embedding_model():
    """Load the sentence-transformer once, on first use, and share it."""
    global _model
    if _model is None:
        with _lock:
            if _model is None:
                from sentence_transformers import SentenceTransformer

                print("Loading Embedding Model...")
                _model = SentenceTransformer(EMBEDDING_MODEL_NAME)
    return _model


def generate_embedding(text):
    return get_embedding_model().encode(text)
