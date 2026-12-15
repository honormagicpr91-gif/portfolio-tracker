"""Market data provider using Yahoo Finance (keyless) and optional Finnhub real-time quotes."""

from __future__ import annotations

import math
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

import httpx
import yfinance as yf

_CACHE_LOCK = threading.Lock()
_QUOTE_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_LAST_GOOD_QUOTE: dict[str, dict[str, Any]] = {}
_META_CACHE: dict[str, tuple[float, dict[str, str]]] = {}
_HISTORY_CACHE: dict[tuple[str, str], tuple[float, list[dict[str, Any]]]] = {}
_SPLITS_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_PROXY_CACHE: dict[str, str | None] = {}
_FX_CACHE: dict[str, tuple[float, float]] = {}

QUOTE_TTL_SEC = 15.0
META_TTL_SEC = 3600.0 * 6
SPLITS_TTL_SEC = 3600.0 * 6
FX_TTL_SEC = 300.0

# Known OTC ADR -> same-issuer USD ordinary share proxy when Yahoo resets ADR history after a split
KNOWN_HISTORY_PROXIES: dict[str, str] = {
    "HESAY": "HESAF",
}

_YAHOO_HEADERS = {"User-Agent": "Mozilla/5.0"}


def _history_ttl(timeframe: str) -> float:
    return 60.0 if timeframe.upper() in {"1D", "1W", "1S"} else 600.0


def _clean_float(val: Any) -> float | None:
    if val is None:
        return None
    try:
        num = float(val)
        return None if (math.isnan(num) or math.isinf(num)) else num
    except (TypeError, ValueError):
        return None


def _extract_domain(url: Any) -> str:
    if not url or not isinstance(url, str):
        return ""
    try:
        parsed = urlparse(url if "://" in url else f"https://{url}")
        host = (parsed.netloc or "").lower().strip()
        if host.startswith("www."):
            host = host[4:]
        return host
    except Exception:
        return ""


def _get_metadata(symbol: str) -> dict[str, str]:
    now = time.time()
    with _CACHE_LOCK:
        cached = _META_CACHE.get(symbol)
        if cached and now - cached[0] < META_TTL_SEC:
            return cached[1]

    meta = {
        "name": symbol,
        "sector": "Otros",
        "currency": "USD",
        "market_state": "REGULAR",
        "country": "",
        "website_domain": "",
        "quote_type": "EQUITY",
    }
    try:
        ticker = yf.Ticker(symbol)
        info = ticker.info or {}
        quote_type = str(info.get("quoteType") or "EQUITY").upper()
        currency = str(info.get("currency") or "USD")
        country = str(info.get("country") or "").strip()
        if not country and quote_type == "ETF" and currency == "USD":
            country = "United States"
        meta["name"] = info.get("shortName") or info.get("longName") or symbol
        meta["sector"] = info.get("sector") or quote_type or "Otros"
        meta["currency"] = currency
        meta["market_state"] = info.get("marketState") or "REGULAR"
        meta["country"] = country
        meta["website_domain"] = _extract_domain(info.get("website"))
        meta["quote_type"] = quote_type
    except Exception:
        pass

    with _CACHE_LOCK:
        _META_CACHE[symbol] = (now, meta)
    return meta


