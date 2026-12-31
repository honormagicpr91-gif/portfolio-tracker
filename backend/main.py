"""FastAPI backend server for the Investment Portfolio Tracker (multi-user + cloud ready)."""

from __future__ import annotations

import hmac
import io
import os
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

from fastapi import Depends, FastAPI, File, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from pydantic import BaseModel, Field

import company_profiles
import db
import earnings_ai
import importer
import market_data
import portfolio_engine

SESSION_COOKIE = "pt_session"
SESSION_MAX_AGE = 60 * 60 * 24 * 30  # 30 days

app = FastAPI(title="Portfolio Tracker API", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class RegisterIn(BaseModel):
    username: str = Field(..., min_length=2, max_length=40)
    display_name: str = Field(default="", max_length=60)
    password: str = Field(..., min_length=4, max_length=128)
    invite_code: str = Field(default="")


class LoginIn(BaseModel):
    username: str
    password: str


class TransactionIn(BaseModel):
    date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    type: str
    symbol: str = "CASH"
    shares: float = Field(default=0, ge=0)
    price: float = Field(default=0, ge=0)
    fee: float = Field(default=0, ge=0)
    currency: str = "USD"
    fx_rate: float | None = Field(default=None, gt=0)
    notes: str = ""


class SettingsIn(BaseModel):
    display_currency: str | None = None
    default_benchmark: str | None = None
    refresh_interval_sec: str | None = None
    finnhub_api_key: str | None = None
    ntfy_topic: str | None = None


class PriceAlertIn(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=20)
    target_price: float = Field(..., gt=0)
    direction: str = Field(default="above")
    note: str = Field(default="", max_length=120)


class BenchmarkIn(BaseModel):
    symbol: str
    name: str = ""


class PortfolioNameIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)


class ImportTextIn(BaseModel):
    text: str
    filename: str = "pasted.csv"


class ImportCommitIn(BaseModel):
    rows: list[TransactionIn]
    replace: bool = False
    replace_mode: str | None = None  # "append" | "replace_all" | "replace_cash"


def _get_invite_code() -> str:
    return os.environ.get("INVITE_CODE", "").strip()


def _extract_token(request: Request) -> str:
    cookie_token = request.cookies.get(SESSION_COOKIE, "")
    if cookie_token:
        return cookie_token
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return ""


def _set_session_cookie(request: Request, response: Response, token: str) -> None:
    is_https = (
        request.url.scheme == "https"
        or request.headers.get("x-forwarded-proto", "").lower() == "https"
    )
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        max_age=SESSION_MAX_AGE,
        httponly=True,
        samesite="lax",
        secure=is_https,
        path="/",
    )


def require_user(request: Request) -> dict[str, Any]:
    token = _extract_token(request)
    user = db.get_user_by_session(token)
    if not user:
        raise HTTPException(status_code=401, detail="Inicia sesión para ver tu portafolio.")
    return user


@app.on_event("startup")
def on_startup() -> None:
    db.init_db()
    threading.Thread(target=_background_warm_cache, daemon=True).start()


_ALERT_BG_LOCK = threading.Lock()
_LAST_ALERT_BG_CHECK = 0.0
_ALERT_BG_INTERVAL_SEC = 300.0  # Max 1 background push check every 5 minutes on /api/health
_NTFY_TOPIC_RE = re.compile(r"^[A-Za-z0-9_-]{3,80}$")


def _send_ntfy_push_detailed(topic: str, title: str, message: str) -> tuple[bool, str]:
    clean = (topic or "").strip()
    if not clean or not _NTFY_TOPIC_RE.match(clean):
        return False, "Canal inválido"
    safe_title = (title or "Alerta").encode("ascii", "ignore").decode("ascii").strip() or "Alerta"
    ntfy_token = os.environ.get("NTFY_TOKEN", "").strip().strip('"').strip("'")
    headers = {
        "Title": safe_title,
        "Priority": "high",
        "Tags": "bell,chart_with_upwards_trend",
        "User-Agent": "PortfolioTracker/1.0",
    }
    if ntfy_token:
        headers["Authorization"] = f"Bearer {ntfy_token}"
    last_err = "unknown"
    for attempt in range(2):
        try:
            resp = httpx.post(
                f"https://ntfy.sh/{clean}",
                content=message.encode("utf-8"),
                headers=headers,
                timeout=10.0,
            )
            if 200 <= resp.status_code < 300:
                return True, "ok"
            last_err = f"HTTP {resp.status_code}: {resp.text[:120]}"
            print(f"[ntfy] attempt {attempt + 1} failed: {last_err}")
        except Exception as exc:
            last_err = str(exc)
            print(f"[ntfy] attempt {attempt + 1} exception: {last_err}")
    return False, last_err


def _send_ntfy_push(topic: str, title: str, message: str) -> bool:
    ok, _ = _send_ntfy_push_detailed(topic, title, message)
    return ok


