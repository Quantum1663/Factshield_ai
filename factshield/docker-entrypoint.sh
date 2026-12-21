#!/bin/sh
set -e

# The FAISS index is not committed. Build a starter index from the bundled
# dataset on first start (size set by FACTSHIELD_INDEX_LIMIT, default 500).
if [ ! -f data/fact_index.faiss ]; then
  echo "No FAISS index found, building one from data/clean_dataset.json..."
  python -c "import os; from rebuild_db import rebuild_database; rebuild_database(limit=int(os.getenv('FACTSHIELD_INDEX_LIMIT', '500')))"
fi

exec "$@"