def _fetch_finnhub_quote(symbol: str, api_key: str) -> dict[str, Any] | None:
    if not api_key or symbol.startswith("^") or "=" in symbol or "-" in symbol:
        return None
    try:
        resp = httpx.get(
            "https://finnhub.io/api/v1/quote",
            params={"symbol": symbol, "token": api_key},
            timeout=5.0,
        )
        if resp.status_code != 200:
            return None
        data = resp.json()
        price = _clean_float(data.get("c"))
        prev_close = _clean_float(data.get("pc"))
        if price is None or price <= 0:
            return None
        return {
            "price": price,
            "previous_close": prev_close if prev_close and prev_close > 0 else price,
            "source": "finnhub",
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
    except Exception:
        return None


def get_quotes(symbols: list[str], finnhub_api_key: str = "") -> dict[str, dict[str, Any]]:
    """Fetch current/latest market quotes for a list of ticker symbols."""
    clean_symbols = sorted({s.upper().strip() for s in symbols if s and s != "CASH"})
    if not clean_symbols:
        return {}

    now = time.time()
    results: dict[str, dict[str, Any]] = {}
    missing: list[str] = []

    with _CACHE_LOCK:
        for sym in clean_symbols:
            cached = _QUOTE_CACHE.get(sym)
            if cached and now - cached[0] < QUOTE_TTL_SEC:
                results[sym] = cached[1]
            else:
                missing.append(sym)

    still_missing: list[str] = []
    metas: dict[str, dict[str, str]] = {}

    for sym in missing:
        meta = _get_metadata(sym)
        metas[sym] = meta
        quote_data: dict[str, Any] | None = None

        if finnhub_api_key:
            fh = _fetch_finnhub_quote(sym, finnhub_api_key)
            if fh:
                quote_data = {
                    **fh,
                    "name": meta["name"],
                    "sector": meta["sector"],
                    "currency": meta["currency"],
                    "market_state": meta["market_state"],
                    "country": meta["country"],
                    "website_domain": meta["website_domain"],
                    "quote_type": meta["quote_type"],
                }

        if quote_data is None:
            try:
                ticker = yf.Ticker(sym)
                fi = ticker.fast_info
                price = _clean_float(getattr(fi, "last_price", None))
                prev_close = _clean_float(getattr(fi, "previous_close", None))
                if price is None:
                    hist = ticker.history(period="5d", interval="1d", auto_adjust=True)
                    if not hist.empty:
                        price = _clean_float(hist["Close"].iloc[-1])
                        if len(hist) > 1:
                            prev_close = _clean_float(hist["Close"].iloc[-2])
                if price is not None:
                    quote_data = {
                        "price": price,
                        "previous_close": prev_close if prev_close else price,
                        "name": meta["name"],
                        "sector": meta["sector"],
                        "currency": getattr(fi, "currency", None) or meta["currency"],
                        "market_state": meta["market_state"],
                        "country": meta["country"],
                        "website_domain": meta["website_domain"],
                        "quote_type": meta["quote_type"],
                        "source": "yahoo",
                        "updated_at": datetime.now(timezone.utc).isoformat(),
                    }
            except Exception:
                quote_data = None

        if quote_data is not None:
            results[sym] = quote_data
            with _CACHE_LOCK:
                _QUOTE_CACHE[sym] = (time.time(), quote_data)
                _LAST_GOOD_QUOTE[sym] = quote_data
        else:
            still_missing.append(sym)

    # Batch fallback via yf.download for any tickers whose fast_info failed transiently
    if still_missing:
        try:
            batch = yf.download(
                tickers=still_missing,
                period="5d",
                interval="1d",
                auto_adjust=True,
                progress=False,
                group_by="ticker",
                threads=True,
            )
            for sym in list(still_missing):
                sub = (
                    batch[sym]
                    if hasattr(batch.columns, "levels") and sym in batch.columns.get_level_values(0)
                    else (batch if len(still_missing) == 1 else None)
                )
                if sub is not None and not sub.empty:
                    closes = sub["Close"].dropna()
                    if not closes.empty:
                        price = _clean_float(closes.iloc[-1])
                        prev_close = _clean_float(closes.iloc[-2]) if len(closes) > 1 else price
                        if price is not None:
                            meta = metas[sym]
                            q = {
                                "price": price,
                                "previous_close": prev_close if prev_close else price,
                                "name": meta["name"],
                                "sector": meta["sector"],
                                "currency": meta["currency"],
                                "market_state": meta["market_state"],
                                "country": meta["country"],
                                "website_domain": meta["website_domain"],
                                "quote_type": meta["quote_type"],
                                "source": "yahoo",
                                "updated_at": datetime.now(timezone.utc).isoformat(),
                            }
                            results[sym] = q
                            with _CACHE_LOCK:
                                _QUOTE_CACHE[sym] = (time.time(), q)
                                _LAST_GOOD_QUOTE[sym] = q
                            still_missing.remove(sym)
        except Exception:
            pass

    for sym in still_missing:
        with _CACHE_LOCK:
            last_good = _LAST_GOOD_QUOTE.get(sym)
        if last_good is not None:
            results[sym] = {**last_good, "source": f"{last_good.get('source', 'yahoo')}-cached"}
        else:
            meta = metas[sym]
            results[sym] = {
                "price": None,
                "previous_close": None,
                "name": meta["name"],
                "sector": meta["sector"],
                "currency": meta["currency"],
                "market_state": "UNAVAILABLE",
                "country": meta["country"],
                "website_domain": meta["website_domain"],
                "quote_type": meta["quote_type"],
                "source": "unavailable",
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }

    return results


def _timeframe_params(timeframe: str) -> tuple[str, str]:
    tf = timeframe.upper()
    mapping = {
        "1D": ("5d", "15m"),
        "1W": ("1mo", "1h"),
        "1S": ("1mo", "1h"),
        "1M": ("1mo", "1d"),
        "3M": ("3mo", "1d"),
        "6M": ("6mo", "1d"),
        "YTD": ("ytd", "1d"),
        "1Y": ("1y", "1d"),
        "1A": ("1y", "1d"),
        "5Y": ("5y", "1d"),
        "5A": ("5y", "1d"),
        "ALL": ("max", "1d"),
        "TODO": ("max", "1d"),
    }
    return mapping.get(tf, ("1y", "1d"))


def _fetch_yahoo_v8_chart(sym: str, period: str, interval: str, is_intraday: bool, tf: str) -> list[dict[str, Any]]:
    """Direct Yahoo v8 chart API fetch (useful fallback when yf.download misses a symbol)."""
    try:
        resp = httpx.get(
            f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}",
            params={"range": period, "interval": interval},
            headers=_YAHOO_HEADERS,
            timeout=8.0,
        )
        if resp.status_code != 200:
            return []
        result = (resp.json().get("chart", {}).get("result") or [None])[0]
        if not result:
            return []
        timestamps = result.get("timestamp") or []
        indicators = result.get("indicators") or {}
        adj_list = (indicators.get("adjclose") or [{}])[0].get("adjclose") or []
        close_list = (indicators.get("quote") or [{}])[0].get("close") or []
        use_vals = adj_list if (not is_intraday and len(adj_list) == len(timestamps)) else close_list

        points: list[dict[str, Any]] = []
        for ts_epoch, val in zip(timestamps, use_vals):
            c = _clean_float(val)
            if c is None:
                continue
            dt = datetime.fromtimestamp(ts_epoch, tz=timezone.utc)
            ts_str = dt.strftime("%Y-%m-%d %H:%M") if is_intraday else dt.strftime("%Y-%m-%d")
            points.append({"ts": ts_str, "close": round(c, 4)})

        if tf == "1D" and points:
            last_day = points[-1]["ts"][:10]
            points = [p for p in points if p["ts"][:10] == last_day]
        elif tf in {"1W", "1S"} and points:
            cutoff = (datetime.now() - timedelta(days=7)).strftime("%Y-%m-%d")
            filtered = [p for p in points if p["ts"][:10] >= cutoff]
            if filtered:
                points = filtered
        return points
    except Exception:
        return []


