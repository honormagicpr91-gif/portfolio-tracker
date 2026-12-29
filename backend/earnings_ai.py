"""Institutional-grade quarterly & annual financial forensics and Gemini earnings analyzer."""

from __future__ import annotations

import json
import math
import os
import time
from typing import Any

import httpx
import yfinance as yf

import db
import market_data

_GEMINI_MODELS_CACHE: tuple[float, list[str]] | None = None


def _discover_gemini_models(api_key: str) -> list[str]:
    global _GEMINI_MODELS_CACHE
    now = time.time()
    if _GEMINI_MODELS_CACHE and (now - _GEMINI_MODELS_CACHE[0]) < 3600.0 * 6:
        return _GEMINI_MODELS_CACHE[1]

    discovered: list[str] = []
    for base in ("v1beta", "v1"):
        try:
            resp = httpx.get(
                f"https://generativelanguage.googleapis.com/{base}/models",
                headers={"x-goog-api-key": api_key},
                timeout=8.0,
            )
            if resp.status_code != 200:
                resp = httpx.get(
                    f"https://generativelanguage.googleapis.com/{base}/models",
                    params={"key": api_key},
                    timeout=8.0,
                )
            if resp.status_code == 200:
                for m in resp.json().get("models") or []:
                    methods = m.get("supportedGenerationMethods") or []
                    if "generateContent" not in methods:
                        continue
                    name = str(m.get("name") or "").replace("models/", "").strip()
                    if name and name not in discovered:
                        discovered.append(name)
                if discovered:
                    break
        except Exception:
            continue

    if discovered:
        def _rank(m_name: str) -> tuple[int, str]:
            low = m_name.lower()
            if "flash" in low and "lite" not in low and "8b" not in low and "image" not in low and "tts" not in low:
                return (0, low)
            if "flash" in low and "image" not in low and "tts" not in low:
                return (1, low)
            if "pro" in low:
                return (2, low)
            return (3, low)

        discovered.sort(key=_rank)
        top = discovered[:4]
        _GEMINI_MODELS_CACHE = (now, top)
        return top

    return ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"]


def _safe_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _pick_metric(df: Any, col: Any, candidates: tuple[str, ...]) -> float | None:
    if df is None or getattr(df, "empty", True) or col not in df.columns:
        return None
    for name in candidates:
        if name in df.index:
            val = _safe_float(df.at[name, col])
            if val is not None:
                return val
    return None


def _pct(num: float | None, den: float | None) -> float | None:
    if num is None or den is None or abs(den) < 1e-9:
        return None
    return round((num / den) * 100.0, 2)


def _growth_pct(curr: float | None, prev: float | None) -> float | None:
    if curr is None or prev is None or abs(prev) < 1e-9:
        return None
    return round(((curr - prev) / abs(prev)) * 100.0, 2)


def _fmt_compact(val: float | None) -> str:
    if val is None:
        return "N/D"
    sign = "-" if val < 0 else ""
    av = abs(val)
    if av >= 1e12:
        return f"{sign}${av / 1e12:.2f}T"
    if av >= 1e9:
        return f"{sign}${av / 1e9:.2f}B"
    if av >= 1e6:
        return f"{sign}${av / 1e6:.1f}M"
    return f"{sign}${av:,.0f}"


