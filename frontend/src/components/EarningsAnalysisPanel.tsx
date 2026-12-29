import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Compass,
  FileText,
  RefreshCw,
  Scale,
  ShieldAlert,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import { api } from '../api'
import type { EarningsAnalysisResponse } from '../types'

interface Props {
  symbol: string
}

function fmtCompactMoney(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/D'
  const sign = val < 0 ? '-' : ''
  const av = Math.abs(val)
  if (av >= 1e12) return `${sign}$${(av / 1e12).toFixed(2)}T`
  if (av >= 1e9) return `${sign}$${(av / 1e9).toFixed(2)}B`
  if (av >= 1e6) return `${sign}$${(av / 1e6).toFixed(1)}M`
  return `${sign}$${av.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
}

function fmtPctVal(val: number | null | undefined, signed = false): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/D'
  const prefix = signed && val > 0 ? '+' : ''
  return `${prefix}${val.toFixed(1)}%`
}

function fmtRatio(val: number | null | undefined, suffix = 'x'): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/D'
  return `${val.toFixed(1)}${suffix}`
}

function shortPeriodLabel(iso: string, isAnnual: boolean): string {
  if (isAnnual) return iso.slice(0, 4)
  const [y, m] = iso.split('-')
  const q = Math.ceil(Number(m) / 3)
  return `T${q} '${y.slice(2)}`
}