def _find_history_proxy(sym: str) -> str | None:
    """Resolve a paired USD listing for an OTC ADR whose Yahoo history was reset after a split."""
    if sym in KNOWN_HISTORY_PROXIES:
        return KNOWN_HISTORY_PROXIES[sym]
    with _CACHE_LOCK:
        if sym in _PROXY_CACHE:
            return _PROXY_CACHE[sym]

    proxy: str | None = None
    # OTC ADRs typically end in 'Y'; paired ordinary USD shares end in 'F'
    if len(sym) == 5 and sym.endswith("Y") and sym.isalpha():
        candidate = f"{sym[:-1]}F"
        pts = _fetch_yahoo_v8_chart(candidate, "1mo", "1d", False, "1M")
        if len(pts) >= 5:
            proxy = candidate

    with _CACHE_LOCK:
        _PROXY_CACHE[sym] = proxy
    return proxy


def _fetch_scaled_proxy_history(
    sym: str,
    period: str,
    interval: str,
    is_intraday: bool,
    tf: str,
    native_pts: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Fetch paired proxy history and anchor/scale it cleanly onto the symbol's live price."""
    proxy = _find_history_proxy(sym)
    if not proxy:
        return native_pts
    proxy_pts = _fetch_yahoo_v8_chart(proxy, period, interval, is_intraday, tf)
    if len(proxy_pts) < 2:
        return native_pts

    anchor_price: float | None = None
    if native_pts:
        anchor_price = native_pts[-1]["close"]
    else:
        q = get_quotes([sym]).get(sym, {})
        anchor_price = _clean_float(q.get("price"))

    proxy_last = proxy_pts[-1]["close"]
    if anchor_price and anchor_price > 0 and proxy_last > 0:
        scale = anchor_price / proxy_last
        return [
            {"ts": p["ts"], "close": round(p["close"] * scale, 4)}
            for p in proxy_pts
        ]
    return proxy_pts


def get_splits(symbols: list[str]) -> dict[str, list[dict[str, Any]]]:
    """Fetch stock split events (date, ratio, label) for a list of ticker symbols."""
    clean_symbols = sorted({s.upper().strip() for s in symbols if s and s != "CASH"})
    if not clean_symbols:
        return {}

    now = time.time()
    results: dict[str, list[dict[str, Any]]] = {}
    missing: list[str] = []

    with _CACHE_LOCK:
        for sym in clean_symbols:
            cached = _SPLITS_CACHE.get(sym)
            if cached and now - cached[0] < SPLITS_TTL_SEC:
                results[sym] = cached[1]
            else:
                missing.append(sym)

    for sym in missing:
        events: list[dict[str, Any]] = []
        fetched_ok = False
        try:
            resp = httpx.get(
                f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}",
                params={"range": "max", "interval": "1mo", "events": "splits"},
                headers=_YAHOO_HEADERS,
                timeout=8.0,
            )
            if resp.status_code == 200:
                fetched_ok = True
                res = (resp.json().get("chart", {}).get("result") or [None])[0]
                raw_splits = ((res or {}).get("events") or {}).get("splits") or {}
                for s in raw_splits.values():
                    num = _clean_float(s.get("numerator"))
                    den = _clean_float(s.get("denominator"))
                    ts_epoch = s.get("date")
                    if not num or not den or den <= 0 or not ts_epoch:
                        continue
                    ratio = num / den
                    # Ignore trivial non-split spin-off tax-basis factors (<15%)
                    if 0.85 < ratio < 1.2:
                        continue
                    split_date = datetime.fromtimestamp(ts_epoch, tz=timezone.utc).strftime("%Y-%m-%d")
                    label = str(s.get("splitRatio") or f"{num:g}:{den:g}")
                    events.append({"date": split_date, "ratio": round(ratio, 6), "label": label})
        except Exception:
            fetched_ok = False

        if not fetched_ok:
            try:
                series = yf.Ticker(sym).splits
                if series is not None and not series.empty:
                    fetched_ok = True
                    for idx, val in series.items():
                        ratio = _clean_float(val)
                        if not ratio or (0.85 < ratio < 1.2):
                            continue
                        dt = idx.to_pydatetime() if hasattr(idx, "to_pydatetime") else idx
                        split_date = dt.strftime("%Y-%m-%d")
                        label = f"{ratio:g}:1" if ratio >= 1 else f"1:{(1 / ratio):g}"
                        events.append({"date": split_date, "ratio": round(ratio, 6), "label": label})
            except Exception:
                pass

        events.sort(key=lambda e: e["date"])
        results[sym] = events
        with _CACHE_LOCK:
            # Cache failures briefly (60s) so transient network issues recover quickly
            cache_ts = time.time() if fetched_ok else (time.time() - SPLITS_TTL_SEC + 60.0)
            _SPLITS_CACHE[sym] = (cache_ts, events)

    return results


