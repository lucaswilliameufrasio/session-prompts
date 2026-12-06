"""SQLite prompt store.

The store owns saved prompts, batches and launch history. It also keeps a
*cache* of task metadata read from sources (with the time it was read) so
`next` can rank work; that cache never overrides the source and the store
never writes to a tracker.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
import time
from dataclasses import dataclass
from pathlib import Path

from .config import find_git_root
from .sources import TaskInfo
from .taskref import TaskRef

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS tasks (
    key         TEXT PRIMARY KEY,
    source      TEXT NOT NULL,
    instance    TEXT NOT NULL,
    project     TEXT NOT NULL,
    task_id     TEXT NOT NULL,
    path        TEXT,
    title       TEXT,
    status      TEXT NOT NULL DEFAULT 'unknown',
    priority    INTEGER,
    depends_on  TEXT NOT NULL DEFAULT '[]',
    acceptance  TEXT NOT NULL DEFAULT '[]',
    brief       TEXT,
    url         TEXT,
    checkout    TEXT,
    origin      TEXT NOT NULL DEFAULT 'source',
    fetched_at  REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS batches (
    id          INTEGER PRIMARY KEY,
    created_at  REAL NOT NULL,
    note        TEXT,
    source_name TEXT
);

CREATE TABLE IF NOT EXISTS prompts (
    id          INTEGER PRIMARY KEY,
    task_key    TEXT NOT NULL,
    task_path   TEXT,
    title       TEXT,
    body        TEXT NOT NULL,
    body_sha256 TEXT NOT NULL,
    checkout    TEXT,
    priority    INTEGER,
    endpoint    TEXT,
    status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    batch_id    INTEGER REFERENCES batches(id),
    created_at  REAL NOT NULL,
    archived_at REAL,
    launched_at REAL,                    -- last confirmed interactive launch
    reply_language TEXT                  -- language tag for talking to the user; metadata, not hashed
);
CREATE INDEX IF NOT EXISTS prompts_task ON prompts(task_key, status);

CREATE TABLE IF NOT EXISTS launches (
    id              INTEGER PRIMARY KEY,
    mode            TEXT NOT NULL,       -- launch | start | generate | exec
    prompt_id       INTEGER REFERENCES prompts(id),
    task_keys       TEXT NOT NULL DEFAULT '[]',
    harness         TEXT NOT NULL,
    workspace_id    TEXT,
    workspace_label TEXT,
    tab_id          TEXT,
    pane_id         TEXT,
    checkout        TEXT,
    state           TEXT NOT NULL,       -- pending | tab_created | submitted | confirmed | uncertain | failed | exec
    detail          TEXT,
    prompt_text     TEXT,
    created_at      REAL NOT NULL,
    updated_at      REAL NOT NULL
);
"""


class StoreError(Exception):
    pass


def body_hash(body: str) -> str:
    normalized = "\n".join(line.rstrip() for line in body.replace("\r\n", "\n").strip().split("\n"))
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


@dataclass
class AddResult:
    action: str  # added | skipped
    prompt_id: int
    task_key: str
    conflicts: list[int]  # other active prompt ids for the same task with a different body
    note: str = ""