def _evaluate_alerts_list(
    alerts: list[dict[str, Any]],
    fx_rate: float = 1.0,
    display_currency: str = "USD",
    ntfy_topic: str = "",
) -> list[dict[str, Any]]:
    if not alerts:
        return []
    syms = sorted({a["symbol"] for a in alerts})
    quotes = market_data.get_quotes(syms)
    to_usd_rates = market_data.get_to_usd_rates(
        [str(q.get("currency") or "USD").strip() for q in quotes.values()]
    )

    enriched: list[dict[str, Any]] = []
    for a in alerts:
        sym = a["symbol"]
        q = quotes.get(sym, {})
        raw_p = q.get("price")
        q_cur = str(q.get("currency") or "USD").strip()
        q_to_usd = to_usd_rates.get(q_cur, to_usd_rates.get(q_cur.upper(), 1.0))
        cur_usd = float(raw_p) * q_to_usd if raw_p is not None else None
        target_usd = float(a["target_price"])
        direction = a["direction"]

        newly_triggered = False
        if a["active"] and cur_usd is not None and cur_usd > 0:
            if (direction == "above" and cur_usd >= target_usd) or (
                direction == "below" and cur_usd <= target_usd
            ):
                newly_triggered = True
                notified = False
                if ntfy_topic:
                    arrow = "subió a" if direction == "above" else "bajó a"
                    cur_disp = cur_usd * fx_rate
                    tgt_disp = target_usd * fx_rate
                    note_suffix = f" ({a['note']})" if a.get("note") else ""
                    notified = _send_ntfy_push(
                        ntfy_topic,
                        title=f"Alerta de precio: {sym}",
                        message=(
                            f"{sym} {arrow} {display_currency} {cur_disp:,.2f} "
                            f"(objetivo: {display_currency} {tgt_disp:,.2f}){note_suffix}"
                        ),
                    )
                db.mark_price_alert_triggered(a["id"], cur_usd, mark_notified=notified)
                a = {
                    **a,
                    "active": False,
                    "triggered": True,
                    "triggered_at": datetime.now(timezone.utc).isoformat(),
                    "triggered_price": cur_usd,
                }

        cur_disp = round(cur_usd * fx_rate, 4) if cur_usd is not None else None
        tgt_disp = round(target_usd * fx_rate, 4)
        trig_disp = (
            round(float(a["triggered_price"]) * fx_rate, 4)
            if a.get("triggered_price") is not None
            else None
        )
        distance_pct = (
            round(((target_usd / cur_usd) - 1.0) * 100.0, 2)
            if (cur_usd is not None and cur_usd > 0)
            else None
        )
        enriched.append(
            {
                **a,
                "name": str(q.get("name") or sym),
                "target_price": tgt_disp,
                "current_price": cur_disp,
                "triggered_price": trig_disp,
                "distance_pct": distance_pct,
                "newly_triggered": newly_triggered,
            }
        )
    return enriched


def _background_check_all_alerts() -> None:
    try:
        active_alerts = db.list_all_active_price_alerts()
        if not active_alerts:
            return
        by_user: dict[int, list[dict[str, Any]]] = {}
        for a in active_alerts:
            by_user.setdefault(a["user_id"], []).append(a)
        for uid, user_alerts in by_user.items():
            settings = db.get_settings(user_id=uid)
            topic = settings.get("ntfy_topic", "").strip()
            if not topic:
                continue
            cur = settings.get("display_currency", "USD")
            fx = market_data.get_fx_rate(cur)
            _evaluate_alerts_list(user_alerts, fx_rate=fx, display_currency=cur, ntfy_topic=topic)
    except Exception:
        pass


def _background_warm_cache() -> None:
    try:
        syms = db.list_all_active_symbols()
        warm_syms = sorted(set(syms) | {"^GSPC", "SPY", "QQQ", "^DJI", "^VIX"})
        if warm_syms:
            market_data.get_quotes(warm_syms)
            market_data.get_histories(warm_syms, timeframe="1Y")
        market_data.get_fx_rate("MXN")
        market_data.get_market_pulse()
    except Exception:
        pass


