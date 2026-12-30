"""Persistence layer supporting local SQLite and cloud PostgreSQL (DATABASE_URL) with multi-user isolation."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError:  # pragma: no cover - optional for pure local SQLite runs
    psycopg = None  # type: ignore[assignment]
    dict_row = None  # type: ignore[assignment]

DEFAULT_DB_PATH = Path(__file__).resolve().parent / "data" / "portfolio.db"

VALID_TX_TYPES = {"BUY", "SELL", "DIVIDEND", "DEPOSIT", "WITHDRAWAL"}
SESSION_TTL_DAYS = 30
PBKDF2_ITERATIONS = 180_000

DEFAULT_SETTINGS: dict[str, str] = {
    "display_currency": "USD",
    "default_benchmark": "^GSPC",
    "refresh_interval_sec": "30",
    "finnhub_api_key": "",
    "ntfy_topic": "",
}

DEFAULT_BENCHMARKS: list[dict[str, str]] = [
    {"symbol": "^GSPC", "name": "S&P 500"},
    {"symbol": "^SP500TR", "name": "S&P 500 (c/ div)"},
    {"symbol": "^IXIC", "name": "NASDAQ Composite"},
    {"symbol": "^DJI", "name": "Dow Jones"},
    {"symbol": "^RUT", "name": "Russell 2000"},
    {"symbol": "QQQ", "name": "Invesco QQQ (Nasdaq-100)"},
    {"symbol": "^MXX", "name": "IPC México"},
    {"symbol": "BTC-USD", "name": "Bitcoin USD"},
]


def _get_database_url() -> str:
    url = os.environ.get("DATABASE_URL", "").strip()
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://") :]
    return url


def is_postgres() -> bool:
    return _get_database_url().startswith("postgresql://")


def get_db_path() -> Path:
    env_path = os.environ.get("PORTFOLIO_DB_PATH")
    return Path(env_path) if env_path else DEFAULT_DB_PATH


def _q(sql: str) -> str:
    """Translate SQLite '?' placeholders to PostgreSQL '%s' when using Postgres."""
    return sql.replace("?", "%s") if is_postgres() else sql


@contextmanager
def get_conn() -> Iterator[Any]:
    if is_postgres():
        if psycopg is None:
            raise RuntimeError("psycopg no está instalado; ejecuta pip install psycopg[binary]")
        conn = psycopg.connect(_get_database_url(), row_factory=dict_row)
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
    else:
        db_path = get_db_path()
        db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(db_path))
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()


def _fetchall(conn: Any, sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
    cur = conn.execute(_q(sql), params)
    rows = cur.fetchall()
    return [dict(r) for r in rows]


def _fetchone(conn: Any, sql: str, params: tuple[Any, ...] = ()) -> dict[str, Any] | None:
    cur = conn.execute(_q(sql), params)
    row = cur.fetchone()
    return dict(row) if row is not None else None


def _hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), PBKDF2_ITERATIONS)
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt}${dk.hex()}"


def _verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, iter_str, salt, expected_hex = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), iterations)
        return hmac.compare_digest(dk.hex(), expected_hex)
    except Exception:
        return False


def _seed_user_defaults(conn: Any, user_id: int) -> None:
    for key, value in DEFAULT_SETTINGS.items():
        if is_postgres():
            conn.execute(
                "INSERT INTO user_settings (user_id, key, value) VALUES (%s, %s, %s) ON CONFLICT (user_id, key) DO NOTHING",
                (user_id, key, value),
            )
        else:
            conn.execute(
                "INSERT OR IGNORE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)",
                (user_id, key, value),
            )
    for item in DEFAULT_BENCHMARKS:
        if is_postgres():
            conn.execute(
                "INSERT INTO user_benchmarks (user_id, symbol, name) VALUES (%s, %s, %s) ON CONFLICT (user_id, symbol) DO NOTHING",
                (user_id, item["symbol"], item["name"]),
            )
        else:
            conn.execute(
                "INSERT OR IGNORE INTO user_benchmarks (user_id, symbol, name) VALUES (?, ?, ?)",
                (user_id, item["symbol"], item["name"]),
            )


def init_db() -> None:
    """Create tables and migrate legacy single-user SQLite data cleanly."""
    with get_conn() as conn:
        if is_postgres():
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id SERIAL PRIMARY KEY,
                    username TEXT NOT NULL UNIQUE,
                    display_name TEXT NOT NULL,
                    password_hash TEXT NOT NULL,
                    is_admin INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY,
                    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS portfolios (
                    id SERIAL PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    name TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS transactions (
                    id SERIAL PRIMARY KEY,
                    user_id INTEGER NOT NULL DEFAULT 1,
                    portfolio_id INTEGER,
                    date TEXT NOT NULL,
                    type TEXT NOT NULL,
                    symbol TEXT NOT NULL,
                    shares DOUBLE PRECISION NOT NULL DEFAULT 0,
                    price DOUBLE PRECISION NOT NULL DEFAULT 0,
                    fee DOUBLE PRECISION NOT NULL DEFAULT 0,
                    currency TEXT NOT NULL DEFAULT 'USD',
                    fx_rate DOUBLE PRECISION,
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS portfolio_id INTEGER")
            conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS fx_rate DOUBLE PRECISION")
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions (user_id, date, id)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_tx_user_portfolio_date ON transactions (user_id, portfolio_id, date, id)"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS user_settings (
                    user_id INTEGER NOT NULL,
                    key TEXT NOT NULL,
                    value TEXT NOT NULL,
                    PRIMARY KEY (user_id, key)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS user_benchmarks (
                    id SERIAL PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    symbol TEXT NOT NULL,
                    name TEXT NOT NULL,
                    UNIQUE (user_id, symbol)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS company_profiles (
                    symbol TEXT PRIMARY KEY,
                    profile_json TEXT NOT NULL,
                    source TEXT NOT NULL DEFAULT 'ai',
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS earnings_analyses (
                    cache_key TEXT PRIMARY KEY,
                    analysis_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS ticker_meta (
                    symbol TEXT PRIMARY KEY,
                    meta_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS price_alerts (
                    id SERIAL PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    symbol TEXT NOT NULL,
                    target_price DOUBLE PRECISION NOT NULL,
                    direction TEXT NOT NULL DEFAULT 'above',
                    note TEXT NOT NULL DEFAULT '',
                    active INTEGER NOT NULL DEFAULT 1,
                    triggered_at TEXT,
                    triggered_price DOUBLE PRECISION,
                    notified_at TEXT,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_alerts_user ON price_alerts (user_id, active)"
            )
        else:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    username TEXT NOT NULL UNIQUE,
                    display_name TEXT NOT NULL,
                    password_hash TEXT NOT NULL,
                    is_admin INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS portfolios (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER NOT NULL,
                    name TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS transactions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER NOT NULL DEFAULT 1,
                    portfolio_id INTEGER,
                    date TEXT NOT NULL,
                    type TEXT NOT NULL,
                    symbol TEXT NOT NULL,
                    shares REAL NOT NULL DEFAULT 0,
                    price REAL NOT NULL DEFAULT 0,
                    fee REAL NOT NULL DEFAULT 0,
                    currency TEXT NOT NULL DEFAULT 'USD',
                    fx_rate REAL,
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                )
                """
            )
            # Migrate legacy SQLite transactions table if user_id, portfolio_id, or fx_rate column was missing
            tx_cols = {r["name"] for r in _fetchall(conn, "PRAGMA table_info(transactions)")}
            if "user_id" not in tx_cols:
                conn.execute("ALTER TABLE transactions ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1")
            if "portfolio_id" not in tx_cols:
                conn.execute("ALTER TABLE transactions ADD COLUMN portfolio_id INTEGER")
            if "fx_rate" not in tx_cols:
                conn.execute("ALTER TABLE transactions ADD COLUMN fx_rate REAL")
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions (user_id, date, id)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_tx_user_portfolio_date ON transactions (user_id, portfolio_id, date, id)"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS user_settings (
                    user_id INTEGER NOT NULL,
                    key TEXT NOT NULL,
                    value TEXT NOT NULL,
                    PRIMARY KEY (user_id, key)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS user_benchmarks (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER NOT NULL,
                    symbol TEXT NOT NULL,
                    name TEXT NOT NULL,
                    UNIQUE (user_id, symbol)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS company_profiles (
                    symbol TEXT PRIMARY KEY,
                    profile_json TEXT NOT NULL,
                    source TEXT NOT NULL DEFAULT 'ai',
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS earnings_analyses (
                    cache_key TEXT PRIMARY KEY,
                    analysis_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS ticker_meta (
                    symbol TEXT PRIMARY KEY,
                    meta_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS price_alerts (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER NOT NULL,
                    symbol TEXT NOT NULL,
                    target_price REAL NOT NULL,
                    direction TEXT NOT NULL DEFAULT 'above',
                    note TEXT NOT NULL DEFAULT '',
                    active INTEGER NOT NULL DEFAULT 1,
                    triggered_at TEXT,
                    triggered_price REAL,
                    notified_at TEXT,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_alerts_user ON price_alerts (user_id, active)"
            )

            # Migrate legacy single-user settings & benchmarks into user_id = 1 if present
            tables = {
                r["name"]
                for r in _fetchall(conn, "SELECT name FROM sqlite_master WHERE type='table'")
            }
            if "settings" in tables:
                legacy_settings = _fetchall(conn, "SELECT key, value FROM settings")
                for row in legacy_settings:
                    conn.execute(
                        "INSERT OR IGNORE INTO user_settings (user_id, key, value) VALUES (1, ?, ?)",
                        (row["key"], row["value"]),
                    )
            if "benchmarks" in tables:
                legacy_bench = _fetchall(conn, "SELECT symbol, name FROM benchmarks ORDER BY rowid ASC")
                for row in legacy_bench:
                    conn.execute(
                        "INSERT OR IGNORE INTO user_benchmarks (user_id, symbol, name) VALUES (1, ?, ?)",
                        (row["symbol"], row["name"]),
                    )

            # Ensure user 1 defaults exist for local legacy transactions
            _seed_user_defaults(conn, 1)

        # Backfill primary portfolio for all existing users & any legacy transactions (both Postgres & SQLite)
        user_rows = _fetchall(conn, "SELECT id, display_name FROM users ORDER BY id ASC")
        known_uids = {int(r["id"]): str(r["display_name"] or "Portafolio Principal") for r in user_rows}
        tx_uid_rows = _fetchall(conn, "SELECT DISTINCT user_id FROM transactions WHERE portfolio_id IS NULL")
        for r in tx_uid_rows:
            uid = int(r["user_id"])
            known_uids.setdefault(uid, "Portafolio Principal")

        now_iso = datetime.now(timezone.utc).isoformat()
        for uid, default_name in known_uids.items():
            existing_p = _fetchone(
                conn,
                "SELECT id FROM portfolios WHERE user_id = ? ORDER BY id ASC LIMIT 1",
                (uid,),
            )
            if existing_p:
                pid = int(existing_p["id"])
            else:
                if is_postgres():
                    prow = _fetchone(
                        conn,
                        "INSERT INTO portfolios (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id",
                        (uid, default_name, now_iso),
                    )
                    assert prow is not None
                    pid = int(prow["id"])
                else:
                    cur = conn.execute(
                        "INSERT INTO portfolios (user_id, name, created_at) VALUES (?, ?, ?)",
                        (uid, default_name, now_iso),
                    )
                    pid = int(cur.lastrowid)
            conn.execute(
                _q("UPDATE transactions SET portfolio_id = ? WHERE user_id = ? AND portfolio_id IS NULL"),
                (pid, uid),
            )


# ---------------------------------------------------------------------------
# Users & Sessions
# ---------------------------------------------------------------------------


def count_users() -> int:
    with get_conn() as conn:
        row = _fetchone(conn, "SELECT COUNT(*) AS cnt FROM users")
        return int(row["cnt"]) if row else 0


def count_all_transactions() -> int:
    with get_conn() as conn:
        row = _fetchone(conn, "SELECT COUNT(*) AS cnt FROM transactions")
        return int(row["cnt"]) if row else 0


def create_user(username: str, display_name: str, password: str) -> dict[str, Any]:
    clean_user = username.strip().lower()
    if len(clean_user) < 2 or not all(ch.isalnum() or ch in "._-" for ch in clean_user):
        raise ValueError("El usuario debe tener al menos 2 caracteres (letras, números, . _ -).")
    if len(password) < 4:
        raise ValueError("La contraseña debe tener al menos 4 caracteres.")
    clean_name = display_name.strip() or clean_user

    now_iso = datetime.now(timezone.utc).isoformat()
    pw_hash = _hash_password(password)

    with get_conn() as conn:
        existing = _fetchone(conn, "SELECT id FROM users WHERE username = ?", (clean_user,))
        if existing:
            raise ValueError("Ese nombre de usuario ya existe. Elige otro.")

        cnt_row = _fetchone(conn, "SELECT COUNT(*) AS cnt FROM users")
        is_first = (int(cnt_row["cnt"]) if cnt_row else 0) == 0
        is_admin = 1 if is_first else 0

        if is_postgres():
            row = _fetchone(
                conn,
                """
                INSERT INTO users (username, display_name, password_hash, is_admin, created_at)
                VALUES (?, ?, ?, ?, ?)
                RETURNING id, username, display_name, is_admin, created_at
                """,
                (clean_user, clean_name, pw_hash, is_admin, now_iso),
            )
            assert row is not None
            user_id = int(row["id"])
        else:
            cur = conn.execute(
                """
                INSERT INTO users (username, display_name, password_hash, is_admin, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (clean_user, clean_name, pw_hash, is_admin, now_iso),
            )
            user_id = int(cur.lastrowid)
            row = _fetchone(
                conn,
                "SELECT id, username, display_name, is_admin, created_at FROM users WHERE id = ?",
                (user_id,),
            )
            assert row is not None

        _seed_user_defaults(conn, user_id)
        # Ensure new user has a primary portfolio (and inherits legacy unassigned tx if first user)
        existing_p = _fetchone(
            conn,
            "SELECT id FROM portfolios WHERE user_id = ? ORDER BY id ASC LIMIT 1",
            (user_id,),
        )
        if not existing_p:
            if is_postgres():
                prow = _fetchone(
                    conn,
                    "INSERT INTO portfolios (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id",
                    (user_id, clean_name or "Portafolio Principal", now_iso),
                )
                assert prow is not None
                pid = int(prow["id"])
            else:
                cur = conn.execute(
                    "INSERT INTO portfolios (user_id, name, created_at) VALUES (?, ?, ?)",
                    (user_id, clean_name or "Portafolio Principal", now_iso),
                )
                pid = int(cur.lastrowid)
            conn.execute(
                _q("UPDATE transactions SET portfolio_id = ? WHERE user_id = ? AND portfolio_id IS NULL"),
                (pid, user_id),
            )
        return {
            "id": int(row["id"]),
            "username": row["username"],
            "display_name": row["display_name"],
            "is_admin": bool(row["is_admin"]),
            "created_at": row["created_at"],
        }


def authenticate_user(username: str, password: str) -> dict[str, Any] | None:
    clean_user = username.strip().lower()
    with get_conn() as conn:
        row = _fetchone(
            conn,
            "SELECT id, username, display_name, password_hash, is_admin, created_at FROM users WHERE username = ?",
            (clean_user,),
        )
        if not row or not _verify_password(password, row["password_hash"]):
            return None
        return {
            "id": int(row["id"]),
            "username": row["username"],
            "display_name": row["display_name"],
            "is_admin": bool(row["is_admin"]),
            "created_at": row["created_at"],
        }


def create_session(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=SESSION_TTL_DAYS)
    with get_conn() as conn:
        conn.execute(
            _q("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"),
            (token, user_id, now.isoformat(), expires.isoformat()),
        )
    return token


def get_user_by_session(token: str) -> dict[str, Any] | None:
    if not token:
        return None
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_conn() as conn:
        row = _fetchone(
            conn,
            """
            SELECT u.id, u.username, u.display_name, u.is_admin, u.created_at, s.expires_at
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = ?
            """,
            (token,),
        )
        if not row:
            return None
        if str(row["expires_at"]) < now_iso:
            conn.execute(_q("DELETE FROM sessions WHERE token = ?"), (token,))
            return None
        return {
            "id": int(row["id"]),
            "username": row["username"],
            "display_name": row["display_name"],
            "is_admin": bool(row["is_admin"]),
            "created_at": row["created_at"],
        }


def delete_session(token: str) -> None:
    if not token:
        return
    with get_conn() as conn:
        conn.execute(_q("DELETE FROM sessions WHERE token = ?"), (token,))


# ---------------------------------------------------------------------------
# Portfolios (multiple independent portfolios per user)
# ---------------------------------------------------------------------------


def _ensure_default_portfolio_conn(conn: Any, user_id: int) -> int:
    row = _fetchone(
        conn,
        "SELECT id FROM portfolios WHERE user_id = ? ORDER BY id ASC LIMIT 1",
        (user_id,),
    )
    if row:
        return int(row["id"])
    u = _fetchone(conn, "SELECT display_name FROM users WHERE id = ?", (user_id,))
    name = (u["display_name"] if u and u.get("display_name") else None) or "Portafolio Principal"
    now_iso = datetime.now(timezone.utc).isoformat()
    if is_postgres():
        prow = _fetchone(
            conn,
            "INSERT INTO portfolios (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id",
            (user_id, name, now_iso),
        )
        assert prow is not None
        return int(prow["id"])
    cur = conn.execute(
        "INSERT INTO portfolios (user_id, name, created_at) VALUES (?, ?, ?)",
        (user_id, name, now_iso),
    )
    return int(cur.lastrowid)


def _resolve_portfolio_id_conn(conn: Any, user_id: int, portfolio_id: int | None) -> int:
    if portfolio_id is not None:
        row = _fetchone(
            conn,
            "SELECT id FROM portfolios WHERE id = ? AND user_id = ?",
            (int(portfolio_id), user_id),
        )
        if not row:
            raise ValueError("Portafolio no encontrado para este usuario.")
        return int(row["id"])
    return _ensure_default_portfolio_conn(conn, user_id)


def list_portfolios(user_id: int = 1) -> list[dict[str, Any]]:
    with get_conn() as conn:
        _ensure_default_portfolio_conn(conn, user_id)
        rows = _fetchall(
            conn,
            """
            SELECT p.id, p.name, p.created_at, COUNT(t.id) AS transaction_count
            FROM portfolios p
            LEFT JOIN transactions t ON t.portfolio_id = p.id AND t.user_id = p.user_id
            WHERE p.user_id = ?
            GROUP BY p.id, p.name, p.created_at
            ORDER BY p.id ASC
            """,
            (user_id,),
        )
        return [
            {
                "id": int(r["id"]),
                "name": str(r["name"]),
                "created_at": str(r["created_at"]),
                "transaction_count": int(r["transaction_count"]),
            }
            for r in rows
        ]


def create_portfolio(user_id: int, name: str) -> dict[str, Any]:
    clean_name = name.strip()
    if not clean_name:
        raise ValueError("El nombre del portafolio es obligatorio.")
    if len(clean_name) > 60:
        clean_name = clean_name[:60]
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_conn() as conn:
        if is_postgres():
            row = _fetchone(
                conn,
                "INSERT INTO portfolios (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id, name, created_at",
                (user_id, clean_name, now_iso),
            )
            assert row is not None
            return {
                "id": int(row["id"]),
                "name": str(row["name"]),
                "created_at": str(row["created_at"]),
                "transaction_count": 0,
            }
        cur = conn.execute(
            "INSERT INTO portfolios (user_id, name, created_at) VALUES (?, ?, ?)",
            (user_id, clean_name, now_iso),
        )
        return {
            "id": int(cur.lastrowid),
            "name": clean_name,
            "created_at": now_iso,
            "transaction_count": 0,
        }


def rename_portfolio(user_id: int, portfolio_id: int, name: str) -> dict[str, Any] | None:
    clean_name = name.strip()
    if not clean_name:
        raise ValueError("El nombre del portafolio es obligatorio.")
    if len(clean_name) > 60:
        clean_name = clean_name[:60]
    with get_conn() as conn:
        existing = _fetchone(
            conn,
            "SELECT id, created_at FROM portfolios WHERE id = ? AND user_id = ?",
            (portfolio_id, user_id),
        )
        if not existing:
            return None
        conn.execute(
            _q("UPDATE portfolios SET name = ? WHERE id = ? AND user_id = ?"),
            (clean_name, portfolio_id, user_id),
        )
        cnt = _fetchone(
            conn,
            "SELECT COUNT(*) AS cnt FROM transactions WHERE user_id = ? AND portfolio_id = ?",
            (user_id, portfolio_id),
        )
        return {
            "id": int(existing["id"]),
            "name": clean_name,
            "created_at": str(existing["created_at"]),
            "transaction_count": int(cnt["cnt"]) if cnt else 0,
        }


def delete_portfolio(user_id: int, portfolio_id: int) -> bool:
    with get_conn() as conn:
        existing = _fetchone(
            conn,
            "SELECT id FROM portfolios WHERE id = ? AND user_id = ?",
            (portfolio_id, user_id),
        )
        if not existing:
            return False
        all_p = _fetchall(conn, "SELECT id FROM portfolios WHERE user_id = ?", (user_id,))
        if len(all_p) <= 1:
            raise ValueError("Debes mantener al menos un portafolio en tu cuenta.")
        conn.execute(
            _q("DELETE FROM transactions WHERE user_id = ? AND portfolio_id = ?"),
            (user_id, portfolio_id),
        )
        conn.execute(
            _q("DELETE FROM portfolios WHERE id = ? AND user_id = ?"),
            (portfolio_id, user_id),
        )
        return True


# ---------------------------------------------------------------------------
# Transactions (scoped per user_id + portfolio_id)
# ---------------------------------------------------------------------------


def list_transactions(user_id: int = 1, portfolio_id: int | None = None) -> list[dict[str, Any]]:
    with get_conn() as conn:
        pid = _resolve_portfolio_id_conn(conn, user_id, portfolio_id)
        return _fetchall(
            conn,
            "SELECT id, date, type, symbol, shares, price, fee, currency, fx_rate, notes, created_at FROM transactions WHERE user_id = ? AND portfolio_id = ? ORDER BY date ASC, id ASC",
            (user_id, pid),
        )


def _normalize_tx(payload: dict[str, Any], base: dict[str, Any] | None = None) -> tuple[Any, ...]:
    src = base or {}
    tx_type = str(payload.get("type", src.get("type", ""))).upper().strip()
    if tx_type not in VALID_TX_TYPES:
        raise ValueError(f"Tipo de transacción inválido: {tx_type}")

    symbol = str(payload.get("symbol", src.get("symbol", "CASH"))).upper().strip() or "CASH"
    if tx_type in {"DEPOSIT", "WITHDRAWAL"}:
        symbol = "CASH"

    raw_fx = payload.get("fx_rate", src.get("fx_rate"))
    fx_val: float | None = None
    if raw_fx is not None and str(raw_fx).strip() != "":
        parsed_fx = float(raw_fx)
        if parsed_fx > 0:
            fx_val = parsed_fx

    return (
        str(payload.get("date", src.get("date", ""))),
        tx_type,
        symbol,
        float(payload.get("shares", src.get("shares", 0))),
        float(payload.get("price", src.get("price", 0))),
        float(payload.get("fee", src.get("fee", 0))),
        str(payload.get("currency", src.get("currency", "USD"))).upper().strip() or "USD",
        fx_val,
        str(payload.get("notes", src.get("notes", ""))).strip(),
    )


def get_transaction(
    tx_id: int,
    user_id: int = 1,
    portfolio_id: int | None = None,
) -> dict[str, Any] | None:
    with get_conn() as conn:
        pid = _resolve_portfolio_id_conn(conn, user_id, portfolio_id)
        return _fetchone(
            conn,
            "SELECT id, date, type, symbol, shares, price, fee, currency, fx_rate, notes, created_at FROM transactions WHERE id = ? AND user_id = ? AND portfolio_id = ?",
            (tx_id, user_id, pid),
        )


def create_transaction(
    payload: dict[str, Any],
    user_id: int = 1,
    portfolio_id: int | None = None,
) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat()
    fields = _normalize_tx(payload)
    with get_conn() as conn:
        pid = _resolve_portfolio_id_conn(conn, user_id, portfolio_id)
        if is_postgres():
            row = _fetchone(
                conn,
                """
                INSERT INTO transactions (user_id, portfolio_id, date, type, symbol, shares, price, fee, currency, fx_rate, notes, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                RETURNING id, date, type, symbol, shares, price, fee, currency, fx_rate, notes, created_at
                """,
                (user_id, pid, *fields, now_iso),
            )
            assert row is not None
            return row
        cur = conn.execute(
            """
            INSERT INTO transactions (user_id, portfolio_id, date, type, symbol, shares, price, fee, currency, fx_rate, notes, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (user_id, pid, *fields, now_iso),
        )
        tx_id = int(cur.lastrowid)
        row = _fetchone(
            conn,
            "SELECT id, date, type, symbol, shares, price, fee, currency, fx_rate, notes, created_at FROM transactions WHERE id = ?",
            (tx_id,),
        )
        assert row is not None
        return row


def create_transactions_bulk(
    items: list[dict[str, Any]],
    replace: bool = False,
    replace_types: list[str] | None = None,
    user_id: int = 1,
    portfolio_id: int | None = None,
) -> int:
    """Insert multiple validated transactions for a single user portfolio in one DB transaction."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_conn() as conn:
        pid = _resolve_portfolio_id_conn(conn, user_id, portfolio_id)
        prepared = [(user_id, pid, *_normalize_tx(item), now_iso) for item in items]
        if replace:
            conn.execute(
                _q("DELETE FROM transactions WHERE user_id = ? AND portfolio_id = ?"),
                (user_id, pid),
            )
        elif replace_types:
            clean_types = [str(t).upper().strip() for t in replace_types if str(t).strip()]
            if clean_types:
                placeholders = ", ".join("?" for _ in clean_types)
                conn.execute(
                    _q(
                        f"DELETE FROM transactions WHERE user_id = ? AND portfolio_id = ? AND type IN ({placeholders})"
                    ),
                    (user_id, pid, *clean_types),
                )
        sql = _q(
            """
            INSERT INTO transactions (user_id, portfolio_id, date, type, symbol, shares, price, fee, currency, fx_rate, notes, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """
        )
        if is_postgres():
            with conn.cursor() as cur:
                cur.executemany(sql, prepared)
        else:
            conn.executemany(sql, prepared)
    return len(prepared)


def update_transaction(
    tx_id: int,
    payload: dict[str, Any],
    user_id: int = 1,
    portfolio_id: int | None = None,
) -> dict[str, Any] | None:
    existing = get_transaction(tx_id, user_id=user_id, portfolio_id=portfolio_id)
    if not existing:
        return None
    fields = _normalize_tx(payload, base=existing)
    with get_conn() as conn:
        pid = _resolve_portfolio_id_conn(conn, user_id, portfolio_id)
        conn.execute(
            _q(
                """
                UPDATE transactions
                SET date = ?, type = ?, symbol = ?, shares = ?, price = ?, fee = ?, currency = ?, fx_rate = ?, notes = ?
                WHERE id = ? AND user_id = ? AND portfolio_id = ?
                """
            ),
            (*fields, tx_id, user_id, pid),
        )
        return _fetchone(
            conn,
            "SELECT id, date, type, symbol, shares, price, fee, currency, fx_rate, notes, created_at FROM transactions WHERE id = ? AND user_id = ? AND portfolio_id = ?",
            (tx_id, user_id, pid),
        )


def delete_transaction(
    tx_id: int,
    user_id: int = 1,
    portfolio_id: int | None = None,
) -> bool:
    with get_conn() as conn:
        pid = _resolve_portfolio_id_conn(conn, user_id, portfolio_id)
        cur = conn.execute(
            _q("DELETE FROM transactions WHERE id = ? AND user_id = ? AND portfolio_id = ?"),
            (tx_id, user_id, pid),
        )
        return cur.rowcount > 0


def clear_transactions(user_id: int = 1, portfolio_id: int | None = None) -> None:
    with get_conn() as conn:
        pid = _resolve_portfolio_id_conn(conn, user_id, portfolio_id)
        conn.execute(
            _q("DELETE FROM transactions WHERE user_id = ? AND portfolio_id = ?"),
            (user_id, pid),
        )


def seed_demo_transactions(
    user_id: int = 1,
    portfolio_id: int | None = None,
) -> list[dict[str, Any]]:
    """Populate a realistic multi-asset sample portfolio relative to today's date."""
    today = date.today()

    def days_ago(n: int) -> str:
        return (today - timedelta(days=n)).isoformat()

    sample = [
        {"date": days_ago(350), "type": "DEPOSIT", "symbol": "CASH", "shares": 0, "price": 15000, "fee": 0, "notes": "Depósito inicial"},
        {"date": days_ago(345), "type": "BUY", "symbol": "AAPL", "shares": 15, "price": 185.5, "fee": 0, "notes": "Posición núcleo tecnología"},
        {"date": days_ago(330), "type": "BUY", "symbol": "MSFT", "shares": 8, "price": 395.0, "fee": 0, "notes": "Nube e IA"},
        {"date": days_ago(300), "type": "BUY", "symbol": "VOO", "shares": 10, "price": 455.0, "fee": 0, "notes": "ETF S&P 500 base"},
        {"date": days_ago(240), "type": "BUY", "symbol": "NVDA", "shares": 25, "price": 92.0, "fee": 0, "notes": "Semiconductores"},
        {"date": days_ago(180), "type": "DEPOSIT", "symbol": "CASH", "shares": 0, "price": 4000, "fee": 0, "notes": "Aportación semestral"},
        {"date": days_ago(175), "type": "BUY", "symbol": "AMZN", "shares": 14, "price": 182.0, "fee": 0, "notes": "Comercio y AWS"},
        {"date": days_ago(120), "type": "DIVIDEND", "symbol": "VOO", "shares": 0, "price": 17.8, "fee": 0, "notes": "Dividendo trimestral"},
        {"date": days_ago(90), "type": "BUY", "symbol": "GOOGL", "shares": 12, "price": 168.0, "fee": 0, "notes": "Búsqueda y nube"},
        {"date": days_ago(45), "type": "SELL", "symbol": "NVDA", "shares": 5, "price": 135.0, "fee": 0, "notes": "Toma parcial de ganancias"},
        {"date": days_ago(30), "type": "BUY", "symbol": "AAPL", "shares": 5, "price": 224.0, "fee": 0, "notes": "Recompra adicional"},
        {"date": days_ago(15), "type": "DIVIDEND", "symbol": "AAPL", "shares": 0, "price": 5.0, "fee": 0, "notes": "Dividendo trimestral"},
    ]
    clear_transactions(user_id=user_id, portfolio_id=portfolio_id)
    return [create_transaction(tx, user_id=user_id, portfolio_id=portfolio_id) for tx in sample]


# ---------------------------------------------------------------------------
# Settings & Benchmarks (scoped per user_id)
# ---------------------------------------------------------------------------


def get_settings(user_id: int = 1) -> dict[str, str]:
    with get_conn() as conn:
        rows = _fetchall(conn, "SELECT key, value FROM user_settings WHERE user_id = ?", (user_id,))
        data = dict(DEFAULT_SETTINGS)
        for r in rows:
            data[r["key"]] = r["value"]
        return data


def update_settings(updates: dict[str, Any], user_id: int = 1) -> dict[str, str]:
    with get_conn() as conn:
        for key, value in updates.items():
            if key in DEFAULT_SETTINGS and value is not None:
                if is_postgres():
                    conn.execute(
                        """
                        INSERT INTO user_settings (user_id, key, value) VALUES (%s, %s, %s)
                        ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value
                        """,
                        (user_id, key, str(value)),
                    )
                else:
                    conn.execute(
                        "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)",
                        (user_id, key, str(value)),
                    )
    return get_settings(user_id=user_id)


def list_benchmarks(user_id: int = 1) -> list[dict[str, str]]:
    with get_conn() as conn:
        rows = _fetchall(
            conn,
            "SELECT symbol, name FROM user_benchmarks WHERE user_id = ? ORDER BY id ASC",
            (user_id,),
        )
        if not rows:
            _seed_user_defaults(conn, user_id)
            rows = _fetchall(
                conn,
                "SELECT symbol, name FROM user_benchmarks WHERE user_id = ? ORDER BY id ASC",
                (user_id,),
            )
        return [{"symbol": r["symbol"], "name": r["name"]} for r in rows]


def delete_benchmark(symbol: str, user_id: int = 1) -> bool:
    clean_sym = symbol.upper().strip()
    if not clean_sym:
        return False
    with get_conn() as conn:
        cur = conn.execute(
            "DELETE FROM user_benchmarks WHERE user_id = ? AND symbol = ?",
            (user_id, clean_sym),
        )
        return (cur.rowcount or 0) > 0


def add_benchmark(symbol: str, name: str, user_id: int = 1) -> dict[str, str]:
    clean_sym = symbol.upper().strip()
    clean_name = name.strip() or clean_sym
    with get_conn() as conn:
        if is_postgres():
            conn.execute(
                """
                INSERT INTO user_benchmarks (user_id, symbol, name) VALUES (%s, %s, %s)
                ON CONFLICT (user_id, symbol) DO UPDATE SET name = EXCLUDED.name
                """,
                (user_id, clean_sym, clean_name),
            )
        else:
            conn.execute(
                "INSERT OR REPLACE INTO user_benchmarks (user_id, symbol, name) VALUES (?, ?, ?)",
                (user_id, clean_sym, clean_name),
            )
    return {"symbol": clean_sym, "name": clean_name}


# ---------------------------------------------------------------------------
# Company Business Profiles Cache (shared across users)
# ---------------------------------------------------------------------------


def get_cached_company_profile(symbol: str) -> dict[str, Any] | None:
    clean_sym = symbol.upper().strip()
    with get_conn() as conn:
        row = _fetchone(
            conn,
            "SELECT symbol, profile_json, source, updated_at FROM company_profiles WHERE symbol = ?",
            (clean_sym,),
        )
        if not row:
            return None
        try:
            data = json.loads(row["profile_json"])
            if isinstance(data, dict):
                data["symbol"] = clean_sym
                data["source"] = row["source"]
                return data
        except Exception:
            return None
    return None


def save_cached_company_profile(symbol: str, profile: dict[str, Any], source: str = "ai") -> None:
    clean_sym = symbol.upper().strip()
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = json.dumps(profile, ensure_ascii=False)
    with get_conn() as conn:
        if is_postgres():
            conn.execute(
                """
                INSERT INTO company_profiles (symbol, profile_json, source, updated_at)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (symbol) DO UPDATE SET
                    profile_json = EXCLUDED.profile_json,
                    source = EXCLUDED.source,
                    updated_at = EXCLUDED.updated_at
                """,
                (clean_sym, payload, source, now_iso),
            )
        else:
            conn.execute(
                """
                INSERT OR REPLACE INTO company_profiles (symbol, profile_json, source, updated_at)
                VALUES (?, ?, ?, ?)
                """,
                (clean_sym, payload, source, now_iso),
            )


def get_cached_earnings_analysis(cache_key: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = _fetchone(
            conn,
            "SELECT analysis_json, updated_at FROM earnings_analyses WHERE cache_key = ?",
            (cache_key,),
        )
        if not row:
            return None
        try:
            data = json.loads(row["analysis_json"])
            if isinstance(data, dict):
                data["cached_at"] = row["updated_at"]
                return data
        except Exception:
            return None
    return None


def save_cached_earnings_analysis(cache_key: str, analysis: dict[str, Any]) -> None:
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = json.dumps(analysis, ensure_ascii=False)
    with get_conn() as conn:
        if is_postgres():
            conn.execute(
                """
                INSERT INTO earnings_analyses (cache_key, analysis_json, updated_at)
                VALUES (%s, %s, %s)
                ON CONFLICT (cache_key) DO UPDATE SET
                    analysis_json = EXCLUDED.analysis_json,
                    updated_at = EXCLUDED.updated_at
                """,
                (cache_key, payload, now_iso),
            )
        else:
            conn.execute(
                """
                INSERT OR REPLACE INTO earnings_analyses (cache_key, analysis_json, updated_at)
                VALUES (?, ?, ?)
                """,
                (cache_key, payload, now_iso),
            )


def get_cached_ticker_meta(symbol: str) -> dict[str, str] | None:
    clean_sym = symbol.upper().strip()
    with get_conn() as conn:
        row = _fetchone(
            conn,
            "SELECT meta_json FROM ticker_meta WHERE symbol = ?",
            (clean_sym,),
        )
        if not row:
            return None
        try:
            data = json.loads(row["meta_json"])
            if isinstance(data, dict):
                return {str(k): str(v) for k, v in data.items()}
        except Exception:
            return None
    return None


def save_cached_ticker_meta(symbol: str, meta: dict[str, str]) -> None:
    clean_sym = symbol.upper().strip()
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = json.dumps(meta, ensure_ascii=False)
    with get_conn() as conn:
        if is_postgres():
            conn.execute(
                """
                INSERT INTO ticker_meta (symbol, meta_json, updated_at)
                VALUES (%s, %s, %s)
                ON CONFLICT (symbol) DO UPDATE SET
                    meta_json = EXCLUDED.meta_json,
                    updated_at = EXCLUDED.updated_at
                """,
                (clean_sym, payload, now_iso),
            )
        else:
            conn.execute(
                """
                INSERT OR REPLACE INTO ticker_meta (symbol, meta_json, updated_at)
                VALUES (?, ?, ?)
                """,
                (clean_sym, payload, now_iso),
            )


def list_all_active_symbols() -> list[str]:
    with get_conn() as conn:
        rows = _fetchall(
            conn,
            "SELECT DISTINCT symbol FROM transactions WHERE type IN ('BUY', 'SELL') AND symbol != 'CASH'",
            (),
        )
        return sorted({str(r["symbol"]).upper().strip() for r in rows if r.get("symbol")})


# ---------------------------------------------------------------------------
# Price Target Alerts (per user)
# ---------------------------------------------------------------------------


def _serialize_alert(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "user_id": int(row["user_id"]),
        "symbol": str(row["symbol"]).upper(),
        "target_price": float(row["target_price"]),
        "direction": str(row["direction"] or "above"),
        "note": str(row["note"] or ""),
        "active": bool(row["active"]),
        "triggered": bool(row.get("triggered_at")),
        "triggered_at": row.get("triggered_at"),
        "triggered_price": float(row["triggered_price"]) if row.get("triggered_price") is not None else None,
        "notified_at": row.get("notified_at"),
        "created_at": str(row["created_at"]),
    }


def list_price_alerts(user_id: int) -> list[dict[str, Any]]:
    with get_conn() as conn:
        rows = _fetchall(
            conn,
            "SELECT * FROM price_alerts WHERE user_id = ? ORDER BY active DESC, triggered_at DESC, id DESC",
            (user_id,),
        )
        return [_serialize_alert(r) for r in rows]


def list_all_active_price_alerts() -> list[dict[str, Any]]:
    with get_conn() as conn:
        rows = _fetchall(
            conn,
            "SELECT * FROM price_alerts WHERE active = 1 ORDER BY id ASC",
        )
        return [_serialize_alert(r) for r in rows]


def create_price_alert(
    user_id: int,
    symbol: str,
    target_price: float,
    direction: str = "above",
    note: str = "",
) -> dict[str, Any]:
    clean_sym = symbol.upper().strip()
    if not clean_sym:
        raise ValueError("El símbolo es obligatorio")
    target = float(target_price)
    if target <= 0:
        raise ValueError("El precio objetivo debe ser mayor a 0")
    clean_dir = direction.lower().strip()
    if clean_dir not in {"above", "below"}:
        raise ValueError("La condición debe ser 'above' o 'below'")
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_conn() as conn:
        if is_postgres():
            row = _fetchone(
                conn,
                """
                INSERT INTO price_alerts (user_id, symbol, target_price, direction, note, active, created_at)
                VALUES (?, ?, ?, ?, ?, 1, ?)
                RETURNING *
                """,
                (user_id, clean_sym, target, clean_dir, note.strip(), now_iso),
            )
            assert row is not None
            return _serialize_alert(row)
        cur = conn.execute(
            """
            INSERT INTO price_alerts (user_id, symbol, target_price, direction, note, active, created_at)
            VALUES (?, ?, ?, ?, ?, 1, ?)
            """,
            (user_id, clean_sym, target, clean_dir, note.strip(), now_iso),
        )
        row = _fetchone(conn, "SELECT * FROM price_alerts WHERE id = ?", (cur.lastrowid,))
        assert row is not None
        return _serialize_alert(row)


def mark_price_alert_triggered(
    alert_id: int,
    triggered_price: float,
    mark_notified: bool = False,
) -> None:
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_conn() as conn:
        if mark_notified:
            conn.execute(
                _q(
                    """
                    UPDATE price_alerts
                    SET active = 0, triggered_at = COALESCE(triggered_at, ?),
                        triggered_price = COALESCE(triggered_price, ?),
                        notified_at = COALESCE(notified_at, ?)
                    WHERE id = ?
                    """
                ),
                (now_iso, float(triggered_price), now_iso, alert_id),
            )
        else:
            conn.execute(
                _q(
                    """
                    UPDATE price_alerts
                    SET active = 0, triggered_at = COALESCE(triggered_at, ?),
                        triggered_price = COALESCE(triggered_price, ?)
                    WHERE id = ?
                    """
                ),
                (now_iso, float(triggered_price), alert_id),
            )


def reset_price_alert(user_id: int, alert_id: int) -> dict[str, Any] | None:
    with get_conn() as conn:
        cur = conn.execute(
            _q(
                """
                UPDATE price_alerts
                SET active = 1, triggered_at = NULL, triggered_price = NULL, notified_at = NULL
                WHERE id = ? AND user_id = ?
                """
            ),
            (alert_id, user_id),
        )
        if cur.rowcount == 0:
            return None
        row = _fetchone(conn, "SELECT * FROM price_alerts WHERE id = ? AND user_id = ?", (alert_id, user_id))
        return _serialize_alert(row) if row else None


def delete_price_alert(user_id: int, alert_id: int) -> bool:
    with get_conn() as conn:
        cur = conn.execute(
            _q("DELETE FROM price_alerts WHERE id = ? AND user_id = ?"),
            (alert_id, user_id),
        )
        return cur.rowcount > 0