class Store:
    def __init__(self, path: Path):
        path = path.expanduser().resolve()
        ancestor = path.parent
        while not ancestor.exists():
            ancestor = ancestor.parent
        if find_git_root(ancestor) is not None:
            raise StoreError(
                f"refusing to keep the prompt database inside a Git work tree: {path}. "
                "Set SESSION_PROMPTS_DB or --db to a path outside Git."
            )
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.path = path
        self.conn = sqlite3.connect(str(path))
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")
        self.conn.executescript(SCHEMA)
        columns = {row[1] for row in self.conn.execute("PRAGMA table_info(prompts)")}
        if "reply_language" not in columns:  # databases created by v0.1.0
            self.conn.execute("ALTER TABLE prompts ADD COLUMN reply_language TEXT")
        self.conn.execute("INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', '1')")
        self.conn.commit()
        try:
            path.chmod(0o600)
        except OSError:
            pass

    @property
    def launch_dir(self) -> Path:
        directory = self.path.parent / "launches"
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        return directory

    # --- tasks cache -----------------------------------------------------------

    def upsert_task(self, info: TaskInfo, *, brief: str | None = None) -> None:
        ref = info.ref
        existing = self.get_task(ref.key)
        if brief is None and existing is not None:
            brief = existing["brief"]
        self.conn.execute(
            """
            INSERT INTO tasks(key, source, instance, project, task_id, path, title, status, priority,
                              depends_on, acceptance, brief, url, checkout, origin, fetched_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET
                path=excluded.path, title=excluded.title, status=excluded.status,
                priority=excluded.priority, depends_on=excluded.depends_on,
                acceptance=excluded.acceptance, brief=excluded.brief, url=excluded.url,
                checkout=COALESCE(excluded.checkout, tasks.checkout), origin=excluded.origin,
                fetched_at=excluded.fetched_at
            """,
            (
                ref.key, ref.source, ref.instance, ref.project, ref.task_id, ref.path, info.title,
                info.status, info.priority, json.dumps(info.depends_on), json.dumps(info.acceptance),
                brief, info.url, info.checkout, info.origin, time.time(),
            ),
        )
        self.conn.commit()

    def get_task(self, key: str) -> sqlite3.Row | None:
        return self.conn.execute("SELECT * FROM tasks WHERE key = ?", (key,)).fetchone()

    def all_tasks(self) -> list[sqlite3.Row]:
        return list(self.conn.execute("SELECT * FROM tasks ORDER BY key"))

    # --- prompts -------------------------------------------------------------

    def create_batch(self, note: str | None, source_name: str | None) -> int:
        cur = self.conn.execute(
            "INSERT INTO batches(created_at, note, source_name) VALUES (?, ?, ?)",
            (time.time(), note, source_name),
        )
        self.conn.commit()
        return int(cur.lastrowid)

    def get_batch(self, batch_id: int) -> sqlite3.Row | None:
        return self.conn.execute("SELECT * FROM batches WHERE id = ?", (batch_id,)).fetchone()

    def active_prompts_for(self, task_key: str) -> list[sqlite3.Row]:
        return list(
            self.conn.execute(
                "SELECT * FROM prompts WHERE task_key = ? AND status = 'active' ORDER BY id", (task_key,)
            )
        )

    def has_identical(self, task_key: str, body: str) -> bool:
        return self.conn.execute(
            "SELECT 1 FROM prompts WHERE task_key = ? AND body_sha256 = ?", (task_key, body_hash(body))
        ).fetchone() is not None

    def add_prompt(
        self,
        *,
        ref: TaskRef,
        body: str,
        title: str | None,
        checkout: str | None,
        priority: int | None,
        endpoint: str | None,
        batch_id: int | None,
        reply_language: str | None = None,
    ) -> AddResult:
        digest = body_hash(body)
        same = self.conn.execute(
            "SELECT id, status, reply_language FROM prompts WHERE task_key = ? AND body_sha256 = ? ORDER BY id LIMIT 1",
            (ref.key, digest),
        ).fetchone()
        if same is not None:
            note = "identical prompt already stored" + (" (archived)" if same["status"] == "archived" else "")
            if reply_language and reply_language != same["reply_language"]:
                self.set_reply_language(int(same["id"]), reply_language)
                note += f"; reply language set to {reply_language}"
            conflicts = [r["id"] for r in self.active_prompts_for(ref.key) if r["id"] != same["id"]]
            return AddResult("skipped", int(same["id"]), ref.key, conflicts if same["status"] == "active" else [], note)
        cur = self.conn.execute(
            """
            INSERT INTO prompts(task_key, task_path, title, body, body_sha256, checkout, priority, endpoint,
                                status, batch_id, created_at, reply_language)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
            """,
            (ref.key, ref.path, title, body.strip() + "\n", digest, checkout, priority, endpoint, batch_id, time.time(),
             reply_language),
        )
        self.conn.commit()
        new_id = int(cur.lastrowid)
        conflicts = [r["id"] for r in self.active_prompts_for(ref.key) if r["id"] != new_id]
        return AddResult("added", new_id, ref.key, conflicts)

    def get_prompt(self, prompt_id: int) -> sqlite3.Row:
        row = self.conn.execute("SELECT * FROM prompts WHERE id = ?", (prompt_id,)).fetchone()
        if row is None:
            raise StoreError(f"prompt {prompt_id} not found")
        return row

    def list_prompts(self, *, include_archived: bool = False, task_key: str | None = None) -> list[sqlite3.Row]:
        query = "SELECT * FROM prompts"
        clauses, params = [], []
        if not include_archived:
            clauses.append("status = 'active'")
        if task_key:
            clauses.append("task_key = ?")
            params.append(task_key)
        if clauses:
            query += " WHERE " + " AND ".join(clauses)
        query += " ORDER BY id"
        return list(self.conn.execute(query, params))

    def set_status(self, prompt_id: int, status: str) -> list[int]:
        row = self.get_prompt(prompt_id)
        archived_at = time.time() if status == "archived" else None
        self.conn.execute(
            "UPDATE prompts SET status = ?, archived_at = ? WHERE id = ?", (status, archived_at, prompt_id)
        )
        self.conn.commit()
        if status == "active":
            return [r["id"] for r in self.active_prompts_for(row["task_key"]) if r["id"] != prompt_id]
        return []

    def set_reply_language(self, prompt_id: int, tag: str | None) -> None:
        self.get_prompt(prompt_id)
        self.conn.execute("UPDATE prompts SET reply_language = ? WHERE id = ?", (tag, prompt_id))
        self.conn.commit()

    def mark_launched(self, prompt_id: int) -> None:
        self.conn.execute("UPDATE prompts SET launched_at = ? WHERE id = ?", (time.time(), prompt_id))
        self.conn.commit()

    def set_checkout(self, prompt_id: int, checkout: str) -> None:
        self.get_prompt(prompt_id)
        self.conn.execute("UPDATE prompts SET checkout = ? WHERE id = ?", (checkout, prompt_id))
        self.conn.commit()

    def conflicts(self) -> dict[str, list[int]]:
        rows = self.conn.execute(
            "SELECT task_key, group_concat(id) AS ids, count(*) AS n FROM prompts "
            "WHERE status = 'active' GROUP BY task_key HAVING n > 1"
        )
        return {r["task_key"]: [int(i) for i in r["ids"].split(",")] for r in rows}

    # --- launches --------------------------------------------------------------

    def create_launch(self, **fields) -> int:
        now = time.time()
        fields.setdefault("state", "pending")
        fields["task_keys"] = json.dumps(fields.get("task_keys", []))
        fields["created_at"] = now
        fields["updated_at"] = now
        columns = ", ".join(fields)
        marks = ", ".join("?" for _ in fields)
        cur = self.conn.execute(f"INSERT INTO launches({columns}) VALUES ({marks})", tuple(fields.values()))
        self.conn.commit()
        return int(cur.lastrowid)

    def update_launch(self, launch_id: int, **fields) -> None:
        fields["updated_at"] = time.time()
        assignments = ", ".join(f"{k} = ?" for k in fields)
        self.conn.execute(f"UPDATE launches SET {assignments} WHERE id = ?", (*fields.values(), launch_id))
        self.conn.commit()

    def launches(self, prompt_id: int | None = None, limit: int = 50) -> list[sqlite3.Row]:
        if prompt_id is None:
            return list(self.conn.execute("SELECT * FROM launches ORDER BY id DESC LIMIT ?", (limit,)))
        return list(
            self.conn.execute("SELECT * FROM launches WHERE prompt_id = ? ORDER BY id DESC LIMIT ?", (prompt_id, limit))
        )
