import os
import sqlite3
from pathlib import Path

# Locally, keep the database inside backend/app/data.
# On Render, set VENDORIQ_DB_PATH to a file on the mounted persistent disk,
# for example /var/data/vendoriq.db.
configured_path = os.getenv("VENDORIQ_DB_PATH")

if configured_path:
    DB_PATH = Path(configured_path)
else:
    DB_PATH = Path(__file__).parent / "data" / "vendoriq.db"

DB_PATH.parent.mkdir(parents=True, exist_ok=True)


def connect():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    return con


def init_db():
    with connect() as con:
        con.execute(
            """
            CREATE TABLE IF NOT EXISTS vendors (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                vendor_name TEXT,
                email TEXT,
                decision TEXT NOT NULL,
                risk_score INTEGER NOT NULL,
                payload TEXT NOT NULL,
                result TEXT NOT NULL
            )
            """
        )
