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
import {
  AlertTriangle,
  Bell,
  BookOpen,
  Calendar,
  DollarSign,
  ExternalLink,
  Maximize2,
  MessageCircle,
  Minimize2,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react'
import { api } from '../api'
import type {
  AssetDetailResponse,
  CompanyProfile,
  Position,
  Timeframe,
  Transaction,
} from '../types'
import { formatCurrency, formatPct, formatShares, formatSignedCurrency } from '../utils/format'
import { CompanyLogo } from './CompanyLogo'
import { EarningsAnalysisPanel } from './EarningsAnalysisPanel'

const DETAIL_TIMEFRAMES: Array<{ id: Timeframe; label: string; caption: string }> = [
  { id: '1D', label: '1D', caption: 'Hoy' },
  { id: '1W', label: '1S', caption: 'Última semana' },
  { id: '1M', label: '1M', caption: 'Último mes' },
  { id: '3M', label: '3M', caption: 'Últimos 3 meses' },
  { id: '6M', label: '6M', caption: 'Últimos 6 meses' },
  { id: 'YTD', label: 'YTD', caption: 'En el año' },
  { id: '1Y', label: '1A', caption: 'Último año' },
  { id: '5Y', label: '5A', caption: 'Últimos 5 años' },
  { id: 'ALL', label: 'Máx', caption: 'Histórico máximo' },
]

interface EnrichedPoint {
  ts: string
  price: number
  asset_pct: number
  benchmark_pct: number | null
  session?: 'pre' | 'regular' | 'post'
  buys: Transaction[]
  sells: Transaction[]
}

interface LotPerformance {
  tx: Transaction
  investedDisplay: number
  currentValDisplay: number
  pnlDisplay: number
  pnlPct: number
  unitPriceDisplay: number
}

interface SellPerformance {
  tx: Transaction
  costRemovedDisplay: number
  proceedsDisplay: number
  realizedDisplay: number
  realizedPct: number
  unitPriceDisplay: number
}

interface Props {
  symbol: string
  initialName?: string
  position?: Position | null
  portfolioId?: number | null
  currency: string
  benchmark: string
  onCompareSymbol?: (symbol: string, name: string) => Promise<void>
  onBuySymbol?: (symbol: string, price?: number) => void
  onSetAlert?: (symbol: string, price?: number) => void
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

interface CustomTooltipProps {
  active?: boolean
  payload?: Array<{ payload: EnrichedPoint }>
  symbol: string
  benchmarkLabel: string
  currency: string
  accentColor: string
  lotMap: Map<number, LotPerformance>
}

const AssetChartTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  symbol,
  benchmarkLabel,
  currency,
  accentColor,
  lotMap,
}) => {
  if (!active || !payload || payload.length === 0) return null
  const pt = payload[0]?.payload
  if (!pt) return null

  const trades = [...pt.buys, ...pt.sells]

  return (
    <div className="min-w-[215px] rounded-md border border-[#3a3f47] bg-[#121417]/95 p-3 text-xs text-white shadow-2xl">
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
            const lot = isBuy ? lotMap.get(tx.id) : undefined
            return (
              <div
                key={tx.id}
                style={{
                  borderColor: isBuy ? 'rgba(0,200,5,0.35)' : 'rgba(255,80,0,0.35)',
                  backgroundColor: isBuy ? 'rgba(0,200,5,0.1)' : 'rgba(255,80,0,0.1)',
                }}
                className="rounded border px-2 py-1.5"
              >
                <div className="flex items-center justify-between gap-2">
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
                    {formatShares(tx.shares)} ×{' '}
                    {formatCurrency(lot ? lot.unitPriceDisplay : tx.price, currency)}
                  </span>
                </div>
                {lot && (
                  <div className="mt-1 flex items-center justify-between gap-2 text-[10px] tabular-nums">
                    <span className="text-[#9ba3ab]">Rendimiento hoy:</span>
                    <span
                      className="font-bold"
                      style={{ color: lot.pnlDisplay >= 0 ? '#00C805' : '#FF5000' }}
                    >
                      {formatSignedCurrency(lot.pnlDisplay, currency)} ({formatPct(lot.pnlPct)})
                    </span>
                  </div>
                )}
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
  portfolioId,
  currency,
  benchmark,
  onCompareSymbol,
  onBuySymbol,
  onSetAlert,
  onClose,
}) => {
  const [modalTab, setModalTab] = useState<'chart' | 'business' | 'earnings_ai'>('chart')
  const [timeframe, setTimeframe] = useState<Timeframe>('1Y')
  const [detail, setDetail] = useState<AssetDetailResponse | null>(null)
  const [profile, setProfile] = useState<CompanyProfile | null>(null)
  const [loadingProfile, setLoadingProfile] = useState(true)
  const [loading, setLoading] = useState(true)
  const [showTradeDots, setShowTradeDots] = useState(true)
  const [showBenchmark, setShowBenchmark] = useState(true)
  const [includePrePost, setIncludePrePost] = useState(true)
  const [hoveredPoint, setHoveredPoint] = useState<EnrichedPoint | null>(null)
  const [selectedTxId, setSelectedTxId] = useState<number | null>(null)
  const [comparing, setComparing] = useState(false)
  const [comparedDone, setComparedDone] = useState(false)
  const [chartExpanded, setChartExpanded] = useState(false)
  const [zoomRange, setZoomRange] = useState<[number, number] | null>(null)
  const [dragStartIdx, setDragStartIdx] = useState<number | null>(null)
  const [dragEndIdx, setDragEndIdx] = useState<number | null>(null)
  const [chatMessages, setChatMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([])
  const [chatInput, setChatInput] = useState('')
  const [chatLoading, setChatLoading] = useState(false)

  useEffect(() => {
    let active = true
    setLoadingProfile(true)
    setProfile(null)
    setChatMessages([])
    setChatInput('')
    api
      .getAssetProfile(symbol)
      .then((res) => {
        if (active) setProfile(res)
      })
      .catch(() => {
        if (active) setProfile(null)
      })
      .finally(() => {
        if (active) setLoadingProfile(false)
      })
    return () => {
      active = false
    }
  }, [symbol])

  useEffect(() => {
    let active = true
    setLoading(true)
    setHoveredPoint(null)
    setZoomRange(null)
    setDragStartIdx(null)
    setDragEndIdx(null)
    api
      .getAssetDetail(symbol, timeframe, benchmark, portfolioId, includePrePost)
      .then((res) => {
        if (active) setDetail(res)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [symbol, timeframe, benchmark, portfolioId, includePrePost])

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

  const visibleSeries = useMemo(() => {
    if (!zoomRange || enrichedSeries.length === 0) return enrichedSeries
    const [rawStart, rawEnd] = zoomRange
    const start = Math.max(0, Math.min(rawStart, enrichedSeries.length - 1))
    const end = Math.max(start + 1, Math.min(rawEnd, enrichedSeries.length - 1))
    const slice = enrichedSeries.slice(start, end + 1)
    if (slice.length === 0) return enrichedSeries

    const baseAssetFactor = 1 + slice[0].asset_pct / 100
    const firstBench = slice.find((p) => p.benchmark_pct !== null)?.benchmark_pct ?? null
    const baseBenchFactor = firstBench !== null ? 1 + firstBench / 100 : null

    return slice.map((pt) => ({
      ...pt,
      asset_pct:
        baseAssetFactor > 0
          ? Number((((1 + pt.asset_pct / 100) / baseAssetFactor - 1) * 100).toFixed(2))
          : pt.asset_pct,
      benchmark_pct:
        pt.benchmark_pct !== null && baseBenchFactor !== null && baseBenchFactor > 0
          ? Number((((1 + pt.benchmark_pct / 100) / baseBenchFactor - 1) * 100).toFixed(2))
          : pt.benchmark_pct,
    }))
  }, [enrichedSeries, zoomRange])

  const hasExtendedSessions = useMemo(
    () =>
      timeframe === '1D' &&
      visibleSeries.some((p) => p.session === 'pre' || p.session === 'post'),
    [timeframe, visibleSeries],
  )

  const chartSeries = useMemo(() => {
    if (!hasExtendedSessions) return visibleSeries
    return visibleSeries.map((pt, idx) => {
      const prev = visibleSeries[idx - 1]
      const next = visibleSeries[idx + 1]
      const sess = pt.session ?? 'regular'
      const isPre =
        sess === 'pre' ||
        (sess === 'regular' && (prev?.session === 'pre' || next?.session === 'pre'))
      const isPost =
        sess === 'post' ||
        (sess === 'regular' && (prev?.session === 'post' || next?.session === 'post'))
      return {
        ...pt,
        _reg_pct: sess === 'regular' ? pt.asset_pct : null,
        _pre_pct: isPre ? pt.asset_pct : null,
        _post_pct: isPost ? pt.asset_pct : null,
      }
    })
  }, [visibleSeries, hasExtendedSessions])

  const preSpan = useMemo(() => {
    if (!hasExtendedSessions) return null
    const pts = visibleSeries.filter((p) => p.session === 'pre')
    if (pts.length < 2) return null
    return { x1: pts[0].ts, x2: pts[pts.length - 1].ts }
  }, [hasExtendedSessions, visibleSeries])

  const postSpan = useMemo(() => {
    if (!hasExtendedSessions) return null
    const pts = visibleSeries.filter((p) => p.session === 'post')
    if (pts.length < 2) return null
    return { x1: pts[0].ts, x2: pts[pts.length - 1].ts }
  }, [hasExtendedSessions, visibleSeries])

  const last = visibleSeries[visibleSeries.length - 1]
  const firstVisible = visibleSeries[0]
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

  // Compute per-purchase (BUY lot) and per-sale (SELL realized) performance cleanly in USD and display currency
  const { lotPerformances, lotMap, sellMap, bestBuyId, maxAbsLotPct } = useMemo(() => {
    const rawQuoteUsd = detail?.quote?.price
    const fxRate =
      position && rawQuoteUsd && rawQuoteUsd > 0 ? position.current_price / rawQuoteUsd : 1
    const currentUsd =
      rawQuoteUsd && rawQuoteUsd > 0
        ? rawQuoteUsd
        : fxRate > 0 && liveQuotePrice > 0
          ? liveQuotePrice / fxRate
          : 0

    const txsChrono = [...(detail?.transactions ?? [])].sort(
      (a, b) => a.date.localeCompare(b.date) || a.id - b.id
    )
    const lots: LotPerformance[] = []
    const buyMap = new Map<number, LotPerformance>()
    const sMap = new Map<number, SellPerformance>()

    let bestId: number | null = null
    let bestPct = -Infinity
    let maxAbs = 10

    let runningShares = 0
    let runningCostUsd = 0

    for (const tx of txsChrono) {
      if (tx.type === 'BUY' && tx.shares > 0) {
        const investedUsd = tx.shares * tx.price + (tx.fee || 0)
        runningShares += tx.shares
        runningCostUsd += investedUsd

        const currentValUsd = tx.shares * currentUsd
        const pnlUsd = currentValUsd - investedUsd
        const pnlPct = investedUsd > 1e-9 ? (pnlUsd / investedUsd) * 100 : 0

        const lot: LotPerformance = {
          tx,
          investedDisplay: investedUsd * fxRate,
          currentValDisplay: currentValUsd * fxRate,
          pnlDisplay: pnlUsd * fxRate,
          pnlPct,
          unitPriceDisplay: tx.price * fxRate,
        }
        lots.push(lot)
        buyMap.set(tx.id, lot)

        if (pnlPct > bestPct) {
          bestPct = pnlPct
          bestId = tx.id
        }
        if (Math.abs(pnlPct) > maxAbs) {
          maxAbs = Math.abs(pnlPct)
        }
      } else if (tx.type === 'SELL' && tx.shares > 0) {
        const sellShares = runningShares > 0 ? Math.min(tx.shares, runningShares) : 0
        const avgCostUsd = runningShares > 0 ? runningCostUsd / runningShares : 0
        const costRemovedUsd = sellShares * avgCostUsd
        const proceedsUsd = tx.shares * tx.price - (tx.fee || 0)
        const realizedUsd = proceedsUsd - costRemovedUsd
        const realizedPct = costRemovedUsd > 1e-9 ? (realizedUsd / costRemovedUsd) * 100 : 0

        runningShares = Math.max(0, runningShares - sellShares)
        runningCostUsd = Math.max(0, runningCostUsd - costRemovedUsd)

        sMap.set(tx.id, {
          tx,
          costRemovedDisplay: costRemovedUsd * fxRate,
          proceedsDisplay: proceedsUsd * fxRate,
          realizedDisplay: realizedUsd * fxRate,
          realizedPct,
          unitPriceDisplay: tx.price * fxRate,
        })

        if (Math.abs(realizedPct) > maxAbs) {
          maxAbs = Math.abs(realizedPct)
        }
      }
    }

    return {
      lotPerformances: lots,
      lotMap: buyMap,
      sellMap: sMap,
      bestBuyId: lots.length >= 2 ? bestId : null,
      maxAbsLotPct: maxAbs,
    }
  }, [detail, position, liveQuotePrice])

  const selectedLot = selectedTxId !== null ? lotMap.get(selectedTxId) ?? null : null

  // Compute reference line Y (% relative to series[0].price) when user clicks a specific purchase
  const selectedEntryPct = useMemo<number | null>(() => {
    if (!selectedLot || visibleSeries.length === 0) return null
    const basePrice = visibleSeries[0]?.price
    if (!basePrice || basePrice <= 0) return null
    return ((selectedLot.unitPriceDisplay / basePrice) - 1) * 100
  }, [selectedLot, visibleSeries])

  const displayedPrice = hoveredPoint ? hoveredPoint.price : liveQuotePrice
  const displayedPct = hoveredPoint
    ? hoveredPoint.asset_pct
    : zoomRange !== null
      ? last?.asset_pct ?? computedDayPct
      : timeframe === '1D'
        ? computedDayPct
        : last?.asset_pct ?? computedDayPct
  const displayedCaption = hoveredPoint
    ? `${formatScrubDate(hoveredPoint.ts)}${
        hoveredPoint.session === 'pre'
          ? ' · Pre-mercado'
          : hoveredPoint.session === 'post'
            ? ' · Post-mercado'
            : hoveredPoint.session === 'regular' && timeframe === '1D'
              ? ' · Mercado regular'
              : ''
      }`
    : zoomRange !== null && firstVisible && last
      ? `Zoom: ${formatScrubDate(firstVisible.ts)} – ${formatScrubDate(last.ts)}`
      : activeTfMeta.caption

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

  const handleAskQuestion = async (overrideText?: string) => {
    const q = (overrideText ?? chatInput).trim()
    if (!q || chatLoading) return
    const nextHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [
      ...chatMessages,
      { role: 'user', content: q },
    ]
    setChatMessages(nextHistory)
    if (!overrideText) setChatInput('')
    setChatLoading(true)
    try {
      const res = await api.askAssetQuestion(symbol, q, chatMessages)
      setChatMessages([...nextHistory, { role: 'assistant', content: res.answer }])
    } catch {
      setChatMessages([
        ...nextHistory,
        { role: 'assistant', content: 'No pude responder en este momento. Intenta de nuevo.' },
      ])
    } finally {
      setChatLoading(false)
    }
  }

  const yDomain = useMemo<[number, number] | ['auto', 'auto']>(() => {
    if (visibleSeries.length === 0) return ['auto', 'auto']
    const vals: number[] = []
    for (const p of visibleSeries) {
      vals.push(p.asset_pct)
      if (showBenchmark && p.benchmark_pct !== null) vals.push(p.benchmark_pct)
    }
    if (selectedEntryPct !== null && Number.isFinite(selectedEntryPct)) {
      vals.push(selectedEntryPct)
    }
    const min = Math.min(0, ...vals)
    const max = Math.max(0, ...vals)
    const pad = Math.max((max - min) * 0.14, 1.5)
    return [min - pad, max + pad]
  }, [visibleSeries, showBenchmark, selectedEntryPct])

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
    const isBuySelected =
      selectedTxId !== null && payload.buys.some((tx) => tx.id === selectedTxId)

    return (
      <g key={`tx-marker-${index}`} style={{ pointerEvents: 'none' }}>
        {hasBuy && (
          <g>
            {isBuySelected && (
              <circle
                cx={both ? cx - 4.5 : cx}
                cy={cy}
                r={9}
                fill="none"
                stroke="#ffffff"
                strokeWidth={1.8}
              />
            )}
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
              r={isBuySelected ? 5.2 : 4.2}
              fill="#00C805"
              stroke={isBuySelected ? '#ffffff' : '#000000'}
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
        className={`max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border-t border-[#26292e] bg-black p-4 pb-8 shadow-2xl transition-all sm:rounded-lg sm:border sm:p-6 ${
          chartExpanded ? 'max-w-6xl' : 'max-w-4xl'
        }`}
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
            {detail?.quote?.extended_price &&
              detail.quote.extended_price > 0 &&
              detail.quote.price &&
              detail.quote.price > 0 && (() => {
                const rawUsd = detail.quote.price
                const fx =
                  position && rawUsd > 0 ? position.current_price / rawUsd : 1
                const extDisp = detail.quote.extended_price * fx
                const extPct = ((detail.quote.extended_price / rawUsd) - 1) * 100
                const extUp = extPct >= 0
                return (
                  <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-[#26292e] bg-[#121417] px-2.5 py-0.5 text-[11px] tabular-nums">
                    <span className="font-semibold text-[#8c939a]">
                      {detail.quote.extended_session === 'pre' ? 'Pre-market:' : 'Post-market:'}
                    </span>
                    <span className="font-bold text-white">
                      {formatCurrency(extDisp, currency)}
                    </span>
                    <span
                      className="font-semibold"
                      style={{ color: extUp ? '#00C805' : '#FF5000' }}
                    >
                      ({formatPct(extPct)})
                    </span>
                  </div>
                )
              })()}
            {detail?.earnings?.earnings_date && (
              <div className="mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-full border border-[#26292e] bg-[#121417] px-3 py-1 text-[11px] text-[#d4d8dd]">
                <Calendar className="h-3.5 w-3.5 text-[#fbbf24]" />
                <span className="font-medium text-[#8c939a]">Próximo reporte:</span>
                <span className="font-semibold text-white">
                  {new Date(`${detail.earnings.earnings_date}T12:00:00`).toLocaleDateString('es-MX', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })}
                </span>
                {detail.earnings.days_until !== null && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                      detail.earnings.days_until === 0
                        ? 'bg-[#00C805]/20 text-[#00C805]'
                        : detail.earnings.days_until > 0 && detail.earnings.days_until <= 14
                          ? 'bg-[#f59e0b]/20 text-[#fbbf24]'
                          : 'bg-[#26292e] text-[#d4d8dd]'
                    }`}
                  >
                    {detail.earnings.days_until === 0
                      ? 'Hoy'
                      : detail.earnings.days_until === 1
                        ? 'Mañana'
                        : detail.earnings.days_until > 1
                          ? `En ${detail.earnings.days_until} días`
                          : `Hace ${Math.abs(detail.earnings.days_until)} días`}
                  </span>
                )}
                {detail.earnings.eps_estimate !== null && (
                  <span className="text-[#8c939a] tabular-nums">
                    · Est. EPS ${detail.earnings.eps_estimate.toFixed(2)}
                  </span>
                )}
              </div>
            )}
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

        {(onCompareSymbol || onBuySymbol || onSetAlert) && (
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
            {onSetAlert && (
              <button
                type="button"
                onClick={() => onSetAlert(symbol, liveQuotePrice > 0 ? liveQuotePrice : undefined)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#26292e] bg-[#121417] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:border-[#00C805]/60 hover:text-[#00C805]"
              >
                <Bell className="h-3.5 w-3.5 text-[#00C805]" />
                <span>Alerta de precio</span>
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

        {/* Modal View Tabs: Gráfica y compras | Sobre el negocio */}
        <div className="mt-4 flex items-center gap-6 border-b border-[#26292e]">
          <button
            type="button"
            onClick={() => setModalTab('chart')}
            style={
              modalTab === 'chart'
                ? { color: accentColor, borderBottomColor: accentColor }
                : undefined
            }
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-[13px] font-bold transition ${
              modalTab === 'chart'
                ? ''
                : 'border-transparent text-[#8c939a] hover:text-white'
            }`}
          >
            <TrendingUp className="h-4 w-4" />
            <span>Gráfica y compras</span>
          </button>
          <button
            type="button"
            onClick={() => setModalTab('business')}
            style={
              modalTab === 'business'
                ? { color: '#00C805', borderBottomColor: '#00C805' }
                : undefined
            }
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-[13px] font-bold transition ${
              modalTab === 'business'
                ? ''
                : 'border-transparent text-[#8c939a] hover:text-white'
            }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>Sobre el negocio</span>
          </button>
          <button
            type="button"
            onClick={() => setModalTab('earnings_ai')}
            style={
              modalTab === 'earnings_ai'
                ? { color: '#00C805', borderBottomColor: '#00C805' }
                : undefined
            }
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-[13px] font-bold transition ${
              modalTab === 'earnings_ai'
                ? ''
                : 'border-transparent text-[#8c939a] hover:text-white'
            }`}
          >
            <Sparkles className="h-4 w-4" />
            <span>Reporte e IA</span>
          </button>
        </div>

        {modalTab === 'earnings_ai' ? (
          <EarningsAnalysisPanel symbol={symbol} />
        ) : modalTab === 'business' ? (
          <div className="mt-5 space-y-5">
            {loadingProfile ? (
              <div className="rounded-md border border-[#26292e] bg-[#121417] p-8 text-center text-sm text-[#8c939a]">
                Preparando ficha del negocio de {symbol}...
              </div>
            ) : !profile ? (
              <div className="rounded-md border border-[#26292e] bg-[#121417] p-8 text-center text-sm text-[#8c939a]">
                No se pudo cargar la descripción de {symbol}.
              </div>
            ) : (
              <>
                {/* Hero Business Summary Card */}
                <div className="rounded-md border border-[#26292e] bg-[#121417] p-4 sm:p-5">
                  <div className="text-[16px] font-bold leading-snug text-white sm:text-[18px]">
                    {profile.tagline}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                    {profile.business_model && (
                      <span className="rounded-full border border-[#00C805]/30 bg-[#00C805]/10 px-2.5 py-0.5 text-[#00C805]">
                        {profile.business_model}
                      </span>
                    )}
                    {profile.sector && (
                      <span className="rounded-full border border-[#26292e] bg-black px-2.5 py-0.5 text-[#d4d8dd]">
                        {profile.sector}
                      </span>
                    )}
                    {profile.country && (
                      <span className="rounded-full border border-[#26292e] bg-black px-2.5 py-0.5 text-[#9ba3ab]">
                        {profile.country}
                      </span>
                    )}
                    <span className="rounded-full border border-[#26292e] bg-black px-2.5 py-0.5 text-[#9ba3ab]">
                      {profile.quote_type === 'ETF' ? 'Fondo ETF' : 'Acción individual'}
                    </span>
                  </div>

                  <p className="mt-4 text-[13px] leading-relaxed text-[#d4d8dd] sm:text-sm">
                    {profile.summary}
                  </p>
                </div>

                {/* How It Makes Money */}
                {profile.how_it_makes_money.length > 0 && (
                  <div>
                    <div className="flex items-center gap-2 text-[14px] font-bold text-white">
                      <DollarSign className="h-4 w-4 text-[#00C805]" />
                      <h3>¿Cómo gana dinero?</h3>
                    </div>
                    <div className="mt-3 space-y-2.5">
                      {profile.how_it_makes_money.map((item, idx) => (
                        <div
                          key={idx}
                          className="flex items-start gap-3 rounded-md border border-[#26292e] bg-[#121417] p-3.5"
                        >
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#00C805]/15 text-xs font-bold text-[#00C805]">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="text-[13px] font-bold text-white">{item.title}</div>
                            <p className="mt-0.5 text-xs leading-relaxed text-[#9ba3ab]">
                              {item.detail}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Moat + Risks Grid */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {profile.moat && (
                    <div className="rounded-md border border-[#26292e] border-l-2 border-l-[#00C805] bg-[#121417] p-4">
                      <div className="flex items-center gap-2 text-[13px] font-bold text-[#00C805]">
                        <ShieldCheck className="h-4 w-4 shrink-0" />
                        <span>Por qué es fuerte (Ventaja competitiva)</span>
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-[#d4d8dd]">{profile.moat}</p>
                    </div>
                  )}

                  {profile.risks.length > 0 && (
                    <div className="rounded-md border border-[#26292e] border-l-2 border-l-[#FF5000] bg-[#121417] p-4">
                      <div className="flex items-center gap-2 text-[13px] font-bold text-[#FF5000]">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        <span>Puntos a vigilar (Riesgos clave)</span>
                      </div>
                      <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#d4d8dd]">
                        {profile.risks.map((risk, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#FF5000]" />
                            <span>{risk}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Interactive AI Q&A Box for learning & questions */}
                <div className="rounded-md border border-[#26292e] bg-[#121417] p-4">
                  <div className="flex items-center gap-2 text-[14px] font-bold text-white">
                    <MessageCircle className="h-4 w-4 text-[#00C805]" />
                    <h3>Pregúntale a la IA sobre {symbol}</h3>
                  </div>
                  <p className="mt-1 text-xs text-[#8c939a]">
                    Pregunta cualquier duda en lenguaje sencillo: qué hace, cómo gana dinero, riesgos o ejemplos cotidianos.
                  </p>

                  {chatMessages.length === 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {[
                        '¿Cómo me lo explicarías con un ejemplo sencillo?',
                        '¿Por qué podría subir o bajar esta acción?',
                        '¿Qué riesgos tiene a largo plazo?',
                      ].map((suggestion) => (
                        <button
                          key={suggestion}
                          type="button"
                          onClick={() => void handleAskQuestion(suggestion)}
                          disabled={chatLoading}
                          className="rounded-full border border-[#26292e] bg-[#0b0d0f] px-3 py-1 text-[11px] font-medium text-[#d4d8dd] transition hover:border-[#00C805]/60 hover:text-white disabled:opacity-50"
                        >
                          {suggestion}
                        </button>
                      ))}
                    </div>
                  )}

                  {chatMessages.length > 0 && (
                    <div className="mt-3 max-h-72 space-y-2.5 overflow-y-auto pr-1">
                      {chatMessages.map((msg, idx) => (
                        <div
                          key={idx}
                          className={`rounded-md px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
                            msg.role === 'user'
                              ? 'ml-8 border border-[#00C805]/30 bg-[#00C805]/10 text-white'
                              : 'mr-4 border border-[#26292e] bg-[#0b0d0f] text-[#d4d8dd]'
                          }`}
                        >
                          <div className="mb-0.5 text-[10px] font-bold uppercase tracking-wider text-[#8c939a]">
                            {msg.role === 'user' ? 'Tu pregunta' : `IA · ${symbol}`}
                          </div>
                          {msg.content}
                        </div>
                      ))}
                      {chatLoading && (
                        <div className="mr-4 rounded-md border border-[#26292e] bg-[#0b0d0f] px-3 py-2 text-xs text-[#8c939a]">
                          Pensando respuesta clara sobre {symbol}...
                        </div>
                      )}
                    </div>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      void handleAskQuestion()
                    }}
                    className="mt-3 flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder={`Escribe cualquier pregunta sobre ${resolvedName}...`}
                      disabled={chatLoading}
                      className="min-w-0 flex-1 rounded-full border border-[#26292e] bg-[#0b0d0f] px-3.5 py-2 text-xs text-white placeholder-[#6c737a] outline-none transition focus:border-[#00C805]"
                    />
                    <button
                      type="submit"
                      disabled={chatLoading || !chatInput.trim()}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#00C805] px-4 py-2 text-xs font-bold text-black transition hover:opacity-90 disabled:opacity-40"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Preguntar</span>
                    </button>
                  </form>
                </div>

                {/* Footer with website + source badge */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1e2125] pt-3 text-[11px] text-[#6c737a]">
                  <span>
                    {profile.source === 'curated'
                      ? 'Ficha editorial simplificada'
                      : profile.source === 'ai'
                        ? 'Ficha generada con IA · Guardada en tu base de datos'
                        : 'Resumen básico · Agrega GEMINI_API_KEY en Render para fichas automáticas de cualquier acción'}
                  </span>
                  {profile.website_domain && (
                    <a
                      href={`https://${profile.website_domain}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#9ba3ab] transition hover:text-white"
                    >
                      <span>{profile.website_domain}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </>
            )}
          </div>
        ) : (
          <>
        {/* Selected lot banner */}
        {selectedLot && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#00C805]/35 bg-[#00C805]/10 px-3 py-2 text-xs tabular-nums">
            <div className="text-white">
              Entrada del <strong>{formatScrubDate(selectedLot.tx.date)}</strong> a{' '}
              <strong>{formatCurrency(selectedLot.unitPriceDisplay, currency)}</strong> → Hoy:{' '}
              <strong
                style={{ color: selectedLot.pnlDisplay >= 0 ? '#00C805' : '#FF5000' }}
              >
                {formatSignedCurrency(selectedLot.pnlDisplay, currency)} (
                {formatPct(selectedLot.pnlPct)})
              </strong>
            </div>
            <button
              type="button"
              onClick={() => setSelectedTxId(null)}
              className="text-[11px] font-semibold text-[#9ba3ab] hover:text-white"
            >
              Quitar línea
            </button>
          </div>
        )}

        {/* Gridless Stock Chart with Drag-to-Zoom & Pulsing Buy/Sell Dots */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="text-[#6c737a]">
            {zoomRange !== null ? (
              <button
                type="button"
                onClick={() => setZoomRange(null)}
                className="inline-flex items-center gap-1 rounded-full border border-[#26292e] bg-[#121417] px-2.5 py-1 font-semibold text-white transition hover:border-[#4b525a]"
              >
                <RotateCcw className="h-3 w-3 text-[#00C805]" />
                <span>Restablecer zoom</span>
              </button>
            ) : (
              <span className="hidden sm:inline">
                Arrastra sobre la gráfica para hacer zoom en cualquier rango
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setChartExpanded((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full border border-[#26292e] bg-[#121417] px-2.5 py-1 font-semibold text-[#d4d8dd] transition hover:border-[#4b525a] hover:text-white"
          >
            {chartExpanded ? (
              <>
                <Minimize2 className="h-3 w-3" />
                <span>Tamaño normal</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-3 w-3" />
                <span>Agrandar gráfica</span>
              </>
            )}
          </button>
        </div>

        <div
          className={`mt-2 w-full select-none transition-all ${
            chartExpanded ? 'h-80 sm:h-[430px]' : 'h-56 sm:h-64'
          }`}
          onDoubleClick={() => setZoomRange(null)}
        >
          {loading ? (
            <div className="flex h-full items-center justify-center text-sm text-[#8c939a]">
              Cargando histórico de {symbol}...
            </div>
          ) : visibleSeries.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-[#8c939a]">
              Sin datos históricos disponibles para {symbol} en este periodo.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={chartSeries}
                margin={{ top: 14, right: 12, left: 12, bottom: 10 }}
                onMouseDown={(state) => {
                  const idx =
                    typeof state?.activeTooltipIndex === 'number'
                      ? state.activeTooltipIndex
                      : null
                  if (idx !== null) {
                    setDragStartIdx(idx)
                    setDragEndIdx(idx)
                  }
                }}
                onMouseMove={(state) => {
                  const payload = state?.activePayload?.[0]?.payload as EnrichedPoint | undefined
                  if (payload) setHoveredPoint(payload)
                  if (dragStartIdx !== null && typeof state?.activeTooltipIndex === 'number') {
                    setDragEndIdx(state.activeTooltipIndex)
                  }
                }}
                onMouseUp={() => {
                  if (
                    dragStartIdx !== null &&
                    dragEndIdx !== null &&
                    Math.abs(dragEndIdx - dragStartIdx) >= 3
                  ) {
                    const baseOffset = zoomRange ? zoomRange[0] : 0
                    const lo = baseOffset + Math.min(dragStartIdx, dragEndIdx)
                    const hi = baseOffset + Math.max(dragStartIdx, dragEndIdx)
                    setZoomRange([lo, hi])
                  }
                  setDragStartIdx(null)
                  setDragEndIdx(null)
                }}
                onMouseLeave={() => {
                  setHoveredPoint(null)
                  setDragStartIdx(null)
                  setDragEndIdx(null)
                }}
              >
                <XAxis dataKey="ts" hide />
                <YAxis domain={yDomain} hide />
                <ReferenceLine y={0} stroke="#434950" strokeDasharray="2 4" />
                {preSpan && (
                  <ReferenceArea x1={preSpan.x1} x2={preSpan.x2} fill="#ffffff" fillOpacity={0.03} />
                )}
                {postSpan && (
                  <ReferenceArea x1={postSpan.x1} x2={postSpan.x2} fill="#ffffff" fillOpacity={0.03} />
                )}
                {dragStartIdx !== null &&
                  dragEndIdx !== null &&
                  dragStartIdx !== dragEndIdx &&
                  visibleSeries[Math.min(dragStartIdx, dragEndIdx)] &&
                  visibleSeries[Math.max(dragStartIdx, dragEndIdx)] && (
                    <ReferenceArea
                      x1={visibleSeries[Math.min(dragStartIdx, dragEndIdx)].ts}
                      x2={visibleSeries[Math.max(dragStartIdx, dragEndIdx)].ts}
                      strokeOpacity={0.35}
                      fill={accentColor}
                      fillOpacity={0.14}
                    />
                  )}
                {selectedEntryPct !== null && (
                  <ReferenceLine
                    y={selectedEntryPct}
                    stroke="#00C805"
                    strokeDasharray="4 3"
                    strokeWidth={1.3}
                  />
                )}
                <Tooltip
                  cursor={{ stroke: '#525860', strokeWidth: 1 }}
                  content={
                    <AssetChartTooltip
                      symbol={symbol}
                      benchmarkLabel={benchmarkLabel}
                      currency={currency}
                      accentColor={accentColor}
                      lotMap={lotMap}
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
                {hasExtendedSessions ? (
                  <>
                    <Line
                      type="monotone"
                      dataKey="_pre_pct"
                      stroke={accentColor}
                      strokeWidth={1.7}
                      strokeDasharray="3 3"
                      strokeOpacity={0.62}
                      dot={false}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="_post_pct"
                      stroke={accentColor}
                      strokeWidth={1.7}
                      strokeDasharray="3 3"
                      strokeOpacity={0.62}
                      dot={false}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="_reg_pct"
                      stroke={accentColor}
                      strokeWidth={2.2}
                      dot={renderTradeDot}
                      activeDot={{ r: 5, fill: accentColor, stroke: '#000000', strokeWidth: 2 }}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  </>
                ) : (
                  <Line
                    type="monotone"
                    dataKey="asset_pct"
                    stroke={accentColor}
                    strokeWidth={2}
                    dot={renderTradeDot}
                    activeDot={{ r: 5, fill: accentColor, stroke: '#000000', strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                )}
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
            {timeframe === '1D' && (
              <>
                <button
                  type="button"
                  onClick={() => setIncludePrePost((v) => !v)}
                  className={`font-semibold transition ${
                    includePrePost ? 'text-[#00C805]' : 'text-[#6c737a] hover:text-white'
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

        {/* Classic Robinhood "Your Position" Box (open or closed) */}
        {position && position.shares > 1e-6 && (
          <div className="mt-6 rounded-md border border-[#26292e] bg-[#121417] p-4 sm:p-5">
            <div className="text-[14px] font-bold text-white">Tu posición en {position.symbol}</div>
            <div className="mt-3.5 grid grid-cols-2 gap-4 sm:grid-cols-4 tabular-nums">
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
                {Math.abs(position.realized_pnl) > 0.005 && (
                  <div className="mt-0.5 text-[11px] text-[#8c939a]">
                    Realizada:{' '}
                    <span
                      style={{ color: position.realized_pnl >= 0 ? '#00C805' : '#FF5000' }}
                    >
                      {formatSignedCurrency(position.realized_pnl, currency)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {position && position.shares <= 1e-6 && (
          <div className="mt-6 rounded-md border border-[#26292e] bg-[#121417] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[14px] font-bold text-white">
                Posición cerrada en {position.symbol}
              </div>
              <span className="rounded bg-[#1e2125] px-2 py-0.5 text-[10px] font-semibold uppercase text-[#8c939a]">
                Cerrada · 0 tít.
              </span>
            </div>
            <div className="mt-3.5 grid grid-cols-2 gap-4 sm:grid-cols-3 tabular-nums">
              <div>
                <div className="text-xs text-[#8c939a]">Ganancia realizada</div>
                <div
                  className="mt-1 text-base font-bold"
                  style={{ color: position.realized_pnl >= 0 ? '#00C805' : '#FF5000' }}
                >
                  {formatSignedCurrency(position.realized_pnl, currency)}
                </div>
              </div>
              <div>
                <div className="text-xs text-[#8c939a]">Dividendos cobrados</div>
                <div className="mt-1 text-base font-bold text-[#00C805]">
                  +{formatCurrency(position.dividends, currency)}
                </div>
              </div>
              <div>
                <div className="text-xs text-[#8c939a]">Retorno total cerrado</div>
                <div
                  className="mt-1 text-base font-bold"
                  style={{
                    color:
                      position.realized_pnl + position.dividends >= 0 ? '#00C805' : '#FF5000',
                  }}
                >
                  {formatSignedCurrency(position.realized_pnl + position.dividends, currency)}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Per-Purchase Performance + Transaction History */}
        {(detail?.transactions?.length ?? 0) > 0 && (
          <div className="mt-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-bold text-white">
                  Rendimiento por operación en {symbol}
                </h3>
                {lotPerformances.length > 0 && (
                  <p className="mt-0.5 text-[11px] text-[#8c939a]">
                    Toca cualquier compra para marcar su precio de entrada en la gráfica
                  </p>
                )}
              </div>
            </div>

            {/* Mobile Cards (< sm) */}
            <div className="mt-3 space-y-2 sm:hidden">
              {(detail?.transactions ?? []).map((tx) => {
                const isBuy = tx.type === 'BUY'
                const isSell = tx.type === 'SELL'
                const lot = isBuy ? lotMap.get(tx.id) : undefined
                const sell = isSell ? sellMap.get(tx.id) : undefined
                const perfPnl = lot ? lot.pnlDisplay : sell ? sell.realizedDisplay : null
                const perfPct = lot ? lot.pnlPct : sell ? sell.realizedPct : null
                const isSelected = selectedTxId === tx.id
                const isBest = bestBuyId === tx.id
                const barWidth =
                  perfPct !== null
                    ? Math.min(100, Math.max(8, (Math.abs(perfPct) / maxAbsLotPct) * 100))
                    : 0

                return (
                  <button
                    key={tx.id}
                    type="button"
                    disabled={!isBuy}
                    onClick={() => isBuy && setSelectedTxId((prev) => (prev === tx.id ? null : tx.id))}
                    className={`w-full rounded-md border p-3 text-left transition disabled:cursor-default ${
                      isSelected
                        ? 'border-[#00C805] bg-[#00C805]/10'
                        : 'border-[#26292e] bg-[#121417]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            style={{
                              color: isBuy ? '#00C805' : isSell ? '#FF5000' : '#60a5fa',
                            }}
                            className="text-xs font-bold"
                          >
                            {isBuy ? 'COMPRA' : isSell ? 'VENTA' : tx.type}
                          </span>
                          <span className="text-xs text-[#8c939a] tabular-nums">{tx.date}</span>
                          {isBest && (
                            <span className="rounded bg-[#00C805]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#00C805]">
                              Mejor entrada
                            </span>
                          )}
                          {sell && (
                            <span className="rounded bg-[#1e2125] px-1.5 py-0.5 text-[10px] font-semibold text-[#9ba3ab]">
                              Realizada
                            </span>
                          )}
                        </div>
                        <div className="mt-1 text-xs text-[#d4d8dd] tabular-nums">
                          {tx.shares > 0
                            ? `${formatShares(tx.shares)} tít. @ ${formatCurrency(
                                lot ? lot.unitPriceDisplay : sell ? sell.unitPriceDisplay : tx.price,
                                currency
                              )}`
                            : formatCurrency(tx.price, currency)}
                        </div>
                      </div>

                      {perfPnl !== null && perfPct !== null && (
                        <div className="shrink-0 text-right tabular-nums">
                          <div
                            className="text-sm font-bold"
                            style={{ color: perfPnl >= 0 ? '#00C805' : '#FF5000' }}
                          >
                            {formatPct(perfPct)}
                          </div>
                          <div
                            className="text-[11px] font-semibold"
                            style={{ color: perfPnl >= 0 ? '#00C805' : '#FF5000' }}
                          >
                            {formatSignedCurrency(perfPnl, currency)}
                          </div>
                        </div>
                      )}
                    </div>

                    {(lot || sell) && (
                      <div className="mt-2.5 border-t border-[#1e2125] pt-2">
                        <div className="flex items-center justify-between text-[11px] text-[#8c939a] tabular-nums">
                          <span>
                            {lot ? 'Invertido:' : 'Costo:'}{' '}
                            <strong className="text-[#d4d8dd]">
                              {formatCurrency(
                                lot ? lot.investedDisplay : sell!.costRemovedDisplay,
                                currency
                              )}
                            </strong>
                          </span>
                          <span>
                            {lot ? 'Hoy:' : 'Venta:'}{' '}
                            <strong className="text-white">
                              {formatCurrency(
                                lot ? lot.currentValDisplay : sell!.proceedsDisplay,
                                currency
                              )}
                            </strong>
                          </span>
                        </div>
                        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#26292e]">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${barWidth}%`,
                              backgroundColor: (perfPnl ?? 0) >= 0 ? '#00C805' : '#FF5000',
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </button>
                )
              })}
            </div>

            {/* Desktop Table (>= sm) */}
            <div className="mt-2.5 hidden overflow-x-auto sm:block">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#26292e] text-[11px] uppercase tracking-wider text-[#8c939a]">
                  <tr>
                    <th className="pb-2.5 font-semibold">Fecha</th>
                    <th className="pb-2.5 font-semibold">Tipo</th>
                    <th className="pb-2.5 text-right font-semibold">Títulos</th>
                    <th className="pb-2.5 text-right font-semibold">Precio</th>
                    <th className="pb-2.5 text-right font-semibold">Invertido / Costo</th>
                    <th className="pb-2.5 text-right font-semibold">Hoy / Venta</th>
                    <th className="pb-2.5 text-right font-semibold">Rendimiento</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1e2125]">
                  {(detail?.transactions ?? []).map((tx) => {
                    const isBuy = tx.type === 'BUY'
                    const isSell = tx.type === 'SELL'
                    const lot = isBuy ? lotMap.get(tx.id) : undefined
                    const sell = isSell ? sellMap.get(tx.id) : undefined
                    const perfPnl = lot ? lot.pnlDisplay : sell ? sell.realizedDisplay : null
                    const perfPct = lot ? lot.pnlPct : sell ? sell.realizedPct : null
                    const isSelected = selectedTxId === tx.id
                    const isBest = bestBuyId === tx.id
                    const barWidth =
                      perfPct !== null
                        ? Math.min(100, Math.max(8, (Math.abs(perfPct) / maxAbsLotPct) * 100))
                        : 0

                    return (
                      <tr
                        key={tx.id}
                        onClick={() =>
                          isBuy && setSelectedTxId((prev) => (prev === tx.id ? null : tx.id))
                        }
                        className={`transition ${isBuy ? 'cursor-pointer' : ''} ${
                          isSelected ? 'bg-[#00C805]/10' : 'hover:bg-[#121417]'
                        }`}
                      >
                        <td className="py-3 text-[#d4d8dd] tabular-nums">{tx.date}</td>
                        <td className="py-3">
                          <div className="flex items-center gap-1.5">
                            <span
                              style={{
                                color: isBuy ? '#00C805' : isSell ? '#FF5000' : '#60a5fa',
                              }}
                              className="inline-flex items-center gap-1.5 font-bold"
                            >
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{
                                  backgroundColor: isBuy
                                    ? '#00C805'
                                    : isSell
                                      ? '#FF5000'
                                      : '#60a5fa',
                                }}
                              />
                              {isBuy ? 'COMPRA' : isSell ? 'VENTA' : tx.type}
                            </span>
                            {isBest && (
                              <span className="rounded bg-[#00C805]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#00C805]">
                                Mejor
                              </span>
                            )}
                            {sell && (
                              <span className="rounded bg-[#1e2125] px-1.5 py-0.5 text-[10px] font-semibold text-[#9ba3ab]">
                                Realizada
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 text-right text-[#d4d8dd] tabular-nums">
                          {tx.shares > 0 ? formatShares(tx.shares) : '—'}
                        </td>
                        <td className="py-3 text-right font-medium text-white tabular-nums">
                          {formatCurrency(
                            lot ? lot.unitPriceDisplay : sell ? sell.unitPriceDisplay : tx.price,
                            currency
                          )}
                        </td>
                        <td className="py-3 text-right text-[#9ba3ab] tabular-nums">
                          {lot
                            ? formatCurrency(lot.investedDisplay, currency)
                            : sell
                              ? formatCurrency(sell.costRemovedDisplay, currency)
                              : '—'}
                        </td>
                        <td className="py-3 text-right font-semibold text-white tabular-nums">
                          {lot
                            ? formatCurrency(lot.currentValDisplay, currency)
                            : sell
                              ? formatCurrency(sell.proceedsDisplay, currency)
                              : '—'}
                        </td>
                        <td className="py-3 text-right tabular-nums">
                          {perfPnl !== null && perfPct !== null ? (
                            <div className="inline-flex flex-col items-end">
                              <span
                                className="font-bold"
                                style={{ color: perfPnl >= 0 ? '#00C805' : '#FF5000' }}
                              >
                                {formatSignedCurrency(perfPnl, currency)} ({formatPct(perfPct)})
                              </span>
                              <div className="mt-1 h-1 w-20 overflow-hidden rounded-full bg-[#26292e]">
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${barWidth}%`,
                                    backgroundColor: perfPnl >= 0 ? '#00C805' : '#FF5000',
                                  }}
                                />
                              </div>
                            </div>
                          ) : (
                            <span className="text-[#6c737a]">—</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
          </>
        )}
      </div>
    </div>
  )
}
