import React, { useEffect, useRef, useState } from 'react'
import type { Position } from '../types'
import { formatCurrency, formatPct, formatShares, formatSignedCurrency } from '../utils/format'
import { CompanyLogo } from './CompanyLogo'

interface Props {
  positions: Position[]
  currency: string
  onSelectSymbol: (symbol: string) => void
}

export const PositionsTable: React.FC<Props> = ({ positions, currency, onSelectSymbol }) => {
  const prevPriceRef = useRef<Record<string, number>>({})
  const [rowFlashes, setRowFlashes] = useState<Record<string, { dir: 'up' | 'down'; seq: number }>>({})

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

  return (
    <section className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <h2 className="text-[19px] font-bold tracking-tight text-white sm:text-[20px]">
            Tus Posiciones
          </h2>
          <p className="mt-0.5 text-xs text-[#8c939a]">
            Toca cualquier acción para ver su gráfica y puntos de compra/venta
          </p>
        </div>
        <span className="shrink-0 text-xs font-medium text-[#8c939a] tabular-nums">
          {positions.length} {positions.length === 1 ? 'activo' : 'activos'}
        </span>
      </div>

      {positions.length === 0 ? (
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
                      {formatCurrency(pos.market_value, currency)}
                    </div>
                    <div className="text-[11px] text-[#9ba3ab]">
                      {formatCurrency(pos.current_price, currency)}
                    </div>
                    <div
                      className="mt-0.5 text-xs font-semibold"
                      style={{ color: isUp ? '#00C805' : '#FF5000' }}
                    >
                      {formatSignedCurrency(pos.unrealized_pnl, currency)} (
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
                        {formatShares(pos.shares)}
                      </td>
                      <td className="py-4 text-right font-medium text-white tabular-nums">
                        <div>{formatCurrency(pos.current_price, currency)}</div>
                        {!pos.price_available && (
                          <div className="text-[10px] text-[#FFD600]">Sin cotización</div>
                        )}
                      </td>
                      <td className="py-4 text-right text-[#9ba3ab] tabular-nums">
                        {formatCurrency(pos.avg_cost, currency)}
                      </td>
                      <td
                        className="py-4 text-right font-semibold tabular-nums"
                        style={{ color: isDayUp ? '#00C805' : '#FF5000' }}
                      >
                        {formatPct(pos.day_change_pct)}
                      </td>
                      <td className="py-4 text-right font-semibold text-white tabular-nums">
                        <div>{formatCurrency(pos.market_value, currency)}</div>
                        <div className="text-[11px] font-normal text-[#8c939a]">
                          {pos.weight_pct.toFixed(1)}%
                        </div>
                      </td>
                      <td className="py-4 text-right tabular-nums">
                        <div
                          className="font-semibold"
                          style={{ color: isUp ? '#00C805' : '#FF5000' }}
                        >
                          {formatSignedCurrency(pos.unrealized_pnl, currency)}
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