def _extract_json_object(text: str) -> dict[str, Any] | None:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`").strip()
        if cleaned.lower().startswith("json"):
            cleaned = cleaned[4:].strip()
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            try:
                parsed = json.loads(cleaned[start : end + 1])
                return parsed if isinstance(parsed, dict) else None
            except Exception:
                return None
        return None


def _extract_periods(inc: Any, cf: Any, bs: Any, limit: int) -> list[dict[str, Any]]:
    if inc is None or getattr(inc, "empty", True):
        return []
    cols = sorted(list(inc.columns), reverse=True)[:limit]
    rows: list[dict[str, Any]] = []
    for col in cols:
        p_date = col.strftime("%Y-%m-%d") if hasattr(col, "strftime") else str(col)[:10]

        rev = _pick_metric(inc, col, ("Total Revenue", "Operating Revenue"))
        gp = _pick_metric(inc, col, ("Gross Profit",))
        ebit = _pick_metric(
            inc,
            col,
            ("Operating Income", "Total Operating Income As Reported", "EBIT"),
        )
        ni = _pick_metric(
            inc,
            col,
            ("Net Income", "Net Income Common Stockholders", "Net Income Continuous Operations"),
        )
        eps = _pick_metric(inc, col, ("Diluted EPS", "Basic EPS"))
        shares = _pick_metric(inc, col, ("Diluted Average Shares", "Basic Average Shares"))
        if shares is None:
            shares = _pick_metric(bs, col, ("Ordinary Shares Number", "Share Issued"))

        ocf = _pick_metric(cf, col, ("Operating Cash Flow", "Cash Flow From Continuing Operating Activities"))
        capex_raw = _pick_metric(cf, col, ("Capital Expenditure", "Purchase Of PPE"))
        capex = abs(capex_raw) if capex_raw is not None else None
        fcf = _pick_metric(cf, col, ("Free Cash Flow",))
        if fcf is None and ocf is not None and capex is not None:
            fcf = ocf - capex
        sbc = _pick_metric(cf, col, ("Stock Based Compensation",))
        buybacks_raw = _pick_metric(cf, col, ("Repurchase Of Capital Stock", "Common Stock Payments"))
        buybacks = abs(buybacks_raw) if buybacks_raw is not None else None

        cash = _pick_metric(
            bs,
            col,
            ("Cash Cash Equivalents And Short Term Investments", "Cash And Cash Equivalents"),
        )
        debt = _pick_metric(bs, col, ("Total Debt", "Long Term Debt And Capital Lease Obligation"))
        net_debt = _pick_metric(bs, col, ("Net Debt",))
        if net_debt is None and debt is not None and cash is not None:
            net_debt = debt - cash
        inventory = _pick_metric(bs, col, ("Inventory",))
        receivables = _pick_metric(bs, col, ("Accounts Receivable", "Receivables"))

        rows.append(
            {
                "quarter_end": p_date,
                "revenue": rev,
                "gross_profit": gp,
                "operating_income": ebit,
                "net_income": ni,
                "eps": round(eps, 3) if eps is not None else None,
                "diluted_shares": shares,
                "operating_cash_flow": ocf,
                "capex": capex,
                "fcf": fcf,
                "sbc": sbc,
                "buybacks": buybacks,
                "cash": cash,
                "total_debt": debt,
                "net_debt": net_debt,
                "inventory": inventory,
                "receivables": receivables,
                "gross_margin_pct": _pct(gp, rev),
                "operating_margin_pct": _pct(ebit, rev),
                "net_margin_pct": _pct(ni, rev),
                "fcf_margin_pct": _pct(fcf, rev),
                "fcf_to_net_income_pct": _pct(fcf, ni) if (ni is not None and ni > 0) else None,
                "sbc_pct_rev": _pct(sbc, rev),
                "capex_pct_rev": _pct(capex, rev),
            }
        )
    return rows


def _extract_forensics(symbol: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Any], dict[str, Any]]:
    ticker = yf.Ticker(symbol)
    try:
        q_inc = ticker.quarterly_income_stmt
    except Exception:
        q_inc = None
    try:
        q_cf = ticker.quarterly_cashflow
    except Exception:
        q_cf = None
    try:
        q_bs = ticker.quarterly_balance_sheet
    except Exception:
        q_bs = None

    try:
        a_inc = ticker.income_stmt
    except Exception:
        a_inc = None
    try:
        a_cf = ticker.cashflow
    except Exception:
        a_cf = None
    try:
        a_bs = ticker.balance_sheet
    except Exception:
        a_bs = None

    quarters = _extract_periods(q_inc, q_cf, q_bs, limit=6)
    annuals = _extract_periods(a_inc, a_cf, a_bs, limit=4)

    valuation: dict[str, Any] = {}
    try:
        info = ticker.info or {}
        mcap = _safe_float(info.get("marketCap"))
        pe_trail = _safe_float(info.get("trailingPE"))
        pe_fwd = _safe_float(info.get("forwardPE"))
        ev_ebitda = _safe_float(info.get("enterpriseToEbitda"))
        roe = _safe_float(info.get("returnOnEquity"))
        roa = _safe_float(info.get("returnOnAssets"))
        curr_ratio = _safe_float(info.get("currentRatio"))
        ttm_fcf = sum(q["fcf"] for q in quarters[:4] if q.get("fcf") is not None) if len(quarters) >= 4 else None
        p_fcf = round(mcap / ttm_fcf, 2) if (mcap and ttm_fcf and ttm_fcf > 0) else None
        fcf_yield = round((ttm_fcf / mcap) * 100.0, 2) if (mcap and mcap > 0 and ttm_fcf is not None) else None
        valuation = {
            "market_cap": mcap,
            "pe_trailing": round(pe_trail, 2) if pe_trail is not None else None,
            "pe_forward": round(pe_fwd, 2) if pe_fwd is not None else None,
            "ev_to_ebitda": round(ev_ebitda, 2) if ev_ebitda is not None else None,
            "price_to_fcf": p_fcf,
            "fcf_yield_pct": fcf_yield,
            "roe_pct": round(roe * 100.0, 2) if roe is not None else None,
            "roa_pct": round(roa * 100.0, 2) if roa is not None else None,
            "current_ratio": round(curr_ratio, 2) if curr_ratio is not None else None,
        }
    except Exception:
        pass

    if not quarters:
        return [], annuals, {}, valuation

    q0 = quarters[0]
    q_yoy = quarters[4] if len(quarters) >= 5 else (quarters[-1] if len(quarters) >= 2 else None)

    rev_yoy = _growth_pct(q0["revenue"], q_yoy["revenue"]) if q_yoy else None
    inv_yoy = _growth_pct(q0["inventory"], q_yoy["inventory"]) if q_yoy else None
    shares_yoy = _growth_pct(q0["diluted_shares"], q_yoy["diluted_shares"]) if q_yoy else None

    gm_delta = (
        round(q0["gross_margin_pct"] - q_yoy["gross_margin_pct"], 2)
        if (q_yoy and q0["gross_margin_pct"] is not None and q_yoy["gross_margin_pct"] is not None)
        else None
    )
    om_delta = (
        round(q0["operating_margin_pct"] - q_yoy["operating_margin_pct"], 2)
        if (q_yoy and q0["operating_margin_pct"] is not None and q_yoy["operating_margin_pct"] is not None)
        else None
    )
    inv_vs_rev_gap = (
        round(inv_yoy - rev_yoy, 2) if (inv_yoy is not None and rev_yoy is not None) else None
    )

    signals = {
        "latest_quarter": q0["quarter_end"],
        "quarters_count": len(quarters),
        "rev_yoy_pct": rev_yoy,
        "gross_margin_pct": q0["gross_margin_pct"],
        "gross_margin_delta_pp": gm_delta,
        "operating_margin_pct": q0["operating_margin_pct"],
        "operating_margin_delta_pp": om_delta,
        "fcf_margin_pct": q0["fcf_margin_pct"],
        "fcf_to_net_income_pct": q0["fcf_to_net_income_pct"],
        "share_count_delta_pct": shares_yoy,
        "sbc_pct_rev": q0["sbc_pct_rev"],
        "capex_pct_rev": q0["capex_pct_rev"],
        "net_debt": q0["net_debt"],
        "inventory_vs_rev_gap_pp": inv_vs_rev_gap,
    }
    return quarters, annuals, signals, valuation


def _industry_kpi_guide(sector: str, industry: str) -> str:
    txt = f"{sector} {industry}".lower()
    if any(k in txt for k in ("semiconductor", "chip", "hardware")):
        return "Inventarios vs ventas, margen bruto en ciclo, CapEx/capacidad, demanda IA/data center vs consumo."
    if any(k in txt for k in ("software", "cloud", "internet", "technology")):
        return "Rule of 40 (crecimiento + margen FCF), SBC como % de ingresos, CapEx en infraestructura IA, retención/RPO."
    if any(k in txt for k in ("retail", "consumer", "beverage", "apparel", "luxury", "auto")):
        return "Poder de fijación de precios vs descuentos (margen bruto), rotación de inventarios, tráfico/volumen vs precio."
    if any(k in txt for k in ("coal", "mining", "material", "energy", "oil", "chemical", "industrial")):
        return "Costos unitarios de producción, margen operativo en el ciclo de precios, disciplina de CapEx, deuda neta y FCF."
    if any(k in txt for k in ("bank", "financial", "credit", "insurance")):
        return "Margen de interés neto (NIM), morosidad y provisiones crediticias, eficiencia operativa y retorno sobre capital."
    if any(k in txt for k in ("health", "drug", "biotech", "medical", "diagnostic")):
        return "Crecimiento orgánico vs volumen, gasto en I+D, márgenes brutos, pipeline y conversión de caja."
    return "Calidad operativa del EBIT, conversión de utilidad a Free Cash Flow, tendencia de márgenes y disciplina de capital."


def _run_gemini_analysis(
    symbol: str,
    name: str,
    sector: str,
    industry: str,
    mode: str,
    quarters: list[dict[str, Any]],
    annuals: list[dict[str, Any]],
    signals: dict[str, Any],
    valuation: dict[str, Any],
    earnings_info: dict[str, Any],
) -> tuple[dict[str, Any] | None, str]:
    api_key = os.environ.get("GEMINI_API_KEY", "").strip().strip('"').strip("'")
    if not api_key:
        return None, "missing_key"

    kpi_guide = _industry_kpi_guide(sector, industry)
    compact_quarters = [
        {
            "q": q["quarter_end"],
            "rev": _fmt_compact(q["revenue"]),
            "gm_pct": q["gross_margin_pct"],
            "om_pct": q["operating_margin_pct"],
            "ni": _fmt_compact(q["net_income"]),
            "eps": q["eps"],
            "fcf": _fmt_compact(q["fcf"]),
            "fcf_ni_pct": q["fcf_to_net_income_pct"],
            "capex": _fmt_compact(q["capex"]),
            "sbc_pct_rev": q["sbc_pct_rev"],
            "shares_m": round(q["diluted_shares"] / 1e6, 2) if q["diluted_shares"] else None,
            "inv": _fmt_compact(q["inventory"]),
        }
        for q in quarters
    ]
    compact_annuals = [
        {
            "yr": a["quarter_end"][:4],
            "rev": _fmt_compact(a["revenue"]),
            "gm_pct": a["gross_margin_pct"],
            "om_pct": a["operating_margin_pct"],
            "fcf": _fmt_compact(a["fcf"]),
            "eps": a["eps"],
        }
        for a in annuals
    ]

    mode_instruction = (
        "MODO PRE-REPORTE: Redacta un informe profundo de preparación para el próximo reporte trimestral. Explica los KPIs críticos de su industria, la tendencia estructural (anual y trimestral), posibles trampas contables y qué escenarios moverán la acción."
        if mode == "pre"
        else "MODO POST-REPORTE: Redacta un informe profundo de análisis del último trimestre reportado (integrando contexto reciente del reporte y guidance si lo encuentras). Audita la calidad real del crecimiento (EPS operativo vs recompras/partidas, márgenes vs descuentos, conversión a FCF, inventarios/CapEx) y valoración actual."
    )

    prompt = (
        f"Eres un analista senior de Equity Research (Buy-Side institucional) redactando un memorando PROFUNDO, DETALLADO y EDUCATIVO en español.\n"
        f"IMPORTANTE: NO hagas resúmenes cortos de 1 línea. Desarrolla cada sección con análisis real, cifras concretas de los estados financieros y explicaciones claras de por qué el mercado reacciona más allá del EPS.\n\n"
        f"ACTIVO: {symbol} ({name}) | Sector: {sector} | Industria: {industry or 'N/D'}\n"
        f"KPIs de la industria: {kpi_guide}\n"
        f"Calendario: Reporte={earnings_info.get('earnings_date')}, Est. EPS={earnings_info.get('eps_estimate')}, Est. Ingresos={_fmt_compact(earnings_info.get('revenue_estimate'))}\n"
        f"Valoración y Rentabilidad: {json.dumps(valuation, ensure_ascii=False)}\n"
        f"Señales Forenses: {json.dumps(signals, ensure_ascii=False)}\n"
        f"Histórico Anual: {json.dumps(compact_annuals, ensure_ascii=False)}\n"
        f"Últimos 6 Trimestres (más reciente primero): {json.dumps(compact_quarters, ensure_ascii=False)}\n\n"
        f"{mode_instruction}\n\n"
        f"Devuelve EXCLUSIVAMENTE un JSON válido (sin texto fuera del JSON) con esta estructura exacta:\n"
        f'{{\n'
        f'  "headline": "Veredicto ejecutivo contundente sobre la calidad del negocio y el punto clave del mercado",\n'
        f'  "quality_score": "Alta" | "Media" | "Precaución",\n'
        f'  "quality_reason": "Párrafo de 3-4 oraciones explicando la calidad de las ganancias con cifras reales",\n'
        f'  "deep_memo": {{\n'
        f'    "business_cycle": "3-5 oraciones sobre el momento del ciclo, demanda real, tendencia anual vs trimestral y posición competitiva",\n'
        f'    "earnings_audit": "3-5 oraciones de auditoría forense: FCF vs utilidad neta, impacto de recompras en EPS, peso de SBC, inventarios y partidas no operativas",\n'
        f'    "valuation_view": "3-4 oraciones cruzando los múltiplos actuales (P/E, Forward P/E, EV/EBITDA, FCF Yield, ROE) contra el crecimiento real y riesgos"\n'
        f'  }},\n'
        f'  "scenarios": {{\n'
        f'    "bull": "Escenario alcista (2-3 oraciones con cifras/condiciones concretas que harían subir la acción)",\n'
        f'    "base": "Escenario base (2-3 oraciones con lo más probable según la tendencia actual)",\n'
        f'    "bear": "Escenario bajista (2-3 oraciones con el riesgo o decepción que haría caer la acción)"\n'
        f'  }},\n'
        f'  "watch_items": [\n'
        f'    {{\n'
        f'      "metric": "Nombre del KPI o señal",\n'
        f'      "why_it_matters": "Explicación detallada de por qué el mercado vigila esto y no solo el EPS (2-3 oraciones)",\n'
        f'      "current_signal": "Lectura concreta de los últimos trimestres con cifras",\n'
        f'      "bull_vs_bear": "Qué dato haría subir vs caer la acción"\n'
        f'    }}\n'
        f'  ],\n'
        f'  "red_flags": ["Señal de alerta o posible maquillaje contable/operativo explicada con detalle (máx 4)"],\n'
        f'  "bull_drivers": ["Fortaleza operativa real respaldada por cifras (máx 4)"],\n'
        f'  "guidance_focus": "2-3 oraciones sobre qué debe confirmar la gerencia en su guía (guidance) y llamada con analistas"\n'
        f'}}'
    )

    live_models = _discover_gemini_models(api_key)
    attempts: list[tuple[str, bool]] = []
    if mode == "post" and live_models:
        attempts.append((live_models[0], True))
    for m_name in live_models:
        attempts.append((m_name, False))

    last_err = "api_error"
    for model, use_search in attempts:
        try:
            gen_cfg: dict[str, Any] = {"temperature": 0.25}
            if not use_search:
                gen_cfg["responseMimeType"] = "application/json"
            if "2.5" in model or "gemini-3" in model:
                gen_cfg["thinkingConfig"] = {"thinkingBudget": 0}

            body: dict[str, Any] = {
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": gen_cfg,
            }
            if use_search:
                body["tools"] = [{"google_search": {}}]

            resp = httpx.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
                json=body,
                timeout=30.0,
            )
            if resp.status_code != 200:
                last_err = f"http_{resp.status_code}"
                print(f"[earnings_ai] {model} search={use_search} HTTP {resp.status_code}: {resp.text[:250]}")
                continue

            candidates = resp.json().get("candidates") or []
            if not candidates:
                continue
            parts = candidates[0].get("content", {}).get("parts", [])
            text = "\n".join(
                str(p.get("text", ""))
                for p in parts
                if isinstance(p, dict) and p.get("text") and not p.get("thought")
            )
            parsed = _extract_json_object(text)
            if not parsed or not parsed.get("headline"):
                last_err = "parse_error"
                continue

            score = str(parsed.get("quality_score") or "Media").strip()
            if score not in {"Alta", "Media", "Precaución"}:
                score = "Media"

            watch_items = []
            for item in (parsed.get("watch_items") or [])[:5]:
                if isinstance(item, dict) and item.get("metric"):
                    watch_items.append(
                        {
                            "metric": str(item.get("metric", "")).strip(),
                            "why_it_matters": str(item.get("why_it_matters", "")).strip(),
                            "current_signal": str(item.get("current_signal", "")).strip(),
                            "bull_vs_bear": str(item.get("bull_vs_bear", "")).strip(),
                        }
                    )

            raw_memo = parsed.get("deep_memo") or {}
            raw_scen = parsed.get("scenarios") or {}
            return {
                "headline": str(parsed.get("headline") or "").strip(),
                "quality_score": score,
                "quality_reason": str(parsed.get("quality_reason") or "").strip(),
                "deep_memo": {
                    "business_cycle": str(raw_memo.get("business_cycle") or "").strip(),
                    "earnings_audit": str(raw_memo.get("earnings_audit") or "").strip(),
                    "valuation_view": str(raw_memo.get("valuation_view") or "").strip(),
                },
                "scenarios": {
                    "bull": str(raw_scen.get("bull") or "").strip(),
                    "base": str(raw_scen.get("base") or "").strip(),
                    "bear": str(raw_scen.get("bear") or "").strip(),
                },
                "watch_items": watch_items,
                "red_flags": [str(x).strip() for x in (parsed.get("red_flags") or []) if str(x).strip()][:4],
                "bull_drivers": [str(x).strip() for x in (parsed.get("bull_drivers") or []) if str(x).strip()][:4],
                "guidance_focus": str(parsed.get("guidance_focus") or "").strip(),
                "grounded_search": use_search,
                "model": model,
            }, "ok"
        except Exception as exc:
            last_err = "exception"
            print(f"[earnings_ai] {model} exception: {exc}")
            continue

    return None, last_err


def get_earnings_analysis(
    symbol: str,
    quote_meta: dict[str, Any],
    mode: str = "auto",
    refresh: bool = False,
) -> dict[str, Any]:
    clean_sym = symbol.upper().strip()
    qtype = str(quote_meta.get("quote_type") or "EQUITY").upper()
    name = str(quote_meta.get("name") or clean_sym)
    sector = str(quote_meta.get("sector") or "")
    industry = str(quote_meta.get("industry") or "")

    earnings_info = market_data.get_earnings_calendar([clean_sym]).get(clean_sym, {})
    days_until = earnings_info.get("days_until")

    if mode in {"pre", "post"}:
        effective_mode = mode
    else:
        effective_mode = "pre" if (days_until is not None and 0 <= days_until <= 35) else "post"

    if qtype == "ETF":
        return {
            "symbol": clean_sym,
            "name": name,
            "sector": sector,
            "industry": industry,
            "quote_type": qtype,
            "mode": effective_mode,
            "earnings": earnings_info,
            "quarters": [],
            "annuals": [],
            "signals": {},
            "valuation": {},
            "ai_analysis": None,
            "ai_status": "etf_not_applicable",
        }

    quarters, annuals, signals, valuation = _extract_forensics(clean_sym)
    latest_q = signals.get("latest_quarter") or "none"
    cache_key = f"v2:{clean_sym}:{latest_q}:{effective_mode}"

    ai_analysis: dict[str, Any] | None = None
    ai_status = "ok"

    if not quarters:
        return {
            "symbol": clean_sym,
            "name": name,
            "sector": sector,
            "industry": industry,
            "quote_type": qtype,
            "mode": effective_mode,
            "earnings": earnings_info,
            "quarters": [],
            "annuals": annuals,
            "signals": {},
            "valuation": valuation,
            "ai_analysis": None,
            "ai_status": "no_financials",
        }

    if not refresh:
        cached = db.get_cached_earnings_analysis(cache_key)
        if cached:
            ai_analysis = cached
            ai_status = "cached"

    if ai_analysis is None:
        ai_analysis, ai_status = _run_gemini_analysis(
            symbol=clean_sym,
            name=name,
            sector=sector,
            industry=industry,
            mode=effective_mode,
            quarters=quarters,
            annuals=annuals,
            signals=signals,
            valuation=valuation,
            earnings_info=earnings_info,
        )
        if ai_analysis is not None:
            db.save_cached_earnings_analysis(cache_key, ai_analysis)

    return {
        "symbol": clean_sym,
        "name": name,
        "sector": sector,
        "industry": industry,
        "quote_type": qtype,
        "mode": effective_mode,
        "earnings": earnings_info,
        "quarters": quarters,
        "annuals": annuals,
        "signals": signals,
        "valuation": valuation,
        "ai_analysis": ai_analysis,
        "ai_status": ai_status,
    }
