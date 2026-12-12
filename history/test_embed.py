#!/usr/bin/env python3
"""Behaviour test for history/embed.py against a hand-written minimal schema: the
embedding queue, the orphan guard and the `serve` helper (with a stand-in for
the model). The real schema belongs to the TypeScript indexer.

    python3 history/test_embed.py
"""
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
tmp = os.path.realpath(tempfile.mkdtemp(prefix="modelboard-embed-test-"))
os.environ["MODELBOARD_HISTORY_DIR"] = os.path.join(tmp, "history")
sys.path.insert(0, HERE)
import embed  # noqa: E402
import numpy as np  # noqa: E402

SCHEMA = """
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE files(id INTEGER PRIMARY KEY, session_id TEXT, agent_id TEXT, agent_desc TEXT,
  custom_title TEXT, ai_title TEXT, mtime REAL);
CREATE TABLE chunks(id INTEGER PRIMARY KEY, file_id INTEGER, seq INTEGER, open INTEGER DEFAULT 0,
  ts TEXT, text TEXT, hash TEXT);
CREATE TABLE embeddings(hash TEXT PRIMARY KEY, model TEXT NOT NULL, dim INTEGER NOT NULL, vec BLOB NOT NULL);
"""


def vec(text):
    v = np.zeros(embed.EMBED_DIM, dtype=np.float32)
    for w in re.findall(r"\w+", text.lower()):
        v[zlib.crc32(w.encode()) % embed.EMBED_DIM] += 1
    return v / (np.linalg.norm(v) or 1)