def _df_to_points(df: Any, is_intraday: bool, timeframe: str) -> list[dict[str, Any]]:
    if df is None or df.empty:
        return []
    points: list[dict[str, Any]] = []
    for idx, row in df.iterrows():
        close_val = _clean_float(row.get("Close") if hasattr(row, "get") else row["Close"])
        if close_val is None:
            continue
        ts_dt = idx.to_pydatetime() if hasattr(idx, "to_pydatetime") else idx
        ts_str = ts_dt.strftime("%Y-%m-%d %H:%M") if is_intraday else ts_dt.strftime("%Y-%m-%d")
        points.append({"ts": ts_str, "close": round(close_val, 4)})

    if timeframe.upper() == "1D" and points:
        last_day = points[-1]["ts"][:10]
        points = [p for p in points if p["ts"][:10] == last_day]
    elif timeframe.upper() in {"1W", "1S"} and points:
        cutoff = (datetime.now() - timedelta(days=7)).strftime("%Y-%m-%d")
        filtered = [p for p in points if p["ts"][:10] >= cutoff]
        if filtered:
            points = filtered

    return points


def get_histories(symbols: list[str], timeframe: str = "1Y") -> dict[str, list[dict[str, Any]]]:
    """Fetch aligned historical close price series for multiple symbols."""
    clean_symbols = sorted({s.upper().strip() for s in symbols if s and s != "CASH"})
    if not clean_symbols:
        return {}

    tf = timeframe.upper()
    ttl = _history_ttl(tf)
    now = time.time()
    histories: dict[str, list[dict[str, Any]]] = {}
    missing: list[str] = []

    with _CACHE_LOCK:
        for sym in clean_symbols:
            cached = _HISTORY_CACHE.get((sym, tf))
            if cached and now - cached[0] < ttl:
                histories[sym] = cached[1]
            else:
                missing.append(sym)

    if missing:
        period, interval = _timeframe_params(tf)
        is_intraday = tf in {"1D", "1W", "1S"}
        try:
            data = yf.download(
                tickers=missing,
                period=period,
                interval=interval,
                auto_adjust=True,
                progress=False,
                group_by="ticker",
                threads=True,
            )
            if len(missing) == 1:
                sym = missing[0]
                # yf.download with single ticker may have flat or MultiIndex columns depending on version
                if hasattr(data.columns, "levels") and sym in data.columns.get_level_values(0):
                    sub = data[sym]
                else:
                    sub = data
                pts = _df_to_points(sub, is_intraday, tf)
                histories[sym] = pts
                with _CACHE_LOCK:
                    _HISTORY_CACHE[(sym, tf)] = (time.time(), pts)
            else:
                for sym in missing:
                    try:
                        sub = data[sym] if sym in data.columns.get_level_values(0) else None
                        pts = _df_to_points(sub, is_intraday, tf)
                    except Exception:
                        pts = []
                    histories[sym] = pts
                    with _CACHE_LOCK:
                        _HISTORY_CACHE[(sym, tf)] = (time.time(), pts)
        except Exception:
            for sym in missing:
                histories[sym] = []

        # Backfill any symbol with missing/truncated history (e.g., OTC ADR right after a split)
        min_points = 2 if tf == "1D" else 5
        for sym in missing:
            pts = histories.get(sym) or []
            if len(pts) < min_points:
                v8_pts = _fetch_yahoo_v8_chart(sym, period, interval, is_intraday, tf)
                if len(v8_pts) > len(pts):
                    pts = v8_pts
            if len(pts) < min_points:
                proxy_pts = _fetch_scaled_proxy_history(sym, period, interval, is_intraday, tf, pts)
                if len(proxy_pts) > len(pts):
                    pts = proxy_pts
            histories[sym] = pts
            with _CACHE_LOCK:
                # Use shorter cache TTL if still sparse so recovery is fast
                cache_ts = time.time() if len(pts) >= min_points else (time.time() - ttl + 60.0)
                _HISTORY_CACHE[(sym, tf)] = (cache_ts, pts)

    return histories


