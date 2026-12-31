import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Calendar } from 'lucide-react'
import { api } from '../api'
import type { EarningsInfo, Position } from '../types'
import { formatCurrency, formatPct, formatShares, formatSignedCurrency } from '../utils/format'
import { usePrivacy } from '../context/PrivacyContext'
import { CompanyLogo } from './CompanyLogo'

interface Props {
  positions: Position[]
  closedPositions?: Position[]
  currency: string
  portfolioId?: number | null
  onSelectSymbol: (symbol: string) => void
}

function formatEarningsDate(isoDate: string): string {
  const dt = new Date(`${isoDate}T12:00:00`)
  if (Number.isNaN(dt.getTime())) return isoDate
  return dt.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })
}

function formatCompactRevenue(val: number): string {
  if (val >= 1e12) return `$${(val / 1e12).toFixed(2)}T`
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`
  if (val >= 1e6) return `$${(val / 1e6).toFixed(1)}M`
  return `$${val.toFixed(0)}`
}

export const PositionsTable: React.FC<Props> = ({
  positions,
  closedPositions = [],
  currency,
  portfolioId,
  onSelectSymbol,
}) => {
  const prevPriceRef = useRef<Record<string, number>>({})
  const [rowFlashes, setRowFlashes] = useState<Record<string, { dir: 'up' | 'down'; seq: number }>>({})
  const [viewMode, setViewMode] = useState<'open' | 'closed' | 'earnings'>('open')
  const [earningsItems, setEarningsItems] = useState<EarningsInfo[]>([])
  const [earningsLoading, setEarningsLoading] = useState(false)
  const [earningsError, setEarningsError] = useState<string | null>(null)
  const loadedEarningsKeyRef = useRef<string | null>(null)
  const { maskMoney, maskShares } = usePrivacy()

  const positionBySymbol = useMemo(() => {
    const map = new Map<string, Position>()
    for (const pos of positions) {
      map.set(pos.symbol, pos)
    }
    return map
  }, [positions])

  const symbolsSignature = useMemo(
    () =>
      positions
        .map((p) => p.symbol)
        .sort()
        .join(','),
    [positions],
  )

  useEffect(() => {
    if (viewMode !== 'earnings') return
    const cacheKey = `${portfolioId ?? 'default'}::${symbolsSignature}`
    if (loadedEarningsKeyRef.current === cacheKey) return

    let cancelled = false
    setEarningsLoading(true)
    setEarningsError(null)
    api
      .getEarningsCalendar(portfolioId)
      .then((res) => {
        if (cancelled) return
        setEarningsItems(res.items || [])
        loadedEarningsKeyRef.current = cacheKey
      })
      .catch((err) => {
        if (cancelled) return
        setEarningsError(err instanceof Error ? err.message : 'No se pudo cargar el calendario')
      })
      .finally(() => {
        if (!cancelled) setEarningsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [viewMode, portfolioId, symbolsSignature])

  useEffect(() => {
    const changed: Record<string, { dir: 'up' | 'down'; seq: number }> = {}
    for (const pos of positions) {
      const prev = prevPriceRef.current[pos.symbol]
      if (prev !== undefined && Math.abs(pos.current_price - prev) > 1e-6) {
        changed[pos.symbol] = {
          dir: pos.current_price > prev ? 'up' : 'down',
          seq: Date.now() + Math.random(),
        }
      }
      prevPriceRef.current[pos.symbol] = pos.current_price
    }
    if (Object.keys(changed).length > 0) {
      setRowFlashes((curr) => ({ ...curr, ...changed }))
      const timer = setTimeout(() => {
        setRowFlashes((curr) => {
          const copy = { ...curr }
          for (const k of Object.keys(changed)) {
            if (copy[k]?.seq === changed[k].seq) {
              delete copy[k]
            }
          }
          return copy
        })
      }, 1200)
      return () => clearTimeout(timer)
    }
  }, [positions])

  const activeClosed = viewMode === 'closed' && closedPositions.length > 0
  const activeEarnings = viewMode === 'earnings'
  const sortedClosed = [...closedPositions].sort(
    (a, b) => b.realized_pnl + b.dividends - (a.realized_pnl + a.dividends)
  )
  const closedRealizedSum = closedPositions.reduce((acc, p) => acc + p.realized_pnl, 0)
  const closedDivSum = closedPositions.reduce((acc, p) => acc + p.dividends, 0)

  return (
    <section className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[19px] font-bold tracking-tight text-white sm:text-[20px]">
            {activeEarnings
              ? 'Calendario de Reportes'
              : activeClosed
                ? 'Posiciones Cerradas'
                : 'Tus Posiciones'}
          </h2>
          <p className="mt-0.5 text-xs text-[#8c939a]">
            {activeEarnings
              ? 'Próximas fechas de resultados trimestrales y estimados de tus activos en cartera'
              : activeClosed
                ? 'Ganancia o pérdida realizada en acciones que ya vendiste por completo'
                : 'Toca cualquier acción para ver su gráfica y puntos de compra/venta'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-full border border-[#26292e] bg-[#121417] p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setViewMode('open')}
              className={`rounded-full px-3 py-1 transition ${
                !activeClosed && !activeEarnings
                  ? 'bg-[#26292e] text-white'
                  : 'text-[#8c939a] hover:text-white'
              }`}
            >
              Abiertas ({positions.length})
            </button>
            {closedPositions.length > 0 && (
              <button
                type="button"
                onClick={() => setViewMode('closed')}
                className={`rounded-full px-3 py-1 transition ${
                  activeClosed ? 'bg-[#26292e] text-white' : 'text-[#8c939a] hover:text-white'
                }`}
              >
                Cerradas ({closedPositions.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setViewMode('earnings')}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 transition ${
                activeEarnings ? 'bg-[#26292e] text-white' : 'text-[#8c939a] hover:text-white'
              }`}
            >
              <Calendar className="h-3.5 w-3.5" />
              <span>Reportes</span>
            </button>
          </div>
        </div>
      </div>

      {activeEarnings ? (
        <div className="mt-3">
          {earningsLoading && earningsItems.length === 0 ? (
            <div className="rounded-lg border border-[#26292e] bg-[#121417] p-6 text-center text-xs text-[#8c939a]">
              Consultando fechas de próximos reportes...
            </div>
          ) : earningsError ? (
            <div className="rounded-lg border border-[#FF5000]/30 bg-[#121417] p-4 text-xs text-[#FF5000]">
              {earningsError}
            </div>
          ) : earningsItems.length === 0 ? (
            <div className="rounded-lg border border-[#26292e] bg-[#121417] p-6 text-center text-xs text-[#8c939a]">
              No hay posiciones abiertas en esta cartera para mostrar reportes.
            </div>
          ) : (
            <div className="divide-y divide-[#1e2125] rounded-lg border border-[#26292e] bg-[#121417]/60">
              {earningsItems.map((item) => {
                const pos = positionBySymbol.get(item.symbol)
                const days = item.days_until
                let badgeLabel = 'Sin fecha próxima'
                let badgeClass = 'bg-[#1a1d21] text-[#8c939a]'
                if (item.earnings_date && days !== null) {
                  if (days === 0) {
                    badgeLabel = 'Hoy'
                    badgeClass = 'bg-[#00C805]/20 text-[#00C805]'
                  } else if (days === 1) {
                    badgeLabel = 'Mañana'
                    badgeClass = 'bg-[#f59e0b]/20 text-[#fbbf24]'
                  } else if (days > 1 && days <= 14) {
                    badgeLabel = `En ${days} días`
                    badgeClass = 'bg-[#f59e0b]/15 text-[#fbbf24]'
                  } else if (days > 14) {
                    badgeLabel = `En ${days} días`
                    badgeClass = 'bg-[#26292e] text-[#d4d8dd]'
                  } else {
                    badgeLabel = `Hace ${Math.abs(days)} días`
                    badgeClass = 'bg-[#1a1d21] text-[#8c939a]'
                  }
                }
                return (
                  <button
                    key={item.symbol}
                    type="button"
                    onClick={() => onSelectSymbol(item.symbol)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-[#1a1d21]/70"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <CompanyLogo
                        symbol={item.symbol}
                        domain={pos?.website_domain}
                        size={32}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-white">{item.symbol}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${badgeClass}`}
                          >
                            {badgeLabel}
                          </span>
                        </div>
                        <div className="truncate text-xs text-[#8c939a]">
                          {pos?.name || item.symbol}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 text-right tabular-nums">
                      <div className="text-xs font-semibold text-white sm:text-sm">
                        {item.earnings_date
                          ? item.earnings_date_end
                            ? `${formatEarningsDate(item.earnings_date)} – ${formatEarningsDate(item.earnings_date_end)}`
                            : formatEarningsDate(item.earnings_date)
                          : 'N/D (ETF o sin fecha)'}
                      </div>
                      <div className="mt-0.5 flex flex-wrap justify-end gap-x-2.5 text-[11px] text-[#8c939a]">
                        {item.eps_estimate !== null && (
                          <span>Est. EPS: ${item.eps_estimate.toFixed(2)}</span>
                        )}
                        {item.revenue_estimate !== null && (
                          <span>Ingresos: {formatCompactRevenue(item.revenue_estimate)}</span>
                        )}
                        {item.eps_estimate === null &&
                          item.revenue_estimate === null &&
                          item.ex_dividend_date && (
                            <span>Ex-div: {formatEarningsDate(item.ex_dividend_date)}</span>
                          )}
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      ) : activeClosed ? (
        <>
          <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-[#26292e] bg-[#121417] p-3 text-xs tabular-nums sm:p-4">
            <div>
              <div className="text-[#8c939a]">Ganancia realizada</div>
              <div
                className="mt-0.5 text-sm font-bold sm:text-base"
                style={{ color: closedRealizedSum >= 0 ? '#00C805' : '#FF5000' }}
              >
                {formatSignedCurrency(closedRealizedSum, currency)}
              </div>
            </div>
            <div>
              <div className="text-[#8c939a]">Dividendos cerradas</div>
              <div className="mt-0.5 text-sm font-bold text-[#00C805] sm:text-base">
                +{formatCurrency(closedDivSum, currency)}
              </div>
            </div>
            <div>
              <div className="text-[#8c939a]">Total c/ dividendos</div>
              <div
                className="mt-0.5 text-sm font-bold sm:text-base"
                style={{
                  color: closedRealizedSum + closedDivSum >= 0 ? '#00C805' : '#FF5000',
                }}
              >
                {formatSignedCurrency(closedRealizedSum + closedDivSum, currency)}
              </div>
            </div>
          </div>

          {/* Mobile Closed List (< md) */}
          <div className="mt-3 divide-y divide-[#1e2125] border-t border-[#26292e] md:hidden">
            {sortedClosed.map((pos) => {
              const totalWithDiv = pos.realized_pnl + pos.dividends
              const isUp = pos.realized_pnl >= 0
              const isTotalUp = totalWithDiv >= 0
              return (
                <button
                  key={pos.symbol}
                  type="button"
                  onClick={() => onSelectSymbol(pos.symbol)}
                  className="flex w-full items-center justify-between gap-3 rounded-md px-1 py-3.5 text-left active:bg-[#121417]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <CompanyLogo symbol={pos.symbol} domain={pos.website_domain} size={28} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-bold text-white">{pos.symbol}</span>
                        <span className="rounded bg-[#1e2125] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#8c939a]">
                          Cerrada
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-[#8c939a]">{pos.name}</div>
                      {pos.dividends > 0 && (
                        <div className="mt-1 text-[11px] text-[#00C805] tabular-nums">
                          Div: +{formatCurrency(pos.dividends, currency)}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <div
                      className="text-[14px] font-bold"
                      style={{ color: isUp ? '#00C805' : '#FF5000' }}
                    >
                      {formatSignedCurrency(pos.realized_pnl, currency)}
                    </div>
                    {pos.dividends > 0 && (
                      <div
                        className="mt-0.5 text-[11px] font-semibold"
                        style={{ color: isTotalUp ? '#00C805' : '#FF5000' }}
                      >
                        Total: {formatSignedCurrency(totalWithDiv, currency)}
                      </div>
                    )}
                  </div>
                </button>
              )
            })}
          </div>

          {/* Desktop Closed Table (>= md) */}
          <div className="mt-4 hidden overflow-x-auto md:block">
            <table className="w-full min-w-[640px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#26292e] text-[11px] font-semibold uppercase tracking-wider text-[#8c939a]">
                  <th className="pb-3">Nombre</th>
                  <th className="pb-3 text-right">Precio actual</th>
                  <th className="pb-3 text-right">Dividendos</th>
                  <th className="pb-3 text-right">Ganancia realizada</th>
                  <th className="pb-3 text-right">Total c/ div.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e2125]">
                {sortedClosed.map((pos) => {
                  const totalWithDiv = pos.realized_pnl + pos.dividends
                  const isUp = pos.realized_pnl >= 0
                  const isTotalUp = totalWithDiv >= 0
                  return (
                    <tr
                      key={pos.symbol}
                      onClick={() => onSelectSymbol(pos.symbol)}
                      className="cursor-pointer transition hover:bg-[#121417]"
                    >
                      <td className="py-4 pr-3">
                        <div className="flex items-center gap-2.5">
                          <CompanyLogo symbol={pos.symbol} domain={pos.website_domain} size={28} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-white">{pos.symbol}</span>
                              <span className="rounded bg-[#1e2125] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#8c939a]">
                                Cerrada
                              </span>
                            </div>
                            <div className="max-w-[220px] truncate text-xs text-[#8c939a]">
                              {pos.name}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-4 text-right font-medium text-[#d4d8dd] tabular-nums">
                        {pos.price_available ? formatCurrency(pos.current_price, currency) : '—'}
                      </td>
                      <td className="py-4 text-right font-medium text-[#00C805] tabular-nums">
                        {pos.dividends > 0 ? `+${formatCurrency(pos.dividends, currency)}` : '—'}
                      </td>
                      <td
                        className="py-4 text-right font-semibold tabular-nums"
                        style={{ color: isUp ? '#00C805' : '#FF5000' }}
                      >
                        {formatSignedCurrency(pos.realized_pnl, currency)}
                      </td>
                      <td
                        className="py-4 text-right font-bold tabular-nums"
                        style={{ color: isTotalUp ? '#00C805' : '#FF5000' }}
                      >
                        {formatSignedCurrency(totalWithDiv, currency)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : positions.length === 0 ? (
        <div className="py-12 text-center text-sm text-[#8c939a]">
          Aún no tienes posiciones abiertas. Registra una compra para comenzar.
        </div>
      ) : (
        <>
          {/* Mobile Native Robinhood List (< md) */}
          <div className="mt-3 divide-y divide-[#1e2125] border-t border-[#26292e] md:hidden">
            {positions.map((pos) => {
              const isUp = pos.unrealized_pnl >= 0
              const isDayUp = pos.day_change_pct >= 0
              const flash = rowFlashes[pos.symbol]
              const flashCls =
                flash?.dir === 'up' ? 'pt-flash-up' : flash?.dir === 'down' ? 'pt-flash-down' : ''
              return (
                <button
                  key={flash ? `${pos.symbol}-m-${flash.seq}` : pos.symbol}
                  type="button"
                  onClick={() => onSelectSymbol(pos.symbol)}
                  className={`flex w-full items-center justify-between gap-3 rounded-md px-1 py-3.5 text-left active:bg-[#121417] ${flashCls}`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <CompanyLogo symbol={pos.symbol} domain={pos.website_domain} size={28} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-bold text-white">{pos.symbol}</span>
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px] font-bold tabular-nums"
                          style={{
                            backgroundColor: isDayUp
                              ? 'rgba(0, 200, 5, 0.14)'
                              : 'rgba(255, 80, 0, 0.14)',
                            color: isDayUp ? '#00C805' : '#FF5000',
                          }}
                        >
                          Hoy {formatPct(pos.day_change_pct)}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-[#8c939a]">{pos.name}</div>
                      <div className="mt-1 text-[11px] text-[#6c737a] tabular-nums">
                        {formatShares(pos.shares)} tít. · Prom. {formatCurrency(pos.avg_cost, currency)} ·{' '}
                        {pos.weight_pct.toFixed(1)}%
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 text-right tabular-nums">
                    <div className="text-[14px] font-bold text-white">
                      {maskMoney(formatCurrency(pos.market_value, currency))}
                    </div>
                    <div className="text-[11px] text-[#9ba3ab]">
                      {formatCurrency(pos.current_price, currency)}
                    </div>
                    <div
                      className="mt-0.5 text-xs font-semibold"
                      style={{ color: isUp ? '#00C805' : '#FF5000' }}
                    >
                      {maskMoney(formatSignedCurrency(pos.unrealized_pnl, currency))} (
                      {formatPct(pos.unrealized_pct)})
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          {/* Desktop Table (>= md) */}
          <div className="mt-4 hidden overflow-x-auto md:block">
            <table className="w-full min-w-[720px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#26292e] text-[11px] font-semibold uppercase tracking-wider text-[#8c939a]">
                  <th className="pb-3">Nombre</th>
                  <th className="pb-3 text-right">Títulos</th>
                  <th className="pb-3 text-right">Precio</th>
                  <th className="pb-3 text-right">Costo prom.</th>
                  <th className="pb-3 text-right">Hoy</th>
                  <th className="pb-3 text-right">Valor</th>
                  <th className="pb-3 text-right">Retorno total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e2125]">
                {positions.map((pos) => {
                  const isUp = pos.unrealized_pnl >= 0
                  const isDayUp = pos.day_change_pct >= 0
                  const flash = rowFlashes[pos.symbol]
                  const flashCls =
                    flash?.dir === 'up' ? 'pt-flash-up' : flash?.dir === 'down' ? 'pt-flash-down' : ''
                  return (
                    <tr
                      key={flash ? `${pos.symbol}-d-${flash.seq}` : pos.symbol}
                      onClick={() => onSelectSymbol(pos.symbol)}
                      className={`cursor-pointer transition hover:bg-[#121417] ${flashCls}`}
                    >
                      <td className="py-4 pr-3">
                        <div className="flex items-center gap-2.5">
                          <CompanyLogo symbol={pos.symbol} domain={pos.website_domain} size={28} />
                          <div className="min-w-0">
                            <div className="font-bold text-white">{pos.symbol}</div>
                            <div className="max-w-[200px] truncate text-xs text-[#8c939a]">
                              {pos.name}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-4 text-right text-[#d4d8dd] tabular-nums">
                        {maskShares(formatShares(pos.shares))}
                      </td>
                      <td className="py-4 text-right font-medium text-white tabular-nums">
                        <div>{formatCurrency(pos.current_price, currency)}</div>
                        {!pos.price_available && (
                          <div className="text-[10px] text-[#FFD600]">Sin cotización</div>
                        )}
                      </td>
                      <td className="py-4 text-right text-[#9ba3ab] tabular-nums">
                        {maskMoney(formatCurrency(pos.avg_cost, currency))}
                      </td>
                      <td
                        className="py-4 text-right font-semibold tabular-nums"
                        style={{ color: isDayUp ? '#00C805' : '#FF5000' }}
                      >
                        {formatPct(pos.day_change_pct)}
                      </td>
                      <td className="py-4 text-right font-semibold text-white tabular-nums">
                        <div>{maskMoney(formatCurrency(pos.market_value, currency))}</div>
                        <div className="text-[11px] font-normal text-[#8c939a]">
                          {pos.weight_pct.toFixed(1)}%
                        </div>
                      </td>
                      <td className="py-4 text-right tabular-nums">
                        <div
                          className="font-semibold"
                          style={{ color: isUp ? '#00C805' : '#FF5000' }}
                        >
                          {maskMoney(formatSignedCurrency(pos.unrealized_pnl, currency))}
                        </div>
                        <div
                          className="text-xs opacity-90"
                          style={{ color: isUp ? '#00C805' : '#FF5000' }}
                        >
                          {formatPct(pos.unrealized_pct)}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}
