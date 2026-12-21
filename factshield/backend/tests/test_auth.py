"""Tests for accounts, sign-in tokens and per-user history."""
import json
import sqlite3
import uuid

import pytest
from fastapi.testclient import TestClient

from app import app
from utils import db_manager
from utils.auth import hash_password, verify_password
from utils.cache_manager import rate_limiter
from utils.db_manager import init_task_db, load_task, save_task, task_owner


@pytest.fixture
def client():
    init_task_db()
    rate_limiter._requests.clear()
    return TestClient(app)


def _register(client, email=None, password="correct horse"):
    email = email or f"user-{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/auth/register", json={"name": "Test User", "email": email, "password": password})
    assert r.status_code == 201, r.text
    return r.json(), email


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def _completed_result(claim):
    return {
        "claim": claim,
        "veracity": {"label": "fake", "confidence": 0.9},
        "toxicity": {"label": "safe", "confidence": 0.9},
        "llm_analysis": {"verdict": "FALSE", "summary": "No evidence."},
        "evidence": [],
    }


class TestPasswords:
    def test_hash_round_trip(self):
        stored = hash_password("s3cret-pass")
        assert stored.startswith("scrypt$")
        assert "s3cret-pass" not in stored
        assert verify_password("s3cret-pass", stored)
        assert not verify_password("wrong-pass", stored)

    def test_hashes_are_salted(self):
        assert hash_password("same-password") != hash_password("same-password")

    def test_malformed_hash_is_rejected(self):
        assert not verify_password("anything", "not-a-hash")


class TestAccounts:
    def test_register_returns_token_and_user(self, client):
        body, email = _register(client)
        assert body["token"]
        assert body["user"]["email"] == email
        assert "password_hash" not in body["user"]

    def test_email_is_normalised(self, client):
        email = f"MiXeD-{uuid.uuid4().hex[:6]}@Example.com"
        _register(client, email=email)
        r = client.post("/auth/login", json={"email": email.lower(), "password": "correct horse"})
        assert r.status_code == 200

    def test_duplicate_email_conflicts(self, client):
        _, email = _register(client)
        r = client.post("/auth/register", json={"name": "Again", "email": email, "password": "another pass"})
        assert r.status_code == 409

    def test_short_password_rejected(self, client):
        r = client.post("/auth/register", json={"name": "A", "email": "short@example.com", "password": "123"})
        assert r.status_code == 422

    def test_bad_email_rejected(self, client):
        r = client.post("/auth/register", json={"name": "A", "email": "not-an-email", "password": "long enough"})
        assert r.status_code == 400

    def test_login_and_me(self, client):
        _, email = _register(client)
        r = client.post("/auth/login", json={"email": email, "password": "correct horse"})
        assert r.status_code == 200
        me = client.get("/auth/me", headers=_auth(r.json()["token"]))
        assert me.status_code == 200
        assert me.json()["email"] == email
        assert me.json()["check_count"] == 0

    def test_wrong_password(self, client):
        _, email = _register(client)
        r = client.post("/auth/login", json={"email": email, "password": "wrong password"})
        assert r.status_code == 401

    def test_me_requires_token(self, client):
        assert client.get("/auth/me").status_code == 401

    def test_invalid_token_is_401(self, client):
        assert client.get("/auth/me", headers=_auth("garbage")).status_code == 401
        assert client.get("/reports", headers=_auth("garbage")).status_code == 401


class TestOwnership:
    def test_checks_are_private_to_their_owner(self, client):
        alice, _ = _register(client)
        bob, _ = _register(client)
        task_id = f"task-{uuid.uuid4().hex}"
        save_task(task_id, "completed", result=_completed_result("Alice's claim"), user_id=alice["user"]["id"])

        alice_reports = client.get("/reports?limit=100", headers=_auth(alice["token"])).json()
        bob_reports = client.get("/reports?limit=100", headers=_auth(bob["token"])).json()
        anon_reports = client.get("/reports?limit=100").json()
        assert task_id in [r["id"] for r in alice_reports]
        assert task_id not in [r["id"] for r in bob_reports]
        assert task_id not in [r["id"] for r in anon_reports]

        assert client.get(f"/reports/{task_id}", headers=_auth(alice["token"])).status_code == 200
        assert client.get(f"/reports/{task_id}", headers=_auth(bob["token"])).status_code == 404
        assert client.get(f"/reports/{task_id}").status_code == 404

        me = client.get("/auth/me", headers=_auth(alice["token"])).json()
        assert me["check_count"] == 1

    def test_anonymous_checks_are_public(self, client):
        alice, _ = _register(client)
        task_id = f"task-{uuid.uuid4().hex}"
        save_task(task_id, "completed", result=_completed_result("Anonymous claim"))
        detail = client.get(f"/reports/{task_id}", headers=_auth(alice["token"]))
        assert detail.status_code == 200
        assert detail.json()["updated_at"]
        assert task_id in [r["id"] for r in client.get("/reports?limit=100").json()]

    def test_status_update_keeps_owner(self):
        task_id = f"task-{uuid.uuid4().hex}"
        save_task(task_id, "processing", user_id=None)
        assert task_owner(task_id) is None
        from utils.database import SessionLocal, User
        with SessionLocal() as session:
            user = User(email=f"o-{uuid.uuid4().hex[:6]}@example.com", name="O", password_hash="x")
            session.add(user)
            session.commit()
            uid = user.id
        save_task(task_id, "processing", user_id=uid)
        save_task(task_id, "completed", result=_completed_result("x"))
        assert task_owner(task_id) == uid
        assert load_task(task_id)["status"] == "completed"


class TestLegacyImport:
    def test_imports_old_tasks_db_once(self, tmp_path, monkeypatch):
        legacy = tmp_path / "tasks.db"
        task_id = f"legacy-{uuid.uuid4().hex}"
        with sqlite3.connect(legacy) as conn:
            conn.execute("CREATE TABLE tasks (task_id TEXT PRIMARY KEY, status TEXT, result_json TEXT, error TEXT)")
            conn.execute("INSERT INTO tasks VALUES (?, ?, ?, ?)",
                         (task_id, "completed", json.dumps(_completed_result("old")), None))
        monkeypatch.setattr(db_manager, "LEGACY_SQLITE_PATH", legacy)
        init_task_db()
        assert load_task(task_id)["result"]["claim"] == "old"
        assert not legacy.exists()
        assert (tmp_path / "tasks.db.imported").exists()