def get_fx_rate(target_currency: str) -> float:
    """Return multiplier from USD to target_currency (e.g. USD -> MXN)."""
    cur = target_currency.upper().strip()
    if cur == "USD" or not cur:
        return 1.0

    now = time.time()
    with _CACHE_LOCK:
        cached = _FX_CACHE.get(cur)
        if cached and now - cached[0] < FX_TTL_SEC:
            return cached[1]

    rate = 1.0
    try:
        ticker = yf.Ticker(f"USD{cur}=X")
        price = _clean_float(getattr(ticker.fast_info, "last_price", None))
        if price and price > 0:
            rate = price
    except Exception:
        rate = 1.0

    with _CACHE_LOCK:
        _FX_CACHE[cur] = (now, rate)
    return rate


def search_tickers(query: str) -> list[dict[str, str]]:
    """Search Yahoo Finance symbols by ticker or company name."""
    q = query.strip()
    if not q:
        return []
    try:
        search = yf.Search(q, max_results=10)
        quotes = getattr(search, "quotes", []) or []
        results: list[dict[str, str]] = []
        for item in quotes:
            sym = item.get("symbol")
            if not sym:
                continue
            results.append(
                {
                    "symbol": str(sym),
                    "name": str(item.get("shortname") or item.get("longname") or sym),
                    "exchange": str(item.get("exchDisp") or item.get("exchange") or ""),
                    "type": str(item.get("quoteType") or ""),
                }
            )
        return results
    except Exception:
        return []