try:
    os.makedirs(embed.DATA_DIR)
    raw = sqlite3.connect(embed.DB_PATH)
    raw.executescript(SCHEMA)
    now = time.time()
    raw.execute("INSERT INTO files VALUES (1,'s1',NULL,NULL,'host:repo','The AI title',?)", (now,))
    raw.execute("INSERT INTO files VALUES (2,'s1','agent1','Explore things',NULL,NULL,?)", (now - 10000,))
    raw.execute("INSERT INTO files VALUES (3,'s2',NULL,NULL,NULL,NULL,?)", (now - 10000,))
    texts = [(1, 1, 0, 0, "2026-11-01T10:00:00Z", "quokka habitat notes"),
             (2, 1, 1, 1, "2026-11-01T10:05:00Z", "open chunk of a live session"),
             (3, 2, 0, 0, "2026-11-01T10:06:00Z", "subagent quokka report"),
             (4, 3, 0, 1, "2026-11-01T10:07:00Z", "walrus credential rotation")]
    for cid, fid, seq, op, ts, text in texts:
        raw.execute("INSERT INTO chunks VALUES (?,?,?,?,?,?,?)", (cid, fid, seq, op, ts, text, f"h{cid}"))
    raw.commit()
    raw.close()

    db = embed.connect()
    # Queue: the live session's open chunk waits until its file has been quiet an hour;
    # main sessions come before subagents.
    todo = [cid for cid, _ in embed.embed_todo(db, now)]
    assert todo == [4, 1, 3], todo
    later = [cid for cid, _ in embed.embed_todo(db, now + 2 * embed.OPEN_EMBED_AGE)]
    assert sorted(later) == [1, 2, 3, 4] and later.index(2) < later.index(3), later
    db.execute("INSERT INTO embeddings VALUES (?,?,?,?)", ("h1", embed.EMBED_MODEL, embed.EMBED_DIM, vec("x").tobytes()))
    assert [cid for cid, _ in embed.embed_todo(db, now)] == [4, 3]
    assert embed.embed_title(db.execute("SELECT * FROM files WHERE id=1").fetchone()) == "The AI title"
    assert embed.embed_title(db.execute("SELECT * FROM files WHERE id=2").fetchone()) == "Explore things"
    assert embed.embed_title(db.execute("SELECT * FROM files WHERE id=3").fetchone()) == "none"
    db.commit()

    # Orphan guard: vectors stay while a re-read is unfinished or an update runs.
    db.execute("INSERT INTO embeddings VALUES ('orphan', ?, ?, ?)", (embed.EMBED_MODEL, embed.EMBED_DIM, b"\0" * 4))
    db.execute("INSERT INTO meta VALUES ('reindex_in_progress', '2026-11-01T00:00:00+00:00')")
    db.commit()
    count = lambda h: db.execute("SELECT count(*) FROM embeddings WHERE hash=?", (h,)).fetchone()[0]
    embed.delete_orphans(db)
    assert count("orphan") == 1
    db.execute("DELETE FROM meta WHERE key='reindex_in_progress'")
    db.commit()
    lock = os.path.join(embed.DATA_DIR, "update.lock")
    assert not embed.update_running()
    holder = sqlite3.connect(lock, timeout=0, isolation_level=None)
    holder.execute("BEGIN EXCLUSIVE")
    assert embed.update_running()
    embed.delete_orphans(db)
    assert count("orphan") == 1, "orphans deleted while an update runs"
    holder.execute("ROLLBACK")
    holder.close()
    assert not embed.update_running()
    embed.delete_orphans(db)
    assert count("orphan") == 0 and count("h1") == 1

    # `embed.py serve` with a stand-in model.
    for cid, h, text in db.execute("SELECT id, hash, text FROM chunks").fetchall():
        db.execute("INSERT OR REPLACE INTO embeddings VALUES (?,?,?,?)",
                   (h, embed.EMBED_MODEL, embed.EMBED_DIM, vec(text).tobytes()))
    db.commit()
    standin = os.path.join(tmp, "standin.py")
    with open(standin, "w") as f:
        f.write(
            "import re, sys, zlib\nimport numpy as np\nsys.path.insert(0, %r)\nimport embed\n"
            "def vec(text):\n    v = np.zeros(embed.EMBED_DIM, dtype=np.float32)\n"
            "    for w in re.findall(r'\\w+', text.lower()):\n        v[zlib.crc32(w.encode()) %% embed.EMBED_DIM] += 1\n"
            "    return v / (np.linalg.norm(v) or 1)\n"
            "def encode(model, texts, batch=1):\n    return np.stack([vec(t) for t in texts])\n"
            "def run():\n    embed.MIN_AVAILABLE_GB = 0\n    embed.load_model = lambda: object()\n"
            "    embed.encode = encode\n    sys.exit(embed.main(['serve']))\n" % HERE)
    serve_cmd = [sys.executable, "-c", "import sys; sys.path.insert(0, %r); import standin; standin.run()" % tmp]

    def spawn(**env):
        return subprocess.Popen(serve_cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, env={**os.environ, **env})

    def ask(p, **req):
        p.stdin.write(json.dumps(req) + "\n")
        p.stdin.flush()
        return json.loads(p.stdout.readline())

    def gone(pid, wait=8):
        for _ in range(wait * 10):
            try:
                with open(f"/proc/{pid}/stat") as f:
                    if f.read().rsplit(")", 1)[1].split()[0] == "Z":
                        return True
            except (FileNotFoundError, ProcessLookupError):
                return True
            time.sleep(0.1)
        return False

    p = spawn()
    try:
        assert ask(p, id=1, op="ping") == {"id": 1, "pid": p.pid, "loaded": False}
        r = ask(p, id=2, op="rank", query="quokka", where="", params=[], k=3)
        assert r["id"] == 2 and {h[0] for h in r["hits"][:2]} == {1, 3}, r
        assert ask(p, id=3, op="ping")["loaded"] is True
        r = ask(p, id=4, op="rank", query="quokka", where=" AND f.agent_id IS NULL", params=[], k=3)
        assert {h[0] for h in r["hits"]} <= {1, 2, 4} and 3 not in {h[0] for h in r["hits"]}, r
        assert ask(p, id=5, op="rank", query="quokka", where=" AND 0", params=[], k=3)["hits"] == []
        assert ask(p, id=6, op="rank", query="quokka", where=" AND f.session_id = ?", params=["none"], k=3)["hits"] == []
        assert "error" in ask(p, id=7, op="nope")
        sim = ask(p, id=8, op="similar", chunk_id=1, where=" AND f.session_id <> ?", params=["s2"], k=5)
        assert sim["hits"] and sim["hits"][0][0] == 3 and 1 not in [h[0] for h in sim["hits"]], sim
        assert "error" in ask(p, id=9, op="similar", chunk_id=999, where="", params=[], k=5)
        p.stdin.close()
        assert p.wait(timeout=8) == 0, "helper must exit when stdin closes"
    finally:
        p.kill()
    p = spawn(MODELBOARD_SEARCH_IDLE="1")
    try:
        ask(p, id=1, op="ping")
        assert gone(p.pid, 6), "helper must exit when idle"
    finally:
        p.kill()
    # The parent dies while the test still holds the helper's stdin open, so only the parent check can end it.
    fifo = os.path.join(tmp, "helper-stdin")
    os.mkfifo(fifo)
    hold = os.open(fifo, os.O_RDWR)
    try:
        os.write(hold, b'{"id":1,"op":"ping"}\n')
        mid = subprocess.run(
            [sys.executable, "-c",
             "import os, subprocess, sys\np = subprocess.Popen(sys.argv[2:], stdin=open(sys.argv[1], 'rb'), stdout=subprocess.PIPE)\n"
             "p.stdout.readline()\nprint(p.pid, flush=True)\nos._exit(0)", fifo, *serve_cmd],
            capture_output=True, text=True, env={**os.environ, "MODELBOARD_SEARCH_IDLE": "600"}, timeout=30)
        assert gone(int(mid.stdout.split()[0])), "helper must exit when its parent dies"
    finally:
        os.close(hold)
    print("ok")
finally:
    shutil.rmtree(tmp)
