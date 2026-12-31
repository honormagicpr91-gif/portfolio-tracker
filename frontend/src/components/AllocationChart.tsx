import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { Position } from '../types'
import { formatCurrency, formatPct, formatSignedCurrency } from '../utils/format'
import { usePrivacy } from '../context/PrivacyContext'
import { CompanyLogo } from './CompanyLogo'

type HeatMetric = 'day' | 'total'
type LayoutMode = 'treemap' | 'grid'

interface Props {
  positions: Position[]
  cashBalance: number
  currency: string
  onSelectSymbol: (symbol: string) => void
}

interface HeatmapItem {
  id: string
  name: string
  label: string
  sector: string
  country: string
  domain: string
  value: number
  weight: number
  isCash: boolean
  dayPct: number
  dayPnl: number
  totalPct: number
  totalPnl: number
}

interface LayoutBox {
  item: HeatmapItem
  x: number
  y: number
  w: number
  h: number
}

function worstAspect(areas: number[], side: number): number {
  if (areas.length === 0 || side <= 0) return Infinity
  let sum = 0
  let maxA = 0
  let minA = Infinity
  for (const a of areas) {
    sum += a
    if (a > maxA) maxA = a
    if (a < minA) minA = a
  }
  if (sum <= 0 || minA <= 0) return Infinity
  const side2 = side * side
  const sum2 = sum * sum
  return Math.max((side2 * maxA) / sum2, sum2 / (side2 * minA))
}

function computeSquarifiedLayout(
  items: HeatmapItem[],
  width: number,
  height: number
): LayoutBox[] {
  const valid = items
    .filter((i) => i.value > 0)
    .sort((a, b) => b.value - a.value)

  if (valid.length === 0 || width <= 0 || height <= 0) return []

  const totalValue = valid.reduce((acc, item) => acc + item.value, 0)
  if (totalValue <= 0) return []

  const totalArea = width * height
  const remaining = valid.map((item) => ({
    item,
    area: (item.value / totalValue) * totalArea,
  }))

  const boxes: LayoutBox[] = []
  let cx = 0
  let cy = 0
  let cw = width
  let ch = height
  let idx = 0

  while (idx < remaining.length && cw > 0.5 && ch > 0.5) {
    const side = Math.min(cw, ch)
    const row: typeof remaining = []
    const rowAreas: number[] = []

    while (idx < remaining.length) {
      const candidate = remaining[idx]
      if (row.length === 0) {
        row.push(candidate)
        rowAreas.push(candidate.area)
        idx += 1
        continue
      }
      const currentWorst = worstAspect(rowAreas, side)
      const nextWorst = worstAspect([...rowAreas, candidate.area], side)
      if (nextWorst <= currentWorst) {
        row.push(candidate)
        rowAreas.push(candidate.area)
        idx += 1
      } else {
        break
      }
    }

    const rowSum = rowAreas.reduce((a, b) => a + b, 0)
    if (rowSum <= 0) break

    if (cw >= ch) {
      const stripW = Math.min(cw, rowSum / ch)
      let yOffset = cy
      for (let i = 0; i < row.length; i += 1) {
        const isLast = i === row.length - 1
        const boxH = isLast ? Math.max(0, cy + ch - yOffset) : row[i].area / stripW
        boxes.push({
          item: row[i].item,
          x: cx,
          y: yOffset,
          w: stripW,
          h: boxH,
        })
        yOffset += boxH
      }
      cx += stripW
      cw -= stripW
    } else {
      const stripH = Math.min(ch, rowSum / cw)
      let xOffset = cx
      for (let i = 0; i < row.length; i += 1) {
        const isLast = i === row.length - 1
        const boxW = isLast ? Math.max(0, cx + cw - xOffset) : row[i].area / stripH
        boxes.push({
          item: row[i].item,
          x: xOffset,
          y: cy,
          w: boxW,
          h: stripH,
        })
        xOffset += boxW
      }
      cy += stripH
      ch -= stripH
    }
  }

  return boxes
}

interface TileTheme {
  bg: string
  border: string
}

function getTileTheme(pct: number, metric: HeatMetric, isCash: boolean): TileTheme {
  if (isCash) {
    return { bg: '#1e2125', border: '#343940' }
  }

  const strong = metric === 'day' ? 3 : 25
  const medium = metric === 'day' ? 1.2 : 10
  const flat = metric === 'day' ? 0.1 : 0.5

  if (pct >= strong) return { bg: '#008a04', border: '#00C805' }
  if (pct >= medium) return { bg: '#046908', border: '#00a305' }
  if (pct > flat) return { bg: '#0c4710', border: '#146619' }
  if (pct <= -strong) return { bg: '#c43800', border: '#FF5000' }
  if (pct <= -medium) return { bg: '#962c02', border: '#d94200' }
  if (pct < -flat) return { bg: '#631f04', border: '#8f2d06' }
  return { bg: '#26292e', border: '#3a3f47' }
}

