#!/usr/bin/env python3
"""Generate guarded D1 import SQL or compare a private SQLite snapshot with D1.

Run from the project root. Take the source using SQLite's online backup API.
Apply schema migrations to the target first. For a later snapshot, --base must
be the snapshot last imported. Keep origin and target writes fenced throughout
cutover. Remote imports use Wrangler's --file transaction.

  python3 scripts/d1-snapshot.py prepare SNAPSHOT PRIVATE.sql [--base OLD_SNAPSHOT]
  npx wrangler d1 execute DB --remote --file PRIVATE.sql
  python3 scripts/d1-snapshot.py verify SNAPSHOT DB --remote [--env ENV]
  python3 scripts/d1-snapshot.py restore-sqlite SNAPSHOT DB PRIVATE.sqlite --remote [--env ENV]

During rollback, fence all writers first. restore-sqlite copies the original
schema into a NEW SQLite file and fills it with current D1 rows. It then reads
D1 again to verify the recovered file. Transfer R2 uploads separately.

The SQL contains private credentials and user data. Keep it outside the repository.
"""
import argparse
import json
import math
import os
from pathlib import Path
import sqlite3
import subprocess
import sys

TABLES = ("game_types", "users", "profiles", "sessions", "auth_sessions",
          "played_games", "profile_stats", "sqlite_sequence")
AUTO = ("game_types", "played_games", "profile_stats")
SEQUENCES = " WHERE name IN ('game_types','played_games','profile_stats')"


def ident(s):
    return '"' + s.replace('"', '""') + '"'


def literal(value):
    if value is None:
        return "NULL"
    if isinstance(value, bytes):
        return "X'" + value.hex() + "'"
    if isinstance(value, str):
        # Hex encoding is lossless for quotes, NUL, Unicode and embedded newlines.
        return "CAST(X'" + value.encode().hex() + "' AS TEXT)"
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("Non-finite floating-point value in snapshot")
    return repr(value)


def snapshot(path):
    conn = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    try:
        if conn.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or conn.execute("PRAGMA foreign_key_check").fetchall():
            raise ValueError("Snapshot failed integrity or foreign-key verification")
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_schema WHERE type='table'")}
        if tables != set(TABLES):
            raise ValueError("Unexpected snapshot schema, inspect table set before proceeding")
        if {r[0] for r in conn.execute("SELECT name FROM sqlite_sequence")} - set(AUTO):
            raise ValueError("Unexpected AUTOINCREMENT sequence, inspect before proceeding")
        data = {}
        for table in TABLES:
            columns = [r[1] for r in conn.execute(f"PRAGMA table_info({ident(table)})")]
            key = "name" if table == "sqlite_sequence" else "id"
            rows = conn.execute(f"SELECT * FROM {ident(table)} ORDER BY {ident(key)}").fetchall()
            data[table] = (columns, rows)
        return data
    finally:
        conn.close()


def guarded_sql(data, base):
    guard = '"_wgp_cutover_guard"'
    yield f"CREATE TABLE {guard} (ok INTEGER NOT NULL CHECK (ok = 1));"
    def check(condition):
        return f"INSERT INTO {guard} VALUES (({condition}));"
    for table in TABLES:
        cols, expected = base[table]
        if cols != data[table][0]:
            raise ValueError(f"Schema changed for {table}")
        t = ident(table)
        where = SEQUENCES if table == "sqlite_sequence" else ""
        yield check(f"SELECT COUNT(*) = {len(expected)} FROM {t}{where}")
        for row in expected:
            matches = " AND ".join(f"{ident(c)} IS {literal(v)}" for c, v in zip(cols, row))
            yield check(f"EXISTS (SELECT 1 FROM {t} WHERE {matches})")
    # Rebuild only the verified application tables, in FK-safe order. D1's
    # own schema, migration ledger, and its sqlite_sequence entry are untouched.
    for table in reversed(TABLES[:-1]):
        yield f"DELETE FROM {ident(table)};"
    for table in TABLES:
        if table == "sqlite_sequence":
            # Explicit AUTOINCREMENT inserts above advanced the watermark.
            yield "DELETE FROM sqlite_sequence" + SEQUENCES + ";"
        cols, rows = data[table]
        cols_sql = ", ".join(map(ident, cols))
        for row in rows:
            yield f"INSERT INTO {ident(table)} ({cols_sql}) VALUES ({', '.join(map(literal, row))});"
    yield f"DROP TABLE {guard};"


