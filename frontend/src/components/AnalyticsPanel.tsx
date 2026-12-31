import React from 'react'
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Calendar, Coins } from 'lucide-react'
import type { AnalyticsResponse, DividendMonthPoint, Position } from '../types'
import { formatCurrency, formatPct } from '../utils/format'
import { usePrivacy } from '../context/PrivacyContext'
import { CompanyLogo } from './CompanyLogo'

const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']

interface Props {
  analytics: AnalyticsResponse | null
  loading: boolean
  currency: string
  positions: Position[]
  onSelectSymbol: (symbol: string, name?: string) => void
}

function cellStyle(pct: number | undefined): React.CSSProperties {
  if (pct === undefined) return {}
  const intensity = Math.min(Math.abs(pct) / 10, 1)
  if (pct > 0) {
    const alpha = 0.09 + intensity * 0.24
    return {
      backgroundColor: `rgba(0, 200, 5, ${alpha.toFixed(3)})`,
      color: pct >= 5 ? '#d9ffe0' : '#00C805',
    }
  }
  if (pct < 0) {
    const alpha = 0.09 + intensity * 0.24
    return {
      backgroundColor: `rgba(255, 80, 0, ${alpha.toFixed(3)})`,
      color: pct <= -5 ? '#ffe1d6' : '#FF5000',
    }
  }
  return {
    backgroundColor: 'rgba(140, 147, 154, 0.08)',
    color: '#9ba3ab',
  }
}

function formatYmLabel(ym: string): string {
  const [y, m] = ym.split('-')
  const mIdx = Number(m) - 1
  if (mIdx >= 0 && mIdx < 12) {
    return `${MONTHS[mIdx]} ${y}`
  }
  return ym
}

interface DivTooltipProps {
  active?: boolean
  payload?: Array<{ payload: DividendMonthPoint }>
  currency: string
}

const DividendBarTooltip: React.FC<DivTooltipProps> = ({ active, payload, currency }) => {
  const { privacyMode, maskMoney } = usePrivacy()
  if (!active || !payload || payload.length === 0) return null
  const pt = payload[0]?.payload
  if (!pt) return null
  return (
    <div className="rounded-md border border-[#26292e] bg-[#121417]/95 px-3 py-2 text-xs shadow-xl">
      <div className="text-[11px] text-[#8c939a]">{formatYmLabel(pt.ym)}</div>
      <div className="mt-1 font-bold text-[#00C805] tabular-nums">
        {privacyMode ? '••••••' : `+${maskMoney(formatCurrency(pt.amount, currency))}`}
      </div>
      <div className="mt-0.5 text-[10px] text-[#8c939a]">
        {pt.count === 1 ? '1 pago' : `${pt.count} pagos`}
      </div>
    </div>
  )
}

