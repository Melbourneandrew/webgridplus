import importlib.util
from pathlib import Path
import sqlite3
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("snapshot_tools", ROOT / "scripts/d1-snapshot.py")
tools = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(tools)


def apply(conn, statements):
    # The remote D1 --file import runs as a single transaction.
    with conn:
        conn.execute("BEGIN")
        for statement in statements:
            conn.execute(statement)


class Cutover(unittest.TestCase):
    def test_import_delta_and_concurrent_target_write(self):
        with tempfile.TemporaryDirectory() as p:
            source, dest = [Path(p) / f"{name}.db" for name in ("source", "target")]
            with sqlite3.connect(source) as origin, sqlite3.connect(dest) as target:
                for db in (origin, target):
                    db.execute("PRAGMA foreign_keys=ON")
                    for migration in sorted((ROOT / "src/infrastructure/db/migrations").glob("*.sql")):
                        db.executescript(migration.read_text())
                origin.executescript((ROOT / "scripts/seed-local.sql").read_text())
                origin.execute("INSERT INTO users VALUES ('a',?,'test@example.invalid','placeholder',1)",
                               ("Zoë\nD'Angelo",))
                origin.execute("INSERT INTO profiles VALUES ('a','test',NULL,1)")
                origin.execute("INSERT INTO sessions VALUES ('old','a',2,1)")
                origin.execute("INSERT INTO played_games VALUES (1,'a',2,?,1)", (1.2345678901234567,))
                origin.execute("UPDATE sqlite_sequence SET seq=500 WHERE name='played_games'")
                origin.commit()
                base = tools.snapshot(source)
                apply(target, tools.guarded_sql(base, tools.snapshot(dest)))
                self.assertEqual(base, tools.snapshot(dest))

                origin.execute("DELETE FROM sessions")
                origin.execute("INSERT INTO played_games(user_id,game_type_id,bps,played_at) VALUES ('a',1,9.5,2)")
                origin.execute("UPDATE profiles SET display_name='changed' WHERE id='a'")
                origin.commit()
                final = tools.snapshot(source)
                target.execute("UPDATE profiles SET display_name='new write' WHERE id='a'")
                target.commit()
                changed = tools.snapshot(dest)
                with self.assertRaises(sqlite3.IntegrityError):
                    apply(target, tools.guarded_sql(final, base))
                self.assertEqual(changed, tools.snapshot(dest))
                target.execute("UPDATE profiles SET display_name='test' WHERE id='a'")
                target.commit()
                apply(target, tools.guarded_sql(final, base))
                self.assertEqual(final, tools.snapshot(dest))


if __name__ == "__main__":
    unittest.main()
