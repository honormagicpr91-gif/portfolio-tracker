"""Unit and API tests for portfolio accounting, TWR benchmarks, and persistence."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

import db  # noqa: E402
import main  # noqa: E402
import portfolio_engine  # noqa: E402


@pytest.fixture(autouse=True)
def isolated_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_file = tmp_path / "test_portfolio.db"
    monkeypatch.setenv("PORTFOLIO_DB_PATH", str(db_file))
    db.init_db()


def test_compute_positions_and_realized_pnl() -> None:
    txs = [
        {"id": 1, "date": "2025-01-02", "type": "DEPOSIT", "symbol": "CASH", "shares": 0, "price": 5000, "fee": 0},
        {"id": 2, "date": "2025-01-03", "type": "BUY", "symbol": "AAPL", "shares": 10, "price": 100, "fee": 0},
        {"id": 3, "date": "2025-01-10", "type": "BUY", "symbol": "AAPL", "shares": 10, "price": 150, "fee": 0},
        {"id": 4, "date": "2025-02-01", "type": "SELL", "symbol": "AAPL", "shares": 5, "price": 200, "fee": 0},
        {"id": 5, "date": "2025-02-15", "type": "DIVIDEND", "symbol": "AAPL", "shares": 0, "price": 25, "fee": 0},
    ]
    quotes = {
        "AAPL": {
            "price": 180.0,
            "previous_close": 175.0,
            "name": "Apple Inc.",
            "sector": "Technology",
            "currency": "USD",
            "source": "yahoo",
            "market_state": "REGULAR",
        }
    }
    res = portfolio_engine.compute_portfolio_state(txs, quotes)
    summary = res["summary"]
    positions = res["positions"]

    assert len(positions) == 1
    pos = positions[0]
    # Avg cost was (10*100 + 10*150) / 20 = 125. Sold 5 @ 200 -> realized = 5 * (200 - 125) = 375
    assert pos["shares"] == 15
    assert pos["avg_cost"] == 125.0
    assert pos["cost_basis"] == 1875.0
    assert pos["market_value"] == 2700.0
    assert pos["unrealized_pnl"] == 825.0
    assert pos["realized_pnl"] == 375.0
    assert pos["dividends"] == 25.0

    # Cash: 5000 - 1000 - 1500 + 1000 + 25 = 3525
    assert summary["cash_balance"] == 3525.0
    assert summary["holdings_value"] == 2700.0
    assert summary["total_value"] == 6225.0
    assert summary["day_pnl"] == 75.0


def test_twr_performance_ignores_new_capital_inflows() -> None:
    txs = [
        {"id": 1, "date": "2025-01-02", "type": "BUY", "symbol": "AAA", "shares": 10, "price": 100, "fee": 0},
        {"id": 2, "date": "2025-01-03", "type": "BUY", "symbol": "AAA", "shares": 10, "price": 110, "fee": 0},
    ]
    histories = {
        "AAA": [
            {"ts": "2025-01-02", "close": 100.0},
            {"ts": "2025-01-03", "close": 110.0},
            {"ts": "2025-01-04", "close": 121.0},
        ],
        "^GSPC": [
            {"ts": "2025-01-02", "close": 1000.0},
            {"ts": "2025-01-03", "close": 1050.0},
            {"ts": "2025-01-04", "close": 1100.0},
        ],
    }
    perf = portfolio_engine.compute_performance_series(txs, histories, ["^GSPC"], timeframe="ALL")
    # AAA grew +10% day1, +10% day2 -> TWR = (1.1 * 1.1 - 1) = 21.0%, NOT distorted by the 2nd buy!
    assert perf["metrics"]["portfolio_return_pct"] == pytest.approx(21.0, abs=0.05)
    assert perf["metrics"]["benchmarks"]["^GSPC"] == pytest.approx(10.0, abs=0.05)
    assert perf["metrics"]["alpha_vs_primary"] == pytest.approx(11.0, abs=0.05)


def test_api_transactions_crud_and_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(main.market_data, "get_quotes", lambda symbols, finnhub_api_key="": {})
    monkeypatch.setattr(main.market_data, "get_splits", lambda symbols: {})
    monkeypatch.setattr(main.market_data, "get_dividends", lambda symbols: {})
    monkeypatch.setattr(main.market_data, "get_fx_rate", lambda c: 1.0)
    monkeypatch.setattr(main.market_data, "get_to_usd_rates", lambda curs: {c: 1.0 for c in curs} | {"USD": 1.0})

    client = TestClient(main.app)
    reg = client.post(
        "/api/auth/register",
        json={"username": "tester1", "display_name": "Tester", "password": "password123"},
    )
    assert reg.status_code == 201
    res = client.post(
        "/api/transactions",
        json={
            "date": "2026-01-15",
            "type": "BUY",
            "symbol": "MSFT",
            "shares": 4,
            "price": 400,
            "fee": 2,
            "notes": "Test buy",
        },
    )
    assert res.status_code == 201
    tx = res.json()
    assert tx["symbol"] == "MSFT"

    portfolio = client.get("/api/portfolio").json()
    assert portfolio["transaction_count"] == 1
    assert portfolio["positions"][0]["symbol"] == "MSFT"
    assert portfolio["positions"][0]["cost_basis"] == 1602.0

    upd = client.put(
        f"/api/transactions/{tx['id']}",
        json={
            "date": "2026-01-15",
            "type": "BUY",
            "symbol": "MSFT",
            "shares": 5,
            "price": 400,
            "fee": 0,
            "notes": "Updated",
        },
    )
    assert upd.status_code == 200
    assert upd.json()["shares"] == 5

    settings_res = client.put("/api/settings", json={"display_currency": "MXN"})
    assert settings_res.status_code == 200
    assert settings_res.json()["display_currency"] == "MXN"

    del_res = client.delete(f"/api/transactions/{tx['id']}")
    assert del_res.status_code == 200
    assert client.get("/api/transactions").json() == []


def test_import_spanish_csv_and_xlsx(monkeypatch: pytest.MonkeyPatch) -> None:
    import io
    from openpyxl import Workbook

    monkeypatch.setattr(main.market_data, "get_quotes", lambda symbols, finnhub_api_key="": {})
    monkeypatch.setattr(main.market_data, "get_splits", lambda symbols: {})
    monkeypatch.setattr(main.market_data, "get_dividends", lambda symbols: {})
    monkeypatch.setattr(main.market_data, "get_fx_rate", lambda c: 1.0)
    monkeypatch.setattr(main.market_data, "get_to_usd_rates", lambda curs: {c: 1.0 for c in curs} | {"USD": 1.0})

    csv_text = (
        "Fecha,Tipo,Ticker,Mercado,Cantidad,Precio,Moneda,Comision\n"
        "29/10/2025,Compra,WM,NYSE,1.34,201.69,USD,1\n"
        "14/01/2026,Compra,PGR,NYSE,1.64,204.88,USD,1\n"
        "03/02/2026,Compra,PGR,NYSE,0.4344,202.55,USD,1\n"
        "23/02/2026,Venta,PGR,NYSE,2.0744,202.582,USD,1\n"
        "13/03/2026,Compra,HESAY,OTC,0.78,216.96,USD,1\n"
    )

    client = TestClient(main.app)
    reg = client.post(
        "/api/auth/register",
        json={"username": "tester2", "display_name": "Tester 2", "password": "password123"},
    )
    assert reg.status_code == 201
    prev = client.post("/api/import/preview-text", json={"text": csv_text, "filename": "ops.csv"})
    assert prev.status_code == 200
    data = prev.json()
    assert data["valid_count"] == 5
    assert data["error_count"] == 0
    assert data["rows"][0]["date"] == "2025-10-29"
    assert data["rows"][0]["type"] == "BUY"
    assert data["rows"][3]["type"] == "SELL"
    assert data["rows"][4]["notes"] == "Mercado: OTC"

    commit = client.post("/api/import/commit", json={"rows": data["rows"], "replace": True})
    assert commit.status_code == 200
    assert commit.json()["imported"] == 5

    port = client.get("/api/portfolio").json()
    open_syms = {p["symbol"] for p in port["positions"]}
    assert open_syms == {"WM", "HESAY"}
    assert any(c["symbol"] == "PGR" for c in port["closed_positions"])

    # Also test .xlsx upload
    wb = Workbook()
    ws = wb.active
    ws.append(["Fecha", "Tipo", "Ticker", "Mercado", "Cantidad", "Precio", "Moneda", "Comision"])
    ws.append(["30/10/2025", "Compra", "META", "Nasdaq", 0.4, 659.14, "USD", 1])
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)

    xlsx_prev = client.post(
        "/api/import/preview-file",
        files={"file": ("cartera.xlsx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert xlsx_prev.status_code == 200
    assert xlsx_prev.json()["valid_count"] == 1
    assert xlsx_prev.json()["rows"][0]["symbol"] == "META"
    assert xlsx_prev.json()["rows"][0]["date"] == "2025-10-30"


def test_multicurrency_normalization_to_usd() -> None:
    txs = [
        {"id": 1, "date": "2025-04-02", "type": "BUY", "symbol": "AAPL", "shares": 2, "price": 200, "fee": 0, "currency": "USD"},
        {"id": 2, "date": "2025-04-02", "type": "BUY", "symbol": "CSU.TO", "shares": 1, "price": 1000, "fee": 0, "currency": "CAD"},
        {"id": 3, "date": "2025-04-02", "type": "BUY", "symbol": "MC.PA", "shares": 1, "price": 500, "fee": 0, "currency": "EUR"},
        {"id": 4, "date": "2025-04-02", "type": "BUY", "symbol": "DGE.L", "shares": 10, "price": 2000, "fee": 0, "currency": "GBp"},
    ]
    quotes = {
        "AAPL": {"price": 210.0, "previous_close": 200.0, "currency": "USD", "source": "yahoo"},
        "CSU.TO": {"price": 1100.0, "previous_close": 1000.0, "currency": "CAD", "source": "yahoo"},
        "MC.PA": {"price": 550.0, "previous_close": 500.0, "currency": "EUR", "source": "yahoo"},
        "DGE.L": {"price": 2200.0, "previous_close": 2000.0, "currency": "GBp", "source": "yahoo"},
    }
    to_usd = {"USD": 1.0, "CAD": 0.70, "EUR": 1.10, "GBp": 0.0125}
    res = portfolio_engine.compute_portfolio_state(txs, quotes, fx_rate=1.0, to_usd_rates=to_usd)
    summary = res["summary"]
    # Cost basis in USD: AAPL 400 + CSU.TO 700 + MC.PA 550 + DGE.L (10 * 2000 * 0.0125 = 250) = 1900.0
    # Market value in USD: AAPL 420 + CSU.TO 770 + MC.PA 605 + DGE.L (10 * 2200 * 0.0125 = 275) = 2070.0
    assert summary["cost_basis"] == pytest.approx(1900.0, abs=0.01)
    assert summary["holdings_value"] == pytest.approx(2070.0, abs=0.01)
    assert summary["unrealized_pnl"] == pytest.approx(170.0, abs=0.01)
    assert summary["day_pnl"] == pytest.approx(170.0, abs=0.01)


def test_twr_missing_bar_dividends_and_total_pnl_invariance() -> None:
    txs = [
        {"id": 1, "date": "2025-01-02", "type": "BUY", "symbol": "AAA", "shares": 10, "price": 100, "fee": 0, "currency": "USD"},
        # Buy BBB on 2025-01-03 when BBB has NO historical bar yet (missing Yahoo data / foreign holiday)
        {"id": 2, "date": "2025-01-03", "type": "BUY", "symbol": "BBB", "shares": 10, "price": 100, "fee": 0, "currency": "USD"},
        # Dividend on 2025-01-04
        {"id": 3, "date": "2025-01-04", "type": "DIVIDEND", "symbol": "AAA", "shares": 0, "price": 21, "fee": 0, "currency": "USD"},
        # Partial sell of AAA on 2025-01-04 at market price
        {"id": 4, "date": "2025-01-04", "type": "SELL", "symbol": "AAA", "shares": 5, "price": 110, "fee": 0, "currency": "USD"},
    ]
    histories = {
        "AAA": [
            {"ts": "2025-01-02", "close": 100.0},
            {"ts": "2025-01-03", "close": 110.0},
            {"ts": "2025-01-04", "close": 110.0},
        ],
        # BBB intentionally missing on 2025-01-03, appears on 2025-01-04 at flat price 100
        "BBB": [
            {"ts": "2025-01-04", "close": 100.0},
        ],
        "^GSPC": [
            {"ts": "2025-01-02", "close": 1000.0},
            {"ts": "2025-01-03", "close": 1000.0},
            {"ts": "2025-01-04", "close": 1000.0},
        ],
    }
    perf = portfolio_engine.compute_performance_series(txs, histories, ["^GSPC"], timeframe="ALL")
    series = perf["series"]
    # Day 1 (01-02): AAA=1000 -> TWR 0%, total_pnl 0
    # Day 2 (01-03): prev holdings AAA worth 1100 (+10%), THEN buy BBB 1000 (fallback to cost 100 -> val=2100)
    #   total_pnl MUST remain +100 (NOT +1100!)
    assert series[1]["portfolio_pct"] == pytest.approx(10.0, abs=0.05)
    assert series[1]["total_pnl"] == pytest.approx(100.0, abs=0.05)
    # Day 3 (01-04): prev holdings (AAA 1100 + BBB 1000 = 2100) + $21 div = 2121 / 2100 = +1% -> TWR = (1.1 * 1.01 - 1) = 11.1%
    #   Sell 5 AAA @ 110 realizes +50; remaining unrealized +50; div +21 -> total_pnl = +121!
    assert series[2]["portfolio_pct"] == pytest.approx(11.1, abs=0.05)
    assert series[2]["total_pnl"] == pytest.approx(121.0, abs=0.05)


def test_unadjusted_split_history_cliff_is_repaired_without_touching_adjusted_splits() -> None:
    txs = [
        {"id": 1, "date": "2026-03-13", "type": "BUY", "symbol": "HESAY", "shares": 1.0, "price": 130.0, "fee": 0, "currency": "USD"},
        {"id": 2, "date": "2026-03-13", "type": "BUY", "symbol": "BKNG", "shares": 1.0, "price": 168.0, "fee": 0, "currency": "USD"},
    ]
    histories = {
        # HESAY has an unadjusted -80% Yahoo cliff on 2026-12-14 (5:1 split)
        "HESAY": [
            {"ts": "2026-03-13", "close": 130.0},
            {"ts": "2026-12-11", "close": 132.30},
            {"ts": "2026-12-14", "close": 26.15},
        ],
        # BKNG is already split-adjusted by Yahoo (25:1 split on 2026-04-06)
        "BKNG": [
            {"ts": "2026-03-13", "close": 168.0},
            {"ts": "2026-12-11", "close": 168.0},
            {"ts": "2026-12-14", "close": 168.0},
        ],
        "^GSPC": [
            {"ts": "2026-03-13", "close": 5000.0},
            {"ts": "2026-12-11", "close": 5000.0},
            {"ts": "2026-12-14", "close": 5000.0},
        ],
    }
    splits = {
        "HESAY": [{"date": "2026-12-14", "ratio": 5.0, "label": "5:1"}],
        "BKNG": [{"date": "2026-04-06", "ratio": 25.0, "label": "25:1"}],
    }
    quotes = {
        "HESAY": {"price": 26.15, "currency": "USD"},
        "BKNG": {"price": 168.0, "currency": "USD"},
    }
    perf = portfolio_engine.compute_performance_series(
        txs, histories, ["^GSPC"], timeframe="ALL", splits_by_symbol=splits, quotes=quotes
    )
    # HESAY real move: 130 -> 130.75 (+0.58%) [26.15 * 5 = 130.75]; BKNG flat (168 -> 168)
    # Portfolio total: 298 -> 298.75 (+0.25%), NEVER a fake -35% crash!
    assert perf["metrics"]["portfolio_return_pct"] == pytest.approx(0.25, abs=0.15)
    assert perf["metrics"]["max_drawdown_pct"] > -2.0


def test_automatic_dividend_extraction_and_deduplication() -> None:
    txs = [
        {"id": 1, "date": "2025-01-02", "type": "BUY", "symbol": "AAPL", "shares": 10, "price": 100, "fee": 0, "currency": "USD"},
        # Buy 10 more ON ex-dividend date 2025-02-10 -> only the first 10 shares qualify!
        {"id": 2, "date": "2025-02-10", "type": "BUY", "symbol": "AAPL", "shares": 10, "price": 100, "fee": 0, "currency": "USD"},
        # Manual dividend logged 2 days after May ex-date -> must NOT be double-counted!
        {"id": 3, "date": "2025-05-12", "type": "DIVIDEND", "symbol": "AAPL", "shares": 0, "price": 18.0, "fee": 0, "currency": "USD"},
        # Canadian stock paying CAD dividend
        {"id": 4, "date": "2025-01-02", "type": "BUY", "symbol": "CSU.TO", "shares": 10, "price": 100, "fee": 0, "currency": "CAD"},
    ]
    quotes = {
        "AAPL": {"price": 100.0, "previous_close": 100.0, "currency": "USD", "source": "yahoo"},
        "CSU.TO": {"price": 100.0, "previous_close": 100.0, "currency": "CAD", "source": "yahoo"},
    }
    dividends = {
        "AAPL": [
            {"date": "2025-02-10", "amount": 1.0, "currency": "USD"},   # 10 shares * $1 = $10 auto
            {"date": "2025-05-10", "amount": 1.0, "currency": "USD"},   # skipped (manual $18 on 2025-05-12)
        ],
        "CSU.TO": [
            {"date": "2025-03-01", "amount": 2.0, "currency": "CAD"},   # 10 * 2 CAD * 0.70 = $14 USD auto
        ],
    }
    to_usd = {"USD": 1.0, "CAD": 0.70}
    res = portfolio_engine.compute_portfolio_state(
        txs, quotes, fx_rate=1.0, to_usd_rates=to_usd, dividends_by_symbol=dividends
    )
    summary = res["summary"]
    # Total dividends: $10 auto (AAPL Feb) + $18 manual (AAPL May) + $14 auto (CSU.TO Mar) = $42.00
    assert summary["total_dividends"] == pytest.approx(42.0, abs=0.01)
    assert summary["auto_dividends_count"] == 2
    assert summary["total_return"] == pytest.approx(42.0, abs=0.01)
    # Cash balance only receives manual dividend ($18), NOT auto virtual dividends!
    assert summary["cash_balance"] == pytest.approx(18.0, abs=0.01)

    # Verify TWR also includes automatic dividends
    histories = {
        "AAPL": [
            {"ts": "2025-01-02", "close": 100.0},
            {"ts": "2025-02-10", "close": 100.0},
            {"ts": "2025-03-01", "close": 100.0},
        ],
        "CSU.TO": [
            {"ts": "2025-01-02", "close": 100.0},
            {"ts": "2025-02-10", "close": 100.0},
            {"ts": "2025-03-01", "close": 100.0},
        ],
        "^GSPC": [
            {"ts": "2025-01-02", "close": 1000.0},
            {"ts": "2025-02-10", "close": 1000.0},
            {"ts": "2025-03-01", "close": 1000.0},
        ],
    }
    perf = portfolio_engine.compute_performance_series(
        txs, histories, ["^GSPC"], timeframe="ALL", quotes=quotes, to_usd_rates=to_usd, dividends_by_symbol=dividends
    )
    # Prices are 100% flat, yet TWR is strictly positive purely from the automatic dividends!
    assert perf["metrics"]["portfolio_return_pct"] > 0.8
    assert perf["series"][-1]["total_pnl"] == pytest.approx(24.0, abs=0.05)


def test_analytics_calendar_dividends_and_price_alerts(monkeypatch: pytest.MonkeyPatch) -> None:
    quotes = {
        "AAPL": {"price": 120.0, "previous_close": 115.0, "name": "Apple Inc.", "currency": "USD", "source": "yahoo"},
        "NVDA": {"price": 150.0, "previous_close": 148.0, "name": "NVIDIA", "currency": "USD", "source": "yahoo"},
    }
    histories = {
        "AAPL": [
            {"ts": "2026-01-05", "close": 100.0},
            {"ts": "2026-01-30", "close": 110.0},
            {"ts": "2026-02-27", "close": 99.0},
            {"ts": "2026-03-31", "close": 120.0},
        ],
        "^GSPC": [
            {"ts": "2026-01-05", "close": 5000.0},
            {"ts": "2026-01-30", "close": 5100.0},
            {"ts": "2026-02-27", "close": 5050.0},
            {"ts": "2026-03-31", "close": 5200.0},
        ],
    }
    dividends = {
        "AAPL": [
            {"date": "2026-02-10", "amount": 2.0, "currency": "USD"},
            {"date": "2026-05-10", "amount": 2.0, "currency": "USD"},
        ]
    }
    monkeypatch.setattr(main.market_data, "get_quotes", lambda symbols, finnhub_api_key="": {s: quotes.get(s, {}) for s in symbols})
    monkeypatch.setattr(main.market_data, "get_histories", lambda symbols, timeframe="1Y", start_date=None: {s: histories.get(s, []) for s in symbols})
    monkeypatch.setattr(main.market_data, "get_splits", lambda symbols: {})
    monkeypatch.setattr(main.market_data, "get_dividends", lambda symbols: {s: dividends.get(s, []) for s in symbols})
    monkeypatch.setattr(main.market_data, "get_fx_rate", lambda c: 1.0)
    monkeypatch.setattr(main.market_data, "get_to_usd_rates", lambda curs: {c: 1.0 for c in curs} | {"USD": 1.0})

    client = TestClient(main.app)
    reg = client.post(
        "/api/auth/register",
        json={"username": "analyst1", "display_name": "Analyst", "password": "password123"},
    )
    assert reg.status_code == 201

    # 1) ^SP500TR must be present in default benchmarks right beside ^GSPC
    benches = client.get("/api/benchmarks").json()
    syms = [b["symbol"] for b in benches]
    assert "^GSPC" in syms and "^SP500TR" in syms

    # 2) Buy 10 AAPL on 2026-01-05 and verify /api/analytics calendar + dividends
    buy_res = client.post(
        "/api/transactions",
        json={"date": "2026-01-05", "type": "BUY", "symbol": "AAPL", "shares": 10, "price": 100, "fee": 0},
    )
    assert buy_res.status_code == 201

    analytics = client.get("/api/analytics").json()
    years = analytics["monthly_returns"]["years"]
    assert len(years) == 1
    assert years[0]["year"] == 2026
    assert years[0]["months"]["1"] == pytest.approx(10.0, abs=0.1)
    assert years[0]["months"]["2"] < 0  # Feb dipped from 110 -> 99
    assert years[0]["months"]["3"] > 20  # Mar jumped from 99 -> 120
    div_sum = analytics["dividends_breakdown"]["summary"]
    assert div_sum["total_received"] == pytest.approx(40.0, abs=0.01)
    assert div_sum["estimated_annual"] == pytest.approx(40.0, abs=0.01)
    assert div_sum["yield_on_cost_pct"] == pytest.approx(4.0, abs=0.01)

    # 3) Price alerts lifecycle (active -> triggered -> reset -> delete)
    a1 = client.post(
        "/api/alerts",
        json={"symbol": "AAPL", "target_price": 115.0, "direction": "above", "note": "Tomar ganancias"},
    )
    assert a1.status_code == 201
    a1_data = a1.json()
    # AAPL is at 120 >= 115 -> immediately triggered!
    assert a1_data["triggered"] is True
    assert a1_data["active"] is False

    a2 = client.post(
        "/api/alerts",
        json={"symbol": "NVDA", "target_price": 130.0, "direction": "below", "note": "Zona de compra"},
    )
    assert a2.status_code == 201
    a2_data = a2.json()
    # NVDA is at 150 > 130 -> still watching!
    assert a2_data["active"] is True
    assert a2_data["triggered"] is False

    reset_res = client.post(f"/api/alerts/{a1_data['id']}/reset")
    assert reset_res.status_code == 200
    assert len(client.get("/api/alerts").json()) == 2

    del_res = client.delete(f"/api/alerts/{a2_data['id']}")
    assert del_res.status_code == 200
    assert len(client.get("/api/alerts").json()) == 1


def test_market_pulse_endpoint(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_quotes = {
        "SPY": {"price": 605.0, "previous_close": 600.0, "market_state": "REGULAR"},
        "QQQ": {"price": 525.0, "previous_close": 520.0, "market_state": "REGULAR"},
        "^DJI": {"price": 44100.0, "previous_close": 44000.0, "market_state": "REGULAR"},
        "^VIX": {"price": 14.2, "previous_close": 15.5, "market_state": "REGULAR"},
        "MXN=X": {"price": 20.15, "previous_close": 20.05, "market_state": "REGULAR"},
        "BTC-USD": {"price": 102000.0, "previous_close": 100000.0, "market_state": "REGULAR"},
    }
    fake_hist = {
        sym: [{"ts": "2026-12-16 09:30", "close": q["previous_close"]}, {"ts": "2026-12-16 10:00", "close": q["price"]}]
        for sym, q in fake_quotes.items()
    }
    monkeypatch.setattr(main.market_data, "get_quotes", lambda symbols, finnhub_api_key="": {s: fake_quotes.get(s, {}) for s in symbols})
    monkeypatch.setattr(main.market_data, "get_histories", lambda symbols, timeframe="1D", start_date=None: {s: fake_hist.get(s, []) for s in symbols})

    client = TestClient(main.app)
    client.post(
        "/api/auth/register",
        json={"username": "pulse_user", "display_name": "Pulse", "password": "password123"},
    )
    res = client.get("/api/market-pulse")
    assert res.status_code == 200
    body = res.json()
    assert body["market_state"] == "REGULAR"
    assert body["market_label"] == "Mercado abierto"
    labels = [i["label"] for i in body["items"]]
    assert labels == ["SPY", "QQQ", "DOW", "VIX", "USD/MXN", "BTC"]
    vix_item = next(i for i in body["items"] if i["label"] == "VIX")
    assert vix_item["vix_regime"] == "Calma"
    assert len(vix_item["sparkline"]) >= 2


def test_mxn_funding_historical_fx_tracker() -> None:
    # User transferred $100 USD at 17.00 MXN (= 1,700 MXN) and bought 1 share @ $100 USD
    # Today the share is worth $120 USD and live USD/MXN is 20.00 -> portfolio worth 2,400 MXN
    # Real MXN profit = 2,400 - 1,700 = +700 MXN (+41.18%), while stock gain is +$20 USD (+20%)
    txs = [
        {"id": 1, "date": "2024-10-19", "type": "DEPOSIT", "symbol": "CASH", "shares": 0, "price": 100.0, "fee": 0, "currency": "USD", "fx_rate": 17.0},
        {"id": 2, "date": "2024-10-19", "type": "BUY", "symbol": "VOO", "shares": 1.0, "price": 100.0, "fee": 0, "currency": "USD"},
    ]
    quotes = {
        "VOO": {"price": 120.0, "previous_close": 118.0, "currency": "USD", "source": "yahoo"},
    }
    res = portfolio_engine.compute_portfolio_state(txs, quotes, fx_rate=1.0, usd_to_mxn=20.0)
    summary = res["summary"]
    assert summary["cash_balance"] == pytest.approx(0.0, abs=0.01)
    assert summary["total_value"] == pytest.approx(120.0, abs=0.01)
    assert summary["usd_to_mxn"] == pytest.approx(20.0, abs=0.01)
    assert summary["net_deposited_mxn"] == pytest.approx(1700.0, abs=0.01)
    assert summary["total_value_mxn"] == pytest.approx(2400.0, abs=0.01)
    assert summary["mxn_funding_pnl"] == pytest.approx(700.0, abs=0.01)
    assert summary["mxn_funding_pnl_pct"] == pytest.approx(41.18, abs=0.05)

    # With deposits + auto dividends, 90% net (after 10% W-8BEN) enters cash_balance
    divs = {"VOO": [{"date": "2024-12-20", "amount": 10.0, "currency": "USD"}]}
    res_div = portfolio_engine.compute_portfolio_state(
        txs, quotes, fx_rate=1.0, usd_to_mxn=20.0, dividends_by_symbol=divs
    )
    assert res_div["summary"]["cash_balance"] == pytest.approx(9.0, abs=0.01)
    assert res_div["summary"]["total_value"] == pytest.approx(129.0, abs=0.01)


def test_import_clean_funding_excel_replace_cash_and_export(monkeypatch: pytest.MonkeyPatch) -> None:
    import io
    from openpyxl import Workbook, load_workbook

    monkeypatch.setattr(main.market_data, "get_quotes", lambda symbols, finnhub_api_key="": {"VOO": {"price": 500.0, "previous_close": 495.0, "currency": "USD", "source": "yahoo"}})
    monkeypatch.setattr(main.market_data, "get_splits", lambda symbols: {})
    monkeypatch.setattr(main.market_data, "get_dividends", lambda symbols: {})
    monkeypatch.setattr(main.market_data, "get_fx_rate", lambda c: 20.0 if c == "MXN" else 1.0)
    monkeypatch.setattr(main.market_data, "get_to_usd_rates", lambda curs: {c: 1.0 for c in curs} | {"USD": 1.0})

    client = TestClient(main.app)
    client.post(
        "/api/auth/register",
        json={"username": "funding_user", "display_name": "Funding", "password": "password123"},
    )
    # Existing stock purchase must NOT be touched when importing funding with replace_mode='replace_cash'
    client.post(
        "/api/transactions",
        json={"date": "2024-08-01", "type": "BUY", "symbol": "VOO", "shares": 2, "price": 450, "fee": 0},
    )

    wb = Workbook()
    ws = wb.active
    ws.title = "Fondeo MXN - USD"
    ws["A1"] = "Registro Limpio de Fondeo y Retiros (MXN -> USD)"
    ws["A3"] = "Resumen"
    ws["A4"] = "Total Depositado"
    ws["A8"] = "Fecha"
    ws["B8"] = "Tipo"
    ws["C8"] = "USD"
    ws["D8"] = "Tipo de cambio"
    ws["E8"] = "Total MXN"
    ws["F8"] = "Notas"
    ws.append(["2024-07-29", "Depósito", 1000.00, 18.0, 18000.0, "GBM"])
    ws.append(["2026-12-17", "Retiro", "(100.00)", 20.0, -2000.0, "Retiro"])
    buf = io.BytesIO()
    wb.save(buf)

    prev = client.post(
        "/api/import/preview-file",
        files={"file": ("fondeo.xlsx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert prev.status_code == 200
    pdata = prev.json()
    assert pdata["valid_count"] == 2
    assert pdata["error_count"] == 0
    assert pdata["cash_only"] is True
    assert pdata["rows"][0]["type"] == "DEPOSIT"
    assert pdata["rows"][0]["fx_rate"] == pytest.approx(18.0, abs=0.001)
    assert pdata["rows"][1]["type"] == "WITHDRAWAL"
    assert pdata["rows"][1]["price"] == pytest.approx(100.0, abs=0.01)

    commit = client.post(
        "/api/import/commit",
        json={"rows": pdata["rows"], "replace": False, "replace_mode": "replace_cash"},
    )
    assert commit.status_code == 200
    assert commit.json()["imported"] == 2

    port = client.get("/api/portfolio").json()
    # VOO still open + 900 net deposited - 900 spent on VOO = 0 cash; net_deposited_mxn = 18000 - 2000 = 16000
    assert len(port["positions"]) == 1
    assert port["positions"][0]["symbol"] == "VOO"
    assert port["summary"]["net_deposited_mxn"] == pytest.approx(16000.0, abs=0.01)

    exp = client.get("/api/export/excel")
    assert exp.status_code == 200
    out_wb = load_workbook(io.BytesIO(exp.content), data_only=False)
    assert "Fondeo MXN - USD" in out_wb.sheetnames
    assert "Operaciones" in out_wb.sheetnames
