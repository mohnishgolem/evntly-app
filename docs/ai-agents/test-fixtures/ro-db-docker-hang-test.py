#!/usr/bin/env python3
"""Tests for .claude/mcp/evntly_ro_db.py when Docker (OrbStack) hangs.

9 Dec 2026: the 07:30 error run failed with "the query timed out" because the
Docker daemon had stopped answering, and the hung psql container was left
running. These tests use a fake `docker` on PATH; no real Docker or database.

Run: python3 -I docs/ai-agents/test-fixtures/ro-db-docker-hang-test.py
"""
import os
import stat
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "..", ".claude", "mcp"))
os.environ["EVNTLY_RO_DB_HOST"] = "localhost"
os.environ["EVNTLY_RO_DB_TEST_PASSWORD"] = "test-only"

import evntly_ro_db as db  # noqa: E402

FAKE = """#!/bin/sh
echo "$@" >> "$LOG"
case "$1" in
  info)
    [ "$MODE" = hung ] && sleep 30
    if [ "$MODE" = waking ]; then
      n=$(grep -c '^info' "$LOG")
      [ "$n" -le 2 ] && sleep 30
    fi
    echo 29.8.2 ;;
  run)  [ "$MODE" = slow-query ] && sleep 30; echo '"?column?"'; echo 1 ;;
  rm)   ;;
esac
"""


def setup(mode):
    d = tempfile.mkdtemp()
    path = os.path.join(d, "docker")
    with open(path, "w") as f:
        f.write(FAKE)
    os.chmod(path, os.stat(path).st_mode | stat.S_IEXEC)
    os.environ["PATH"] = d + ":/usr/bin:/bin"
    os.environ["MODE"] = mode
    os.environ["LOG"] = os.path.join(d, "calls.log")
    open(os.environ["LOG"], "w").close()
    db.DOCKER_PING_TIMEOUT = 1
    db.QUERY_TIMEOUT = 1
    return os.environ["LOG"]


def calls(log):
    return open(log).read().splitlines()


failures = 0


def check(name, cond, detail=""):
    global failures
    print(("PASS " if cond else "FAIL ") + name + ("" if cond else f"  [{detail}]"))
    failures += 0 if cond else 1


# 1. Daemon not answering: say so, and never start a container.
log = setup("hung")
try:
    db.psql("select 1")
    check("hung daemon is refused", False, "no error raised")
except db.Refused as e:
    check("hung daemon is reported as Docker not responding", "not responding" in str(e), str(e))
check("no container started when the daemon hangs", not any(c.startswith("run") for c in calls(log)), calls(log))

# 2. Query hangs: the named container is removed, and the message says timed out.
log = setup("slow-query")
try:
    db.psql("select 1")
    check("slow query is refused", False, "no error raised")
except db.Refused as e:
    check("slow query reported as timed out", "timed out" in str(e), str(e))
run = next((c for c in calls(log) if c.startswith("run")), "")
name = run.split("--name ", 1)[1].split()[0] if "--name " in run else None
check("container is started with a name", bool(name), run)
check("that container is force-removed after the timeout", f"rm -f {name}" in calls(log), calls(log))

# 3. Healthy path still works.
log = setup("ok")
try:
    rows = db.psql("select 1")
    check("healthy query returns rows", rows == [{"?column?": "1"}], rows)
except db.Refused as e:
    check("healthy query returns rows", False, str(e))

# 4. Docker waking up (11 Dec): wait_for_docker keeps checking until it answers.
log = setup("waking")
try:
    waited = db.wait_for_docker(total=10, step=0)
    check("waits for a waking daemon and reports it", waited > 0, waited)
except db.Refused as e:
    check("waits for a waking daemon and reports it", False, str(e))
check("checked Docker 3 times (2 hung, 1 answered)", sum(c.startswith("info") for c in calls(log)) == 3, calls(log))

# 5. Docker never wakes: wait_for_docker gives up with the clear message.
log = setup("hung")
try:
    db.wait_for_docker(total=2, step=0)
    check("gives up on a daemon that never answers", False, "no error raised")
except db.Refused as e:
    check("gives up on a daemon that never answers", "not responding" in str(e), str(e))

# 6. Docker answers at once: no wait.
log = setup("ok")
check("no wait when Docker answers at once", db.wait_for_docker(total=10, step=0) == 0)

print(f"\n{failures} failure(s)")
sys.exit(1 if failures else 0)