const LEGEND_SWATCHES = [
  '#c43800',
  '#962c02',
  '#631f04',
  '#26292e',
  '#0c4710',
  '#046908',
  '#008a04',
]

export const AllocationChart: React.FC<Props> = ({
  positions,
  cashBalance,
  currency,
  onSelectSymbol,
}) => {
  const [metric, setMetric] = useState<HeatMetric>('day')
  // Default to full-visibility 3-col heatmap grid on narrow mobile screens, proportional treemap on desktop
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(() =>
    typeof window !== 'undefined' && window.innerWidth < 640 ? 'grid' : 'treemap'
  )
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 960,
    height: 380,
  })
  const prevValBySymRef = useRef<Record<string, number>>({})
  const [tileFlashes, setTileFlashes] = useState<Record<string, 'up' | 'down'>>({})
  const { maskMoney } = usePrivacy()

  useEffect(() => {
    const changed: Record<string, 'up' | 'down'> = {}
    for (const p of positions) {
      const prev = prevValBySymRef.current[p.symbol]
      if (prev !== undefined && Math.abs(p.current_price - prev) > 1e-6) {
        changed[p.symbol] = p.current_price > prev ? 'up' : 'down'
      }
      prevValBySymRef.current[p.symbol] = p.current_price
    }
    if (Object.keys(changed).length > 0) {
      setTileFlashes((curr) => ({ ...curr, ...changed }))
      const timer = setTimeout(() => {
        setTileFlashes({})
      }, 1200)
      return () => clearTimeout(timer)
    }
  }, [positions])

  const items = useMemo<HeatmapItem[]>(() => {
    const raw: HeatmapItem[] = [
      ...positions.map((p) => ({
        id: p.symbol,
        name: p.symbol,
        label: p.name,
        sector: p.sector,
        country: p.country || '',
        domain: p.website_domain || '',
        value: p.market_value,
        weight: p.weight_pct,
        isCash: false,
        dayPct: p.day_change_pct,
        dayPnl: p.day_pnl,
        totalPct: p.unrealized_pct,
        totalPnl: p.unrealized_pnl,
      })),
      ...(cashBalance > 0.01
        ? [
            {
              id: 'CASH',
              name: 'CASH',
              label: 'Efectivo disponible',
              sector: 'Efectivo',
              country: '',
              domain: '',
              value: cashBalance,
              weight: 0,
              isCash: true,
              dayPct: 0,
              dayPnl: 0,
              totalPct: 0,
              totalPnl: 0,
            },
          ]
        : []),
    ]

    const total = raw.reduce((acc, s) => acc + s.value, 0)
    return raw
      .map((s) => ({
        ...s,
        weight: total > 0 ? (s.value / total) * 100 : 0,
      }))
      .sort((a, b) => b.value - a.value)
  }, [positions, cashBalance])

  // Taller treemap canvas when there are many stocks so small tiles stay readable
  const treemapHeight = useMemo(() => {
    const isNarrow = size.width < 560
    if (isNarrow) {
      return Math.min(560, Math.max(360, items.length * 22))
    }
    return items.length > 18 ? 420 : 370
  }, [size.width, items.length])

  useEffect(() => {
    if (layoutMode !== 'treemap') return
    const el = containerRef.current
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: rect.width, height: rect.height })
      }
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [layoutMode, treemapHeight])

  const boxes = useMemo(
    () => computeSquarifiedLayout(items, size.width, treemapHeight),
    [items, size.width, treemapHeight]
  )

  const hoveredItem = useMemo(
    () => (hoveredId ? items.find((i) => i.id === hoveredId) ?? null : null),
    [hoveredId, items]
  )

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = containerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    setCursorPos({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    })
  }

  const tooltipStyle = useMemo<React.CSSProperties>(() => {
    if (!cursorPos) return { display: 'none' }
    const tooltipW = Math.min(256, Math.max(190, size.width - 12))
    const tooltipH = 158
    const offset = 12
    const flipX = cursorPos.x + offset + tooltipW > size.width
    const flipY = cursorPos.y + offset + tooltipH > treemapHeight
    const left = flipX
      ? Math.max(6, cursorPos.x - tooltipW - offset)
      : Math.min(size.width - tooltipW - 6, cursorPos.x + offset)
    const top = flipY
      ? Math.max(6, cursorPos.y - tooltipH - offset)
      : Math.min(treemapHeight - tooltipH - 6, cursorPos.y + offset)

    return {
      left: `${left}px`,
      top: `${top}px`,
      width: `${tooltipW}px`,
    }
  }, [cursorPos, size.width, treemapHeight])

  const scaleLabel = metric === 'day' ? '3%' : '25%'

  return (
    <section className="min-w-0 border-b border-[#26292e] pb-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-bold tracking-tight text-white">Mapa de Calor</h2>
          <p className="mt-0.5 text-xs text-[#8c939a]">
            {items.length} {items.length === 1 ? 'activo' : 'activos'} · Color por{' '}
            {metric === 'day' ? 'cambio de hoy' : 'plusvalía total'} · Toca cualquier empresa
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[12px] font-semibold sm:text-[13px]">
          {/* Layout switch: Cuadrícula (all stocks crisp on phone) vs Proporcional (treemap) */}
          <div className="inline-flex rounded-full border border-[#26292e] bg-[#121417] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setLayoutMode('treemap')}
              className={`rounded-full px-2.5 py-1 transition ${
                layoutMode === 'treemap'
                  ? 'bg-[#26292e] text-white'
                  : 'text-[#8c939a] hover:text-white'
              }`}
            >
              Proporcional
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('grid')}
              className={`rounded-full px-2.5 py-1 transition ${
                layoutMode === 'grid'
                  ? 'bg-[#26292e] text-white'
                  : 'text-[#8c939a] hover:text-white'
              }`}
            >
              Cuadrícula
            </button>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMetric('day')}
              className={`border-b-2 pb-1 transition ${
                metric === 'day'
                  ? 'border-[#00C805] text-[#00C805]'
                  : 'border-transparent text-[#8c939a] hover:text-white'
              }`}
            >
              Hoy
            </button>
            <button
              type="button"
              onClick={() => setMetric('total')}
              className={`border-b-2 pb-1 transition ${
                metric === 'total'
                  ? 'border-[#00C805] text-[#00C805]'
                  : 'border-transparent text-[#8c939a] hover:text-white'
              }`}
            >
              Total
            </button>
          </div>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="py-10 text-center text-sm text-[#8c939a]">Sin posiciones activas</div>
      ) : (
        <>
          {layoutMode === 'grid' ? (
            /* Full-Visibility Mobile & Desktop Heatmap Grid (shows EVERY stock with logo + % + weight) */
            <div className="mt-4 grid grid-cols-3 gap-1.5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
              {items.map((item) => {
                const activePct = metric === 'day' ? item.dayPct : item.totalPct
                const theme = getTileTheme(activePct, metric, item.isCash)
                const flashDir = tileFlashes[item.id]
                const flashCls =
                  flashDir === 'up' ? 'pt-flash-up' : flashDir === 'down' ? 'pt-flash-down' : ''
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={item.isCash}
                    onClick={() => !item.isCash && onSelectSymbol(item.name)}
                    style={{
                      backgroundColor: theme.bg,
                      borderColor: theme.border,
                    }}
                    className={`flex flex-col items-center justify-center rounded-md border px-1.5 py-2.5 text-center transition active:scale-[0.98] ${
                      item.isCash ? 'cursor-default' : 'cursor-pointer hover:brightness-110'
                    } ${flashCls}`}
                  >
                    <CompanyLogo symbol={item.name} domain={item.domain} size={24} className="mb-1" />
                    <span className="max-w-full truncate text-xs font-bold leading-tight text-white">
                      {item.name}
                    </span>
                    <span className="mt-0.5 text-[11px] font-semibold leading-tight text-white/95 tabular-nums">
                      {item.isCash ? `${item.weight.toFixed(1)}%` : formatPct(activePct)}
                    </span>
                    <span className="mt-0.5 text-[10px] font-medium text-white/75 tabular-nums">
                      {item.weight.toFixed(1)}%
                    </span>
                  </button>
                )
              })}
            </div>
          ) : (
            /* Proportional Treemap */
            <div
              ref={containerRef}
              onMouseMove={handleMouseMove}
              onMouseLeave={() => {
                setHoveredId(null)
                setCursorPos(null)
              }}
              style={{ height: `${treemapHeight}px` }}
              className="relative mt-4 w-full overflow-hidden rounded-md border border-[#26292e] bg-[#0a0c0e]"
            >
              {boxes.map(({ item, x, y, w, h }) => {
                const activePct = metric === 'day' ? item.dayPct : item.totalPct
                const theme = getTileTheme(activePct, metric, item.isCash)
                const isHovered = hoveredId === item.id

                const isXL = w >= 120 && h >= 96
                const isMedium = w >= 70 && h >= 64
                const showLogo = !item.isCash && w >= 42 && h >= 44
                const showTicker = w >= 28 && h >= 18
                const showPct = w >= 48 && h >= 54
                const showWeight = w >= 88 && h >= 86
                const logoSize = isXL ? 30 : isMedium ? 22 : 16
                const flashDir = tileFlashes[item.id]
                const flashCls =
                  flashDir === 'up' ? 'pt-flash-up' : flashDir === 'down' ? 'pt-flash-down' : ''

                return (
                  <div
                    key={item.id}
                    style={{
                      left: `${x}px`,
                      top: `${y}px`,
                      width: `${w}px`,
                      height: `${h}px`,
                    }}
                    className="absolute p-[1.5px]"
                  >
                    <button
                      type="button"
                      disabled={item.isCash}
                      onMouseEnter={() => setHoveredId(item.id)}
                      onFocus={() => setHoveredId(item.id)}
                      onBlur={() => setHoveredId(null)}
                      onClick={() => !item.isCash && onSelectSymbol(item.name)}
                      style={{
                        backgroundColor: theme.bg,
                        borderColor: isHovered ? '#ffffff' : theme.border,
                      }}
                      className={`flex h-full w-full flex-col items-center justify-center overflow-hidden rounded-[4px] border px-0.5 text-center transition duration-150 ${
                        item.isCash ? 'cursor-default' : 'cursor-pointer'
                      } ${isHovered ? 'brightness-125' : 'hover:brightness-110'} ${flashCls}`}
                    >
                      {showLogo && (
                        <CompanyLogo
                          symbol={item.name}
                          domain={item.domain}
                          size={logoSize}
                          className="mb-0.5"
                        />
                      )}
                      {showTicker && (
                        <span
                          className={`max-w-full truncate font-bold leading-tight text-white drop-shadow-sm ${
                            isXL ? 'text-sm' : isMedium ? 'text-xs' : 'text-[10px]'
                          }`}
                        >
                          {item.name}
                        </span>
                      )}
                      {showPct && (
                        <span
                          className={`mt-0.5 max-w-full truncate font-semibold leading-tight text-white/95 tabular-nums ${
                            isXL ? 'text-xs' : 'text-[10px]'
                          }`}
                        >
                          {item.isCash ? `${item.weight.toFixed(1)}%` : formatPct(activePct)}
                        </span>
                      )}
                      {showWeight && !item.isCash && (
                        <span className="mt-0.5 max-w-full truncate text-[10px] font-medium text-white/75 tabular-nums">
                          {item.weight.toFixed(1)}%
                        </span>
                      )}
                    </button>
                  </div>
                )
              })}

              {/* High-contrast Robinhood dark tooltip with company logo */}
              {hoveredItem && cursorPos && (
                <div
                  style={tooltipStyle}
                  className="pointer-events-none absolute z-20 hidden rounded-md border border-[#3a3f47] bg-[#121417]/95 p-3 text-xs text-white shadow-2xl sm:block"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <CompanyLogo
                        symbol={hoveredItem.name}
                        domain={hoveredItem.domain}
                        size={22}
                      />
                      <span className="font-bold text-white">{hoveredItem.name}</span>
                    </div>
                    <span className="shrink-0 rounded bg-[#26292e] px-1.5 py-0.5 text-[11px] font-semibold text-[#d4d8dd] tabular-nums">
                      {hoveredItem.weight.toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[11px] text-[#9ba3ab]">
                    {hoveredItem.label}
                  </div>

                  <div className="mt-2 space-y-1 border-t border-[#26292e] pt-2 tabular-nums">
                    <div className="flex items-center justify-between">
                      <span className="text-[#8c939a]">Valor</span>
                      <span className="font-semibold text-white">
                        {maskMoney(formatCurrency(hoveredItem.value, currency))}
                      </span>
                    </div>
                    {!hoveredItem.isCash && (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-[#8c939a]">Hoy</span>
                          <span
                            className="font-semibold"
                            style={{ color: hoveredItem.dayPct >= 0 ? '#00C805' : '#FF5000' }}
                          >
                            {formatPct(hoveredItem.dayPct)} (
                            {maskMoney(formatSignedCurrency(hoveredItem.dayPnl, currency))})
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-[#8c939a]">Total</span>
                          <span
                            className="font-semibold"
                            style={{ color: hoveredItem.totalPct >= 0 ? '#00C805' : '#FF5000' }}
                          >
                            {formatPct(hoveredItem.totalPct)} (
                            {maskMoney(formatSignedCurrency(hoveredItem.totalPnl, currency))})
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Minimal color legend */}
          <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-[#8c939a] tabular-nums">
            <span>-{scaleLabel}</span>
            <div className="flex flex-1 items-center gap-0.5 px-2">
              {LEGEND_SWATCHES.map((color) => (
                <span
                  key={color}
                  className="h-1.5 flex-1 rounded-[2px]"
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
            <span>+{scaleLabel}</span>
          </div>
        </>
      )}
    </section>
  )
}
