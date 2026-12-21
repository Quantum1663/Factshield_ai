"""Task storage (verification jobs and their results), backed by utils.database."""
import json
import logging
import re
import sqlite3

from sqlalchemy import select

from utils.database import DATA_DIR, SessionLocal, Task, create_tables

logger = logging.getLogger(__name__)

LEGACY_SQLITE_PATH = DATA_DIR / "tasks.db"


def init_task_db():
    create_tables()
    _import_legacy_sqlite_tasks()


def _import_legacy_sqlite_tasks():
    """One-time import of the old data/tasks.db so existing history is kept."""
    if not LEGACY_SQLITE_PATH.exists():
        return
    try:
        with sqlite3.connect(LEGACY_SQLITE_PATH) as conn:
            rows = conn.execute("SELECT task_id, status, result_json, error FROM tasks").fetchall()
    except sqlite3.Error:
        logger.exception("Could not read legacy tasks.db; skipping import.")
        return

    imported = 0
    with SessionLocal() as session:
        for task_id, status, result_json, error in rows:
            if session.get(Task, task_id) is not None:
                continue
            session.add(Task(
                task_id=task_id,
                status=status,
                result=json.loads(result_json) if result_json else None,
                error=error,
            ))
            imported += 1
        session.commit()
    LEGACY_SQLITE_PATH.rename(LEGACY_SQLITE_PATH.with_suffix(".db.imported"))
    logger.info(f"Imported {imported} tasks from legacy {LEGACY_SQLITE_PATH.name}.")


def save_task(task_id: str, status: str, result=None, error: str | None = None, user_id: int | None = None):
    with SessionLocal() as session:
        task = session.get(Task, task_id)
        if task is None:
            task = Task(task_id=task_id, user_id=user_id)
            session.add(task)
        elif user_id is not None:
            task.user_id = user_id
        task.status = status
        task.result = result
        task.error = error
        session.commit()


def load_task(task_id: str):
    with SessionLocal() as session:
        task = session.get(Task, task_id)
        if task is None:
            return None
        payload = {"status": task.status}
        if task.result is not None:
            payload["result"] = task.result
        if task.error:
            payload["error"] = task.error
        return payload


def task_owner(task_id: str) -> int | None:
    with SessionLocal() as session:
        task = session.get(Task, task_id)
        return task.user_id if task else None


def task_updated_at(task_id: str) -> str | None:
    with SessionLocal() as session:
        task = session.get(Task, task_id)
        return task.updated_at.isoformat() if task and task.updated_at else None


def clean_text_value(value):
    if isinstance(value, str):
        repaired = value
        try:
            repaired = value.encode("cp1252", errors="strict").decode("utf-8", errors="strict")
        except (UnicodeEncodeError, UnicodeDecodeError):
            repaired = value
        replacements = {
            "\u2011": "-",
            "\u2010": "-",
            "\u2013": "-",
            "\u2014": "-",
            "\u2018": "'",
            "\u2019": "'",
            "\u201c": '"',
            "\u201d": '"',
            "\u00a0": " ",
        }
        for old, new in replacements.items():
            repaired = repaired.replace(old, new)
        repaired = re.sub(r"\s+", " ", repaired).strip()
        return repaired
    if isinstance(value, list):
        return [clean_text_value(item) for item in value]
    if isinstance(value, dict):
        return {key: clean_text_value(item) for key, item in value.items()}
    return value


def normalize_task_payloads():
    updated_rows = 0
    with SessionLocal() as session:
        for task in session.scalars(select(Task)):
            changed = False
            if task.result is not None:
                cleaned = clean_text_value(task.result)
                if cleaned != task.result:
                    task.result = cleaned
                    changed = True
            if task.error:
                cleaned_error = clean_text_value(task.error)
                if cleaned_error != task.error:
                    task.error = cleaned_error
                    changed = True
            updated_rows += int(changed)
        session.commit()
    return {"updated_rows": updated_rows}


_ANONYMOUS = object()


def list_tasks(limit: int = 20, statuses: list[str] | None = None, user_id=_ANONYMOUS):
    """
    Newest first. user_id=None lists checks made without an account; an int
    lists that user's checks; leaving it out lists everything.
    """
    query = select(Task)
    if statuses:
        query = query.where(Task.status.in_(statuses))
    if user_id is not _ANONYMOUS:
        query = query.where(Task.user_id.is_(None) if user_id is None else Task.user_id == user_id)
    query = query.order_by(Task.updated_at.desc()).limit(limit)

    with SessionLocal() as session:
        return [
            {
                "task_id": task.task_id,
                "status": task.status,
                "result": task.result,
                "error": task.error,
                "updated_at": task.updated_at.isoformat() if task.updated_at else None,
                "user_id": task.user_id,
            }
            for task in session.scalars(query)
        ]
