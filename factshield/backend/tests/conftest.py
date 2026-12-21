import os
import sys
import tempfile
from pathlib import Path

# Keep tests away from the real database. Set TEST_DATABASE_URL to run the
# suite against PostgreSQL instead of a throwaway SQLite file.
_TMP_DIR = tempfile.mkdtemp(prefix="factshield-tests-")
os.environ["DATABASE_URL"] = os.getenv("TEST_DATABASE_URL") or f"sqlite:///{_TMP_DIR}/test.db"
os.environ.setdefault("JWT_SECRET", "test-secret-not-for-production-use-only-0123456789")

# Ensure backend is importable
BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
