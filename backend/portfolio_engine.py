"""Pure portfolio accounting, multi-currency normalization, TWR performance, and benchmark comparison engine."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any


@dataclass
class PositionState:
    symbol: str
    shares: float = 0.0
    cost_basis: float = 0.0
    realized_pnl: float = 0.0
    dividends: float = 0.0
    total_bought_shares: float = 0.0
    total_bought_cost: float = 0.0
    first_buy_date: str | None = None


def _rate_to_usd(currency: str | None, to_usd_rates: dict[str, float] | None) -> float:
    if not to_usd_rates:
        return 1.0
    raw = (currency or "USD").strip()
    if not raw or raw.upper() == "USD":
        return 1.0
    if raw in to_usd_rates:
        return float(to_usd_rates[raw])
    upper = raw.upper()
    if upper in to_usd_rates:
        return float(to_usd_rates[upper])
    return 1.0


def get_open_symbols(transactions: list[dict[str, Any]]) -> list[str]:
    """Return sorted ticker symbols that currently have open share balances."""
    balances: dict[str, float] = {}
    for tx in sorted(transactions, key=lambda t: (t["date"], t.get("id", 0))):
        sym = tx.get("symbol", "")
        if not sym or sym == "CASH":
            continue
        sh = float(tx.get("shares", 0) or 0)
        if tx["type"] == "BUY":
            balances[sym] = balances.get(sym, 0.0) + sh
        elif tx["type"] == "SELL":
            balances[sym] = max(0.0, balances.get(sym, 0.0) - sh)
    return sorted(sym for sym, bal in balances.items() if bal > 1e-6)


def _lookup_history_close_near(
    points: list[dict[str, Any]],
    target_date: str,
    max_days: int = 10,
) -> float | None:
    if not points:
        return None
    try:
        target_dt = date.fromisoformat(target_date[:10])
    except ValueError:
        return None
    best_close: float | None = None
    best_diff = max_days + 1
    for pt in points:
        ts = str(pt.get("ts", ""))[:10]
        close = pt.get("close")
        if not ts or close is None:
            continue
        try:
            diff = abs((date.fromisoformat(ts) - target_dt).days)
        except ValueError:
            continue
        if diff < best_diff:
            best_diff = diff
            best_close = float(close)
            if diff == 0:
                break
    return best_close


def normalize_histories_for_splits(
    histories: dict[str, list[dict[str, Any]]] | None,
    splits_by_symbol: dict[str, list[dict[str, Any]]] | None,
) -> dict[str, list[dict[str, Any]]]:
    """
    Detect and repair historical price series where Yahoo returned unadjusted pre-split bars
    (e.g. an overnight -80% cliff on a 5:1 OTC ADR split like HESAY on 2026-12-14).

    Uses a strict log-ratio continuity check at each split boundary so already-adjusted series
    (like BKNG 25:1) are never double-adjusted.
    """
    if not histories:
        return {}
    if not splits_by_symbol:
        return histories

    normalized: dict[str, list[dict[str, Any]]] = {}
    for sym, pts in histories.items():
        sym_splits = sorted(
            [
                s
                for s in (splits_by_symbol.get(sym) or [])
                if s.get("date") and float(s.get("ratio", 1.0)) > 0
            ],
            key=lambda s: str(s["date"])[:10],
            reverse=True,
        )
        if not sym_splits or not pts:
            normalized[sym] = pts
            continue

        out = [dict(p) for p in pts]
        for s in sym_splits:
            ratio = float(s["ratio"])
            if 0.85 < ratio < 1.2:
                continue
            split_date = str(s["date"])[:10]
            before_vals = [
                float(p["close"])
                for p in out
                if str(p.get("ts", ""))[:10] < split_date and p.get("close") and float(p["close"]) > 0
            ]
            after_vals = [
                float(p["close"])
                for p in out
                if str(p.get("ts", ""))[:10] >= split_date and p.get("close") and float(p["close"]) > 0
            ]
            if not before_vals or not after_vals:
                continue
            c_before = before_vals[-1]
            c_after = after_vals[0]
            err_raw = abs(math.log(c_before / c_after))
            err_adj = abs(math.log((c_before / ratio) / c_after))
            if err_adj < err_raw * 0.5:
                for p in out:
                    if str(p.get("ts", ""))[:10] < split_date and p.get("close") is not None:
                        p["close"] = round(float(p["close"]) / ratio, 4)

        normalized[sym] = out

    return normalized


def adjust_transactions_for_splits(
    transactions: list[dict[str, Any]],
    splits_by_symbol: dict[str, list[dict[str, Any]]] | None = None,
    quotes: dict[str, dict[str, Any]] | None = None,
    histories: dict[str, list[dict[str, Any]]] | None = None,
    to_usd_rates: dict[str, float] | None = None,
) -> tuple[list[dict[str, Any]], dict[str, list[dict[str, Any]]]]:
    """
    Return split-adjusted copies of BUY/SELL transactions without mutating stored records.

    Uses smart price verification against split-adjusted market data (normalized in USD)
    so transactions already imported in post-split terms (e.g. BKNG) are never double-adjusted,
    while pre-split transactions (e.g. HESAY 5:1) are adjusted automatically.
    """
    if not splits_by_symbol:
        return transactions, {}

    adjusted: list[dict[str, Any]] = []
    applied_map: dict[str, dict[str, dict[str, Any]]] = {}

    for tx in transactions:
        tx_type = tx.get("type")
        sym = tx.get("symbol", "")
        if tx_type not in {"BUY", "SELL"} or not sym or sym == "CASH":
            adjusted.append(tx)
            continue

        sym_splits = splits_by_symbol.get(sym) or []
        tx_date = str(tx.get("date", ""))[:10]
        applicable = [
            s for s in sym_splits
            if s.get("date") and s["date"] > tx_date and float(s.get("ratio", 1.0)) > 0
        ]
        if not applicable:
            adjusted.append(tx)
            continue

        cum_ratio = 1.0
        for s in applicable:
            cum_ratio *= float(s["ratio"])
        if abs(cum_ratio - 1.0) < 1e-6:
            adjusted.append(tx)
            continue

        tx_price = float(tx.get("price", 0) or 0)
        tx_shares = float(tx.get("shares", 0) or 0)
        tx_fx = _rate_to_usd(tx.get("currency"), to_usd_rates)
        tx_price_usd = tx_price * tx_fx

        q_cur = (quotes.get(sym, {}) if quotes else {}).get("currency")
        q_fx = _rate_to_usd(q_cur, to_usd_rates)

        ref_price_usd: float | None = None
        if histories and sym in histories:
            hist_raw = _lookup_history_close_near(histories[sym], tx_date)
            if hist_raw and hist_raw > 0:
                ref_price_usd = hist_raw * q_fx
        if (ref_price_usd is None or ref_price_usd <= 0) and quotes and sym in quotes:
            q_price = quotes[sym].get("price")
            if q_price is not None and float(q_price) > 0:
                ref_price_usd = float(q_price) * q_fx

        should_apply = True
        if ref_price_usd and ref_price_usd > 0 and tx_price_usd > 0:
            err_unadjusted = abs(math.log(tx_price_usd / ref_price_usd))
            err_adjusted = abs(math.log((tx_price_usd / cum_ratio) / ref_price_usd))
            should_apply = err_adjusted < err_unadjusted

        if should_apply:
            adj_tx = {
                **tx,
                "shares": round(tx_shares * cum_ratio, 8),
                "price": round(tx_price / cum_ratio, 6),
                "split_ratio_applied": round(cum_ratio, 6),
            }
            adjusted.append(adj_tx)
            sym_applied = applied_map.setdefault(sym, {})
            for s in applicable:
                sym_applied[s["date"]] = s
        else:
            adjusted.append(tx)

    applied_lists = {
        sym: sorted(ev_map.values(), key=lambda e: e["date"])
        for sym, ev_map in applied_map.items()
    }
    return adjusted, applied_lists


def synthesize_dividend_transactions(
    adjusted_transactions: list[dict[str, Any]],
    dividends_by_symbol: dict[str, list[dict[str, Any]]] | None,
) -> list[dict[str, Any]]:
    """
    Estimate gross historical dividend payouts from split-adjusted BUY/SELL holdings
    and Yahoo ex-dividend events.

    - Only credits shares held strictly BEFORE each ex-dividend date (standard market rule).
    - Skips any ex-date where the user already recorded a manual DIVIDEND within +/-20 days
      so manual dividend entries are never double-counted.
    """
    if not dividends_by_symbol or not adjusted_transactions:
        return []

    today_str = date.today().isoformat()
    ordered = sorted(adjusted_transactions, key=lambda t: (t["date"], t.get("id", 0)))

    trades_by_sym: dict[str, list[dict[str, Any]]] = {}
    manual_div_dates_by_sym: dict[str, list[date]] = {}
    for tx in ordered:
        sym = tx.get("symbol", "")
        if not sym or sym == "CASH":
            continue
        if tx["type"] in {"BUY", "SELL"}:
            trades_by_sym.setdefault(sym, []).append(tx)
        elif tx["type"] == "DIVIDEND":
            try:
                manual_div_dates_by_sym.setdefault(sym, []).append(date.fromisoformat(str(tx["date"])[:10]))
            except ValueError:
                pass

    synthesized: list[dict[str, Any]] = []
    for sym, div_events in dividends_by_symbol.items():
        sym_trades = trades_by_sym.get(sym)
        if not sym_trades or not div_events:
            continue
        manual_dates = manual_div_dates_by_sym.get(sym, [])

        for ev in sorted(div_events, key=lambda e: str(e.get("date", ""))):
            ex_date_str = str(ev.get("date", ""))[:10]
            per_share = float(ev.get("amount", 0) or 0)
            if not ex_date_str or ex_date_str > today_str or per_share <= 0:
                continue
            try:
                ex_dt = date.fromisoformat(ex_date_str)
            except ValueError:
                continue

            # Skip if user already logged a manual dividend for this symbol around this date
            if any(abs((md - ex_dt).days) <= 20 for md in manual_dates):
                continue

            # Compute exact split-adjusted shares held strictly BEFORE ex-dividend date
            held_shares = 0.0
            for tx in sym_trades:
                tx_date = str(tx["date"])[:10]
                if tx_date >= ex_date_str:
                    break
                sh = float(tx.get("shares", 0) or 0)
                if tx["type"] == "BUY":
                    held_shares += sh
                elif tx["type"] == "SELL":
                    held_shares = max(0.0, held_shares - sh)

            if held_shares <= 1e-6:
                continue

            gross_amount = held_shares * per_share
            if gross_amount < 1e-4:
                continue

            synthesized.append(
                {
                    "id": 0,
                    "date": ex_date_str,
                    "type": "DIVIDEND",
                    "symbol": sym,
                    "shares": round(held_shares, 6),
                    "price": round(gross_amount, 4),
                    "fee": 0.0,
                    "currency": str(ev.get("currency") or "USD").strip() or "USD",
                    "notes": "Dividendo automático (bruto)",
                    "auto_dividend": True,
                    "per_share": per_share,
                }
            )

    return synthesized


def compute_portfolio_state(
    transactions: list[dict[str, Any]],
    quotes: dict[str, dict[str, Any]],
    fx_rate: float = 1.0,
    splits_by_symbol: dict[str, list[dict[str, Any]]] | None = None,
    histories: dict[str, list[dict[str, Any]]] | None = None,
    to_usd_rates: dict[str, float] | None = None,
    dividends_by_symbol: dict[str, list[dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    """Compute open positions, cash balance, realized/unrealized P&L, and summary metrics in USD -> display currency."""
    adjusted_txs, applied_splits = adjust_transactions_for_splits(
        transactions=transactions,
        splits_by_symbol=splits_by_symbol,
        quotes=quotes,
        histories=histories,
        to_usd_rates=to_usd_rates,
    )
    auto_divs = synthesize_dividend_transactions(adjusted_txs, dividends_by_symbol)
    ordered = sorted([*adjusted_txs, *auto_divs], key=lambda t: (t["date"], t.get("id", 0)))
    states: dict[str, PositionState] = {}
    cash_balance = 0.0
    total_deposited = 0.0
    total_withdrawn = 0.0
    total_dividends = 0.0
    total_realized_pnl = 0.0
    auto_dividends_count = 0

    for tx in ordered:
        tx_type = tx["type"]
        sym = tx["symbol"]
        tx_to_usd = _rate_to_usd(tx.get("currency"), to_usd_rates)
        shares = float(tx.get("shares", 0) or 0)
        price_usd = float(tx.get("price", 0) or 0) * tx_to_usd
        fee_usd = float(tx.get("fee", 0) or 0) * tx_to_usd

        if tx_type == "DEPOSIT":
            cash_balance += price_usd
            total_deposited += price_usd
        elif tx_type == "WITHDRAWAL":
            cash_balance = max(0.0, cash_balance - price_usd)
            total_withdrawn += price_usd
        elif tx_type == "DIVIDEND":
            if tx.get("auto_dividend"):
                auto_dividends_count += 1
            else:
                cash_balance += price_usd
            total_dividends += price_usd
            if sym and sym != "CASH":
                st = states.setdefault(sym, PositionState(symbol=sym))
                st.dividends += price_usd
        elif tx_type == "BUY":
            st = states.setdefault(sym, PositionState(symbol=sym))
            total_cost = shares * price_usd + fee_usd
            st.shares += shares
            st.cost_basis += total_cost
            st.total_bought_shares += shares
            st.total_bought_cost += total_cost
            if st.first_buy_date is None:
                st.first_buy_date = tx["date"]
            cash_balance = max(0.0, cash_balance - total_cost)
        elif tx_type == "SELL":
            st = states.setdefault(sym, PositionState(symbol=sym))
            sell_shares = min(shares, st.shares) if st.shares > 0 else 0.0
            avg_cost = (st.cost_basis / st.shares) if st.shares > 0 else 0.0
            cost_removed = sell_shares * avg_cost
            proceeds = shares * price_usd - fee_usd
            realized = proceeds - cost_removed
            st.shares = max(0.0, st.shares - sell_shares)
            st.cost_basis = max(0.0, st.cost_basis - cost_removed)
            st.realized_pnl += realized
            total_realized_pnl += realized
            cash_balance += proceeds

    positions: list[dict[str, Any]] = []
    closed_positions: list[dict[str, Any]] = []
    holdings_value = 0.0
    total_cost_basis = 0.0
    total_day_pnl = 0.0
    prev_holdings_value = 0.0

    for sym, st in sorted(states.items()):
        quote = quotes.get(sym, {})
        quote_cur = quote.get("currency", "USD")
        q_to_usd = _rate_to_usd(quote_cur, to_usd_rates)

        raw_price = quote.get("price")
        raw_prev = quote.get("previous_close")
        if raw_price is None:
            current_price_usd = (st.cost_basis / st.shares) if st.shares > 1e-9 else 0.0
            price_available = False
        else:
            current_price_usd = float(raw_price) * q_to_usd
            price_available = True

        if raw_prev is None:
            prev_close_usd = current_price_usd
        else:
            prev_close_usd = float(raw_prev) * q_to_usd

        market_value = st.shares * current_price_usd
        avg_cost = (st.cost_basis / st.shares) if st.shares > 1e-9 else 0.0
        unrealized_pnl = market_value - st.cost_basis
        unrealized_pct = (unrealized_pnl / st.cost_basis * 100.0) if st.cost_basis > 1e-9 else 0.0
        day_change = current_price_usd - prev_close_usd
        day_change_pct = (day_change / prev_close_usd * 100.0) if prev_close_usd > 1e-9 else 0.0
        day_pnl = st.shares * day_change

        entry = {
            "symbol": sym,
            "name": quote.get("name", sym),
            "sector": quote.get("sector", "Desconocido"),
            "country": quote.get("country", ""),
            "website_domain": quote.get("website_domain", ""),
            "quote_type": quote.get("quote_type", "EQUITY"),
            "currency": quote_cur,
            "shares": round(st.shares, 6),
            "avg_cost": round(avg_cost * fx_rate, 4),
            "current_price": round(current_price_usd * fx_rate, 4),
            "previous_close": round(prev_close_usd * fx_rate, 4),
            "price_available": price_available,
            "quote_source": quote.get("source", "unavailable"),
            "market_state": quote.get("market_state", "UNKNOWN"),
            "cost_basis": round(st.cost_basis * fx_rate, 2),
            "market_value": round(market_value * fx_rate, 2),
            "unrealized_pnl": round(unrealized_pnl * fx_rate, 2),
            "unrealized_pct": round(unrealized_pct, 2),
            "realized_pnl": round(st.realized_pnl * fx_rate, 2),
            "dividends": round(st.dividends * fx_rate, 2),
            "day_change": round(day_change * fx_rate, 4),
            "day_change_pct": round(day_change_pct, 2),
            "day_pnl": round(day_pnl * fx_rate, 2),
            "weight_pct": 0.0,
            "first_buy_date": st.first_buy_date,
            "splits_applied": applied_splits.get(sym, []),
        }

        if st.shares > 1e-6:
            positions.append(entry)
            holdings_value += market_value
            total_cost_basis += st.cost_basis
            total_day_pnl += day_pnl
            prev_holdings_value += st.shares * prev_close_usd
        else:
            closed_positions.append(entry)

    total_portfolio_value = holdings_value + cash_balance
    for pos in positions:
        raw_val = pos["market_value"] / fx_rate if fx_rate else pos["market_value"]
        pos["weight_pct"] = round(
            (raw_val / total_portfolio_value * 100.0) if total_portfolio_value > 1e-9 else 0.0,
            2,
        )

    positions.sort(key=lambda p: p["market_value"], reverse=True)

    unrealized_total = holdings_value - total_cost_basis
    unrealized_total_pct = (unrealized_total / total_cost_basis * 100.0) if total_cost_basis > 1e-9 else 0.0
    day_pnl_pct = (total_day_pnl / prev_holdings_value * 100.0) if prev_holdings_value > 1e-9 else 0.0
    total_return = unrealized_total + total_realized_pnl + total_dividends

    return {
        "summary": {
            "total_value": round(total_portfolio_value * fx_rate, 2),
            "holdings_value": round(holdings_value * fx_rate, 2),
            "cash_balance": round(cash_balance * fx_rate, 2),
            "cost_basis": round(total_cost_basis * fx_rate, 2),
            "unrealized_pnl": round(unrealized_total * fx_rate, 2),
            "unrealized_pct": round(unrealized_total_pct, 2),
            "realized_pnl": round(total_realized_pnl * fx_rate, 2),
            "total_dividends": round(total_dividends * fx_rate, 2),
            "auto_dividends_count": auto_dividends_count,
            "total_return": round(total_return * fx_rate, 2),
            "day_pnl": round(total_day_pnl * fx_rate, 2),
            "day_pnl_pct": round(day_pnl_pct, 2),
            "total_deposited": round(total_deposited * fx_rate, 2),
            "total_withdrawn": round(total_withdrawn * fx_rate, 2),
            "fx_rate": round(fx_rate, 6),
        },
        "positions": positions,
        "closed_positions": closed_positions,
    }


def _timeframe_start_date(timeframe: str, first_tx_date: str | None) -> date:
    today = date.today()
    tf = timeframe.upper()
    if tf == "1D":
        return today - timedelta(days=1)
    if tf in {"1W", "1S"}:
        return today - timedelta(days=7)
    if tf == "1M":
        return today - timedelta(days=30)
    if tf == "3M":
        return today - timedelta(days=90)
    if tf == "6M":
        return today - timedelta(days=180)
    if tf == "YTD":
        return date(today.year, 1, 1)
    if tf in {"1Y", "1A"}:
        return today - timedelta(days=365)
    if tf in {"5Y", "5A"}:
        return today - timedelta(days=365 * 5)
    if first_tx_date:
        return date.fromisoformat(first_tx_date)
    return today - timedelta(days=365)


def _lookup_price_at_or_before(series_map: dict[str, float], sorted_keys: list[str], target: str) -> float | None:
    if target in series_map:
        return series_map[target]
    lo, hi = 0, len(sorted_keys) - 1
    ans = None
    while lo <= hi:
        mid = (lo + hi) // 2
        if sorted_keys[mid] <= target:
            ans = sorted_keys[mid]
            lo = mid + 1
        else:
            hi = mid - 1
    return series_map[ans] if ans is not None else None


def compute_performance_series(
    transactions: list[dict[str, Any]],
    histories: dict[str, list[dict[str, Any]]],
    benchmarks: list[str],
    timeframe: str = "1Y",
    fx_rate: float = 1.0,
    splits_by_symbol: dict[str, list[dict[str, Any]]] | None = None,
    quotes: dict[str, dict[str, Any]] | None = None,
    to_usd_rates: dict[str, float] | None = None,
    dividends_by_symbol: dict[str, list[dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    """
    Build an institutional Time-Weighted Return (TWR) comparison series of the portfolio vs benchmarks.

    Uses end-of-day cashflow convention:
      1) Value previous holdings at today's USD prices (+ today's dividends) -> exact daily TWR step.
      2) Apply today's BUY/SELL flows -> update holdings and prev_val cleanly with zero flow distortion.
    """
    histories = normalize_histories_for_splits(histories, splits_by_symbol)
    adjusted_txs, _ = adjust_transactions_for_splits(
        transactions=transactions,
        splits_by_symbol=splits_by_symbol,
        quotes=quotes,
        histories=histories,
        to_usd_rates=to_usd_rates,
    )
    auto_divs = synthesize_dividend_transactions(adjusted_txs, dividends_by_symbol)
    ordered = sorted([*adjusted_txs, *auto_divs], key=lambda t: (t["date"], t.get("id", 0)))
    asset_txs = [t for t in ordered if t["type"] in {"BUY", "SELL", "DIVIDEND"}]
    first_buy_txs = [t for t in ordered if t["type"] in {"BUY", "SELL"}]
    first_tx_date = first_buy_txs[0]["date"] if first_buy_txs else None

    primary_bench = benchmarks[0] if benchmarks else "^GSPC"
    timeline_source = histories.get(primary_bench) or []
    if not timeline_source:
        for hist in histories.values():
            if hist:
                timeline_source = hist
                break

    if not timeline_source:
        return {
            "timeframe": timeframe,
            "series": [],
            "metrics": {
                "portfolio_return_pct": 0.0,
                "benchmarks": {},
                "alpha_vs_primary": 0.0,
                "max_drawdown_pct": 0.0,
            },
        }

    is_intraday = timeframe.upper() in {"1D", "1W", "1S"}
    start_dt = _timeframe_start_date(timeframe, first_tx_date)
    start_str = start_dt.isoformat()

    # Build USD-normalized price lookups for each symbol
    sym_maps: dict[str, dict[str, float]] = {}
    sym_keys: dict[str, list[str]] = {}
    bench_set = set(benchmarks)
    for sym, pts in histories.items():
        if sym in bench_set:
            sym_fx = 1.0
        else:
            q_cur = (quotes.get(sym, {}) if quotes else {}).get("currency", "USD")
            sym_fx = _rate_to_usd(q_cur, to_usd_rates)
        m = {p["ts"]: float(p["close"]) * sym_fx for p in pts if p.get("close") is not None}
        sym_maps[sym] = m
        sym_keys[sym] = sorted(m.keys())

    raw_timestamps = sorted({p["ts"] for p in timeline_source})
    if not is_intraday:
        timestamps = [ts for ts in raw_timestamps if ts[:10] >= start_str]
        if not timestamps:
            timestamps = raw_timestamps[-30:]
    else:
        timestamps = raw_timestamps

    if not timestamps:
        return {
            "timeframe": timeframe,
            "series": [],
            "metrics": {
                "portfolio_return_pct": 0.0,
                "benchmarks": {},
                "alpha_vs_primary": 0.0,
                "max_drawdown_pct": 0.0,
            },
        }

    tx_idx = 0
    holdings: dict[str, float] = {}
    cost_basis_by_sym: dict[str, float] = {}
    last_known_price: dict[str, float] = {}
    cumulative_realized_usd = 0.0
    cumulative_dividends_usd = 0.0
    twr_factor = 1.0
    prev_val: float | None = None
    bench_bases: dict[str, float] = {}
    peak_twr = 1.0
    max_drawdown = 0.0

    def _price_usd(sym: str, ts: str) -> float | None:
        p = _lookup_price_at_or_before(sym_maps.get(sym, {}), sym_keys.get(sym, []), ts)
        if p is not None and p > 1e-9:
            last_known_price[sym] = p
            return p
        if sym in last_known_price and last_known_price[sym] > 1e-9:
            return last_known_price[sym]
        sh = holdings.get(sym, 0.0)
        cb = cost_basis_by_sym.get(sym, 0.0)
        if sh > 1e-9 and cb > 1e-9:
            return cb / sh
        return None

    def _value_holdings(ts: str) -> float:
        val = 0.0
        for sym, sh in holdings.items():
            if sh <= 1e-9:
                continue
            p = _price_usd(sym, ts)
            if p is not None:
                val += sh * p
        return val

    # Advance transactions strictly before the first visible day (or all for intraday)
    first_day = timestamps[0][:10]
    while tx_idx < len(asset_txs) and (is_intraday or asset_txs[tx_idx]["date"] < first_day):
        tx = asset_txs[tx_idx]
        sym = tx["symbol"]
        tx_fx = _rate_to_usd(tx.get("currency"), to_usd_rates)
        sh = float(tx.get("shares", 0) or 0)
        pr_usd = float(tx.get("price", 0) or 0) * tx_fx
        fee_usd = float(tx.get("fee", 0) or 0) * tx_fx
        if tx["type"] == "BUY":
            holdings[sym] = holdings.get(sym, 0.0) + sh
            cost_basis_by_sym[sym] = cost_basis_by_sym.get(sym, 0.0) + sh * pr_usd + fee_usd
            if pr_usd > 0:
                last_known_price.setdefault(sym, pr_usd)
        elif tx["type"] == "SELL":
            cur = holdings.get(sym, 0.0)
            sell_sh = min(sh, cur)
            avg = (cost_basis_by_sym.get(sym, 0.0) / cur) if cur > 0 else 0.0
            proceeds = sell_sh * pr_usd - fee_usd
            cumulative_realized_usd += proceeds - sell_sh * avg
            holdings[sym] = max(0.0, cur - sell_sh)
            cost_basis_by_sym[sym] = max(0.0, cost_basis_by_sym.get(sym, 0.0) - sell_sh * avg)
        elif tx["type"] == "DIVIDEND":
            cumulative_dividends_usd += pr_usd
        tx_idx += 1

    series: list[dict[str, Any]] = []

    for ts in timestamps:
        day_str = ts[:10]

        # Collect dividends received today before computing today's return on existing holdings
        dividends_today_usd = 0.0
        today_trades: list[dict[str, Any]] = []
        if not is_intraday:
            while tx_idx < len(asset_txs) and asset_txs[tx_idx]["date"] <= day_str:
                tx = asset_txs[tx_idx]
                if tx["type"] == "DIVIDEND":
                    div_fx = _rate_to_usd(tx.get("currency"), to_usd_rates)
                    div_amt = float(tx.get("price", 0) or 0) * div_fx
                    dividends_today_usd += div_amt
                    cumulative_dividends_usd += div_amt
                else:
                    today_trades.append(tx)
                tx_idx += 1

        # Step 1: Value YESTERDAY'S exact holdings at TODAY'S prices (+ dividends) -> pure TWR step!
        val_prev_holdings_today = _value_holdings(ts)
        if prev_val is not None and prev_val > 1e-9 and val_prev_holdings_today > 1e-9:
            step_return = (val_prev_holdings_today + dividends_today_usd) / prev_val - 1.0
            if -0.85 < step_return < 4.0:
                twr_factor *= 1.0 + step_return

        # Step 2: Apply today's BUY/SELL flows cleanly after measuring existing holdings' return
        for tx in today_trades:
            sym = tx["symbol"]
            tx_fx = _rate_to_usd(tx.get("currency"), to_usd_rates)
            sh = float(tx.get("shares", 0) or 0)
            pr_usd = float(tx.get("price", 0) or 0) * tx_fx
            fee_usd = float(tx.get("fee", 0) or 0) * tx_fx
            if tx["type"] == "BUY":
                holdings[sym] = holdings.get(sym, 0.0) + sh
                cost_basis_by_sym[sym] = cost_basis_by_sym.get(sym, 0.0) + sh * pr_usd + fee_usd
                if pr_usd > 0:
                    last_known_price.setdefault(sym, pr_usd)
            elif tx["type"] == "SELL":
                cur = holdings.get(sym, 0.0)
                sell_sh = min(sh, cur)
                avg = (cost_basis_by_sym.get(sym, 0.0) / cur) if cur > 0 else 0.0
                proceeds = sell_sh * pr_usd - fee_usd
                cumulative_realized_usd += proceeds - sell_sh * avg
                holdings[sym] = max(0.0, cur - sell_sh)
                cost_basis_by_sym[sym] = max(0.0, cost_basis_by_sym.get(sym, 0.0) - sell_sh * avg)

        # Step 3: Re-value UPDATED holdings at today's close to serve as tomorrow's base
        portfolio_val = _value_holdings(ts) if today_trades else val_prev_holdings_today
        prev_val = portfolio_val if portfolio_val > 1e-9 else None

        invested_val = sum(cost_basis_by_sym.values())
        total_pnl_usd = (portfolio_val - invested_val) + cumulative_realized_usd + cumulative_dividends_usd

        portfolio_pct = (twr_factor - 1.0) * 100.0
        peak_twr = max(peak_twr, twr_factor)
        dd = (twr_factor / peak_twr - 1.0) * 100.0
        max_drawdown = min(max_drawdown, dd)

        point: dict[str, Any] = {
            "ts": ts,
            "portfolio_pct": round(portfolio_pct, 2),
            "portfolio_value": round(portfolio_val * fx_rate, 2),
            "invested_capital": round(invested_val * fx_rate, 2),
            "total_pnl": round(total_pnl_usd * fx_rate, 2),
        }

        for b_sym in benchmarks:
            b_price = _lookup_price_at_or_before(sym_maps.get(b_sym, {}), sym_keys.get(b_sym, []), ts)
            if b_price is not None and b_price > 1e-9:
                if b_sym not in bench_bases:
                    bench_bases[b_sym] = b_price
                b_pct = (b_price / bench_bases[b_sym] - 1.0) * 100.0
                point[b_sym] = round(b_pct, 2)
            else:
                point[b_sym] = None

        series.append(point)

    last = series[-1] if series else {}
    bench_returns: dict[str, float] = {}
    for b_sym in benchmarks:
        val = last.get(b_sym)
        bench_returns[b_sym] = round(float(val), 2) if val is not None else 0.0

    port_ret = round(float(last.get("portfolio_pct", 0.0)), 2)
    primary_ret = bench_returns.get(primary_bench, 0.0)

    return {
        "timeframe": timeframe,
        "series": series,
        "metrics": {
            "portfolio_return_pct": port_ret,
            "benchmarks": bench_returns,
            "alpha_vs_primary": round(port_ret - primary_ret, 2),
            "max_drawdown_pct": round(max_drawdown, 2),
        },
    }
