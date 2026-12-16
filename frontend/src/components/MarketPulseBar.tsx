import React, { useEffect, useRef, useState } from 'react'
import { Activity, ChevronDown, ChevronUp } from 'lucide-react'
import type { MarketPulseItem, MarketPulseResponse, PortfolioSummary } from '../types'
import { formatPct } from '../utils/format'

interface Props {
  pulse: MarketPulseResponse | null
  summary: PortfolioSummary | null
  onSelectSymbol: (symbol: string, name?: string) => void
}

function formatPulsePrice(price: number | null, symbol: string): string {
  if (price === null || !Number.isFinite(price)) return '—'
  if (symbol === 'BTC-USD' || symbol === '^DJI') {
    return price.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })
  }
  return price.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

const MiniSparkline: React.FC<{ points: number[]; color: string }> = ({ points, color }) => {
  if (!points || points.length < 2) return null
  const w = 38
  const h = 14
  const min = Math.min(...points)
  const max = Math.max(...points)
  const span = max - min || 1
  const coords = points
    .map((val, idx) => {
      const x = (idx / (points.length - 1)) * w
      const y = h - 1.5 - ((val - min) / span) * (h - 3)
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0 overflow-visible opacity-90">
      <polyline
        fill="none"
        stroke={color}
        strokeWidth={1.35}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords}
      />
    </svg>
  )
}

function vixBadgeStyle(regime: string): { bg: string; text: string } {
  switch (regime) {
    case 'Calma':
      return { bg: 'rgba(0, 200, 5, 0.14)', text: '#00C805' }
    case 'Normal':
      return { bg: 'rgba(155, 163, 171, 0.16)', text: '#d4d8dd' }
    case 'Tensión':
      return { bg: 'rgba(245, 158, 11, 0.18)', text: '#f59e0b' }
    case 'Miedo':
      return { bg: 'rgba(255, 80, 0, 0.20)', text: '#FF5000' }
    default:
      return { bg: 'rgba(155, 163, 171, 0.12)', text: '#9ba3ab' }
  }
}