def prepare(args, data):
    root = Path(__file__).resolve().parents[1]
    path = args.output.resolve()
    if path == root or root in path.parents:
        raise ValueError("Choose a private output path outside the repository")
    base = snapshot(args.base) if args.base else {t: (cols, []) for t, (cols, _) in data.items()}
    lines = list(guarded_sql(data, base))
    fd = os.open(path, os.O_CREAT | os.O_WRONLY | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as f:
        f.writelines(s + "\n" for s in lines)
    print("Guarded import created. Keep the file private.")


def read_d1(args, schema):
    cmd = [str(Path(__file__).resolve().parents[1] / "node_modules/.bin/wrangler"),
           "d1", "execute", args.binding, "--remote" if args.remote else "--local", "--json"]
    if args.env:
        cmd += ["--env", args.env]
    if args.config:
        cmd += ["--config", str(args.config)]
    if args.persist_to:
        cmd += ["--persist-to", str(args.persist_to)]
    queries = []
    for table in TABLES:
        key = "name" if table == "sqlite_sequence" else "id"
        where = SEQUENCES if table == "sqlite_sequence" else ""
        queries.append(f"SELECT * FROM {ident(table)}{where} ORDER BY {ident(key)}")
    r = subprocess.run(cmd + ["--command", ";".join(queries + ["PRAGMA foreign_key_check"])],
                       capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError("Wrangler failed querying D1. Verify binding, environment and credentials")
    results = json.loads(r.stdout)
    if len(results) != len(queries) + 1 or not all(q["success"] for q in results) or results[-1]["results"]:
        raise ValueError("D1 query or foreign-key check failed")
    data = {}
    for name, result in zip(TABLES, results):
        cols = schema[name][0]
        found = result["results"]
        if any(set(row) != set(cols) for row in found):
            raise ValueError(f"D1 schema mismatch in {name}")
        data[name] = (cols, [tuple(row[c] for c in cols) for row in found])
    return data


def verify(args, data):
    current = read_d1(args, data)
    for name, (_, expected) in data.items():
        if current[name] != data[name]:
            raise ValueError(f"D1 parity mismatch in {name}")
        print(f"{name} verified ({len(expected)} rows)")


def restore(args, base):
    target = args.output.resolve()
    root = Path(__file__).resolve().parents[1]
    if target == root or root in target.parents:
        raise ValueError("Choose a private SQLite output outside the repository")
    current = read_d1(args, base)
    fd = os.open(target, os.O_CREAT | os.O_WRONLY | os.O_EXCL, 0o600)
    os.close(fd)
    try:
        with sqlite3.connect(args.snapshot.resolve().as_uri() + "?mode=ro", uri=True) as source:
            with sqlite3.connect(target) as recovered:
                source.backup(recovered)
                recovered.execute("PRAGMA journal_mode=DELETE")
                recovered.execute("PRAGMA foreign_keys=ON")
                recovered.execute("BEGIN")
                for stmt in guarded_sql(current, base):
                    recovered.execute(stmt)
        verify(args, snapshot(target))
    except BaseException:
        target.unlink(missing_ok=True)
        raise


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="action", required=True)
    prep = sub.add_parser("prepare")
    prep.add_argument("snapshot", type=Path)
    prep.add_argument("output", type=Path)
    prep.add_argument("--base", type=Path)
    check = sub.add_parser("verify")
    recover = sub.add_parser("restore-sqlite")
    for cmd in (check, recover):
        cmd.add_argument("snapshot", type=Path)
        cmd.add_argument("binding")
        if cmd is recover:
            cmd.add_argument("output", type=Path)
        cmd.add_argument("--remote", action="store_true")
        cmd.add_argument("--env")
        cmd.add_argument("--config", type=Path)
        cmd.add_argument("--persist-to", type=Path)
    args = p.parse_args()
    data = snapshot(args.snapshot)
    if args.action == "prepare":
        prepare(args, data)
    elif args.action == "restore-sqlite":
        restore(args, data)
    else:
        verify(args, data)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RuntimeError, OSError, sqlite3.Error) as ex:
        sys.exit(str(ex))
