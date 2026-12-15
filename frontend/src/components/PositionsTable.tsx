import React from 'react'
import type { Position } from '../types'
import { formatCurrency, formatPct, formatShares, formatSignedCurrency } from '../utils/format'

interface Props {
  positions: Position[]
  currency: string
  onSelectSymbol: (symbol: string) => void
}

export const PositionsTable: React.FC<Props> = ({ positions, currency, onSelectSymbol }) => {
  return (
    <section>
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-bold tracking-tight text-white">Tus Posiciones</h2>
          <p className="mt-0.5 text-xs text-[#8c939a]">
            Haz clic en cualquier acción para ver su gráfica y puntos de compra/venta
          </p>
        </div>
        <span className="text-xs font-medium text-[#8c939a] tabular-nums">
          {positions.length} {positions.length === 1 ? 'activo' : 'activos'}
        </span>
      </div>

      {positions.length === 0 ? (
        <div className="py-12 text-center text-sm text-[#8c939a]">
          Aún no tienes posiciones abiertas. Registra una compra para comenzar.
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto">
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
                return (
                  <tr
                    key={pos.symbol}
                    onClick={() => onSelectSymbol(pos.symbol)}
                    className="cursor-pointer transition hover:bg-[#121417]"
                  >
                    <td className="py-4 pr-3">
                      <div className="font-bold text-white">{pos.symbol}</div>
                      <div className="max-w-[200px] truncate text-xs text-[#8c939a]">
                        {pos.name}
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
      )}
    </section>
  )
}