@app.get("/api/health")
def health() -> dict[str, Any]:
    global _LAST_ALERT_BG_CHECK
    now = time.time()
    if now - _LAST_ALERT_BG_CHECK >= _ALERT_BG_INTERVAL_SEC:
        with _ALERT_BG_LOCK:
            if now - _LAST_ALERT_BG_CHECK >= _ALERT_BG_INTERVAL_SEC:
                _LAST_ALERT_BG_CHECK = now
                threading.Thread(target=_background_check_all_alerts, daemon=True).start()
                threading.Thread(target=_background_warm_cache, daemon=True).start()
    return {
        "status": "ok",
        "database": "postgres" if db.is_postgres() else "sqlite",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


# ---------------------------------------------------------------------------
# Auth Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/auth/status")
def auth_status(request: Request) -> dict[str, Any]:
    token = _extract_token(request)
    user = db.get_user_by_session(token) if token else None
    user_count = db.count_users()
    legacy_tx_count = db.count_all_transactions() if user_count == 0 else 0
    return {
        "authenticated": user is not None,
        "user": user,
        "has_users": user_count > 0,
        "legacy_tx_count": legacy_tx_count,
        "requires_invite_code": bool(_get_invite_code()),
    }


@app.post("/api/auth/register", status_code=201)
def auth_register(payload: RegisterIn, request: Request, response: Response) -> dict[str, Any]:
    expected_code = _get_invite_code()
    if expected_code:
        if not hmac.compare_digest(payload.invite_code.strip(), expected_code):
            raise HTTPException(status_code=403, detail="Código de invitación incorrecto.")

    try:
        user = db.create_user(
            username=payload.username,
            display_name=payload.display_name,
            password=payload.password,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    token = db.create_session(user["id"])
    _set_session_cookie(request, response, token)
    return {"user": user, "authenticated": True}


@app.post("/api/auth/login")
def auth_login(payload: LoginIn, request: Request, response: Response) -> dict[str, Any]:
    user = db.authenticate_user(payload.username, payload.password)
    if not user:
        raise HTTPException(status_code=401, detail="Usuario o contraseña incorrectos.")
    token = db.create_session(user["id"])
    _set_session_cookie(request, response, token)
    return {"user": user, "authenticated": True}


@app.post("/api/auth/logout")
def auth_logout(request: Request, response: Response) -> dict[str, bool]:
    token = _extract_token(request)
    if token:
        db.delete_session(token)
    response.delete_cookie(key=SESSION_COOKIE, path="/")
    return {"logged_out": True}


# ---------------------------------------------------------------------------
# Multi-Portfolio Management (per logged-in user)
# ---------------------------------------------------------------------------


@app.get("/api/portfolios")
def list_user_portfolios(user: dict[str, Any] = Depends(require_user)) -> list[dict[str, Any]]:
    return db.list_portfolios(user_id=user["id"])


@app.post("/api/portfolios", status_code=201)
def create_user_portfolio(
    payload: PortfolioNameIn,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    try:
        return db.create_portfolio(user_id=user["id"], name=payload.name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.put("/api/portfolios/{portfolio_id}")
def rename_user_portfolio(
    portfolio_id: int,
    payload: PortfolioNameIn,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    try:
        updated = db.rename_portfolio(user_id=user["id"], portfolio_id=portfolio_id, name=payload.name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not updated:
        raise HTTPException(status_code=404, detail="Portafolio no encontrado")
    return updated


@app.delete("/api/portfolios/{portfolio_id}")
def delete_user_portfolio(
    portfolio_id: int,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, bool]:
    try:
        deleted = db.delete_portfolio(user_id=user["id"], portfolio_id=portfolio_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not deleted:
        raise HTTPException(status_code=404, detail="Portafolio no encontrado")
    return {"deleted": True}


# ---------------------------------------------------------------------------
# Portfolio & Market Endpoints (strictly scoped per logged-in user + portfolio_id)
# ---------------------------------------------------------------------------


def _collect_currencies(
    txs: list[dict[str, Any]],
    quotes: dict[str, dict[str, Any]],
    dividends: dict[str, list[dict[str, Any]]] | None = None,
) -> list[str]:
    currencies: set[str] = {"USD"}
    for t in txs:
        cur = t.get("currency")
        if cur:
            currencies.add(str(cur).strip())
    for q in quotes.values():
        cur = q.get("currency")
        if cur:
            currencies.add(str(cur).strip())
    if dividends:
        for ev_list in dividends.values():
            for ev in ev_list:
                cur = ev.get("currency")
                if cur:
                    currencies.add(str(cur).strip())
    return sorted(currencies)


@app.get("/api/portfolio")
def get_portfolio(
    portfolio_id: int | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    uid = user["id"]
    settings = db.get_settings(user_id=uid)
    try:
        txs = db.list_transactions(user_id=uid, portfolio_id=portfolio_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    symbols = portfolio_engine.get_open_symbols(txs)
    all_asset_symbols = sorted(
        {t["symbol"] for t in txs if t["type"] in {"BUY", "SELL"} and t["symbol"] != "CASH"}
    )
    quotes = market_data.get_quotes(symbols, finnhub_api_key=settings.get("finnhub_api_key", ""))
    splits = market_data.get_splits(all_asset_symbols)
    dividends = market_data.get_dividends(all_asset_symbols)
    currency = settings.get("display_currency", "USD")
    fx_rate = market_data.get_fx_rate(currency)
    usd_to_mxn = fx_rate if currency.upper() == "MXN" else market_data.get_fx_rate("MXN")
    to_usd_rates = market_data.get_to_usd_rates(_collect_currencies(txs, quotes, dividends))
    computed = portfolio_engine.compute_portfolio_state(
        txs,
        quotes,
        fx_rate=fx_rate,
        splits_by_symbol=splits,
        to_usd_rates=to_usd_rates,
        dividends_by_symbol=dividends,
        usd_to_mxn=usd_to_mxn,
    )

    sources = {q.get("source") for q in quotes.values()}
    unavailable_count = sum(1 for q in quotes.values() if q.get("source") == "unavailable")
    return {
        **computed,
        "display_currency": currency,
        "last_updated": datetime.now(timezone.utc).isoformat(),
        "data_sources": sorted(s for s in sources if s),
        "unavailable_quotes": unavailable_count,
        "transaction_count": len(txs),
    }


@app.get("/api/performance")
def get_performance(
    timeframe: str = Query(default="1Y"),
    benchmarks: str = Query(default="^GSPC"),
    include_pre_post: bool = Query(default=True),
    portfolio_id: int | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    uid = user["id"]
    settings = db.get_settings(user_id=uid)
    try:
        txs = db.list_transactions(user_id=uid, portfolio_id=portfolio_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    bench_list = [b.strip().upper() for b in benchmarks.split(",") if b.strip()] or ["^GSPC"]
    asset_symbols = sorted(
        {t["symbol"] for t in txs if t["type"] in {"BUY", "SELL"} and t["symbol"] != "CASH"}
    )
    all_symbols = sorted(set(asset_symbols) | set(bench_list))
    trade_dates = [t["date"] for t in txs if t["type"] in {"BUY", "SELL"} and t.get("date")]
    first_tx_date = min(trade_dates) if trade_dates else None
    histories = market_data.get_histories(
        all_symbols,
        timeframe=timeframe,
        start_date=first_tx_date,
        include_pre_post=(include_pre_post and timeframe.upper() == "1D"),
    )
    splits = market_data.get_splits(asset_symbols)
    dividends = market_data.get_dividends(asset_symbols)
    quotes = market_data.get_quotes(asset_symbols, finnhub_api_key=settings.get("finnhub_api_key", ""))
    currency = settings.get("display_currency", "USD")
    fx_rate = market_data.get_fx_rate(currency)
    usd_to_mxn = fx_rate if currency.upper() == "MXN" else market_data.get_fx_rate("MXN")
    to_usd_rates = market_data.get_to_usd_rates(_collect_currencies(txs, quotes, dividends))
    result = portfolio_engine.compute_performance_series(
        transactions=txs,
        histories=histories,
        benchmarks=bench_list,
        timeframe=timeframe,
        fx_rate=fx_rate,
        splits_by_symbol=splits,
        quotes=quotes,
        to_usd_rates=to_usd_rates,
        dividends_by_symbol=dividends,
    )
    return {
        **result,
        "display_currency": currency,
        "usd_to_mxn": round(usd_to_mxn, 4),
        "benchmarks_requested": bench_list,
    }


@app.get("/api/analytics")
def get_analytics(
    portfolio_id: int | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    uid = user["id"]
    settings = db.get_settings(user_id=uid)
    try:
        txs = db.list_transactions(user_id=uid, portfolio_id=portfolio_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    asset_symbols = sorted(
        {t["symbol"] for t in txs if t["type"] in {"BUY", "SELL"} and t["symbol"] != "CASH"}
    )
    all_symbols = sorted(set(asset_symbols) | {"^GSPC"})
    trade_dates = [t["date"] for t in txs if t["type"] in {"BUY", "SELL"} and t.get("date")]
    first_tx_date = min(trade_dates) if trade_dates else None
    histories = market_data.get_histories(all_symbols, timeframe="ALL", start_date=first_tx_date)
    splits = market_data.get_splits(asset_symbols)
    dividends = market_data.get_dividends(asset_symbols)
    quotes = market_data.get_quotes(asset_symbols, finnhub_api_key=settings.get("finnhub_api_key", ""))
    currency = settings.get("display_currency", "USD")
    fx_rate = market_data.get_fx_rate(currency)
    to_usd_rates = market_data.get_to_usd_rates(_collect_currencies(txs, quotes, dividends))
    analytics = portfolio_engine.compute_analytics(
        transactions=txs,
        histories=histories,
        quotes=quotes,
        fx_rate=fx_rate,
        splits_by_symbol=splits,
        to_usd_rates=to_usd_rates,
        dividends_by_symbol=dividends,
    )
    return {
        **analytics,
        "display_currency": currency,
    }


@app.get("/api/alerts")
def list_alerts(user: dict[str, Any] = Depends(require_user)) -> list[dict[str, Any]]:
    uid = user["id"]
    settings = db.get_settings(user_id=uid)
    currency = settings.get("display_currency", "USD")
    fx_rate = market_data.get_fx_rate(currency)
    alerts = db.list_price_alerts(user_id=uid)
    return _evaluate_alerts_list(
        alerts,
        fx_rate=fx_rate,
        display_currency=currency,
        ntfy_topic=settings.get("ntfy_topic", ""),
    )


@app.post("/api/alerts", status_code=201)
def create_alert(
    payload: PriceAlertIn,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    uid = user["id"]
    settings = db.get_settings(user_id=uid)
    currency = settings.get("display_currency", "USD")
    fx_rate = market_data.get_fx_rate(currency)
    target_usd = float(payload.target_price) / fx_rate if fx_rate > 0 else float(payload.target_price)
    try:
        created = db.create_price_alert(
            user_id=uid,
            symbol=payload.symbol,
            target_price=target_usd,
            direction=payload.direction,
            note=payload.note,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    evaluated = _evaluate_alerts_list(
        [created],
        fx_rate=fx_rate,
        display_currency=currency,
        ntfy_topic=settings.get("ntfy_topic", ""),
    )
    return evaluated[0] if evaluated else created


@app.post("/api/alerts/{alert_id}/reset")
def reset_alert(alert_id: int, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    updated = db.reset_price_alert(user_id=user["id"], alert_id=alert_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Alerta no encontrada")
    settings = db.get_settings(user_id=user["id"])
    currency = settings.get("display_currency", "USD")
    fx_rate = market_data.get_fx_rate(currency)
    evaluated = _evaluate_alerts_list([updated], fx_rate=fx_rate, display_currency=currency)
    return evaluated[0] if evaluated else updated


@app.delete("/api/alerts/{alert_id}")
def delete_alert(alert_id: int, user: dict[str, Any] = Depends(require_user)) -> dict[str, bool]:
    deleted = db.delete_price_alert(user_id=user["id"], alert_id=alert_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Alerta no encontrada")
    return {"deleted": True}


@app.post("/api/alerts/test-push")
def test_alert_push(user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    settings = db.get_settings(user_id=user["id"])
    topic = settings.get("ntfy_topic", "").strip()
    if not topic:
        raise HTTPException(status_code=400, detail="Primero guarda un canal de ntfy.sh.")
    if not _NTFY_TOPIC_RE.match(topic):
        raise HTTPException(
            status_code=400,
            detail="El canal solo puede contener letras, números, guiones y guiones bajos (3-80 caracteres).",
        )
    ok, detail = _send_ntfy_push_detailed(
        topic,
        title="Prueba de alerta - Portafolio",
        message="Las notificaciones al celular están conectadas y funcionando correctamente.",
    )
    if not ok:
        raise HTTPException(
            status_code=502,
            detail=f"No se pudo enviar la notificación a ntfy.sh ({detail}).",
        )
    return {"sent": True, "topic": topic}


@app.get("/api/asset/{symbol}")
def get_asset_detail(
    symbol: str,
    timeframe: str = Query(default="1Y"),
    benchmark: str = Query(default="^GSPC"),
    include_pre_post: bool = Query(default=True),
    portfolio_id: int | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    uid = user["id"]
    clean_sym = symbol.upper().strip()
    clean_bench = benchmark.upper().strip() or "^GSPC"
    settings = db.get_settings(user_id=uid)
    try:
        txs = [
            t
            for t in db.list_transactions(user_id=uid, portfolio_id=portfolio_id)
            if t["symbol"] == clean_sym
        ]
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    quotes = market_data.get_quotes([clean_sym, clean_bench], finnhub_api_key=settings.get("finnhub_api_key", ""))
    asset_start = "1990-01-01" if timeframe.upper() in {"ALL", "TODO", "MAX"} else None
    histories = market_data.get_histories(
        [clean_sym, clean_bench],
        timeframe=timeframe,
        start_date=asset_start,
        include_pre_post=(include_pre_post and timeframe.upper() == "1D"),
    )
    splits = market_data.get_splits([clean_sym])
    histories = portfolio_engine.normalize_histories_for_splits(histories, splits)
    to_usd_rates = market_data.get_to_usd_rates(_collect_currencies(txs, quotes))
    adjusted_txs, applied_splits = portfolio_engine.adjust_transactions_for_splits(
        transactions=txs,
        splits_by_symbol=splits,
        quotes=quotes,
        histories=histories,
        to_usd_rates=to_usd_rates,
    )
    fx_rate = market_data.get_fx_rate(settings.get("display_currency", "USD"))

    raw_quote = quotes.get(clean_sym, {})
    quote_to_usd = to_usd_rates.get(str(raw_quote.get("currency") or "USD").strip(), 1.0)
    normalized_quote = dict(raw_quote)
    if normalized_quote.get("price") is not None:
        normalized_quote["price"] = round(float(normalized_quote["price"]) * quote_to_usd, 4)
    if normalized_quote.get("previous_close") is not None:
        normalized_quote["previous_close"] = round(float(normalized_quote["previous_close"]) * quote_to_usd, 4)
    if normalized_quote.get("extended_price") is not None:
        normalized_quote["extended_price"] = round(float(normalized_quote["extended_price"]) * quote_to_usd, 4)

    normalized_txs: list[dict[str, Any]] = []
    for tx in adjusted_txs:
        tx_cur = str(tx.get("currency") or "USD").strip()
        tx_to_usd = to_usd_rates.get(tx_cur, to_usd_rates.get(tx_cur.upper(), 1.0))
        normalized_txs.append(
            {
                **tx,
                "price": round(float(tx.get("price", 0) or 0) * tx_to_usd, 6),
                "fee": round(float(tx.get("fee", 0) or 0) * tx_to_usd, 6),
            }
        )

    asset_hist = histories.get(clean_sym, [])
    bench_hist = histories.get(clean_bench, [])
    bench_map = {p["ts"]: p["close"] for p in bench_hist}

    series: list[dict[str, Any]] = []
    if asset_hist:
        raw_prev = raw_quote.get("previous_close")
        base_asset = (
            float(raw_prev)
            if (timeframe.upper() == "1D" and raw_prev is not None and float(raw_prev) > 0)
            else asset_hist[0]["close"]
        )
        raw_bench_prev = (quotes.get(clean_bench) or {}).get("previous_close")
        base_bench: float | None = (
            float(raw_bench_prev)
            if (timeframe.upper() == "1D" and raw_bench_prev is not None and float(raw_bench_prev) > 0)
            else None
        )
        for pt in asset_hist:
            ts = pt["ts"]
            close = pt["close"]
            b_close = bench_map.get(ts)
            if b_close is not None and base_bench is None:
                base_bench = b_close
            asset_pct = ((close / base_asset) - 1.0) * 100.0 if base_asset else 0.0
            bench_pct = ((b_close / base_bench) - 1.0) * 100.0 if (b_close and base_bench) else None
            pt_out: dict[str, Any] = {
                "ts": ts,
                "price": round(close * quote_to_usd * fx_rate, 4),
                "asset_pct": round(asset_pct, 2),
                "benchmark_pct": round(bench_pct, 2) if bench_pct is not None else None,
            }
            if pt.get("session"):
                pt_out["session"] = pt["session"]
            series.append(pt_out)

    return {
        "symbol": clean_sym,
        "benchmark": clean_bench,
        "timeframe": timeframe,
        "display_currency": settings.get("display_currency", "USD"),
        "quote": normalized_quote,
        "series": series,
        "transactions": normalized_txs,
        "splits_applied": applied_splits.get(clean_sym, []),
        "earnings": market_data.get_earnings_calendar([clean_sym]).get(clean_sym),
    }


@app.get("/api/asset/{symbol}/profile")
def get_asset_profile(
    symbol: str,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    clean_sym = symbol.upper().strip()
    settings = db.get_settings(user_id=user["id"])
    quotes = market_data.get_quotes(
        [clean_sym],
        finnhub_api_key=settings.get("finnhub_api_key", ""),
    )
    quote_meta = quotes.get(clean_sym, {})
    return company_profiles.get_or_generate_profile(clean_sym, quote_meta)


@app.get("/api/asset/{symbol}/earnings-analysis")
def get_asset_earnings_analysis(
    symbol: str,
    mode: str = Query(default="auto"),
    refresh: bool = Query(default=False),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    clean_sym = symbol.upper().strip()
    settings = db.get_settings(user_id=user["id"])
    quotes = market_data.get_quotes(
        [clean_sym],
        finnhub_api_key=settings.get("finnhub_api_key", ""),
    )
    quote_meta = quotes.get(clean_sym, {})
    return earnings_ai.get_earnings_analysis(
        clean_sym,
        quote_meta,
        mode=mode,
        refresh=refresh,
    )


class AssetAskIn(BaseModel):
    question: str = Field(..., min_length=1, max_length=1500)
    history: list[dict[str, str]] = Field(default_factory=list)


@app.post("/api/asset/{symbol}/ask")
def ask_asset_question(
    symbol: str,
    payload: AssetAskIn,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    clean_sym = symbol.upper().strip()
    settings = db.get_settings(user_id=user["id"])
    quotes = market_data.get_quotes(
        [clean_sym],
        finnhub_api_key=settings.get("finnhub_api_key", ""),
    )
    quote_meta = quotes.get(clean_sym, {})
    return company_profiles.ask_about_company(
        clean_sym,
        quote_meta,
        question=payload.question,
        history=payload.history,
    )


@app.get("/api/earnings-calendar")
def get_earnings_calendar(
    portfolio_id: int | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    uid = user["id"]
    try:
        txs = db.list_transactions(user_id=uid, portfolio_id=portfolio_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    open_symbols = portfolio_engine.get_open_symbols(txs)
    earnings_map = market_data.get_earnings_calendar(open_symbols)
    items = [earnings_map[sym] for sym in open_symbols if sym in earnings_map]
    items.sort(
        key=lambda row: (
            row.get("earnings_date") is None,
            row.get("days_until") if row.get("days_until") is not None else 999999,
            row.get("symbol", ""),
        )
    )
    return {
        "items": items,
        "count": len(items),
    }


@app.get("/api/transactions")
def list_transactions(
    portfolio_id: int | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> list[dict[str, Any]]:
    try:
        return db.list_transactions(user_id=user["id"], portfolio_id=portfolio_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/transactions", status_code=201)
def create_transaction(
    payload: TransactionIn,
    portfolio_id: int | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    try:
        return db.create_transaction(
            payload.model_dump(),
            user_id=user["id"],
            portfolio_id=portfolio_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.put("/api/transactions/{tx_id}")
def update_transaction(
    tx_id: int,
    payload: TransactionIn,
    portfolio_id: int | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    try:
        updated = db.update_transaction(
            tx_id,
            payload.model_dump(),
            user_id=user["id"],
            portfolio_id=portfolio_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not updated:
        raise HTTPException(status_code=404, detail="Transacción no encontrada")
    return updated


@app.delete("/api/transactions/{tx_id}")
def delete_transaction(
    tx_id: int,
    portfolio_id: int | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, bool]:
    try:
        deleted = db.delete_transaction(tx_id, user_id=user["id"], portfolio_id=portfolio_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if not deleted:
        raise HTTPException(status_code=404, detail="Transacción no encontrada")
    return {"deleted": True}


@app.post("/api/transactions/seed")
def seed_transactions(
    portfolio_id: int | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    try:
        created = db.seed_demo_transactions(user_id=user["id"], portfolio_id=portfolio_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"seeded": len(created)}


@app.delete("/api/transactions")
def clear_all_transactions(
    portfolio_id: int | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, bool]:
    try:
        db.clear_transactions(user_id=user["id"], portfolio_id=portfolio_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"cleared": True}


@app.post("/api/import/preview-file")
async def preview_import_file(
    file: UploadFile = File(...),
    _user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    raw = await file.read()
    return importer.parse_transactions_data(raw, filename=file.filename or "import.csv")


@app.post("/api/import/preview-text")
def preview_import_text(
    payload: ImportTextIn,
    _user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    return importer.parse_transactions_data(payload.text, filename=payload.filename)


@app.post("/api/import/commit")
def commit_import(
    payload: ImportCommitIn,
    portfolio_id: int | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, int]:
    mode = (payload.replace_mode or ("replace_all" if payload.replace else "append")).lower()
    replace_all = mode == "replace_all"
    replace_types = ["DEPOSIT", "WITHDRAWAL"] if mode == "replace_cash" else None
    try:
        count = db.create_transactions_bulk(
            [row.model_dump() for row in payload.rows],
            replace=replace_all,
            replace_types=replace_types,
            user_id=user["id"],
            portfolio_id=portfolio_id,
        )
        return {"imported": count}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/export/excel")
def export_portfolio_excel(
    portfolio_id: int | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> StreamingResponse:
    """Generate a clean .xlsx workbook with Sheet 1 (Fondeo MXN-USD) and Sheet 2 (Operaciones)."""
    try:
        txs = db.list_transactions(user_id=user["id"], portfolio_id=portfolio_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    live_mxn = market_data.get_fx_rate("MXN")
    cash_txs = [t for t in txs if t["type"] in {"DEPOSIT", "WITHDRAWAL"}]
    trade_txs = [t for t in txs if t["type"] not in {"DEPOSIT", "WITHDRAWAL"}]

    wb = Workbook()
    ws = wb.active
    ws.title = "Fondeo MXN - USD"

    header_fill = PatternFill("solid", fgColor="121417")
    summary_fill = PatternFill("solid", fgColor="E2F0D9")
    net_fill = PatternFill("solid", fgColor="C6E0B4")
    wit_fill = PatternFill("solid", fgColor="FFF1EC")
    title_font = Font(name="Calibri", size=14, bold=True, color="121417")
    hdr_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    bold_font = Font(name="Calibri", size=11, bold=True, color="121417")
    reg_font = Font(name="Calibri", size=10.5, color="1E2125")
    green_font = Font(name="Calibri", size=10.5, bold=True, color="007A03")
    red_font = Font(name="Calibri", size=10.5, bold=True, color="C43800")
    thin_border = Border(
        left=Side(style="thin", color="D0D7DE"),
        right=Side(style="thin", color="D0D7DE"),
        top=Side(style="thin", color="D0D7DE"),
        bottom=Side(style="thin", color="D0D7DE"),
    )

    ws["A1"] = "Registro Limpio de Fondeo y Retiros (MXN -> USD)"
    ws["A1"].font = title_font

    for col, title in enumerate(["Resumen", "Operaciones", "Total USD", "TC Promedio", "Total MXN"], start=1):
        c = ws.cell(row=3, column=col, value=title)
        c.fill = header_fill
        c.font = hdr_font
        c.alignment = Alignment(horizontal="center" if col > 1 else "left", vertical="center")

    start_row = 9
    end_row = max(start_row, start_row + len(cash_txs) - 1)
    summary_defs = [
        ("Total Depositado", f'=COUNTIF(B{start_row}:B{end_row},"Depósito")', f'=SUMIF(C{start_row}:C{end_row},">0")', "=IF(C4<>0,E4/C4,0)", f'=SUMIF(E{start_row}:E{end_row},">0")', summary_fill, bold_font),
        ("Total Retirado", f'=COUNTIF(B{start_row}:B{end_row},"Retiro")', f'=SUMIF(C{start_row}:C{end_row},"<0")', "=IF(C5<>0,E5/C5,0)", f'=SUMIF(E{start_row}:E{end_row},"<0")', wit_fill, red_font),
        ("Neto Transferido (Real)", f'=COUNT(C{start_row}:C{end_row})', "=C4+C5", "=IF(C6<>0,E6/C6,0)", "=E4+E5", net_fill, bold_font),
    ]
    for idx, (label, cnt_f, usd_f, fx_f, mxn_f, fill, fnt) in enumerate(summary_defs, start=4):
        ws.cell(row=idx, column=1, value=label)
        ws.cell(row=idx, column=2, value=cnt_f)
        ws.cell(row=idx, column=3, value=usd_f)
        ws.cell(row=idx, column=4, value=fx_f)
        ws.cell(row=idx, column=5, value=mxn_f)
        for col in range(1, 6):
            cell = ws.cell(row=idx, column=col)
            cell.fill = fill
            cell.font = fnt
            cell.border = thin_border
        ws.cell(row=idx, column=2).alignment = Alignment(horizontal="center")
        ws.cell(row=idx, column=3).number_format = "$#,##0.00;($#,##0.00)"
        ws.cell(row=idx, column=4).number_format = "0.0000"
        ws.cell(row=idx, column=5).number_format = "$#,##0.00;($#,##0.00)"

    for col, h in enumerate(["Fecha", "Tipo", "USD", "Tipo de cambio", "Total MXN", "Notas"], start=1):
        cell = ws.cell(row=8, column=col, value=h)
        cell.fill = header_fill
        cell.font = hdr_font
        cell.alignment = Alignment(
            horizontal="center" if col in {1, 2} else ("right" if col in {3, 4, 5} else "left"),
            vertical="center",
        )

    for i, tx in enumerate(cash_txs):
        r = start_row + i
        is_dep = tx["type"] == "DEPOSIT"
        usd_val = float(tx.get("price", 0) or 0) * (1.0 if is_dep else -1.0)
        fx_val = float(tx["fx_rate"]) if (tx.get("fx_rate") and float(tx["fx_rate"]) > 0) else live_mxn
        try:
            dt_val: Any = datetime.strptime(str(tx["date"])[:10], "%Y-%m-%d").date()
        except ValueError:
            dt_val = str(tx["date"])[:10]

        c_date = ws.cell(row=r, column=1, value=dt_val)
        c_date.number_format = "yyyy-mm-dd"
        c_date.alignment = Alignment(horizontal="center")

        c_tipo = ws.cell(row=r, column=2, value="Depósito" if is_dep else "Retiro")
        c_tipo.alignment = Alignment(horizontal="center")
        c_tipo.font = green_font if is_dep else red_font

        c_usd = ws.cell(row=r, column=3, value=round(usd_val, 2))
        c_usd.number_format = "#,##0.00;(#,##0.00)"

        c_fx = ws.cell(row=r, column=4, value=round(fx_val, 4))
        c_fx.number_format = "0.0000"

        c_mxn = ws.cell(row=r, column=5, value=f"=C{r}*D{r}")
        c_mxn.number_format = "$#,##0.00;($#,##0.00)"

        ws.cell(row=r, column=6, value=str(tx.get("notes") or ""))
        for col in range(1, 7):
            cell = ws.cell(row=r, column=col)
            cell.border = thin_border
            if col != 2:
                cell.font = reg_font
            if not is_dep:
                cell.fill = wit_fill

    ws.freeze_panes = "A9"
    for idx, w in enumerate([14, 13, 15, 16, 18, 28], start=1):
        ws.column_dimensions[get_column_letter(idx)].width = w

    # Sheet 2: Stock/ETF/Dividend Trades
    ws2 = wb.create_sheet("Operaciones")
    t_headers = ["Fecha", "Tipo", "Ticker", "Cantidad", "Precio", "Moneda", "Comision", "Notas"]
    for col, h in enumerate(t_headers, start=1):
        c = ws2.cell(row=1, column=col, value=h)
        c.fill = header_fill
        c.font = hdr_font
    type_es = {"BUY": "Compra", "SELL": "Venta", "DIVIDEND": "Dividendo"}
    for i, tx in enumerate(trade_txs, start=2):
        ws2.cell(row=i, column=1, value=str(tx.get("date", ""))[:10])
        ws2.cell(row=i, column=2, value=type_es.get(tx["type"], tx["type"]))
        ws2.cell(row=i, column=3, value=tx.get("symbol", ""))
        ws2.cell(row=i, column=4, value=float(tx.get("shares", 0) or 0))
        ws2.cell(row=i, column=5, value=float(tx.get("price", 0) or 0))
        ws2.cell(row=i, column=6, value=tx.get("currency", "USD"))
        ws2.cell(row=i, column=7, value=float(tx.get("fee", 0) or 0))
        ws2.cell(row=i, column=8, value=tx.get("notes", ""))
    ws2.freeze_panes = "A2"
    for idx, w in enumerate([13, 12, 12, 13, 13, 10, 12, 28], start=1):
        ws2.column_dimensions[get_column_letter(idx)].width = w

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="Fondeo_y_Movimientos.xlsx"'},
    )


@app.get("/api/search")
def search_tickers(
    q: str = Query(default=""),
    _user: dict[str, Any] = Depends(require_user),
) -> list[dict[str, str]]:
    return market_data.search_tickers(q)


@app.get("/api/market-pulse")
def get_market_pulse(user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    settings = db.get_settings(user_id=user["id"])
    return market_data.get_market_pulse(finnhub_api_key=settings.get("finnhub_api_key", ""))


@app.get("/api/benchmarks")
def get_benchmarks(user: dict[str, Any] = Depends(require_user)) -> list[dict[str, str]]:
    return db.list_benchmarks(user_id=user["id"])


@app.post("/api/benchmarks", status_code=201)
def add_benchmark(
    payload: BenchmarkIn,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, str]:
    if not payload.symbol.strip():
        raise HTTPException(status_code=400, detail="El símbolo es obligatorio")
    return db.add_benchmark(payload.symbol, payload.name, user_id=user["id"])


@app.delete("/api/benchmarks/{symbol}")
def delete_benchmark(
    symbol: str,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, bool]:
    deleted = db.delete_benchmark(symbol, user_id=user["id"])
    return {"deleted": deleted}


@app.get("/api/settings")
def get_settings(user: dict[str, Any] = Depends(require_user)) -> dict[str, str]:
    return db.get_settings(user_id=user["id"])


@app.put("/api/settings")
def put_settings(
    payload: SettingsIn,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, str]:
    return db.update_settings(payload.model_dump(exclude_none=True), user_id=user["id"])


FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str) -> FileResponse:
        target = FRONTEND_DIST / full_path
        if full_path and target.exists() and target.is_file():
            headers = {"Cache-Control": "no-cache"} if full_path in {"sw.js", "manifest.json"} else None
            return FileResponse(str(target), headers=headers)
        return FileResponse(
            str(FRONTEND_DIST / "index.html"),
            headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
        )