export const EarningsAnalysisPanel: React.FC<Props> = ({ symbol }) => {
  const [data, setData] = useState<EarningsAnalysisResponse | null>(null)
  const [mode, setMode] = useState<'auto' | 'pre' | 'post'>('auto')
  const [periodView, setPeriodView] = useState<'quarters' | 'annuals'>('quarters')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadAnalysis = useCallback(
    async (reqMode: 'auto' | 'pre' | 'post', forceRefresh = false) => {
      if (forceRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setError(null)
      try {
        const res = await api.getAssetEarningsAnalysis(symbol, reqMode, forceRefresh)
        setData(res)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo cargar el análisis')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [symbol],
  )

  useEffect(() => {
    setMode('auto')
    setData(null)
    void loadAnalysis('auto', false)
  }, [symbol, loadAnalysis])

  const handleModeChange = (nextMode: 'pre' | 'post') => {
    setMode(nextMode)
    void loadAnalysis(nextMode, false)
  }

  const chartSeries = useMemo(() => {
    if (!data) return []
    const src =
      periodView === 'annuals' && data.annuals && data.annuals.length > 0
        ? data.annuals
        : data.quarters
    return [...src].reverse().map((q) => ({
      label: shortPeriodLabel(q.quarter_end, periodView === 'annuals'),
      rawDate: q.quarter_end,
      revenueB: q.revenue !== null ? Number((q.revenue / 1e9).toFixed(2)) : null,
      ebitB: q.operating_income !== null ? Number((q.operating_income / 1e9).toFixed(2)) : null,
      fcfB: q.fcf !== null ? Number((q.fcf / 1e9).toFixed(2)) : null,
      gm: q.gross_margin_pct,
      om: q.operating_margin_pct,
      fcfm: q.fcf_margin_pct,
      sharesM: q.diluted_shares !== null ? Number((q.diluted_shares / 1e6).toFixed(1)) : null,
    }))
  }, [data, periodView])

  if (loading && !data) {
    return (
      <div className="mt-5 rounded-md border border-[#26292e] bg-[#121417] p-8 text-center">
        <div className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <Sparkles className="h-4 w-4 animate-pulse text-[#00C805]" />
          <span>Generando análisis profundo de {symbol}...</span>
        </div>
        <p className="mt-1.5 text-xs text-[#8c939a]">
          Extrayendo trimestres, histórico anual, valoración, márgenes, flujo de caja y auditoría IA
        </p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="mt-5 rounded-md border border-[#FF5000]/30 bg-[#121417] p-6 text-center text-xs text-[#FF5000]">
        <div>{error}</div>
        <button
          type="button"
          onClick={() => void loadAnalysis(mode, false)}
          className="mt-3 rounded-full border border-[#26292e] bg-[#1a1d21] px-3 py-1.5 font-semibold text-white hover:border-[#4b525a]"
        >
          Reintentar
        </button>
      </div>
    )
  }

  if (!data) return null

  if (data.ai_status === 'etf_not_applicable') {
    return (
      <div className="mt-5 rounded-md border border-[#26292e] bg-[#121417] p-6 text-center text-sm text-[#8c939a]">
        {symbol} es un ETF; los análisis forenses de reportes trimestrales aplican a acciones individuales.
      </div>
    )
  }

  if (data.ai_status === 'no_financials' || data.quarters.length === 0) {
    return (
      <div className="mt-5 rounded-md border border-[#26292e] bg-[#121417] p-6 text-center text-sm text-[#8c939a]">
        No se encontraron estados financieros trimestrales recientes para {symbol}.
      </div>
    )
  }

  const effectiveMode = data.mode
  const ai = data.ai_analysis
  const sig = data.signals
  const val = data.valuation || {}
  const activeRows =
    periodView === 'annuals' && data.annuals && data.annuals.length > 0
      ? data.annuals
      : data.quarters

  const scoreColor =
    ai?.quality_score === 'Alta'
      ? 'bg-[#00C805]/15 text-[#00C805] border-[#00C805]/40'
      : ai?.quality_score === 'Precaución'
        ? 'bg-[#FF5000]/15 text-[#FF5000] border-[#FF5000]/40'
        : 'bg-[#f59e0b]/15 text-[#fbbf24] border-[#f59e0b]/40'

  return (
    <div className="mt-5 space-y-6">
      {/* Top Controls: Pre vs Post + Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full border border-[#26292e] bg-[#121417] p-0.5 text-xs font-semibold">
          <button
            type="button"
            onClick={() => handleModeChange('pre')}
            disabled={loading || refreshing}
            className={`rounded-full px-3 py-1 transition ${
              effectiveMode === 'pre' ? 'bg-[#26292e] text-white' : 'text-[#8c939a] hover:text-white'
            }`}
          >
            Pre-Reporte (Qué vigilar)
          </button>
          <button
            type="button"
            onClick={() => handleModeChange('post')}
            disabled={loading || refreshing}
            className={`rounded-full px-3 py-1 transition ${
              effectiveMode === 'post' ? 'bg-[#26292e] text-white' : 'text-[#8c939a] hover:text-white'
            }`}
          >
            Post-Reporte (Último trimestre)
          </button>
        </div>

        <button
          type="button"
          onClick={() => void loadAnalysis(effectiveMode, true)}
          disabled={refreshing || loading}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#26292e] bg-[#121417] px-3 py-1 text-xs font-semibold text-[#d4d8dd] transition hover:border-[#4b525a] hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? 'Actualizando...' : 'Re-analizar con IA'}</span>
        </button>
      </div>

      {/* Row 1: Forensic Quality Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-md border border-[#26292e] bg-[#121417] p-3">
          <div className="text-[11px] text-[#8c939a]">Ingresos YoY</div>
          <div
            className="mt-0.5 text-sm font-bold tabular-nums"
            style={{
              color:
                sig.rev_yoy_pct === null || sig.rev_yoy_pct === undefined
                  ? '#ffffff'
                  : sig.rev_yoy_pct >= 0
                    ? '#00C805'
                    : '#FF5000',
            }}
          >
            {fmtPctVal(sig.rev_yoy_pct, true)}
          </div>
        </div>

        <div className="rounded-md border border-[#26292e] bg-[#121417] p-3">
          <div className="text-[11px] text-[#8c939a]">Margen Bruto</div>
          <div className="mt-0.5 flex items-baseline gap-1.5 text-sm font-bold text-white tabular-nums">
            <span>{fmtPctVal(sig.gross_margin_pct)}</span>
            {sig.gross_margin_delta_pp !== null && sig.gross_margin_delta_pp !== undefined && (
              <span
                className="text-[10px]"
                style={{ color: sig.gross_margin_delta_pp >= 0 ? '#00C805' : '#FF5000' }}
              >
                ({sig.gross_margin_delta_pp >= 0 ? '+' : ''}
                {sig.gross_margin_delta_pp.toFixed(1)}pp)
              </span>
            )}
          </div>
        </div>

        <div className="rounded-md border border-[#26292e] bg-[#121417] p-3">
          <div className="text-[11px] text-[#8c939a]">FCF / Utilidad</div>
          <div
            className="mt-0.5 text-sm font-bold tabular-nums"
            style={{
              color:
                sig.fcf_to_net_income_pct === null || sig.fcf_to_net_income_pct === undefined
                  ? '#ffffff'
                  : sig.fcf_to_net_income_pct >= 85
                    ? '#00C805'
                    : '#fbbf24',
            }}
          >
            {fmtPctVal(sig.fcf_to_net_income_pct)}
          </div>
        </div>

        <div className="rounded-md border border-[#26292e] bg-[#121417] p-3">
          <div className="text-[11px] text-[#8c939a]">Acciones YoY</div>
          <div
            className="mt-0.5 text-sm font-bold tabular-nums"
            style={{
              color:
                sig.share_count_delta_pct === null || sig.share_count_delta_pct === undefined
                  ? '#ffffff'
                  : sig.share_count_delta_pct <= 0
                    ? '#00C805'
                    : '#FF5000',
            }}
          >
            {fmtPctVal(sig.share_count_delta_pct, true)}
          </div>
        </div>

        <div className="rounded-md border border-[#26292e] bg-[#121417] p-3">
          <div className="text-[11px] text-[#8c939a]">SBC / Ingresos</div>
          <div className="mt-0.5 text-sm font-bold text-white tabular-nums">
            {fmtPctVal(sig.sbc_pct_rev)}
          </div>
        </div>

        <div className="rounded-md border border-[#26292e] bg-[#121417] p-3">
          <div className="text-[11px] text-[#8c939a]">Deuda Neta</div>
          <div className="mt-0.5 text-sm font-bold text-white tabular-nums">
            {fmtCompactMoney(sig.net_debt)}
          </div>
        </div>
      </div>

      {/* Row 2: Valuation & Profitability Multiples */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-md border border-[#1e2125] bg-[#0b0d0f] p-2.5">
          <div className="text-[10px] text-[#8c939a]">P/E Actual</div>
          <div className="mt-0.5 text-xs font-bold text-white tabular-nums">{fmtRatio(val.pe_trailing)}</div>
        </div>
        <div className="rounded-md border border-[#1e2125] bg-[#0b0d0f] p-2.5">
          <div className="text-[10px] text-[#8c939a]">Forward P/E</div>
          <div className="mt-0.5 text-xs font-bold text-white tabular-nums">{fmtRatio(val.pe_forward)}</div>
        </div>
        <div className="rounded-md border border-[#1e2125] bg-[#0b0d0f] p-2.5">
          <div className="text-[10px] text-[#8c939a]">EV / EBITDA</div>
          <div className="mt-0.5 text-xs font-bold text-white tabular-nums">{fmtRatio(val.ev_to_ebitda)}</div>
        </div>
        <div className="rounded-md border border-[#1e2125] bg-[#0b0d0f] p-2.5">
          <div className="text-[10px] text-[#8c939a]">Precio / FCF</div>
          <div className="mt-0.5 text-xs font-bold text-white tabular-nums">{fmtRatio(val.price_to_fcf)}</div>
        </div>
        <div className="rounded-md border border-[#1e2125] bg-[#0b0d0f] p-2.5">
          <div className="text-[10px] text-[#8c939a]">FCF Yield</div>
          <div className="mt-0.5 text-xs font-bold text-[#00C805] tabular-nums">{fmtPctVal(val.fcf_yield_pct)}</div>
        </div>
        <div className="rounded-md border border-[#1e2125] bg-[#0b0d0f] p-2.5">
          <div className="text-[10px] text-[#8c939a]">ROE</div>
          <div className="mt-0.5 text-xs font-bold text-white tabular-nums">{fmtPctVal(val.roe_pct)}</div>
        </div>
      </div>

      {/* 3 Interactive Financial Charts */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[14px] font-bold text-white">
            <BarChart3 className="h-4 w-4 text-[#00C805]" />
            <h3>Radiografía Visual ({periodView === 'quarters' ? 'Trimestral' : 'Anual'})</h3>
          </div>
          {data.annuals && data.annuals.length > 0 && (
            <div className="inline-flex rounded-full border border-[#26292e] bg-[#121417] p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setPeriodView('quarters')}
                className={`rounded-full px-2.5 py-0.5 transition ${
                  periodView === 'quarters' ? 'bg-[#26292e] text-white' : 'text-[#8c939a] hover:text-white'
                }`}
              >
                Trimestral
              </button>
              <button
                type="button"
                onClick={() => setPeriodView('annuals')}
                className={`rounded-full px-2.5 py-0.5 transition ${
                  periodView === 'annuals' ? 'bg-[#26292e] text-white' : 'text-[#8c939a] hover:text-white'
                }`}
              >
                Anual
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Chart 1: Revenue vs Operating Income vs FCF */}
          <div className="rounded-md border border-[#26292e] bg-[#121417] p-3.5">
            <div className="text-xs font-bold text-white">Ingresos, EBIT y Free Cash Flow ($B)</div>
            <div className="mt-0.5 flex flex-wrap gap-2.5 text-[10px] text-[#8c939a]">
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#3b82f6]" />Ingresos</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#fbbf24]" />EBIT</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#00C805]" />FCF</span>
            </div>
            <div className="mt-2 h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartSeries} margin={{ top: 6, right: 4, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke="#1e2125" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#8c939a', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#8c939a', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0b0d0f', borderColor: '#26292e', fontSize: 11 }}
                    formatter={(val: unknown, name: unknown) => [
                      `$${Number(val).toFixed(2)}B`,
                      name === 'revenueB' ? 'Ingresos' : name === 'ebitB' ? 'EBIT' : 'FCF',
                    ]}
                  />
                  <Bar dataKey="revenueB" fill="#3b82f6" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="ebitB" fill="#fbbf24" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="fcfB" fill="#00C805" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Chart 2: Margins Trend */}
          <div className="rounded-md border border-[#26292e] bg-[#121417] p-3.5">
            <div className="text-xs font-bold text-white">Evolución de Márgenes (%)</div>
            <div className="mt-0.5 flex flex-wrap gap-2.5 text-[10px] text-[#8c939a]">
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#00C805]" />Bruto</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#3b82f6]" />Operativo</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#a855f7]" />FCF</span>
            </div>
            <div className="mt-2 h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartSeries} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke="#1e2125" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#8c939a', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#8c939a', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0b0d0f', borderColor: '#26292e', fontSize: 11 }}
                    formatter={(val: unknown, name: unknown) => [
                      `${Number(val).toFixed(1)}%`,
                      name === 'gm' ? 'M. Bruto' : name === 'om' ? 'M. Operativo' : 'M. FCF',
                    ]}
                  />
                  <Line type="monotone" dataKey="gm" stroke="#00C805" strokeWidth={2} dot={{ r: 2.5 }} isAnimationActive={false} />
                  <Line type="monotone" dataKey="om" stroke="#3b82f6" strokeWidth={2} dot={{ r: 2.5 }} isAnimationActive={false} />
                  <Line type="monotone" dataKey="fcfm" stroke="#a855f7" strokeWidth={1.8} strokeDasharray="3 3" dot={{ r: 2 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Chart 3: Diluted Shares (Buybacks vs Dilution) */}
          <div className="rounded-md border border-[#26292e] bg-[#121417] p-3.5">
            <div className="text-xs font-bold text-white">Acciones Diluidas (Millones)</div>
            <div className="mt-0.5 text-[10px] text-[#8c939a]">
              Baja = recompras reales · Sube = dilución
            </div>
            <div className="mt-2 h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartSeries} margin={{ top: 6, right: 4, left: -10, bottom: 0 }}>
                  <CartesianGrid stroke="#1e2125" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#8c939a', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis domain={['auto', 'auto']} tick={{ fill: '#8c939a', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0b0d0f', borderColor: '#26292e', fontSize: 11 }}
                    formatter={(val: unknown) => [`${Number(val).toFixed(1)}M`, 'Acciones diluidas']}
                  />
                  <Bar dataKey="sharesM" fill="#06b6d4" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>

      {/* AI Institutional Deep-Dive Memo */}
      {ai ? (
        <>
          <div className="rounded-md border border-[#26292e] bg-[#121417] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#00C805]">
                <Sparkles className="h-4 w-4" />
                <span>MEMORANDO INSTITUCIONAL ({effectiveMode === 'pre' ? 'PRE-REPORTE' : 'POST-REPORTE'})</span>
              </div>
              <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${scoreColor}`}>
                Calidad de ganancias: {ai.quality_score}
              </span>
            </div>
            <h3 className="mt-2.5 text-[15px] font-bold leading-snug text-white sm:text-base">
              {ai.headline}
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-[#d4d8dd] sm:text-[13px]">
              {ai.quality_reason}
            </p>
          </div>

          {/* 3 Deep Memo Sections */}
          {ai.deep_memo && (ai.deep_memo.business_cycle || ai.deep_memo.earnings_audit || ai.deep_memo.valuation_view) && (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
              {ai.deep_memo.business_cycle && (
                <div className="rounded-md border border-[#26292e] bg-[#121417] p-4">
                  <div className="flex items-center gap-2 text-xs font-bold text-white">
                    <FileText className="h-4 w-4 text-[#3b82f6]" />
                    <span>Momento del Negocio y Ciclo</span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#d4d8dd]">
                    {ai.deep_memo.business_cycle}
                  </p>
                </div>
              )}
              {ai.deep_memo.earnings_audit && (
                <div className="rounded-md border border-[#26292e] bg-[#121417] p-4">
                  <div className="flex items-center gap-2 text-xs font-bold text-white">
                    <ShieldAlert className="h-4 w-4 text-[#fbbf24]" />
                    <span>Auditoría Forense de Ganancias</span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#d4d8dd]">
                    {ai.deep_memo.earnings_audit}
                  </p>
                </div>
              )}
              {ai.deep_memo.valuation_view && (
                <div className="rounded-md border border-[#26292e] bg-[#121417] p-4">
                  <div className="flex items-center gap-2 text-xs font-bold text-white">
                    <Scale className="h-4 w-4 text-[#00C805]" />
                    <span>Valoración vs Calidad</span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#d4d8dd]">
                    {ai.deep_memo.valuation_view}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Bull / Base / Bear Scenarios */}
          {ai.scenarios && (ai.scenarios.bull || ai.scenarios.base || ai.scenarios.bear) && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {ai.scenarios.bull && (
                <div className="rounded-md border border-[#00C805]/30 bg-[#00C805]/5 p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#00C805]">
                    <TrendingUp className="h-3.5 w-3.5" />
                    <span>Escenario Alcista (Bull)</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#d4d8dd]">{ai.scenarios.bull}</p>
                </div>
              )}
              {ai.scenarios.base && (
                <div className="rounded-md border border-[#26292e] bg-[#121417] p-3.5">
                  <div className="text-xs font-bold text-[#d4d8dd]">Escenario Base</div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#9ba3ab]">{ai.scenarios.base}</p>
                </div>
              )}
              {ai.scenarios.bear && (
                <div className="rounded-md border border-[#FF5000]/30 bg-[#FF5000]/5 p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#FF5000]">
                    <TrendingDown className="h-3.5 w-3.5" />
                    <span>Escenario Bajista (Bear)</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#d4d8dd]">{ai.scenarios.bear}</p>
                </div>
              )}
            </div>
          )}

          {/* Key Industry KPIs & Traps to Watch */}
          {ai.watch_items.length > 0 && (
            <div>
              <div className="flex items-center gap-2 text-[14px] font-bold text-white">
                <Target className="h-4 w-4 text-[#00C805]" />
                <h3>Qué vigilar de verdad (más allá del EPS)</h3>
              </div>
              <div className="mt-3 space-y-2.5">
                {ai.watch_items.map((item, idx) => (
                  <div
                    key={idx}
                    className="rounded-md border border-[#26292e] bg-[#121417] p-3.5 sm:p-4"
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#00C805]/15 text-[11px] font-bold text-[#00C805]">
                        {idx + 1}
                      </span>
                      <span className="text-[13px] font-bold text-white">{item.metric}</span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#d4d8dd]">
                      {item.why_it_matters}
                    </p>
                    {item.current_signal && (
                      <div className="mt-2 rounded bg-[#0b0d0f] px-2.5 py-1.5 text-[11px] text-[#9ba3ab]">
                        <strong className="text-white">Señal actual:</strong> {item.current_signal}
                      </div>
                    )}
                    {item.bull_vs_bear && (
                      <div className="mt-1.5 text-[11px] text-[#8c939a]">
                        <strong className="text-[#fbbf24]">Reacción esperada:</strong> {item.bull_vs_bear}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Red Flags vs Bull Drivers */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {ai.red_flags.length > 0 && (
              <div className="rounded-md border border-[#26292e] border-l-2 border-l-[#FF5000] bg-[#121417] p-4">
                <div className="flex items-center gap-2 text-[13px] font-bold text-[#FF5000]">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>Señales de alerta / posible maquillaje</span>
                </div>
                <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#d4d8dd]">
                  {ai.red_flags.map((flag, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FF5000]" />
                      <span>{flag}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {ai.bull_drivers.length > 0 && (
              <div className="rounded-md border border-[#26292e] border-l-2 border-l-[#00C805] bg-[#121417] p-4">
                <div className="flex items-center gap-2 text-[13px] font-bold text-[#00C805]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>Fortalezas operativas reales</span>
                </div>
                <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#d4d8dd]">
                  {ai.bull_drivers.map((drv, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#00C805]" />
                      <span>{drv}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Guidance Focus */}
          {ai.guidance_focus && (
            <div className="rounded-md border border-[#26292e] bg-[#121417] p-4">
              <div className="flex items-center gap-2 text-[13px] font-bold text-[#60a5fa]">
                <Compass className="h-4 w-4 shrink-0" />
                <span>Clave en la Guía (Guidance) y llamada con analistas</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#d4d8dd]">
                {ai.guidance_focus}
              </p>
            </div>
          )}
        </>
      ) : (
        <div className="rounded-md border border-[#26292e] bg-[#121417] p-4 text-xs text-[#8c939a]">
          {data.ai_status === 'missing_key'
            ? 'Agrega GEMINI_API_KEY en Render para activar la lectura cualitativa con IA sobre estos números.'
            : `No se pudo generar la lectura con IA (${data.ai_status}), pero arriba y abajo tienes las métricas y gráficas reales.`}
        </div>
      )}

      {/* Real Financials Table */}
      <div className="rounded-md border border-[#26292e] bg-[#121417] p-4">
        <h4 className="text-xs font-bold uppercase tracking-wider text-[#8c939a]">
          {periodView === 'quarters' ? 'Últimos trimestres reales' : 'Histórico anual real'} ({symbol})
        </h4>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[540px] border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#26292e] text-[11px] text-[#8c939a]">
                <th className="pb-2 font-medium">Periodo</th>
                <th className="pb-2 text-right font-medium">Ingresos</th>
                <th className="pb-2 text-right font-medium">M. Bruto</th>
                <th className="pb-2 text-right font-medium">M. Oper.</th>
                <th className="pb-2 text-right font-medium">Free Cash Flow</th>
                <th className="pb-2 text-right font-medium">EPS Dil.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e2125]">
              {activeRows.map((q) => (
                <tr key={q.quarter_end}>
                  <td className="py-2 font-semibold text-white">{q.quarter_end}</td>
                  <td className="py-2 text-right text-[#d4d8dd]">{fmtCompactMoney(q.revenue)}</td>
                  <td className="py-2 text-right text-[#d4d8dd]">{fmtPctVal(q.gross_margin_pct)}</td>
                  <td className="py-2 text-right text-[#d4d8dd]">
                    {fmtPctVal(q.operating_margin_pct)}
                  </td>
                  <td
                    className="py-2 text-right font-semibold"
                    style={{
                      color:
                        q.fcf === null ? '#d4d8dd' : q.fcf >= 0 ? '#00C805' : '#FF5000',
                    }}
                  >
                    {fmtCompactMoney(q.fcf)}
                  </td>
                  <td className="py-2 text-right text-white">
                    {q.eps !== null ? `$${q.eps.toFixed(2)}` : 'N/D'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
