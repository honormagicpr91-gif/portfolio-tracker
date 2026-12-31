import React, { useEffect, useMemo, useState } from 'react'
import {
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Plus, X } from 'lucide-react'
import type {
  BenchmarkItem,
  PerformancePoint,
  PerformanceResponse,
  PortfolioSummary,
  Timeframe,
} from '../types'
import { formatCurrency, formatPct, formatSignedCurrency } from '../utils/format'
import { usePrivacy } from '../context/PrivacyContext'

const TIMEFRAMES: Array<{ id: Timeframe; label: string; caption: string }> = [
  { id: '1D', label: '1D', caption: 'Hoy' },
  { id: '1W', label: '1S', caption: 'Última semana' },
  { id: '1M', label: '1M', caption: 'Último mes' },
  { id: '3M', label: '3M', caption: 'Últimos 3 meses' },
  { id: '6M', label: '6M', caption: 'Últimos 6 meses' },
  { id: 'YTD', label: 'YTD', caption: 'En el año' },
  { id: '1Y', label: '1A', caption: 'Último año' },
  { id: '5Y', label: '5A', caption: 'Últimos 5 años' },
  { id: 'ALL', label: 'Todo', caption: 'Histórico' },
]

const BENCHMARK_COLORS = ['#60a5fa', '#f59e0b', '#c084fc', '#22d3ee', '#fb7185']

interface Props {
  summary: PortfolioSummary | null
  performance: PerformanceResponse | null
  loading: boolean
  timeframe: Timeframe
  onTimeframeChange: (tf: Timeframe) => void
  selectedBenchmarks: string[]
  onToggleBenchmark: (symbol: string) => void
  availableBenchmarks: BenchmarkItem[]
  onAddCustomBenchmark: (symbol: string, name: string) => Promise<void>
  onDeleteBenchmark?: (symbol: string) => Promise<void> | void
  includePrePost?: boolean
  onTogglePrePost?: () => void
  currency: string
  accentColor: string
}

