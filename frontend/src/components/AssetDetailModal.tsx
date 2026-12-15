import React, { useEffect, useMemo, useState } from 'react'
import {
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Plus, TrendingUp, X } from 'lucide-react'
import { api } from '../api'
import type { AssetDetailResponse, Position, Timeframe, Transaction } from '../types'
import { formatCurrency, formatPct, formatShares, formatSignedCurrency } from '../utils/format'
import { CompanyLogo } from './CompanyLogo'

const DETAIL_TIMEFRAMES: Array<{ id: Timeframe; label: string; caption: string }> = [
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

interface EnrichedPoint {
  ts: string
  price: number
  asset_pct: number
  benchmark_pct: number | null
  buys: Transaction[]
  sells: Transaction[]
}

interface Props {
  symbol: string
  initialName?: string
  position?: Position | null
  currency: string
  benchmark: string
  onCompareSymbol?: (symbol: string, name: string) => Promise<void>
  onBuySymbol?: (symbol: string, price?: number) => void
  onClose: () => void
}

function dayDiff(dateA: string, dateB: string): number {
  const a = Date.parse(`${dateA}T00:00:00Z`)
  const b = Date.parse(`${dateB}T00:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Infinity
  return Math.abs((a - b) / 86_400_000)
}

function formatScrubDate(ts: string): string {
  if (!ts) return ''
  const datePart = ts.slice(0, 10)
  const timePart = ts.length > 10 ? ts.slice(11, 16) : ''
  const parsed = new Date(`${datePart}T12:00:00`)
  if (Number.isNaN(parsed.getTime())) return ts
  const formatted = parsed.toLocaleDateString('es-MX', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
  return timePart ? `${formatted}, ${timePart}` : formatted
}

interface CustomTooltipProps {
  active?: boolean
  payload?: Array<{ payload: EnrichedPoint }>
  symbol: string
  benchmarkLabel: string
  currency: string
  accentColor: string
}

const AssetChartTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  symbol,
  benchmarkLabel,
  currency,
  accentColor,
}) => {
  if (!active || !payload || payload.length === 0) return null
  const pt = payload[0]?.payload
  if (!pt) return null

  const trades = [...pt.buys, ...pt.sells]

  return (
    <div className="min-w-[205px] rounded-md border border-[#3a3f47] bg-[#121417]/95 p-3 text-xs text-white shadow-2xl">
      <div className="text-[11px] font-medium text-[#8c939a]">{formatScrubDate(pt.ts)}</div>
      <div className="mt-2 space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-white">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: accentColor }} />
            {symbol}
          </span>
          <span className="font-semibold text-white">
            {formatPct(pt.asset_pct)}{' '}
            <span className="font-normal text-[#8c939a]">
              ({formatCurrency(pt.price, currency)})
            </span>
          </span>
        </div>
        {pt.benchmark_pct !== null && (
          <div className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-[#9ba3ab]">
              <span className="h-2 w-2 rounded-full bg-[#60a5fa]" />
              {benchmarkLabel}
            </span>
            <span className="font-medium text-[#d4d8dd]">{formatPct(pt.benchmark_pct)}</span>
          </div>
        )}
      </div>

      {trades.length > 0 && (
        <div className="mt-2.5 space-y-1.5 border-t border-[#26292e] pt-2">
          {trades.map((tx) => {
            const isBuy = tx.type === 'BUY'
            return (
              <div
                key={tx.id}
                style={{
                  borderColor: isBuy ? 'rgba(0,200,5,0.35)' : 'rgba(255,80,0,0.35)',
                  backgroundColor: isBuy ? 'rgba(0,200,5,0.1)' : 'rgba(255,80,0,0.1)',
                }}
                className="flex items-center justify-between gap-2 rounded border px-2 py-1"
              >
                <span
                  style={{ color: isBuy ? '#00C805' : '#FF5000' }}
                  className="inline-flex items-center gap-1.5 text-[11px] font-bold"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: isBuy ? '#00C805' : '#FF5000' }}
                  />
                  {isBuy ? 'COMPRA' : 'VENTA'}
                </span>
                <span className="text-[11px] text-white tabular-nums">
                  {formatShares(tx.shares)} × {formatCurrency(tx.price, tx.currency || 'USD')}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export const AssetDetailModal: React.FC<Props> = ({
  symbol,
  initialName,
  position,
  currency,
  benchmark,
  onCompareSymbol,
  onBuySymbol,
  onClose,
}) => {
  const [timeframe, setTimeframe] = useState<Timeframe>('1Y')
  const [detail, setDetail] = useState<AssetDetailResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [showTradeDots, setShowTradeDots] = useState(true)
  const [showBenchmark, setShowBenchmark] = useState(true)
  const [hoveredPoint, setHoveredPoint] = useState<EnrichedPoint | null>(null)
  const [comparing, setComparing] = useState(false)
  const [comparedDone, setComparedDone] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    setHoveredPoint(null)
    api
      .getAssetDetail(symbol, timeframe, benchmark)
      .then((res) => {
        if (active) setDetail(res)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [symbol, timeframe, benchmark])

  const benchmarkLabel = benchmark === '^GSPC' ? 'S&P 500' : benchmark

  const { enrichedSeries, plottedBuyCount, plottedSellCount, hiddenTradeCount } = useMemo(() => {
    const rawSeries = detail?.series ?? []
    const txs = (detail?.transactions ?? []).filter(
      (t) => t.type === 'BUY' || t.type === 'SELL'
    )

    const points: EnrichedPoint[] = rawSeries.map((pt) => ({
      ...pt,
      buys: [],
      sells: [],
    }))

    if (points.length === 0 || txs.length === 0) {
      return {
        enrichedSeries: points,
        plottedBuyCount: 0,
        plottedSellCount: 0,
        hiddenTradeCount: txs.length,
      }
    }

    const dates = points.map((p) => p.ts.slice(0, 10))
    const firstDate = dates[0]
    const lastDate = dates[dates.length - 1]

    const exactDateToIdx = new Map<string, number>()
    dates.forEach((d, idx) => {
      exactDateToIdx.set(d, idx)
    })

    let buysCount = 0
    let sellsCount = 0
    let hiddenCount = 0

    for (const tx of txs) {
      if (tx.date < firstDate || tx.date > lastDate) {
        hiddenCount += 1
        continue
      }

      let targetIdx = exactDateToIdx.get(tx.date)
      if (targetIdx === undefined) {
        let bestIdx = -1
        let bestDiff = Infinity
        for (let i = 0; i < dates.length; i += 1) {
          const diff = dayDiff(dates[i], tx.date)
          if (diff < bestDiff) {
            bestDiff = diff
            bestIdx = i
          }
        }
        if (bestIdx !== -1 && bestDiff <= 5) {
          targetIdx = bestIdx
        }
      }

      if (targetIdx !== undefined) {
        if (tx.type === 'BUY') {
          points[targetIdx].buys.push(tx)
          buysCount += 1
        } else {
          points[targetIdx].sells.push(tx)
          sellsCount += 1
        }
      } else {
        hiddenCount += 1
      }
    }

    return {
      enrichedSeries: points,
      plottedBuyCount: buysCount,
      plottedSellCount: sellsCount,
      hiddenTradeCount: hiddenCount,
    }
  }, [detail])

  const last = enrichedSeries[enrichedSeries.length - 1]
  const activeTfMeta = DETAIL_TIMEFRAMES.find((t) => t.id === timeframe) ?? DETAIL_TIMEFRAMES[6]

  const resolvedName = position?.name || detail?.quote?.name || initialName || symbol
  const resolvedSector = position?.sector || detail?.quote?.sector || 'Mercado'
  const liveQuotePrice =
    position?.current_price ??
    detail?.quote?.price ??
    last?.price ??
    0
  const quotePrevClose = detail?.quote?.previous_close
  const computedDayPct =
    position?.day_change_pct ??
    (quotePrevClose && quotePrevClose > 0 && liveQuotePrice > 0
      ? ((liveQuotePrice - quotePrevClose) / quotePrevClose) * 100
      : last?.asset_pct ?? 0)

  const displayedPrice = hoveredPoint ? hoveredPoint.price : liveQuotePrice
  const displayedPct = hoveredPoint
    ? hoveredPoint.asset_pct
    : timeframe === '1D'
      ? computedDayPct
      : last?.asset_pct ?? computedDayPct
  const displayedCaption = hoveredPoint ? formatScrubDate(hoveredPoint.ts) : activeTfMeta.caption

  const isPositive = displayedPct >= 0
  const accentColor = isPositive ? '#00C805' : '#FF5000'

  const handleCompareClick = async () => {
    if (!onCompareSymbol) return
    setComparing(true)
    try {
      await onCompareSymbol(symbol, symbol)
      setComparedDone(true)
    } finally {
      setComparing(false)
    }
  }

  const yDomain = useMemo<[number, number] | ['auto', 'auto']>(() => {
    if (enrichedSeries.length === 0) return ['auto', 'auto']
    const vals: number[] = []
    for (const p of enrichedSeries) {
      vals.push(p.asset_pct)
      if (showBenchmark && p.benchmark_pct !== null) vals.push(p.benchmark_pct)
    }
    const min = Math.min(0, ...vals)
    const max = Math.max(0, ...vals)
    const pad = Math.max((max - min) * 0.14, 1.5)
    return [min - pad, max + pad]
  }, [enrichedSeries, showBenchmark])

  const renderTradeDot = (dotProps: {
    cx?: number
    cy?: number
    payload?: EnrichedPoint
    index?: number
  }) => {
    const { cx, cy, payload, index } = dotProps
    if (
      !showTradeDots ||
      cx === undefined ||
      cy === undefined ||
      !payload ||
      (payload.buys.length === 0 && payload.sells.length === 0)
    ) {
      return <g key={`empty-${index}`} />
    }

    const hasBuy = payload.buys.length > 0
    const hasSell = payload.sells.length > 0
    const both = hasBuy && hasSell

    return (
      <g key={`tx-marker-${index}`} style={{ pointerEvents: 'none' }}>
        {hasBuy && (
          <g>
            <circle cx={both ? cx - 4.5 : cx} cy={cy} r={5} fill="#00C805" opacity={0.8}>
              <animate
                attributeName="r"
                values="4.5;13;4.5"
                dur="1.8s"
                repeatCount="indefinite"
              />
              <animate
                attributeName="opacity"
                values="0.85;0;0.85"
                dur="1.8s"
                repeatCount="indefinite"
              />
            </circle>
            <circle
              cx={both ? cx - 4.5 : cx}
              cy={cy}
              r={4.2}
              fill="#00C805"
              stroke="#000000"
              strokeWidth={1.6}
            >
              <animate
                attributeName="opacity"
                values="1;0.45;1"
                dur="1.4s"
                repeatCount="indefinite"
              />
            </circle>
          </g>
        )}
        {hasSell && (
          <g>
            <circle cx={both ? cx + 4.5 : cx} cy={cy} r={5} fill="#FF5000" opacity={0.8}>
              <animate
                attributeName="r"
                values="4.5;13;4.5"
                dur="1.8s"
                repeatCount="indefinite"
              />
              <animate
                attributeName="opacity"
                values="0.85;0;0.85"
                dur="1.8s"
                repeatCount="indefinite"
              />
            </circle>
            <circle
              cx={both ? cx + 4.5 : cx}
              cy={cy}
              r={4.2}
              fill="#FF5000"
              stroke="#000000"
              strokeWidth={1.6}
            >
              <animate
                attributeName="opacity"
                values="1;0.45;1"
                dur="1.4s"
                repeatCount="indefinite"
              />
            </circle>
          </g>
        )}
      </g>
    )
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/85 p-0 backdrop-blur-sm sm:items-center sm:p-5"
      onClick={onClose}
    >
      <div
        className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-t-2xl border-t border-[#26292e] bg-black p-4 pb-8 shadow-2xl sm:rounded-lg sm:border sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Robinhood Stock Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 select-none">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#8c939a]">
              <span className="text-white">{symbol}</span>
              <span>·</span>
              <span className="truncate">{resolvedSector}</span>
              {(detail?.splits_applied?.length || position?.splits_applied?.length) ? (
                <span className="rounded bg-[#00C805]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#00C805]">
                  Split {(detail?.splits_applied?.[0] ?? position?.splits_applied?.[0])?.label} ajustado
                </span>
              ) : null}
              {!position && (
                <span className="rounded bg-[#1a1d21] px-1.5 py-0.5 text-[10px] text-[#9ba3ab]">
                  Fuera de cartera
                </span>
              )}
            </div>
            <div className="mt-1 flex items-center gap-2.5">
              <CompanyLogo symbol={symbol} domain={position?.website_domain} size={30} />
              <h2 className="truncate text-xl font-bold tracking-tight text-white sm:text-2xl">
                {resolvedName}
              </h2>
            </div>
            <div className="mt-2 text-[30px] font-bold leading-none tracking-[-0.03em] text-white tabular-nums sm:text-[34px]">
              {displayedPrice > 0 ? formatCurrency(displayedPrice, currency) : '—'}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px] tabular-nums">
              <span className="font-semibold" style={{ color: accentColor }}>
                {formatPct(displayedPct)}
              </span>
              <span className="text-[#8c939a]">{displayedCaption}</span>
              {last && showBenchmark && last.benchmark_pct !== null && (
                <span className="text-xs text-[#8c939a]">
                  · {benchmarkLabel}:{' '}
                  <strong className="font-medium text-[#60a5fa]">
                    {formatPct(last.benchmark_pct)}
                  </strong>
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-full p-2 text-[#8c939a] transition hover:bg-[#1a1d21] hover:text-white"
            aria-label="Cerrar detalle"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {(onCompareSymbol || onBuySymbol) && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {onCompareSymbol && (
              <button
                type="button"
                onClick={handleCompareClick}
                disabled={comparing || comparedDone}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#26292e] bg-[#121417] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:border-[#4b525a] disabled:opacity-60"
              >
                <TrendingUp className="h-3.5 w-3.5 text-[#60a5fa]" />
                <span>{comparedDone ? 'Agregado a gráfica' : 'Comparar en gráfica'}</span>
              </button>
            )}
            {onBuySymbol && (
              <button
                type="button"
                onClick={() => onBuySymbol(symbol, liveQuotePrice > 0 ? liveQuotePrice : undefined)}
                className="inline-flex items-center gap-1 rounded-full bg-[#00C805] px-4 py-1.5 text-xs font-bold text-black transition hover:opacity-90"
              >
                <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
                <span>Comprar</span>
              </button>
            )}
          </div>
        )}

        {/* Gridless Robinhood Stock Chart with Pulsing Buy/Sell Dots */}
        <div className="mt-4 h-56 w-full sm:mt-5 sm:h-64">
          {loading ? (
            <div className="flex h-full items-center justify-center text-sm text-[#8c939a]">
              Cargando histórico de {symbol}...
            </div>
          ) : enrichedSeries.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-[#8c939a]">
              Sin datos históricos disponibles para {symbol} en este periodo.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={enrichedSeries}
                margin={{ top: 14, right: 12, left: 12, bottom: 10 }}
                onMouseMove={(state) => {
                  const payload = state?.activePayload?.[0]?.payload as EnrichedPoint | undefined
                  if (payload) setHoveredPoint(payload)
                }}
                onMouseLeave={() => setHoveredPoint(null)}
              >
                <XAxis dataKey="ts" hide />
                <YAxis domain={yDomain} hide />
                <ReferenceLine y={0} stroke="#434950" strokeDasharray="2 4" />
                <Tooltip
                  cursor={{ stroke: '#525860', strokeWidth: 1 }}
                  content={
                    <AssetChartTooltip
                      symbol={symbol}
                      benchmarkLabel={benchmarkLabel}
                      currency={currency}
                      accentColor={accentColor}
                    />
                  }
                />
                {showBenchmark && (
                  <Line
                    type="monotone"
                    dataKey="benchmark_pct"
                    stroke="#60a5fa"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                )}
                <Line
                  type="monotone"
                  dataKey="asset_pct"
                  stroke={accentColor}
                  strokeWidth={2}
                  dot={renderTradeDot}
                  activeDot={{ r: 5, fill: accentColor, stroke: '#000000', strokeWidth: 2 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Robinhood Bottom Timeframe Bar */}
        <div className="mt-1 flex flex-col gap-2 border-b border-[#26292e] sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <div className="flex w-full items-center justify-between sm:w-auto sm:justify-start sm:gap-2">
            {DETAIL_TIMEFRAMES.map((tf) => {
              const active = timeframe === tf.id
              return (
                <button
                  key={tf.id}
                  type="button"
                  onClick={() => setTimeframe(tf.id)}
                  style={
                    active
                      ? { color: accentColor, borderBottomColor: accentColor }
                      : undefined
                  }
                  className={`border-b-2 px-1 pb-2.5 pt-1 text-[12px] font-bold transition sm:px-2 sm:text-[13px] ${
                    active ? '' : 'border-transparent text-white hover:text-[#9ba3ab]'
                  }`}
                >
                  {tf.label}
                </button>
              )
            })}
          </div>

          <div className="flex items-center justify-end gap-3 pb-2 text-xs">
            <button
              type="button"
              onClick={() => setShowBenchmark((v) => !v)}
              className={`font-semibold transition ${
                showBenchmark ? 'text-[#60a5fa]' : 'text-[#6c737a] hover:text-white'
              }`}
            >
              vs {benchmarkLabel}
            </button>
            <span className="text-[#26292e]">|</span>
            <button
              type="button"
              onClick={() => setShowTradeDots((v) => !v)}
              className={`font-semibold transition ${
                showTradeDots ? 'text-white' : 'text-[#6c737a] hover:text-white'
              }`}
            >
              Puntos {showTradeDots ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>

        {/* Pulsing trade dots legend */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5 text-[#d4d8dd]">
              <span className="relative flex h-2.5 w-2.5 items-center justify-center">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#00C805] opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#00C805]" />
              </span>
              Compra ({plottedBuyCount})
            </span>

            <span className="inline-flex items-center gap-1.5 text-[#d4d8dd]">
              <span className="relative flex h-2.5 w-2.5 items-center justify-center">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#FF5000] opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#FF5000]" />
              </span>
              Venta ({plottedSellCount})
            </span>
          </div>

          {hiddenTradeCount > 0 && timeframe !== 'ALL' && (
            <button
              type="button"
              onClick={() => setTimeframe('ALL')}
              className="text-xs font-semibold text-[#00C805] hover:underline"
            >
              +{hiddenTradeCount}{' '}
              {hiddenTradeCount === 1 ? 'operación en otro periodo' : 'operaciones en otros periodos'} · Ver Todo
            </button>
          )}
        </div>

        {/* Classic Robinhood "Your Position" Box (only if owned) */}
        {position && (
          <div className="mt-6 rounded-md border border-[#26292e] bg-[#121417] p-5">
            <div className="text-[14px] font-bold text-white">Tu posición en {position.symbol}</div>
            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4 tabular-nums">
              <div>
                <div className="text-xs text-[#8c939a]">Títulos</div>
                <div className="mt-1 text-base font-bold text-white">
                  {formatShares(position.shares)}
                </div>
              </div>
              <div>
                <div className="text-xs text-[#8c939a]">Valor de mercado</div>
                <div className="mt-1 text-base font-bold text-white">
                  {formatCurrency(position.market_value, currency)}
                </div>
                <div className="text-[11px] text-[#8c939a]">
                  {position.weight_pct.toFixed(1)}% de cartera
                </div>
              </div>
              <div>
                <div className="text-xs text-[#8c939a]">Costo promedio</div>
                <div className="mt-1 text-base font-bold text-white">
                  {formatCurrency(position.avg_cost, currency)}
                </div>
              </div>
              <div>
                <div className="text-xs text-[#8c939a]">Retorno total</div>
                <div
                  className="mt-1 text-base font-bold"
                  style={{ color: position.unrealized_pnl >= 0 ? '#00C805' : '#FF5000' }}
                >
                  {formatSignedCurrency(position.unrealized_pnl, currency)}
                </div>
                <div
                  className="text-[11px] font-semibold"
                  style={{ color: position.unrealized_pct >= 0 ? '#00C805' : '#FF5000' }}
                >
                  {formatPct(position.unrealized_pct)}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Flat History Table (if there are any transactions for this symbol) */}
        {(detail?.transactions?.length ?? 0) > 0 && (
          <div className="mt-6">
            <h3 className="text-[15px] font-bold text-white">Historial en {symbol}</h3>
            <div className="mt-2.5 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#26292e] text-[11px] uppercase tracking-wider text-[#8c939a]">
                  <tr>
                    <th className="pb-2.5 font-semibold">Fecha</th>
                    <th className="pb-2.5 font-semibold">Tipo</th>
                    <th className="pb-2.5 text-right font-semibold">Títulos</th>
                    <th className="pb-2.5 text-right font-semibold">Precio / Monto</th>
                    <th className="pb-2.5 pl-4 font-semibold">Notas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1e2125]">
                  {(detail?.transactions ?? []).map((tx) => {
                    const isBuy = tx.type === 'BUY'
                    const isSell = tx.type === 'SELL'
                    return (
                      <tr key={tx.id} className="hover:bg-[#121417]">
                        <td className="py-3 text-[#d4d8dd] tabular-nums">{tx.date}</td>
                        <td className="py-3">
                          <span
                            style={{
                              color: isBuy ? '#00C805' : isSell ? '#FF5000' : '#60a5fa',
                            }}
                            className="inline-flex items-center gap-1.5 font-bold"
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{
                                backgroundColor: isBuy ? '#00C805' : isSell ? '#FF5000' : '#60a5fa',
                              }}
                            />
                            {isBuy ? 'COMPRA' : isSell ? 'VENTA' : tx.type}
                          </span>
                        </td>
                        <td className="py-3 text-right text-[#d4d8dd] tabular-nums">
                          {tx.shares > 0 ? formatShares(tx.shares) : '—'}
                        </td>
                        <td className="py-3 text-right font-semibold text-white tabular-nums">
                          {formatCurrency(tx.price, tx.currency || 'USD')}
                        </td>
                        <td className="py-3 pl-4 text-[#8c939a]">{tx.notes || '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