export const MarketPulseBar: React.FC<Props> = ({ pulse, summary, onSelectSymbol }) => {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pt_pulse_collapsed') === '1'
    } catch {
      return false
    }
  })

  // Track subtle flash direction ('up' | 'down') keyed by symbol / 'PORTFOLIO'
  const prevPricesRef = useRef<Record<string, number>>({})
  const [flashes, setFlashes] = useState<Record<string, { dir: 'up' | 'down'; seq: number }>>({})

  useEffect(() => {
    if (!pulse) return
    const nextFlashes: Record<string, { dir: 'up' | 'down'; seq: number }> = {}
    for (const item of pulse.items) {
      if (item.price === null) continue
      const prev = prevPricesRef.current[item.symbol]
      if (prev !== undefined && Math.abs(item.price - prev) > 1e-6) {
        nextFlashes[item.symbol] = {
          dir: item.price > prev ? 'up' : 'down',
          seq: Date.now() + Math.random(),
        }
      }
      prevPricesRef.current[item.symbol] = item.price
    }

    if (summary) {
      const portVal = summary.total_value
      const prevPort = prevPricesRef.current.PORTFOLIO
      if (prevPort !== undefined && Math.abs(portVal - prevPort) > 1e-3) {
        nextFlashes.PORTFOLIO = {
          dir: portVal > prevPort ? 'up' : 'down',
          seq: Date.now() + Math.random(),
        }
      }
      prevPricesRef.current.PORTFOLIO = portVal
    }

    if (Object.keys(nextFlashes).length > 0) {
      setFlashes((curr) => ({ ...curr, ...nextFlashes }))
      const timer = setTimeout(() => {
        setFlashes((curr) => {
          const copy = { ...curr }
          for (const k of Object.keys(nextFlashes)) {
            if (copy[k]?.seq === nextFlashes[k].seq) {
              delete copy[k]
            }
          }
          return copy
        })
      }, 1200)
      return () => clearTimeout(timer)
    }
  }, [pulse, summary])

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem('pt_pulse_collapsed', next ? '1' : '0')
      } catch {
        // ignore storage errors
      }
      return next
    })
  }

  if (!pulse || pulse.items.length === 0) return null

  const isMarketOpen = pulse.market_state === 'REGULAR'
  const isExtended = pulse.market_state === 'PRE' || pulse.market_state === 'POST'
  const statusColor = isMarketOpen ? '#00C805' : isExtended ? '#f59e0b' : '#6c737a'

  const spyItem = pulse.items.find((i) => i.symbol === 'SPY')
  const portDayPct = summary?.day_pnl_pct ?? null
  const alphaTodayPp =
    portDayPct !== null && spyItem ? portDayPct - spyItem.change_pct : null

  if (collapsed) {
    return (
      <div className="mb-3 flex items-center justify-end">
        <button
          type="button"
          onClick={toggleCollapsed}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#1e2125] bg-[#0a0c0e] px-2.5 py-1 text-[11px] font-medium text-[#8c939a] transition hover:border-[#343940] hover:text-white"
        >
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: statusColor }} />
          <span>Pulso de mercado</span>
          <ChevronDown className="h-3 w-3" />
        </button>
      </div>
    )
  }

  const portFlash = flashes.PORTFOLIO

  return (
    <div className="mb-5 flex items-center gap-2 border-b border-[#191c20] pb-3">
      <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-0.5">
        {/* Live Market Session + Portfolio Intraday vs SPY Chip */}
        <div
          key={portFlash ? `port-${portFlash.seq}` : 'port-idle'}
          className={`flex shrink-0 items-center gap-2.5 rounded-md border border-[#1e2125] bg-[#0a0c0e] px-2.5 py-1.5 text-xs tabular-nums ${
            portFlash ? (portFlash.dir === 'up' ? 'pt-flash-up' : 'pt-flash-down') : ''
          }`}
        >
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#9ba3ab]">
            <span className="relative flex h-2 w-2">
              {isMarketOpen && (
                <span
                  className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"
                  style={{ backgroundColor: statusColor }}
                />
              )}
              <span
                className="relative inline-flex h-2 w-2 rounded-full"
                style={{ backgroundColor: statusColor }}
              />
            </span>
            <span className="hidden sm:inline">{pulse.market_label}</span>
          </span>

          {portDayPct !== null && (
            <>
              <span className="h-3.5 w-px bg-[#26292e]" />
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-white">Tu cartera</span>
                <span
                  className="text-[11px] font-bold"
                  style={{ color: portDayPct >= 0 ? '#00C805' : '#FF5000' }}
                >
                  {formatPct(portDayPct)}
                </span>
                {alphaTodayPp !== null && (
                  <span
                    className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                    style={{
                      backgroundColor:
                        alphaTodayPp >= 0 ? 'rgba(0, 200, 5, 0.12)' : 'rgba(255, 80, 0, 0.12)',
                      color: alphaTodayPp >= 0 ? '#00C805' : '#FF5000',
                    }}
                    title="Rendimiento de tu cartera hoy frente al S&P 500 (SPY)"
                  >
                    {alphaTodayPp >= 0 ? '+' : ''}
                    {alphaTodayPp.toFixed(2)} pp vs SPY
                  </span>
                )}
              </div>
            </>
          )}
        </div>

        {/* Live Index & VIX Chips */}
        {pulse.items.map((item: MarketPulseItem) => {
          // For VIX, rising volatility is cautionary (orange/amber) while falling VIX is calm (green)
          const isPositiveMove = item.change_pct >= 0
          const lineColor = item.is_vix
            ? item.change_pct > 3
              ? '#FF5000'
              : item.change_pct > 0
                ? '#f59e0b'
                : '#00C805'
            : isPositiveMove
              ? '#00C805'
              : '#FF5000'

          const itemFlash = flashes[item.symbol]
          // Flash direction for VIX matches market sentiment or raw price tick (raw price tick green/orange feels natural)
          const flashClass = itemFlash
            ? itemFlash.dir === 'up'
              ? item.is_vix
                ? 'pt-flash-down'
                : 'pt-flash-up'
              : item.is_vix
                ? 'pt-flash-up'
                : 'pt-flash-down'
            : ''

          const vixStyle = item.is_vix ? vixBadgeStyle(item.vix_regime) : null

          return (
            <button
              key={itemFlash ? `${item.symbol}-${itemFlash.seq}` : item.symbol}
              type="button"
              onClick={() => onSelectSymbol(item.symbol, item.subtitle)}
              className={`group flex shrink-0 items-center gap-2.5 rounded-md border border-[#1e2125] bg-[#0a0c0e] px-2.5 py-1.5 text-left text-xs tabular-nums transition hover:border-[#343940] hover:bg-[#121417] ${flashClass}`}
              title={`${item.subtitle} (${item.symbol}) · Clic para abrir gráfica en vivo`}
            >
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-bold text-white">{item.label}</span>
                  <span className="text-[11px] font-medium text-[#d4d8dd]">
                    {formatPulsePrice(item.price, item.symbol)}
                  </span>
                  {item.is_vix && item.vix_regime && vixStyle && (
                    <span
                      style={{ backgroundColor: vixStyle.bg, color: vixStyle.text }}
                      className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide"
                    >
                      <Activity className="h-2.5 w-2.5" />
                      {item.vix_regime}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <span className="text-[10px] text-[#6c737a]">{item.subtitle}</span>
                  <span className="text-[11px] font-semibold" style={{ color: lineColor }}>
                    {formatPct(item.change_pct)}
                  </span>
                </div>
              </div>

              <MiniSparkline points={item.sparkline} color={lineColor} />
            </button>
          )
        })}
      </div>

      <button
        type="button"
        onClick={toggleCollapsed}
        className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#6c737a] transition hover:bg-[#121417] hover:text-white sm:inline-flex"
        title="Ocultar pulso de mercado"
      >
        <ChevronUp className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}