export const AnalyticsPanel: React.FC<Props> = ({
  analytics,
  loading,
  currency,
  positions,
  onSelectSymbol,
}) => {
  const { privacyMode, maskMoney } = usePrivacy()
  const domainBySym = React.useMemo(() => {
    const map = new Map<string, string>()
    for (const p of positions) {
      if (p.website_domain) map.set(p.symbol, p.website_domain)
    }
    return map
  }, [positions])

  if (loading && !analytics) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-[#8c939a]">
        Calculando calendario mensual y desglose de dividendos...
      </div>
    )
  }

  if (!analytics) {
    return (
      <div className="py-16 text-center text-sm text-[#8c939a]">
        Registra al menos una compra para ver el análisis mensual y de dividendos.
      </div>
    )
  }

  const { monthly_returns: mr, dividends_breakdown: div } = analytics

  return (
    <div className="min-w-0 space-y-10">
      {/* SECTION 1: Calendario de Retornos Mensuales */}
      <section className="min-w-0">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#26292e] pb-4">
          <div>
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-[#00C805]" />
              <h2 className="text-[18px] font-bold tracking-[-0.02em] text-white">
                Calendario de Retornos Mensuales
              </h2>
            </div>
            <p className="mt-1 text-xs text-[#8c939a]">
              Rentabilidad TWR mes a mes (sin distorsión por aportes) y acumulado por año.
            </p>
          </div>

          {mr.stats.total_months > 0 && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs tabular-nums">
              {mr.stats.best_month && (
                <div>
                  <span className="text-[#8c939a]">Mejor mes: </span>
                  <strong className="font-semibold text-[#00C805]">
                    {formatPct(mr.stats.best_month.pct)}
                  </strong>
                  <span className="ml-1 text-[11px] text-[#6c737a]">
                    ({formatYmLabel(mr.stats.best_month.ym)})
                  </span>
                </div>
              )}
              {mr.stats.worst_month && (
                <div>
                  <span className="text-[#8c939a]">Peor mes: </span>
                  <strong className="font-semibold text-[#FF5000]">
                    {formatPct(mr.stats.worst_month.pct)}
                  </strong>
                  <span className="ml-1 text-[11px] text-[#6c737a]">
                    ({formatYmLabel(mr.stats.worst_month.ym)})
                  </span>
                </div>
              )}
              <div>
                <span className="text-[#8c939a]">Meses positivos: </span>
                <strong className="font-semibold text-white">
                  {mr.stats.positive_months}/{mr.stats.total_months} ({mr.stats.win_rate_pct.toFixed(0)}%)
                </strong>
              </div>
              <div>
                <span className="text-[#8c939a]">Volatilidad anual: </span>
                <strong className="font-semibold text-white">
                  {mr.stats.annualized_volatility_pct.toFixed(1)}%
                </strong>
              </div>
            </div>
          )}
        </div>

        {mr.years.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#8c939a]">
            Aún no hay suficientes días históricos para generar el calendario mensual.
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-lg border border-[#26292e] bg-[#0a0c0e]">
            <table className="w-full min-w-[760px] border-collapse text-center text-[12px] tabular-nums">
              <thead>
                <tr className="border-b border-[#1e2125] text-[11px] font-semibold uppercase tracking-wider text-[#8c939a]">
                  <th className="sticky left-0 z-10 bg-[#0a0c0e] px-3 py-2.5 text-left">Año</th>
                  {MONTHS.map((m) => (
                    <th key={m} className="px-1.5 py-2.5">
                      {m}
                    </th>
                  ))}
                  <th className="border-l border-[#1e2125] px-3 py-2.5 text-right text-white">
                    Anual
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#16191d]">
                {mr.years.map((row) => (
                  <tr key={row.year} className="hover:bg-[#121417]/60">
                    <td className="sticky left-0 z-10 bg-[#0a0c0e] px-3 py-2.5 text-left text-[13px] font-bold text-white">
                      {row.year}
                    </td>
                    {MONTHS.map((_, idx) => {
                      const val = row.months[String(idx + 1)]
                      return (
                        <td key={idx} className="p-1">
                          {val !== undefined ? (
                            <div
                              style={cellStyle(val)}
                              className="rounded px-1.5 py-2 text-[11px] font-semibold"
                            >
                              {val > 0 ? '+' : ''}
                              {val.toFixed(1)}%
                            </div>
                          ) : (
                            <div className="py-2 text-[11px] text-[#3a3f47]">—</div>
                          )}
                        </td>
                      )
                    })}
                    <td className="border-l border-[#1e2125] px-3 py-2.5 text-right">
                      <span
                        className="text-[12px] font-bold"
                        style={{ color: row.annual_pct >= 0 ? '#00C805' : '#FF5000' }}
                      >
                        {formatPct(row.annual_pct)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* SECTION 2: Desglose de Dividendos */}
      <section className="min-w-0">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#26292e] pb-4">
          <div>
            <div className="flex items-center gap-2">
              <Coins className="h-4 w-4 text-[#00C805]" />
              <h2 className="text-[18px] font-bold tracking-[-0.02em] text-white">
                Desglose de Dividendos
              </h2>
            </div>
            <p className="mt-1 text-xs text-[#8c939a]">
              Ingresos brutos históricos, ritmo mensual y proyección anual según tus posiciones actuales.
            </p>
          </div>
        </div>

        {/* Clean 4-column Dividend KPIs */}
        <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-lg border border-[#26292e] bg-[#0a0c0e] px-4 py-3.5">
            <div className="text-[11px] font-medium text-[#8c939a]">Cobrado histórico</div>
            <div className="mt-1 text-[20px] font-bold text-[#00C805] tabular-nums">
              {maskMoney(formatCurrency(div.summary.total_received, currency))}
            </div>
            <div className="mt-0.5 text-[11px] text-[#6c737a] tabular-nums">
              Últimos 12m: {maskMoney(formatCurrency(div.summary.last_12m_received, currency))}
            </div>
          </div>

          <div className="rounded-lg border border-[#26292e] bg-[#0a0c0e] px-4 py-3.5">
            <div className="text-[11px] font-medium text-[#8c939a]">Proyección anual</div>
            <div className="mt-1 text-[20px] font-bold text-white tabular-nums">
              {maskMoney(formatCurrency(div.summary.estimated_annual, currency))}
            </div>
            <div className="mt-0.5 text-[11px] text-[#6c737a] tabular-nums">
              ~{maskMoney(formatCurrency(div.summary.estimated_monthly_avg, currency))} / mes
            </div>
          </div>

          <div className="rounded-lg border border-[#26292e] bg-[#0a0c0e] px-4 py-3.5">
            <div className="text-[11px] font-medium text-[#8c939a]">Yield sobre costo</div>
            <div className="mt-1 text-[20px] font-bold text-white tabular-nums">
              {div.summary.yield_on_cost_pct.toFixed(2)}%
            </div>
            <div className="mt-0.5 text-[11px] text-[#6c737a]">Sobre tu dinero invertido</div>
          </div>

          <div className="rounded-lg border border-[#26292e] bg-[#0a0c0e] px-4 py-3.5">
            <div className="text-[11px] font-medium text-[#8c939a]">Yield actual</div>
            <div className="mt-1 text-[20px] font-bold text-white tabular-nums">
              {div.summary.portfolio_yield_pct.toFixed(2)}%
            </div>
            <div className="mt-0.5 text-[11px] text-[#6c737a]">Sobre valor de mercado</div>
          </div>
        </div>

        {/* Monthly Dividend Bar Chart */}
        {div.by_month.length > 0 ? (
          <div className="mt-6 rounded-lg border border-[#26292e] bg-[#0a0c0e] p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[13px] font-semibold text-white">Dividendos por mes</h3>
              <span className="text-[11px] text-[#8c939a]">Brutos estimados ({currency})</span>
            </div>
            <div className="h-[200px] w-full sm:h-[230px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={div.by_month} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: '#8c939a' }}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: '#6c737a' }}
                    tickFormatter={(v) => `$${Number(v).toFixed(0)}`}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                    content={<DividendBarTooltip currency={currency} />}
                  />
                  <Bar
                    dataKey="amount"
                    fill="#00C805"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : (
          <div className="mt-6 rounded-lg border border-[#26292e] bg-[#0a0c0e] py-10 text-center text-sm text-[#8c939a]">
            Ninguna de las acciones en este portafolio ha registrado pagos de dividendos en tu periodo de tenencia.
          </div>
        )}

        {/* Per-Company Ranking + Recent Payouts */}
        {div.by_symbol.length > 0 && (
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* By Company */}
            <div className="rounded-lg border border-[#26292e] bg-[#0a0c0e] p-4 sm:p-5 lg:col-span-7">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-[13px] font-semibold text-white">Empresas que más pagan</h3>
                <span className="text-[11px] text-[#8c939a]">
                  {div.by_symbol.length} {div.by_symbol.length === 1 ? 'empresa' : 'empresas'}
                </span>
              </div>
              <div className="divide-y divide-[#16191d]">
                {div.by_symbol.map((item) => (
                  <button
                    key={item.symbol}
                    type="button"
                    onClick={() => onSelectSymbol(item.symbol, item.name)}
                    className="flex w-full items-center justify-between gap-3 py-2.5 text-left transition hover:bg-[#121417]/80"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <CompanyLogo
                        symbol={item.symbol}
                        domain={domainBySym.get(item.symbol)}
                        size={28}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-bold text-white">{item.symbol}</span>
                          {!item.is_open && (
                            <span className="rounded bg-[#1e2125] px-1.5 py-0.5 text-[9px] font-semibold uppercase text-[#8c939a]">
                              Cerrada
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-[#8c939a]">{item.name}</div>
                      </div>
                    </div>

                    <div className="shrink-0 text-right tabular-nums">
                      <div className="text-[13px] font-bold text-[#00C805]">
                        {privacyMode ? '••••••' : `+${formatCurrency(item.total_received, currency)}`}
                      </div>
                      <div className="text-[11px] text-[#8c939a]">
                        {item.is_open && item.annual_estimated > 0
                          ? `~${maskMoney(formatCurrency(item.annual_estimated, currency))}/año · YoC ${item.yield_on_cost_pct.toFixed(2)}%`
                          : `${item.payments_count} ${item.payments_count === 1 ? 'pago' : 'pagos'}`}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Recent Payouts */}
            <div className="rounded-lg border border-[#26292e] bg-[#0a0c0e] p-4 sm:p-5 lg:col-span-5">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-[13px] font-semibold text-white">Últimos pagos</h3>
                <span className="text-[11px] text-[#8c939a]">Fecha ex-dividendo</span>
              </div>
              <div className="max-h-[340px] divide-y divide-[#16191d] overflow-y-auto pr-1">
                {div.recent_events.map((ev, idx) => (
                  <div
                    key={`${ev.symbol}-${ev.date}-${idx}`}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs tabular-nums"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-white">{ev.symbol}</span>
                        <span className="text-[11px] text-[#6c737a]">{ev.date}</span>
                      </div>
                      <div className="truncate text-[11px] text-[#8c939a]">
                        {ev.shares > 0 ? `${ev.shares.toFixed(2)} acc.` : ev.name}
                      </div>
                    </div>
                    <div className="shrink-0 font-semibold text-[#00C805]">
                      {privacyMode ? '••••••' : `+${formatCurrency(ev.amount, currency)}`}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
