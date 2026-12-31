"""Fast, concurrent market data provider using Yahoo Finance v8 API + optional Finnhub quotes."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import math
import threading
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

import httpx
import yfinance as yf

_CACHE_LOCK = threading.Lock()
_QUOTE_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_LAST_GOOD_QUOTE: dict[str, dict[str, Any]] = {}
_META_CACHE: dict[str, tuple[float, dict[str, str]]] = {}
_HISTORY_CACHE: dict[tuple[str, str], tuple[float, list[dict[str, Any]]]] = {}
_DAILY_HISTORY_CACHE: dict[str, tuple[float, date, list[dict[str, Any]]]] = {}
_SPLITS_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_DIVIDENDS_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_EARNINGS_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_PROXY_CACHE: dict[str, str | None] = {}
_FX_CACHE: dict[str, tuple[float, float]] = {}

QUOTE_TTL_SEC = 15.0
DAILY_HISTORY_TTL_SEC = 900.0
META_TTL_SEC = 3600.0 * 24
SPLITS_TTL_SEC = 3600.0 * 12
DIVIDENDS_TTL_SEC = 3600.0 * 12
EARNINGS_TTL_SEC = 3600.0 * 6
FX_TTL_SEC = 300.0

_YAHOO_HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}
_HTTP_CLIENT = httpx.Client(
    headers=_YAHOO_HEADERS,
    timeout=6.0,
    limits=httpx.Limits(max_connections=24, max_keepalive_connections=16),
)

# Known OTC ADR -> same-issuer USD ordinary share proxy when Yahoo resets ADR history after a split
KNOWN_HISTORY_PROXIES: dict[str, str] = {
    "HESAY": "HESAF",
}

# Verified recent splits fallback in case Yahoo temporarily omits OTC ADR split events
KNOWN_SPLITS: dict[str, list[dict[str, Any]]] = {
    "HESAY": [{"date": "2026-12-14", "ratio": 5.0, "label": "5:1"}],
    "BKNG": [{"date": "2026-04-06", "ratio": 25.0, "label": "25:1"}],
}

# Built-in fast profile catalog: (name, country, sector, domain, quote_type)
# Guarantees instant 0ms country + name resolution even when cloud IPs are rate-limited on Yahoo quoteSummary.
KNOWN_PROFILES: dict[str, tuple[str, str, str, str, str]] = {
    # International ADRs & Foreign Equities
    "HESAY": ("Hermes International SA", "France", "Consumer Cyclical", "hermes.com", "EQUITY"),
    "LVMUY": ("LVMH Moet Hennessy", "France", "Consumer Cyclical", "lvmh.com", "EQUITY"),
    "TTE": ("TotalEnergies SE", "France", "Energy", "totalenergies.com", "EQUITY"),
    "SNY": ("Sanofi", "France", "Healthcare", "sanofi.com", "EQUITY"),
    "RACE": ("Ferrari N.V.", "Italy", "Consumer Cyclical", "ferrari.com", "EQUITY"),
    "NTDOY": ("Nintendo Co., Ltd.", "Japan", "Communication Services", "nintendo.com", "EQUITY"),
    "SONY": ("Sony Group Corporation", "Japan", "Technology", "sony.com", "EQUITY"),
    "TM": ("Toyota Motor Corporation", "Japan", "Consumer Cyclical", "toyota.com", "EQUITY"),
    "MUFG": ("Mitsubishi UFJ Financial", "Japan", "Financial Services", "mufg.jp", "EQUITY"),
    "NU": ("Nu Holdings Ltd.", "Brazil", "Financial Services", "nubank.com.br", "EQUITY"),
    "PBR": ("Petrobras", "Brazil", "Energy", "petrobras.com.br", "EQUITY"),
    "VALE": ("Vale S.A.", "Brazil", "Basic Materials", "vale.com", "EQUITY"),
    "ITUB": ("Itau Unibanco", "Brazil", "Financial Services", "itau.com.br", "EQUITY"),
    "MELI": ("MercadoLibre, Inc.", "Uruguay", "Consumer Cyclical", "mercadolibre.com", "EQUITY"),
    "GLOB": ("Globant S.A.", "Argentina", "Technology", "globant.com", "EQUITY"),
    "YPF": ("YPF Sociedad Anonima", "Argentina", "Energy", "ypf.com", "EQUITY"),
    "TSM": ("Taiwan Semiconductor (TSMC)", "Taiwan", "Technology", "tsmc.com", "EQUITY"),
    "ASML": ("ASML Holding N.V.", "Netherlands", "Technology", "asml.com", "EQUITY"),
    "ADYEY": ("Adyen N.V.", "Netherlands", "Technology", "adyen.com", "EQUITY"),
    "NVO": ("Novo Nordisk A/S", "Denmark", "Healthcare", "novonordisk.com", "EQUITY"),
    "SAP": ("SAP SE", "Germany", "Technology", "sap.com", "EQUITY"),
    "SIEGY": ("Siemens AG", "Germany", "Industrials", "siemens.com", "EQUITY"),
    "SHOP": ("Shopify Inc.", "Canada", "Technology", "shopify.com", "EQUITY"),
    "CNQ": ("Canadian Natural Resources", "Canada", "Energy", "cnrl.com", "EQUITY"),
    "RY": ("Royal Bank of Canada", "Canada", "Financial Services", "rbc.com", "EQUITY"),
    "CSU.TO": ("Constellation Software", "Canada", "Technology", "csisoftware.com", "EQUITY"),
    "SPOT": ("Spotify Technology S.A.", "Sweden", "Communication Services", "spotify.com", "EQUITY"),
    "BABA": ("Alibaba Group Holding", "China", "Consumer Cyclical", "alibaba.com", "EQUITY"),
    "PDD": ("PDD Holdings Inc.", "China", "Consumer Cyclical", "pddholdings.com", "EQUITY"),
    "JD": ("JD.com, Inc.", "China", "Consumer Cyclical", "jd.com", "EQUITY"),
    "BIDU": ("Baidu, Inc.", "China", "Communication Services", "baidu.com", "EQUITY"),
    "BYDDY": ("BYD Company Limited", "China", "Consumer Cyclical", "byd.com", "EQUITY"),
    "TCEHY": ("Tencent Holdings Ltd.", "China", "Communication Services", "tencent.com", "EQUITY"),
    "AZN": ("AstraZeneca PLC", "United Kingdom", "Healthcare", "astrazeneca.com", "EQUITY"),
    "SHEL": ("Shell plc", "United Kingdom", "Energy", "shell.com", "EQUITY"),
    "HSBC": ("HSBC Holdings plc", "United Kingdom", "Financial Services", "hsbc.com", "EQUITY"),
    "ARM": ("Arm Holdings plc", "United Kingdom", "Technology", "arm.com", "EQUITY"),
    "UL": ("Unilever PLC", "United Kingdom", "Consumer Defensive", "unilever.com", "EQUITY"),
    "NSRGY": ("Nestle S.A.", "Switzerland", "Consumer Defensive", "nestle.com", "EQUITY"),
    "NVS": ("Novartis AG", "Switzerland", "Healthcare", "novartis.com", "EQUITY"),
    "UBS": ("UBS Group AG", "Switzerland", "Financial Services", "ubs.com", "EQUITY"),
    "SE": ("Sea Limited", "Singapore", "Communication Services", "sea.com", "EQUITY"),
    "GRAB": ("Grab Holdings Limited", "Singapore", "Technology", "grab.com", "EQUITY"),
    "ACN": ("Accenture plc", "Ireland", "Technology", "accenture.com", "EQUITY"),
    "LIN": ("Linde plc", "Ireland", "Basic Materials", "linde.com", "EQUITY"),
    "ETN": ("Eaton Corporation plc", "Ireland", "Industrials", "eaton.com", "EQUITY"),
    "AMX": ("America Movil", "Mexico", "Communication Services", "americamovil.com", "EQUITY"),
    "FMX": ("FEMSA", "Mexico", "Consumer Defensive", "femsa.com", "EQUITY"),
    "CX": ("CEMEX", "Mexico", "Basic Materials", "cemex.com", "EQUITY"),
    "BHP": ("BHP Group Limited", "Australia", "Basic Materials", "bhp.com", "EQUITY"),
    "INFY": ("Infosys Limited", "India", "Technology", "infosys.com", "EQUITY"),
    "HDB": ("HDFC Bank Limited", "India", "Financial Services", "hdfcbank.com", "EQUITY"),
    "SAN": ("Banco Santander", "Spain", "Financial Services", "santander.com", "EQUITY"),
    "BBVA": ("Banco Bilbao Vizcaya", "Spain", "Financial Services", "bbva.com", "EQUITY"),
    # Major US Equities & User Portfolio Stocks
    "AAPL": ("Apple Inc.", "United States", "Technology", "apple.com", "EQUITY"),
    "MSFT": ("Microsoft Corporation", "United States", "Technology", "microsoft.com", "EQUITY"),
    "NVDA": ("NVIDIA Corporation", "United States", "Technology", "nvidia.com", "EQUITY"),
    "AMZN": ("Amazon.com, Inc.", "United States", "Consumer Cyclical", "amazon.com", "EQUITY"),
    "GOOGL": ("Alphabet Inc.", "United States", "Communication Services", "abc.xyz", "EQUITY"),
    "GOOG": ("Alphabet Inc.", "United States", "Communication Services", "abc.xyz", "EQUITY"),
    "META": ("Meta Platforms, Inc.", "United States", "Communication Services", "meta.com", "EQUITY"),
    "TSLA": ("Tesla, Inc.", "United States", "Consumer Cyclical", "tesla.com", "EQUITY"),
    "NFLX": ("Netflix, Inc.", "United States", "Communication Services", "netflix.com", "EQUITY"),
    "AVGO": ("Broadcom Inc.", "United States", "Technology", "broadcom.com", "EQUITY"),
    "ORCL": ("Oracle Corporation", "United States", "Technology", "oracle.com", "EQUITY"),
    "INTU": ("Intuit Inc.", "United States", "Technology", "intuit.com", "EQUITY"),
    "AMD": ("Advanced Micro Devices", "United States", "Technology", "amd.com", "EQUITY"),
    "CRM": ("Salesforce, Inc.", "United States", "Technology", "salesforce.com", "EQUITY"),
    "ADBE": ("Adobe Inc.", "United States", "Technology", "adobe.com", "EQUITY"),
    "PLTR": ("Palantir Technologies", "United States", "Technology", "palantir.com", "EQUITY"),
    "DUOL": ("Duolingo, Inc.", "United States", "Technology", "duolingo.com", "EQUITY"),
    "CSGP": ("CoStar Group, Inc.", "United States", "Real Estate", "costargroup.com", "EQUITY"),
    "ASTS": ("AST SpaceMobile, Inc.", "United States", "Communication Services", "ast-science.com", "EQUITY"),
    "SOFI": ("SoFi Technologies, Inc.", "United States", "Financial Services", "sofi.com", "EQUITY"),
    "V": ("Visa Inc.", "United States", "Financial Services", "visa.com", "EQUITY"),
    "MA": ("Mastercard Incorporated", "United States", "Financial Services", "mastercard.com", "EQUITY"),
    "AXP": ("American Express Company", "United States", "Financial Services", "americanexpress.com", "EQUITY"),
    "SPGI": ("S&P Global Inc.", "United States", "Financial Services", "spglobal.com", "EQUITY"),
    "PGR": ("The Progressive Corporation", "United States", "Financial Services", "progressive.com", "EQUITY"),
    "KKR": ("KKR & Co. Inc.", "United States", "Financial Services", "kkr.com", "EQUITY"),
    "JPM": ("JPMorgan Chase & Co.", "United States", "Financial Services", "jpmorganchase.com", "EQUITY"),
    "BRK-B": ("Berkshire Hathaway Inc.", "United States", "Financial Services", "berkshirehathaway.com", "EQUITY"),
    "HOOD": ("Robinhood Markets, Inc.", "United States", "Financial Services", "robinhood.com", "EQUITY"),
    "UNH": ("UnitedHealth Group Inc.", "United States", "Healthcare", "unitedhealthgroup.com", "EQUITY"),
    "LLY": ("Eli Lilly and Company", "United States", "Healthcare", "lilly.com", "EQUITY"),
    "JNJ": ("Johnson & Johnson", "United States", "Healthcare", "jnj.com", "EQUITY"),
    "BKNG": ("Booking Holdings Inc.", "United States", "Consumer Cyclical", "bookingholdings.com", "EQUITY"),
    "MCD": ("McDonald's Corporation", "United States", "Consumer Cyclical", "mcdonalds.com", "EQUITY"),
    "DHI": ("D.R. Horton, Inc.", "United States", "Consumer Cyclical", "drhorton.com", "EQUITY"),
    "LEN": ("Lennar Corporation", "United States", "Consumer Cyclical", "lennar.com", "EQUITY"),
    "COST": ("Costco Wholesale Corp.", "United States", "Consumer Defensive", "costco.com", "EQUITY"),
    "WMT": ("Walmart Inc.", "United States", "Consumer Defensive", "walmart.com", "EQUITY"),
    "KO": ("The Coca-Cola Company", "United States", "Consumer Defensive", "coca-colacompany.com", "EQUITY"),
    "CALM": ("Cal-Maine Foods, Inc.", "United States", "Consumer Defensive", "calmainefoods.com", "EQUITY"),
    "VITL": ("Vital Farms, Inc.", "United States", "Consumer Defensive", "vitalfarms.com", "EQUITY"),
    "WM": ("Waste Management, Inc.", "United States", "Industrials", "wm.com", "EQUITY"),
    "XOM": ("Exxon Mobil Corporation", "United States", "Energy", "exxonmobil.com", "EQUITY"),
    # Major US ETFs
    "VOO": ("Vanguard S&P 500 ETF", "United States", "ETF", "vanguard.com", "ETF"),
    "VTI": ("Vanguard Total Stock Market ETF", "United States", "ETF", "vanguard.com", "ETF"),
    "VGT": ("Vanguard Information Tech ETF", "United States", "ETF", "vanguard.com", "ETF"),
    "SPY": ("SPDR S&P 500 ETF Trust", "United States", "ETF", "ssga.com", "ETF"),
    "QQQ": ("Invesco QQQ Trust", "United States", "ETF", "invesco.com", "ETF"),
    "QQQM": ("Invesco NASDAQ 100 ETF", "United States", "ETF", "invesco.com", "ETF"),
    "SCHG": ("Schwab U.S. Large-Cap Growth ETF", "United States", "ETF", "schwab.com", "ETF"),
    "SCHD": ("Schwab U.S. Dividend Equity ETF", "United States", "ETF", "schwab.com", "ETF"),
    "SMH": ("VanEck Semiconductor ETF", "United States", "ETF", "vaneck.com", "ETF"),
    "ITB": ("iShares U.S. Home Construction ETF", "United States", "ETF", "ishares.com", "ETF"),
    "IVV": ("iShares Core S&P 500 ETF", "United States", "ETF", "ishares.com", "ETF"),
    "DIA": ("SPDR Dow Jones Industrial Average ETF", "United States", "ETF", "ssga.com", "ETF"),
    "IWM": ("iShares Russell 2000 ETF", "United States", "ETF", "ishares.com", "ETF"),
    "GLD": ("SPDR Gold Shares", "United States", "ETF", "spdrgoldshares.com", "ETF"),
    "SOXX": ("iShares Semiconductor ETF", "United States", "ETF", "ishares.com", "ETF"),
    "ARKK": ("ARK Innovation ETF", "United States", "ETF", "ark-invest.com", "ETF"),
    # Benchmarks, Volatility & Crypto
    "^GSPC": ("S&P 500", "United States", "Index", "", "INDEX"),
    "^SP500TR": ("S&P 500 Total Return", "United States", "Index", "", "INDEX"),
    "^DJI": ("Dow Jones Industrial Average", "United States", "Index", "", "INDEX"),
    "^IXIC": ("NASDAQ Composite", "United States", "Index", "", "INDEX"),
    "^RUT": ("Russell 2000", "United States", "Index", "", "INDEX"),
    "^VIX": ("CBOE Volatility Index (VIX)", "United States", "Volatility", "", "INDEX"),
    "^MXX": ("IPC México", "Mexico", "Index", "", "INDEX"),
    "BTC-USD": ("Bitcoin USD", "Global", "Crypto", "bitcoin.org", "CRYPTOCURRENCY"),
}

_SUFFIX_TO_COUNTRY: dict[str, str] = {
    ".PA": "France",
    ".MI": "Italy",
    ".T": "Japan",
    ".MX": "Mexico",
    ".TO": "Canada",
    ".V": "Canada",
    ".L": "United Kingdom",
    ".DE": "Germany",
    ".F": "Germany",
    ".SW": "Switzerland",
    ".SA": "Brazil",
    ".HK": "Hong Kong",
    ".SS": "China",
    ".SZ": "China",
    ".AS": "Netherlands",
    ".MC": "Spain",
    ".AX": "Australia",
    ".NS": "India",
    ".BO": "India",
    ".KS": "South Korea",
    ".TW": "Taiwan",
    ".ST": "Sweden",
    ".CO": "Denmark",
    ".OL": "Norway",
    ".HE": "Finland",
    ".BR": "Belgium",
    ".VI": "Austria",
    ".LS": "Portugal",
    ".WA": "Poland",
    ".BA": "Argentina",
    ".SN": "Chile",
    ".SI": "Singapore",
}

_US_EXCHANGES = {"NMS", "NYQ", "NGM", "NCM", "PCX", "BTS", "ASE", "BATS", "NASDAQ", "NYSE"}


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


def _infer_country_from_exchange(symbol: str, exchange: str, currency: str, quote_type: str) -> str:
    sym = symbol.upper().strip()
    if sym in KNOWN_PROFILES:
        return KNOWN_PROFILES[sym][1]
    for suffix, country in _SUFFIX_TO_COUNTRY.items():
        if sym.endswith(suffix):
            return country
    exch = (exchange or "").upper().strip()
    cur = (currency or "USD").upper().strip()
    # Standard US-listed equities/ETFs (avoid misclassifying 5-letter OTC ADRs ending in Y/F)
    is_otc_adr = exch in {"PNK", "OQX", "OTC", "OEM"} or (
        len(sym) == 5 and sym.isalpha() and sym.endswith(("Y", "F"))
    )
    if exch in _US_EXCHANGES and cur == "USD" and not is_otc_adr:
        return "United States"
    if quote_type == "ETF" and cur == "USD":
        return "United States"
    return ""


def _build_metadata(symbol: str, v8_meta: dict[str, Any] | None = None) -> dict[str, str]:
    now = time.time()
    with _CACHE_LOCK:
        cached = _META_CACHE.get(symbol)
        if cached and now - cached[0] < META_TTL_SEC:
            return cached[1]

    try:
        import db as _db
        db_cached = _db.get_cached_ticker_meta(symbol)
        if db_cached and (db_cached.get("sector") not in {"", "Otros"} or db_cached.get("quote_type") == "ETF"):
            with _CACHE_LOCK:
                _META_CACHE[symbol] = (now, db_cached)
            return db_cached
    except Exception:
        pass

    v8 = v8_meta or {}
    known = KNOWN_PROFILES.get(symbol)
    if known:
        meta = {
            "name": v8.get("shortName") or v8.get("longName") or known[0],
            "country": known[1],
            "sector": known[2],
            "industry": "",
            "website_domain": known[3],
            "quote_type": str(v8.get("instrumentType") or known[4]).upper(),
            "currency": str(v8.get("currency") or "USD"),
            "market_state": "REGULAR",
        }
        with _CACHE_LOCK:
            _META_CACHE[symbol] = (now, meta)
        return meta

    quote_type = str(v8.get("instrumentType") or "EQUITY").upper()
    currency = str(v8.get("currency") or "USD")
    exchange = str(v8.get("exchangeName") or "")
    name = str(v8.get("shortName") or v8.get("longName") or symbol)
    country = _infer_country_from_exchange(symbol, exchange, currency, quote_type)
    sector = quote_type if quote_type == "ETF" else "Otros"
    industry = ""
    domain = ""

    # Only call yf.Ticker.info when we lack country, company name, or equity sector/industry
    if not country or name == symbol or (quote_type == "EQUITY" and sector in {"", "Otros"}):
        try:
            info = yf.Ticker(symbol).info or {}
            if info:
                quote_type = str(info.get("quoteType") or quote_type).upper()
                currency = str(info.get("currency") or currency)
                name = info.get("shortName") or info.get("longName") or name
                sector = info.get("sector") or quote_type or sector
                industry = str(info.get("industry") or "").strip()
                country = str(info.get("country") or country).strip()
                domain = _extract_domain(info.get("website"))
                if not country:
                    country = _infer_country_from_exchange(symbol, exchange, currency, quote_type)
        except Exception:
            pass

    meta = {
        "name": name,
        "sector": sector,
        "industry": industry,
        "currency": currency,
        "market_state": "REGULAR",
        "country": country,
        "website_domain": domain,
        "quote_type": quote_type,
    }
    with _CACHE_LOCK:
        # Only cache long-term if we resolved a real country or name; otherwise retry soon
        ttl_offset = 0.0 if (country or name != symbol) else (META_TTL_SEC - 120.0)
        _META_CACHE[symbol] = (now - ttl_offset, meta)
    if sector not in {"", "Otros"} or industry or quote_type == "ETF":
        try:
            import db as _db
            _db.save_cached_ticker_meta(symbol, meta)
        except Exception:
            pass
    return meta


def _fetch_finnhub_quote(symbol: str, api_key: str) -> dict[str, Any] | None:
    if not api_key or symbol.startswith("^") or "=" in symbol or "-" in symbol:
        return None
    try:
        resp = _HTTP_CLIENT.get(
            "https://finnhub.io/api/v1/quote",
            params={"symbol": symbol, "token": api_key},
            timeout=4.0,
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


def _fetch_single_quote_v8(sym: str, finnhub_api_key: str = "") -> dict[str, Any] | None:
    """Fast single-request quote + metadata via Yahoo v8 chart API (cloud-IP friendly)."""
    v8_meta: dict[str, Any] = {}
    price: float | None = None
    prev_close: float | None = None
    source = "yahoo"

    if finnhub_api_key:
        fh = _fetch_finnhub_quote(sym, finnhub_api_key)
        if fh:
            price = fh["price"]
            prev_close = fh["previous_close"]
            source = "finnhub"

    if price is None:
        try:
            resp = _HTTP_CLIENT.get(
                f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}",
                params={"range": "1d", "interval": "1d"},
                timeout=5.0,
            )
            if resp.status_code == 200:
                res = (resp.json().get("chart", {}).get("result") or [None])[0]
                if res:
                    v8_meta = res.get("meta") or {}
                    price = _clean_float(v8_meta.get("regularMarketPrice"))
                    prev_close = _clean_float(
                        v8_meta.get("previousClose") or v8_meta.get("chartPreviousClose")
                    )
                    if price is None:
                        closes = (res.get("indicators", {}).get("quote") or [{}])[0].get("close") or []
                        valid = [_clean_float(c) for c in closes if _clean_float(c) is not None]
                        if valid:
                            price = valid[-1]
        except Exception:
            pass

    if price is None:
        return None

    meta = _build_metadata(sym, v8_meta=v8_meta)
    market_state = _detect_trading_session(v8_meta) if v8_meta else meta["market_state"]
    pre_px = _clean_float((v8_meta or {}).get("preMarketPrice"))
    post_px = _clean_float((v8_meta or {}).get("postMarketPrice"))
    extended_price: float | None = None
    extended_session: str | None = None
    if market_state == "PRE" and pre_px and pre_px > 0:
        extended_price = pre_px
        extended_session = "pre"
    elif market_state in {"POST", "POSTPOST"} and post_px and post_px > 0:
        extended_price = post_px
        extended_session = "post"

    return {
        "price": price,
        "previous_close": prev_close if (prev_close and prev_close > 0) else price,
        "extended_price": extended_price,
        "extended_session": extended_session,
        "name": meta["name"],
        "sector": meta["sector"],
        "industry": meta.get("industry", ""),
        "currency": meta["currency"],
        "market_state": market_state,
        "country": meta["country"],
        "website_domain": meta["website_domain"],
        "quote_type": meta["quote_type"],
        "source": source,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


def get_quotes(symbols: list[str], finnhub_api_key: str = "") -> dict[str, dict[str, Any]]:
    """Fetch current/latest market quotes concurrently for a list of ticker symbols."""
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

    if missing:
        workers = min(10, len(missing))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {
                pool.submit(_fetch_single_quote_v8, sym, finnhub_api_key): sym
                for sym in missing
            }
            for fut, sym in futures.items():
                try:
                    q = fut.result()
                except Exception:
                    q = None
                if q is not None:
                    results[sym] = q
                    with _CACHE_LOCK:
                        _QUOTE_CACHE[sym] = (time.time(), q)
                        _LAST_GOOD_QUOTE[sym] = q
                else:
                    still_missing.append(sym)

    # Batch fallback via yf.download for any tickers whose v8 quote failed transiently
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
                            meta = _build_metadata(sym)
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
            meta = _build_metadata(sym)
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


def _fetch_yahoo_v8_chart(
    sym: str,
    period: str,
    interval: str,
    is_intraday: bool,
    tf: str,
    include_pre_post: bool = False,
) -> list[dict[str, Any]]:
    """Direct Yahoo v8 chart API fetch (fast pooled HTTP, never hangs like yf.download)."""
    try:
        params: dict[str, str] = {"range": period, "interval": interval}
        if include_pre_post and tf == "1D":
            params["includePrePost"] = "true"
            params["interval"] = "5m"
        resp = _HTTP_CLIENT.get(
            f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}",
            params=params,
            timeout=6.0,
        )
        if resp.status_code != 200:
            return []
        result = (resp.json().get("chart", {}).get("result") or [None])[0]
        if not result:
            return []
        meta = result.get("meta") or {}
        ctp = meta.get("currentTradingPeriod") or {}
        pre_p = ctp.get("pre") or {}
        reg_p = ctp.get("regular") or {}
        post_p = ctp.get("post") or {}
        pre_s, pre_e = pre_p.get("start"), pre_p.get("end")
        reg_s, reg_e = reg_p.get("start"), reg_p.get("end")
        post_s, post_e = post_p.get("start"), post_p.get("end")
        gmtoffset = int(reg_p.get("gmtoffset") if reg_p.get("gmtoffset") is not None else -18000)
        market_tz = timezone(timedelta(seconds=gmtoffset))

        timestamps = result.get("timestamp") or []
        indicators = result.get("indicators") or {}
        close_list = (indicators.get("quote") or [{}])[0].get("close") or []

        points: list[dict[str, Any]] = []
        for ts_epoch, val in zip(timestamps, close_list):
            c = _clean_float(val)
            if c is None:
                continue
            dt = datetime.fromtimestamp(ts_epoch, tz=timezone.utc)
            ts_str = dt.strftime("%Y-%m-%d %H:%M") if is_intraday else dt.strftime("%Y-%m-%d")
            pt: dict[str, Any] = {"ts": ts_str, "close": round(c, 4)}
            if include_pre_post and tf == "1D":
                local_dt = dt.astimezone(market_tz)
                pt["_local_day"] = local_dt.strftime("%Y-%m-%d")
                if isinstance(reg_s, (int, float)) and isinstance(reg_e, (int, float)) and reg_s <= ts_epoch < reg_e:
                    pt["session"] = "regular"
                elif isinstance(pre_s, (int, float)) and isinstance(pre_e, (int, float)) and pre_s <= ts_epoch < pre_e:
                    pt["session"] = "pre"
                elif isinstance(post_s, (int, float)) and isinstance(post_e, (int, float)) and post_s <= ts_epoch <= post_e:
                    pt["session"] = "post"
                else:
                    hhmm = local_dt.hour * 100 + local_dt.minute
                    if hhmm < 930:
                        pt["session"] = "pre"
                    elif hhmm < 1600:
                        pt["session"] = "regular"
                    else:
                        pt["session"] = "post"
            points.append(pt)

        if tf == "1D" and points:
            if include_pre_post and "_local_day" in points[-1]:
                last_day = points[-1]["_local_day"]
                points = [
                    {k: v for k, v in p.items() if k != "_local_day"}
                    for p in points
                    if p.get("_local_day") == last_day
                ]
            else:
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


def _fetch_yahoo_v8_daily_range(sym: str, start_dt: date) -> list[dict[str, Any]]:
    """Fetch exact daily bars via period1/period2 so Yahoo never downgrades ALL to monthly bars."""
    try:
        p1 = int(datetime(start_dt.year, start_dt.month, start_dt.day, tzinfo=timezone.utc).timestamp())
        p2 = int(time.time()) + 86400
        resp = _HTTP_CLIENT.get(
            f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}",
            params={"period1": p1, "period2": p2, "interval": "1d"},
            timeout=8.0,
        )
        if resp.status_code != 200:
            return []
        result = (resp.json().get("chart", {}).get("result") or [None])[0]
        if not result:
            return []
        timestamps = result.get("timestamp") or []
        indicators = result.get("indicators") or {}
        close_list = (indicators.get("quote") or [{}])[0].get("close") or []

        by_day: dict[str, float] = {}
        for ts_epoch, val in zip(timestamps, close_list):
            c = _clean_float(val)
            if c is None or c <= 0:
                continue
            day_str = datetime.fromtimestamp(ts_epoch, tz=timezone.utc).strftime("%Y-%m-%d")
            by_day[day_str] = round(c, 4)

        return [{"ts": d, "close": by_day[d]} for d in sorted(by_day.keys())]
    except Exception:
        return []


def _daily_needed_start(timeframe: str, start_date: str | None) -> date:
    today = date.today()
    tf = timeframe.upper()
    if tf == "1M":
        return today - timedelta(days=45)
    if tf == "3M":
        return today - timedelta(days=105)
    if tf == "6M":
        return today - timedelta(days=195)
    if tf == "YTD":
        return date(today.year, 1, 1) - timedelta(days=14)
    if tf in {"1Y", "1A"}:
        return today - timedelta(days=380)
    if tf in {"5Y", "5A"}:
        return today - timedelta(days=366 * 5 + 14)
    # ALL / TODO: anchor tightly to the portfolio's earliest transaction (minus 14d buffer)
    if start_date:
        try:
            earliest = date.fromisoformat(start_date[:10]) - timedelta(days=14)
            min_allowed = today - timedelta(days=366 * 30)
            return max(earliest, min_allowed)
        except ValueError:
            pass
    return today - timedelta(days=366 * 5 + 14)


def _find_history_proxy(sym: str) -> str | None:
    """Resolve a paired USD listing for an OTC ADR whose Yahoo history was reset after a split."""
    if sym in KNOWN_HISTORY_PROXIES:
        return KNOWN_HISTORY_PROXIES[sym]
    with _CACHE_LOCK:
        if sym in _PROXY_CACHE:
            return _PROXY_CACHE[sym]

    proxy: str | None = None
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


def _fetch_single_corporate_actions(
    sym: str,
) -> tuple[bool, list[dict[str, Any]], list[dict[str, Any]]]:
    """Fetch both split AND dividend events in a single Yahoo v8 chart call (zero extra latency)."""
    events_by_date: dict[str, dict[str, Any]] = {
        ev["date"]: dict(ev) for ev in KNOWN_SPLITS.get(sym, [])
    }
    yahoo_split_dates: set[str] = set()
    dividends_by_date: dict[str, dict[str, Any]] = {}
    fetched_ok = False
    currency = "USD"

    try:
        resp = _HTTP_CLIENT.get(
            f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}",
            params={"range": "max", "interval": "1mo", "events": "div,splits"},
            timeout=5.0,
        )
        if resp.status_code == 200:
            fetched_ok = True
            res = (resp.json().get("chart", {}).get("result") or [None])[0] or {}
            meta = res.get("meta") or {}
            currency = str(meta.get("currency") or "USD").strip() or "USD"
            events_obj = res.get("events") or {}

            raw_splits = events_obj.get("splits") or {}
            for s in raw_splits.values():
                num = _clean_float(s.get("numerator"))
                den = _clean_float(s.get("denominator"))
                ts_epoch = s.get("date")
                if not num or not den or den <= 0 or not ts_epoch:
                    continue
                ratio = num / den
                if 0.85 < ratio < 1.2:
                    continue
                split_date = datetime.fromtimestamp(ts_epoch, tz=timezone.utc).strftime("%Y-%m-%d")
                yahoo_split_dates.add(split_date)
                label = str(s.get("splitRatio") or f"{num:g}:{den:g}")
                events_by_date[split_date] = {
                    "date": split_date,
                    "ratio": round(ratio, 6),
                    "label": label,
                }

            # Fallback-only splits (omitted by Yahoo, like HESAY 5:1) were NOT applied by Yahoo to historical dividends
            unadjusted_splits = [
                ev
                for d, ev in events_by_date.items()
                if d not in yahoo_split_dates and float(ev.get("ratio", 1.0)) > 0
            ]

            raw_divs = events_obj.get("dividends") or {}
            for d_ev in raw_divs.values():
                amount = _clean_float(d_ev.get("amount"))
                ts_epoch = d_ev.get("date")
                if amount is None or amount <= 0 or not ts_epoch:
                    continue
                div_date = datetime.fromtimestamp(ts_epoch, tz=timezone.utc).strftime("%Y-%m-%d")
                adj_amount = amount
                for s_ev in unadjusted_splits:
                    if str(s_ev["date"]) > div_date:
                        adj_amount /= float(s_ev["ratio"])
                dividends_by_date[div_date] = {
                    "date": div_date,
                    "amount": round(adj_amount, 6),
                    "currency": currency,
                }
    except Exception:
        fetched_ok = False

    splits = sorted(events_by_date.values(), key=lambda e: e["date"])
    dividends = sorted(dividends_by_date.values(), key=lambda e: e["date"])
    return fetched_ok, splits, dividends


def get_splits(symbols: list[str]) -> dict[str, list[dict[str, Any]]]:
    """Fetch stock split events concurrently (also warms the dividend cache in the same request)."""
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

    if missing:
        workers = min(10, len(missing))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {pool.submit(_fetch_single_corporate_actions, sym): sym for sym in missing}
            for fut, sym in futures.items():
                try:
                    fetched_ok, splits, dividends = fut.result()
                except Exception:
                    fetched_ok, splits, dividends = False, [], []
                results[sym] = splits
                with _CACHE_LOCK:
                    now_ts = time.time()
                    s_ts = now_ts if fetched_ok else (now_ts - SPLITS_TTL_SEC + 60.0)
                    d_ts = now_ts if fetched_ok else (now_ts - DIVIDENDS_TTL_SEC + 60.0)
                    _SPLITS_CACHE[sym] = (s_ts, splits)
                    _DIVIDENDS_CACHE[sym] = (d_ts, dividends)

    return results


def get_dividends(symbols: list[str]) -> dict[str, list[dict[str, Any]]]:
    """Fetch historical gross dividend events per share concurrently (usually a 0ms cache hit after get_splits)."""
    clean_symbols = sorted({s.upper().strip() for s in symbols if s and s != "CASH"})
    if not clean_symbols:
        return {}

    now = time.time()
    results: dict[str, list[dict[str, Any]]] = {}
    missing: list[str] = []

    with _CACHE_LOCK:
        for sym in clean_symbols:
            cached = _DIVIDENDS_CACHE.get(sym)
            if cached and now - cached[0] < DIVIDENDS_TTL_SEC:
                results[sym] = cached[1]
            else:
                missing.append(sym)

    if missing:
        workers = min(10, len(missing))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {pool.submit(_fetch_single_corporate_actions, sym): sym for sym in missing}
            for fut, sym in futures.items():
                try:
                    fetched_ok, splits, dividends = fut.result()
                except Exception:
                    fetched_ok, splits, dividends = False, [], []
                results[sym] = dividends
                with _CACHE_LOCK:
                    now_ts = time.time()
                    s_ts = now_ts if fetched_ok else (now_ts - SPLITS_TTL_SEC + 60.0)
                    d_ts = now_ts if fetched_ok else (now_ts - DIVIDENDS_TTL_SEC + 60.0)
                    _SPLITS_CACHE[sym] = (s_ts, splits)
                    _DIVIDENDS_CACHE[sym] = (d_ts, dividends)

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


def get_histories(
    symbols: list[str],
    timeframe: str = "1Y",
    start_date: str | None = None,
    include_pre_post: bool = False,
) -> dict[str, list[dict[str, Any]]]:
    """
    Fetch aligned historical close price series concurrently via Yahoo v8 API.

    Daily timeframes (1M, 3M, 6M, YTD, 1Y, 5Y, ALL) share a single unified daily cache per symbol
    covering at least 5 years (or back to start_date), so switching timeframes is instantaneous (<5ms)
    and ALL never gets downgraded to monthly bars.
    """
    clean_symbols = sorted({s.upper().strip() for s in symbols if s and s != "CASH"})
    if not clean_symbols:
        return {}

    tf = timeframe.upper()
    is_intraday = tf in {"1D", "1W", "1S"}
    now = time.time()
    histories: dict[str, list[dict[str, Any]]] = {}

    if is_intraday:
        ttl = _history_ttl(tf)
        cache_tf = "1D_EXT" if (tf == "1D" and include_pre_post) else tf
        missing: list[str] = []
        with _CACHE_LOCK:
            for sym in clean_symbols:
                cached = _HISTORY_CACHE.get((sym, cache_tf))
                if cached and now - cached[0] < ttl:
                    histories[sym] = cached[1]
                else:
                    missing.append(sym)

        if missing:
            period, interval = _timeframe_params(tf)
            min_points = 2 if tf == "1D" else 5

            def _fetch_intraday(sym: str) -> tuple[str, list[dict[str, Any]]]:
                pts = _fetch_yahoo_v8_chart(
                    sym,
                    period,
                    interval,
                    True,
                    tf,
                    include_pre_post=(tf == "1D" and include_pre_post),
                )
                if len(pts) < min_points:
                    proxy_pts = _fetch_scaled_proxy_history(sym, period, interval, True, tf, pts)
                    if len(proxy_pts) > len(pts):
                        pts = proxy_pts
                return sym, pts

            with ThreadPoolExecutor(max_workers=min(10, len(missing))) as pool:
                for sym, pts in pool.map(_fetch_intraday, missing):
                    histories[sym] = pts
                    with _CACHE_LOCK:
                        cache_ts = time.time() if len(pts) >= min_points else (time.time() - ttl + 60.0)
                        _HISTORY_CACHE[(sym, cache_tf)] = (cache_ts, pts)
        return histories

    # Daily timeframes: unified per-symbol daily cache with period1/period2 exact 1d bars
    needed_start = _daily_needed_start(tf, start_date)
    needed_str = needed_start.isoformat()
    default_fetch_start = date.today() - timedelta(days=366 * 5 + 14)
    fetch_from = min(needed_start, default_fetch_start)

    missing_daily: list[str] = []
    with _CACHE_LOCK:
        for sym in clean_symbols:
            cached_d = _DAILY_HISTORY_CACHE.get(sym)
            if cached_d and (now - cached_d[0] < DAILY_HISTORY_TTL_SEC) and cached_d[1] <= needed_start:
                histories[sym] = [p for p in cached_d[2] if p["ts"] >= needed_str]
            else:
                missing_daily.append(sym)

    if missing_daily:
        def _fetch_daily(sym: str) -> tuple[str, list[dict[str, Any]]]:
            pts = _fetch_yahoo_v8_daily_range(sym, fetch_from)
            if len(pts) < 5:
                proxy = _find_history_proxy(sym)
                if proxy:
                    proxy_pts = _fetch_yahoo_v8_daily_range(proxy, fetch_from)
                    if len(proxy_pts) > len(pts):
                        anchor = pts[-1]["close"] if pts else _clean_float(get_quotes([sym]).get(sym, {}).get("price"))
                        proxy_last = proxy_pts[-1]["close"]
                        if anchor and anchor > 0 and proxy_last > 0:
                            scale = anchor / proxy_last
                            pts = [{"ts": p["ts"], "close": round(p["close"] * scale, 4)} for p in proxy_pts]
                        else:
                            pts = proxy_pts
            return sym, pts

        with ThreadPoolExecutor(max_workers=min(10, len(missing_daily))) as pool:
            for sym, full_pts in pool.map(_fetch_daily, missing_daily):
                with _CACHE_LOCK:
                    cache_ts = time.time() if len(full_pts) >= 5 else (time.time() - DAILY_HISTORY_TTL_SEC + 60.0)
                    _DAILY_HISTORY_CACHE[sym] = (cache_ts, fetch_from, full_pts)
                histories[sym] = [p for p in full_pts if p["ts"] >= needed_str]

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

    rate: float | None = None
    for fx_sym in (f"USD{cur}=X", f"{cur}=X"):
        try:
            resp = _HTTP_CLIENT.get(
                f"https://query1.finance.yahoo.com/v8/finance/chart/{fx_sym}",
                params={"range": "1d", "interval": "1d"},
                timeout=4.0,
            )
            if resp.status_code == 200:
                res = (resp.json().get("chart", {}).get("result") or [None])[0]
                price = _clean_float(((res or {}).get("meta") or {}).get("regularMarketPrice"))
                if price and price > 0:
                    rate = price
                    break
        except Exception:
            pass

    if rate is not None and rate > 0:
        with _CACHE_LOCK:
            _FX_CACHE[cur] = (now, rate)
        return rate
    return 1.0


def get_to_usd_rate(from_currency: str) -> float:
    """Return multiplier to convert 1 unit of from_currency into USD (handles GBp/GBX pence too)."""
    raw = (from_currency or "USD").strip()
    if not raw or raw.upper() == "USD":
        return 1.0

    # London Stock Exchange quotes often use British pence ("GBp" or "GBX") = GBP / 100
    is_pence = raw in {"GBp", "GBX", "GBx"}
    cur = "GBP" if is_pence else raw.upper()

    cache_key = f"TO_USD:{cur}"
    now = time.time()
    with _CACHE_LOCK:
        cached = _FX_CACHE.get(cache_key)
        if cached and now - cached[0] < FX_TTL_SEC:
            base_rate = cached[1]
            return base_rate / 100.0 if is_pence else base_rate

    rate: float | None = None
    # Try direct {CUR}USD=X first (e.g., EURUSD=X, GBPUSD=X)
    try:
        resp = _HTTP_CLIENT.get(
            f"https://query1.finance.yahoo.com/v8/finance/chart/{cur}USD=X",
            params={"range": "1d", "interval": "1d"},
            timeout=4.0,
        )
        if resp.status_code == 200:
            res = (resp.json().get("chart", {}).get("result") or [None])[0]
            price = _clean_float(((res or {}).get("meta") or {}).get("regularMarketPrice"))
            if price and price > 0:
                rate = price
    except Exception:
        rate = None

    # Fallback: invert USD{CUR}=X (e.g., USDCAD=X -> 1 / 1.40)
    if rate is None:
        inv = get_fx_rate(cur)
        if inv and inv > 0 and inv != 1.0:
            rate = 1.0 / inv
        else:
            rate = 1.0

    with _CACHE_LOCK:
        _FX_CACHE[cache_key] = (now, rate)
    return rate / 100.0 if is_pence else rate


def get_to_usd_rates(currencies: list[str]) -> dict[str, float]:
    """Concurrently resolve currency -> USD multipliers for a list of currency codes."""
    unique = sorted({(c or "USD").strip() for c in currencies if (c or "").strip()})
    rates: dict[str, float] = {"USD": 1.0}
    non_usd = [c for c in unique if c.upper() != "USD"]
    if not non_usd:
        return rates

    with ThreadPoolExecutor(max_workers=min(6, len(non_usd))) as pool:
        futures = {pool.submit(get_to_usd_rate, c): c for c in non_usd}
        for fut, c in futures.items():
            try:
                rates[c] = fut.result()
            except Exception:
                rates[c] = 1.0
    return rates


def _detect_trading_session(v8_meta: dict[str, Any]) -> str:
    """Determine live trading session (REGULAR, PRE, POST, CLOSED) from Yahoo v8 currentTradingPeriod."""
    ctp = v8_meta.get("currentTradingPeriod")
    if isinstance(ctp, dict):
        now_ep = time.time()
        reg = ctp.get("regular") or {}
        pre = ctp.get("pre") or {}
        post = ctp.get("post") or {}
        if reg.get("start") and reg.get("end") and float(reg["start"]) <= now_ep < float(reg["end"]):
            return "REGULAR"
        if pre.get("start") and pre.get("end") and float(pre["start"]) <= now_ep < float(pre["end"]):
            return "PRE"
        if post.get("start") and post.get("end") and float(post["start"]) <= now_ep < float(post["end"]):
            return "POST"
        if reg.get("start") and reg.get("end"):
            return "CLOSED"
    return "REGULAR"


MARKET_PULSE_SPECS: list[dict[str, Any]] = [
    {"symbol": "SPY", "label": "SPY", "subtitle": "S&P 500", "is_vix": False},
    {"symbol": "QQQ", "label": "QQQ", "subtitle": "Nasdaq-100", "is_vix": False},
    {"symbol": "^DJI", "label": "DOW", "subtitle": "Dow Jones", "is_vix": False},
    {"symbol": "^VIX", "label": "VIX", "subtitle": "Volatilidad", "is_vix": True},
    {"symbol": "MXN=X", "label": "USD/MXN", "subtitle": "Dólar / Peso", "is_vix": False},
    {"symbol": "BTC-USD", "label": "BTC", "subtitle": "Bitcoin 24/7", "is_vix": False},
]


def _classify_vix(level: float | None) -> str:
    if level is None or level <= 0:
        return ""
    if level < 15.0:
        return "Calma"
    if level < 20.0:
        return "Normal"
    if level < 28.0:
        return "Tensión"
    return "Miedo"


def get_market_pulse(finnhub_api_key: str = "") -> dict[str, Any]:
    """Fetch live quotes + compact 1D intraday sparklines for SPY, QQQ, DOW, VIX, and BTC."""
    symbols = [item["symbol"] for item in MARKET_PULSE_SPECS]
    quotes = get_quotes(symbols, finnhub_api_key=finnhub_api_key)
    histories_1d = get_histories(symbols, timeframe="1D")

    items: list[dict[str, Any]] = []
    spy_state = "CLOSED"
    for spec in MARKET_PULSE_SPECS:
        sym = spec["symbol"]
        q = quotes.get(sym, {})
        price = _clean_float(q.get("price"))
        prev = _clean_float(q.get("previous_close"))
        if sym == "SPY" and q.get("market_state"):
            spy_state = str(q["market_state"])

        change = (price - prev) if (price is not None and prev is not None and prev > 0) else 0.0
        change_pct = ((change / prev) * 100.0) if (prev is not None and prev > 0) else 0.0

        raw_pts = histories_1d.get(sym) or []
        closes = [float(p["close"]) for p in raw_pts if p.get("close") is not None]
        if len(closes) > 20:
            step = max(1, len(closes) // 20)
            spark = [round(closes[i], 4) for i in range(0, len(closes), step)]
            if spark[-1] != round(closes[-1], 4):
                spark.append(round(closes[-1], 4))
        else:
            spark = [round(c, 4) for c in closes]
        if price is not None and (not spark or abs(spark[-1] - price) > 1e-6):
            spark.append(round(price, 4))

        items.append(
            {
                "symbol": sym,
                "label": spec["label"],
                "subtitle": spec["subtitle"],
                "price": round(price, 2) if price is not None else None,
                "previous_close": round(prev, 2) if prev is not None else None,
                "change": round(change, 2),
                "change_pct": round(change_pct, 2),
                "is_vix": bool(spec["is_vix"]),
                "vix_regime": _classify_vix(price) if spec["is_vix"] else "",
                "sparkline": spark,
            }
        )

    session_labels = {
        "REGULAR": "Mercado abierto",
        "PRE": "Pre-mercado",
        "POST": "Post-mercado",
        "CLOSED": "Mercado cerrado",
    }
    return {
        "market_state": spy_state,
        "market_label": session_labels.get(spy_state, "Mercado"),
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "items": items,
    }


def search_tickers(query: str) -> list[dict[str, str]]:
    """Search Yahoo Finance symbols by ticker or company name."""
    q = query.strip()
    if not q:
        return []
    try:
        resp = _HTTP_CLIENT.get(
            "https://query1.finance.yahoo.com/v1/finance/search",
            params={"q": q, "quotesCount": 10, "newsCount": 0},
            timeout=5.0,
        )
        if resp.status_code == 200:
            quotes = resp.json().get("quotes") or []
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
            if results:
                return results
    except Exception:
        pass

    try:
        search = yf.Search(q, max_results=10)
        quotes = getattr(search, "quotes", []) or []
        results = []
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


def _coerce_date(val: Any) -> date | None:
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    if isinstance(val, str) and len(val) >= 10:
        try:
            return date.fromisoformat(val[:10])
        except ValueError:
            return None
    return None


def _coerce_finite_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _fetch_one_earnings(sym: str) -> dict[str, Any]:
    ticker = yf.Ticker(sym)
    try:
        cal = ticker.calendar
    except Exception:
        cal = {}
    if not isinstance(cal, dict):
        cal = {}

    raw_dates = cal.get("Earnings Date")
    if raw_dates is None:
        raw_list: list[Any] = []
    elif isinstance(raw_dates, (list, tuple)):
        raw_list = list(raw_dates)
    else:
        raw_list = [raw_dates]

    parsed_dates = [d for d in (_coerce_date(item) for item in raw_list) if d is not None]
    today = datetime.now(timezone.utc).date()
    ex_div = _coerce_date(cal.get("Ex-Dividend Date"))
    eps_est = _coerce_finite_float(cal.get("Earnings Average"))
    rev_est = _coerce_finite_float(cal.get("Revenue Average"))

    # Fallback to ticker.info timestamps if calendar endpoint is blocked or empty
    if not parsed_dates:
        try:
            info = ticker.info or {}
            for key in ("earningsTimestampStart", "earningsTimestamp"):
                ts_val = info.get(key)
                if isinstance(ts_val, (int, float)) and ts_val > 0:
                    dt = datetime.fromtimestamp(float(ts_val), tz=timezone.utc).date()
                    if (dt - today).days >= -7:
                        parsed_dates.append(dt)
                        break
            if ex_div is None:
                ex_ts = info.get("exDividendDate")
                if isinstance(ex_ts, (int, float)) and ex_ts > 0:
                    ex_div = datetime.fromtimestamp(float(ex_ts), tz=timezone.utc).date()
        except Exception:
            pass

    earnings_date = parsed_dates[0].isoformat() if parsed_dates else None
    earnings_date_end = (
        parsed_dates[1].isoformat()
        if len(parsed_dates) > 1 and parsed_dates[1] != parsed_dates[0]
        else None
    )
    days_until = (parsed_dates[0] - today).days if parsed_dates else None

    return {
        "symbol": sym,
        "earnings_date": earnings_date,
        "earnings_date_end": earnings_date_end,
        "days_until": days_until,
        "eps_estimate": eps_est,
        "revenue_estimate": rev_est,
        "ex_dividend_date": ex_div.isoformat() if ex_div else None,
    }


def get_earnings_calendar(symbols: list[str]) -> dict[str, dict[str, Any]]:
    """Fetch upcoming quarterly earnings dates and consensus estimates for symbols."""
    clean_syms = sorted({s.upper().strip() for s in symbols if s and s.strip() and s.upper().strip() != "CASH"})
    if not clean_syms:
        return {}

    now = time.time()
    out: dict[str, dict[str, Any]] = {}
    missing: list[str] = []
    with _CACHE_LOCK:
        for sym in clean_syms:
            cached = _EARNINGS_CACHE.get(sym)
            if cached and (now - cached[0]) < EARNINGS_TTL_SEC:
                out[sym] = cached[1]
            else:
                missing.append(sym)

    if missing:
        workers = min(8, len(missing))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            fetched = list(pool.map(_fetch_one_earnings, missing))
        ts_now = time.time()
        with _CACHE_LOCK:
            for item in fetched:
                sym = item["symbol"]
                has_data = bool(item.get("earnings_date") or item.get("ex_dividend_date"))
                ttl_offset = 0.0 if has_data else (EARNINGS_TTL_SEC - 120.0)
                _EARNINGS_CACHE[sym] = (ts_now - ttl_offset, item)
                out[sym] = item

    return out