function formatScrubDate(ts: string): string {
  if (!ts) return ''
  const datePart = ts.slice(0, 10)
  const timePart = ts.length > 10 ? ts.slice(11, 16) : ''
  if (timePart) {
    const utcDt = new Date(`${datePart}T${timePart}:00Z`)
    if (!Number.isNaN(utcDt.getTime())) {
      return utcDt.toLocaleString('es-MX', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    }
  }
  const parsed = new Date(`${datePart}T12:00:00`)
  if (Number.isNaN(parsed.getTime())) return ts
  return parsed.toLocaleDateString('es-MX', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

interface ScrubTooltipProps {
  active?: boolean
  payload?: Array<{ payload: PerformancePoint }>
  chartMode: 'value' | 'pct'
  selectedBenchmarks: string[]
  availableBenchmarks: BenchmarkItem[]
  accentColor: string
}

const RobinhoodScrubTooltip: React.FC<ScrubTooltipProps> = ({
  active,
  payload,
  chartMode,
  selectedBenchmarks,
  availableBenchmarks,
  accentColor,
}) => {
  if (!active || !payload || payload.length === 0) return null
  const pt = payload[0]?.payload
  if (!pt) return null

  if (chartMode === 'value') {
    return (
      <div className="rounded bg-[#121417]/95 px-2.5 py-1 text-[11px] font-medium text-[#9ba3ab] shadow-lg ring-1 ring-[#26292e]">
        {formatScrubDate(pt.ts)}
      </div>
    )
  }

  return (
    <div className="min-w-[185px] rounded-md border border-[#26292e] bg-[#121417]/95 px-3 py-2 text-xs shadow-xl">
      <div className="mb-1.5 text-[11px] text-[#8c939a]">{formatScrubDate(pt.ts)}</div>
      <div className="space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-white">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: accentColor }} />
            Portafolio
          </span>
          <span className="font-semibold text-white">{formatPct(pt.portfolio_pct)}</span>
        </div>
        {selectedBenchmarks.map((sym, idx) => {
          const val = pt[sym]
          if (typeof val !== 'number') return null
          const bName = availableBenchmarks.find((b) => b.symbol === sym)?.name ?? sym
          const bColor = BENCHMARK_COLORS[idx % BENCHMARK_COLORS.length]
          return (
            <div key={sym} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-[#9ba3ab]">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: bColor }} />
                {bName}
              </span>
              <span className="font-medium text-[#d4d8dd]">{formatPct(val)}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export const PerformanceChart: React.FC<Props> = ({
  summary,
  performance,
  loading,
  timeframe,
  onTimeframeChange,
  selectedBenchmarks,
  onToggleBenchmark,
  availableBenchmarks,
  onAddCustomBenchmark,
  onDeleteBenchmark,
  includePrePost = true,
  onTogglePrePost,
  currency,
  accentColor,
}) => {
  const [chartMode, setChartMode] = useState<'pct' | 'value'>('pct')
  const [hoveredPoint, setHoveredPoint] = useState<PerformancePoint | null>(null)
  const [customTicker, setCustomTicker] = useState('')
  const [addingBench, setAddingBench] = useState(false)
  const { maskMoney } = usePrivacy()

  useEffect(() => {
    setHoveredPoint(null)
  }, [timeframe, performance])

  const series = performance?.series ?? []
  const hasExtendedSessions = useMemo(
    () =>
      timeframe === '1D' &&
      series.some((p) => p.session === 'pre' || p.session === 'post'),
    [timeframe, series],
  )

  const chartData = useMemo(() => {
    if (!hasExtendedSessions) return series
    return series.map((pt, idx) => {
      const prev = series[idx - 1]
      const next = series[idx + 1]
      const val = chartMode === 'value' ? pt.portfolio_value : pt.portfolio_pct
      const sess = pt.session ?? 'regular'
      const isPre = sess === 'pre' || (sess === 'regular' && (prev?.session === 'pre' || next?.session === 'pre'))
      const isPost = sess === 'post' || (sess === 'regular' && (prev?.session === 'post' || next?.session === 'post'))
      return {
        ...pt,
        _reg: sess === 'regular' ? val : null,
        _pre: isPre ? val : null,
        _post: isPost ? val : null,
      }
    })
  }, [series, hasExtendedSessions, chartMode])

  const preSpan = useMemo(() => {
    if (!hasExtendedSessions) return null
    const pts = series.filter((p) => p.session === 'pre')
    if (pts.length < 2) return null
    return { x1: pts[0].ts, x2: pts[pts.length - 1].ts }
  }, [hasExtendedSessions, series])

  const postSpan = useMemo(() => {
    if (!hasExtendedSessions) return null
    const pts = series.filter((p) => p.session === 'post')
    if (pts.length < 2) return null
    return { x1: pts[0].ts, x2: pts[pts.length - 1].ts }
  }, [hasExtendedSessions, series])
  const metrics = performance?.metrics
  const primaryBench = selectedBenchmarks[0] ?? '^GSPC'
  const primaryBenchName =
    availableBenchmarks.find((b) => b.symbol === primaryBench)?.name ?? primaryBench

  const firstPoint = series[0]
  const lastPoint = series[series.length - 1]
  const activeTimeframeMeta = TIMEFRAMES.find((t) => t.id === timeframe) ?? TIMEFRAMES[6]
  const usdToMxn =
    currency === 'USD'
      ? (summary?.usd_to_mxn ?? performance?.usd_to_mxn ?? 0)
      : 0
  const showMxnMirror = currency === 'USD' && usdToMxn > 1.0

  // Compute live hero numbers (dynamically swapping when scrubbing the chart)
  // Uses true gain (total_pnl = market - cost + realized + dividends) so new deposits/buys are NEVER counted as profit.
  const heroDisplay = useMemo(() => {
    const pointPnl = (pt: PerformancePoint | undefined): number => {
      if (!pt) return 0
      if (typeof pt.total_pnl === 'number') return pt.total_pnl
      return pt.portfolio_value - pt.invested_capital
    }

    if (hoveredPoint) {
      const deltaDollar =
        timeframe === 'ALL'
          ? pointPnl(hoveredPoint)
          : pointPnl(hoveredPoint) - pointPnl(firstPoint)
      return {
        value: hoveredPoint.portfolio_value,
        deltaDollar,
        deltaPct: hoveredPoint.portfolio_pct,
        caption: `${formatScrubDate(hoveredPoint.ts)}${
          hoveredPoint.session === 'pre'
            ? ' · Pre-mercado'
            : hoveredPoint.session === 'post'
              ? ' · Post-mercado'
              : hoveredPoint.session === 'regular' && timeframe === '1D'
                ? ' · Mercado regular'
                : ''
        }`,
        isScrubbing: true,
      }
    }

    const liveValue = summary?.total_value ?? lastPoint?.portfolio_value ?? 0
    if (timeframe === '1D' && summary) {
      return {
        value: liveValue,
        deltaDollar: summary.day_pnl,
        deltaPct: summary.day_pnl_pct,
        caption: 'Hoy',
        isScrubbing: false,
      }
    }

    if (timeframe === 'ALL' && summary) {
      return {
        value: liveValue,
        deltaDollar: summary.total_return,
        deltaPct: metrics?.portfolio_return_pct ?? summary.unrealized_pct,
        caption: activeTimeframeMeta.caption,
        isScrubbing: false,
      }
    }

    const deltaDollar =
      series.length >= 2
        ? pointPnl(lastPoint) - pointPnl(firstPoint)
        : summary?.total_return ?? summary?.unrealized_pnl ?? 0
    const deltaPct = metrics?.portfolio_return_pct ?? summary?.unrealized_pct ?? 0

    return {
      value: liveValue,
      deltaDollar,
      deltaPct,
      caption: activeTimeframeMeta.caption,
      isScrubbing: false,
    }
  }, [hoveredPoint, firstPoint, lastPoint, summary, timeframe, series.length, metrics, activeTimeframeMeta.caption])

  const isBullish = heroDisplay.deltaPct >= 0
  const liveStrokeColor = hoveredPoint
    ? isBullish
      ? '#00C805'
      : '#FF5000'
    : accentColor

  // Y domain padding so line breathes like Robinhood
  const yDomain = useMemo<[number, number] | ['auto', 'auto']>(() => {
    if (series.length === 0) return ['auto', 'auto']
    if (chartMode === 'value') {
      const vals = series.map((p) => p.portfolio_value)
      const min = Math.min(...vals)
      const max = Math.max(...vals)
      const pad = Math.max((max - min) * 0.12, max * 0.005 || 1)
      return [min - pad, max + pad]
    }
    const vals: number[] = []
    for (const pt of series) {
      vals.push(pt.portfolio_pct)
      for (const b of selectedBenchmarks) {
        const v = pt[b]
        if (typeof v === 'number') vals.push(v)
      }
    }
    const min = Math.min(0, ...vals)
    const max = Math.max(0, ...vals)
    const pad = Math.max((max - min) * 0.12, 1)
    return [min - pad, max + pad]
  }, [series, chartMode, selectedBenchmarks])

  const handleAddBench = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = customTicker.trim().toUpperCase()
    if (!clean) return
    setAddingBench(true)
    try {
      await onAddCustomBenchmark(clean, clean)
      setCustomTicker('')
    } finally {
      setAddingBench(false)
    }
  }

  return (
    <section className="min-w-0">
      {/* Hero Portfolio Balance Header — Pure Robinhood */}
      <div className="select-none">
        <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-[#8c939a]">
          <span>Valor actual de la cartera</span>
          {showMxnMirror && (
            <span className="rounded bg-[#121417] px-1.5 py-0.5 text-[10px] font-medium text-[#8c939a] tabular-nums">
              TC ${usdToMxn.toFixed(2)} MXN
            </span>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <div className="text-[32px] font-bold leading-[1.08] tracking-[-0.03em] text-white tabular-nums sm:text-[42px]">
            {maskMoney(formatCurrency(heroDisplay.value, currency))}
          </div>
          {showMxnMirror && (
            <span className="text-[14px] font-medium text-[#8c939a] tabular-nums sm:text-[16px]">
              ≈ {maskMoney(formatCurrency(heroDisplay.value * usdToMxn, 'MXN'))}
            </span>
          )}
        </div>

        {/* Primary Period Return Line */}
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] tabular-nums">
          <span className="font-semibold" style={{ color: liveStrokeColor }}>
            {maskMoney(formatSignedCurrency(heroDisplay.deltaDollar, currency))} ({formatPct(heroDisplay.deltaPct)})
          </span>
          {showMxnMirror && (
            <span className="text-[12px] font-medium text-[#9ba3ab]">
              · ≈ {maskMoney(formatSignedCurrency(heroDisplay.deltaDollar * usdToMxn, 'MXN'))}
            </span>
          )}
          <span className="text-[#8c939a]">{heroDisplay.caption}</span>
        </div>

        {/* Secondary Sub-line (Live benchmark comparison + Alpha) */}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[#8c939a] tabular-nums">
          {timeframe !== '1D' && summary && !hoveredPoint && (
            <span>
              <strong
                className="font-semibold"
                style={{ color: summary.day_pnl >= 0 ? '#00C805' : '#FF5000' }}
              >
                {maskMoney(formatSignedCurrency(summary.day_pnl, currency))} ({formatPct(summary.day_pnl_pct)})
              </strong>
              {showMxnMirror && (
                <span className="ml-1 text-[11px] text-[#9ba3ab]">
                  (≈ {maskMoney(formatSignedCurrency(summary.day_pnl * usdToMxn, 'MXN'))})
                </span>
              )}{' '}
              Hoy
            </span>
          )}
          {selectedBenchmarks.map((sym, idx) => {
            const bName = availableBenchmarks.find((b) => b.symbol === sym)?.name ?? sym
            const bColor = BENCHMARK_COLORS[idx % BENCHMARK_COLORS.length]
            const bVal = hoveredPoint
              ? typeof hoveredPoint[sym] === 'number'
                ? (hoveredPoint[sym] as number)
                : null
              : metrics?.benchmarks?.[sym]
            return (
              <span key={sym} className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: bColor }} />
                <span>{bName}:</span>
                <strong className="font-semibold text-white">{formatPct(bVal)}</strong>
              </span>
            )
          })}
          {metrics && !hoveredPoint && (
            <>
              <span>
                Alpha vs {primaryBenchName}:{' '}
                <strong
                  className="font-semibold"
                  style={{ color: metrics.alpha_vs_primary >= 0 ? '#00C805' : '#FF5000' }}
                >
                  {metrics.alpha_vs_primary > 0 ? '+' : ''}
                  {metrics.alpha_vs_primary.toFixed(2)} pp
                </strong>
              </span>
              <span className="hidden sm:inline">
                Drawdown máx.:{' '}
                <strong className="font-medium text-[#d4d8dd]">
                  {metrics.max_drawdown_pct.toFixed(2)}%
                </strong>
              </span>
            </>
          )}
        </div>
      </div>

      {/* Main Gridless Robinhood Chart */}
      <div className="relative mt-4 h-[235px] w-full sm:mt-5 sm:h-[315px]">
        {loading && series.length > 0 && (
          <div className="pointer-events-none absolute right-2 top-1 z-10 inline-flex items-center gap-1.5 rounded-full border border-[#26292e] bg-[#121417]/90 px-2.5 py-1 text-[11px] font-medium text-[#9ba3ab]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00C805]" />
            Calculando...
          </div>
        )}
        {loading && series.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-[#8c939a]">
            Cargando gráfica de mercado...
          </div>
        ) : series.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-[#8c939a]">
            Registra al menos una compra de acciones para visualizar la gráfica histórica.
          </div>
        ) : (
          <div className={`h-full w-full transition-opacity duration-150 ${loading ? 'opacity-50' : 'opacity-100'}`}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={chartData}
              margin={{ top: 14, right: 6, left: 6, bottom: 10 }}
              onMouseMove={(state) => {
                const payload = state?.activePayload?.[0]?.payload as PerformancePoint | undefined
                if (payload) setHoveredPoint(payload)
              }}
              onMouseLeave={() => setHoveredPoint(null)}
            >
              <XAxis dataKey="ts" hide />
              <YAxis
                domain={yDomain}
                orientation="right"
                axisLine={false}
                tickLine={false}
                width={chartMode === 'pct' ? 46 : 0}
                hide={chartMode === 'value'}
                tick={{ fontSize: 11, fill: '#6c737a' }}
                tickFormatter={(v) => `${Number(v) > 0 ? '+' : ''}${Number(v).toFixed(0)}%`}
              />
              <ReferenceLine
                y={chartMode === 'value' ? firstPoint?.portfolio_value ?? 0 : 0}
                stroke="#434950"
                strokeDasharray="2 4"
                strokeWidth={1}
              />
              {preSpan && (
                <ReferenceArea x1={preSpan.x1} x2={preSpan.x2} fill="#ffffff" fillOpacity={0.03} />
              )}
              {postSpan && (
                <ReferenceArea x1={postSpan.x1} x2={postSpan.x2} fill="#ffffff" fillOpacity={0.03} />
              )}
              <Tooltip
                cursor={{ stroke: '#525860', strokeWidth: 1 }}
                content={
                  <RobinhoodScrubTooltip
                    chartMode={chartMode}
                    selectedBenchmarks={selectedBenchmarks}
                    availableBenchmarks={availableBenchmarks}
                    accentColor={liveStrokeColor}
                  />
                }
              />

              {chartMode === 'value' ? (
                hasExtendedSessions ? (
                  <>
                    <Line type="linear" dataKey="_pre" stroke={liveStrokeColor} strokeWidth={1.7} strokeDasharray="3 3" strokeOpacity={0.6} dot={false} connectNulls={false} isAnimationActive={false} />
                    <Line type="linear" dataKey="_post" stroke={liveStrokeColor} strokeWidth={1.7} strokeDasharray="3 3" strokeOpacity={0.6} dot={false} connectNulls={false} isAnimationActive={false} />
                    <Line type="linear" dataKey="_reg" stroke={liveStrokeColor} strokeWidth={2.1} dot={false} activeDot={{ r: 5, fill: liveStrokeColor, stroke: '#000000', strokeWidth: 2 }} connectNulls={false} isAnimationActive={false} />
                  </>
                ) : (
                  <Line
                    type="linear"
                    dataKey="portfolio_value"
                    stroke={liveStrokeColor}
                    strokeWidth={2}
                    dot={false}
                    activeDot={{
                      r: 5,
                      fill: liveStrokeColor,
                      stroke: '#000000',
                      strokeWidth: 2,
                    }}
                    isAnimationActive={false}
                  />
                )
              ) : (
                <>
                  {selectedBenchmarks.map((bSym, idx) => (
                    <Line
                      key={bSym}
                      type="linear"
                      dataKey={bSym}
                      name={bSym}
                      stroke={BENCHMARK_COLORS[idx % BENCHMARK_COLORS.length]}
                      strokeWidth={1.75}
                      strokeDasharray={idx === 0 ? undefined : '4 3'}
                      dot={false}
                      activeDot={{ r: 4, stroke: '#000000', strokeWidth: 1.5 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                  ))}
                  {hasExtendedSessions ? (
                    <>
                      <Line type="linear" dataKey="_pre" name="pre_pct" stroke={liveStrokeColor} strokeWidth={1.7} strokeDasharray="3 3" strokeOpacity={0.6} dot={false} connectNulls={false} isAnimationActive={false} />
                      <Line type="linear" dataKey="_post" name="post_pct" stroke={liveStrokeColor} strokeWidth={1.7} strokeDasharray="3 3" strokeOpacity={0.6} dot={false} connectNulls={false} isAnimationActive={false} />
                      <Line type="linear" dataKey="_reg" name="portfolio_pct" stroke={liveStrokeColor} strokeWidth={2.2} dot={false} activeDot={{ r: 5, fill: liveStrokeColor, stroke: '#000000', strokeWidth: 2 }} connectNulls={false} isAnimationActive={false} />
                    </>
                  ) : (
                    <Line
                      type="linear"
                      dataKey="portfolio_pct"
                      name="portfolio_pct"
                      stroke={liveStrokeColor}
                      strokeWidth={2.2}
                      dot={false}
                      activeDot={{
                        r: 5,
                        fill: liveStrokeColor,
                        stroke: '#000000',
                        strokeWidth: 2,
                      }}
                      isAnimationActive={false}
                    />
                  )}
                </>
              )}
            </LineChart>
          </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Iconic Robinhood Bottom Timeframe Bar */}
      <div className="mt-1 flex flex-col gap-2 border-b border-[#26292e] sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <div className="flex w-full items-center justify-between sm:w-auto sm:justify-start sm:gap-2">
          {TIMEFRAMES.map((tf) => {
            const active = timeframe === tf.id
            return (
              <button
                key={tf.id}
                type="button"
                onClick={() => onTimeframeChange(tf.id)}
                style={
                  active
                    ? { color: accentColor, borderBottomColor: accentColor }
                    : undefined
                }
                className={`border-b-2 px-1 pb-2.5 pt-1 text-[12px] font-bold transition sm:px-2 sm:text-[13px] ${
                  active
                    ? ''
                    : 'border-transparent text-white hover:text-[#9ba3ab]'
                }`}
              >
                {tf.label}
              </button>
            )
          })}
        </div>

        {/* Clean mode switch */}
        <div className="flex items-center justify-end gap-3 pb-2 text-[12px] font-semibold">
          {timeframe === '1D' && onTogglePrePost && (
            <>
              <button
                type="button"
                onClick={onTogglePrePost}
                className={`transition ${
                  includePrePost ? 'text-[#00C805]' : 'text-[#8c939a] hover:text-white'
                }`}
                title="Mostrar Pre-market y Post-market en gráfica 1D"
              >
                Extendida {includePrePost ? 'ON' : 'OFF'}
              </button>
              <span className="text-[#26292e]">|</span>
            </>
          )}
          <button
            type="button"
            onClick={() => setChartMode('pct')}
            style={chartMode === 'pct' ? { color: accentColor } : undefined}
            className={`transition ${
              chartMode === 'pct' ? '' : 'text-[#8c939a] hover:text-white'
            }`}
          >
            % vs Índices
          </button>
          <span className="text-[#26292e]">|</span>
          <button
            type="button"
            onClick={() => setChartMode('value')}
            style={chartMode === 'value' ? { color: accentColor } : undefined}
            className={`transition ${
              chartMode === 'value' ? '' : 'text-[#8c939a] hover:text-white'
            }`}
          >
            Valor ({currency})
          </button>
        </div>
      </div>

      {/* Always-accessible Benchmark comparison pills */}
      {chartMode === 'pct' && (
        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-[#8c939a]">Comparar con:</span>
          {availableBenchmarks.map((b) => {
            const activeIdx = selectedBenchmarks.indexOf(b.symbol)
            const active = activeIdx !== -1
            const color = active ? BENCHMARK_COLORS[activeIdx % BENCHMARK_COLORS.length] : undefined
            const canDelete = Boolean(onDeleteBenchmark) && availableBenchmarks.length > 1
            return (
              <div
                key={b.symbol}
                className={`inline-flex items-center rounded-full border text-xs font-semibold transition ${
                  active
                    ? 'border-[#3c4149] bg-[#1a1d21] text-white'
                    : 'border-[#26292e] bg-black text-[#8c939a] hover:border-[#3c4149] hover:text-white'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onToggleBenchmark(b.symbol)}
                  className={`inline-flex items-center gap-1.5 py-1 ${canDelete ? 'pl-3 pr-1.5' : 'px-3'}`}
                >
                  {active && (
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                  )}
                  <span>{b.name}</span>
                </button>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => void onDeleteBenchmark?.(b.symbol)}
                    className="rounded-r-full py-1 pl-1 pr-2 text-[#6c737a] transition hover:text-[#FF5000]"
                    title={`Quitar ${b.name}`}
                    aria-label={`Quitar ${b.name}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )
          })}

          <form onSubmit={handleAddBench} className="flex w-full items-center gap-1.5 sm:inline-flex sm:w-auto">
            <input
              type="text"
              value={customTicker}
              onChange={(e) => setCustomTicker(e.target.value)}
              placeholder="+ Activo o índice (ej. KKR, QQQ)"
              className="min-w-0 flex-1 rounded-full border border-[#26292e] bg-black px-3 py-1.5 text-sm text-white placeholder-[#6c737a] focus:border-[#00C805] focus:outline-none sm:w-48 sm:flex-none sm:py-1 sm:text-xs"
            />
            <button
              type="submit"
              disabled={addingBench || !customTicker.trim()}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#26292e] bg-[#121417] text-[#9ba3ab] transition hover:border-[#3c4149] hover:text-white disabled:opacity-40 sm:h-6 sm:w-6"
              title="Agregar índice o acción para comparar"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      )}
    </section>
  )
}
