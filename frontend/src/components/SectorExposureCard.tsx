import React, { useMemo, useState } from 'react'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { Layers } from 'lucide-react'
import type { Position } from '../types'
import { formatCurrency, formatPct, formatSignedCurrency } from '../utils/format'
import { usePrivacy } from '../context/PrivacyContext'
import { CompanyLogo } from './CompanyLogo'

interface Props {
  positions: Position[]
  currency: string
  onSelectSymbol: (symbol: string) => void
}

type GroupingMode = 'sector' | 'industry' | 'theme'

const PALETTE = [
  '#00C805',
  '#3b82f6',
  '#f59e0b',
  '#a855f7',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
  '#f97316',
  '#6366f1',
  '#14b8a6',
]

const BOND_ETFS = new Set(['SGOV', 'BIL', 'SHY', 'SHV', 'IEF', 'TLT', 'BND', 'AGG', 'VGSH', 'USFR'])
const INDEX_ETFS = new Set(['SPY', 'VOO', 'IVV', 'VTI', 'QQQ', 'QQQM', 'DIA', 'IWM', 'VT', 'SCHD'])

const SECTOR_ES: Record<string, string> = {
  Technology: 'Tecnología',
  'Communication Services': 'Comunicaciones',
  'Consumer Cyclical': 'Consumo Discrecional',
  'Consumer Defensive': 'Consumo Básico',
  Healthcare: 'Salud',
  'Financial Services': 'Finanzas',
  Industrials: 'Industria',
  'Basic Materials': 'Materiales',
  Energy: 'Energía',
  Utilities: 'Servicios Públicos',
  'Real Estate': 'Bienes Raíces',
  ETF: 'ETFs',
  Otros: 'Otros',
}

const INDUSTRY_ES: Record<string, string> = {
  Semiconductors: 'Semiconductores',
  'Semiconductor Equipment & Materials': 'Equipos de Semiconductores',
  'Software - Infrastructure': 'Software e Infraestructura',
  'Software - Application': 'Software de Aplicaciones',
  'Internet Content & Information': 'Contenido e Internet',
  'Internet Retail': 'Comercio Electrónico',
  'Consumer Electronics': 'Electrónica de Consumo',
  'Coking Coal': 'Carbón Metalúrgico',
  'Specialty Chemicals': 'Químicos Especiales',
  'Diagnostics & Research': 'Diagnóstico e Investigación',
  'Beverages - Non-Alcoholic': 'Bebidas No Alcohólicas',
  'Beverages - Wineries & Distilleries': 'Bebidas y Destilerías',
  'Luxury Goods': 'Bienes de Lujo',
  'Auto Manufacturers': 'Automotriz',
  'Credit Services': 'Servicios de Crédito',
  'Banks - Diversified': 'Banca Diversificada',
  'Oil & Gas Integrated': 'Petróleo y Gas Integrado',
  'Other Industrial Metals & Mining': 'Minería y Metales',
  'Electronic Gaming & Multimedia': 'Videojuegos y Multimedia',
  'Restaurants': 'Restaurantes',
  'Discount Stores': 'Tiendas de Descuento',
  'Drug Manufacturers - General': 'Farmacéuticas',
  'Medical Devices': 'Dispositivos Médicos',
  'Aerospace & Defense': 'Aeroespacial y Defensa',
}

function classifySector(pos: Position): string {
  const sym = pos.symbol.toUpperCase()
  if (BOND_ETFS.has(sym)) return 'Bonos y Liquidez'
  if (INDEX_ETFS.has(sym)) return 'ETFs de Índices'
  if (pos.quote_type === 'ETF' && (!pos.sector || pos.sector === 'ETF' || pos.sector === 'Otros')) {
    return 'ETFs'
  }
  return SECTOR_ES[pos.sector] || pos.sector || 'Otros'
}

function classifyIndustry(pos: Position): string {
  const sym = pos.symbol.toUpperCase()
  if (BOND_ETFS.has(sym)) return 'Letras del Tesoro / Liquidez'
  if (INDEX_ETFS.has(sym)) return 'ETF de Índice Amplio'
  const raw = (pos.industry || '').trim()
  if (raw) return INDUSTRY_ES[raw] || raw
  return classifySector(pos)
}

function classifyTheme(pos: Position): string {
  const sym = pos.symbol.toUpperCase()
  if (BOND_ETFS.has(sym)) return 'Renta Fija y Liquidez'
  if (INDEX_ETFS.has(sym)) return 'Índices Amplios (ETF)'

  const ind = (pos.industry || '').toLowerCase()
  const sec = (pos.sector || '').toLowerCase()

  if (
    ind.includes('semiconductor') ||
    ind.includes('software') ||
    ind.includes('internet content') ||
    ind.includes('information technology') ||
    sec === 'technology' ||
    sec === 'communication services'
  ) {
    return 'IA, Nube y Tecnología'
  }
  if (
    sec === 'basic materials' ||
    sec === 'industrials' ||
    sec === 'energy' ||
    ind.includes('coal') ||
    ind.includes('mining') ||
    ind.includes('chemical')
  ) {
    return 'Materiales, Energía e Industria'
  }
  if (sec === 'healthcare' || ind.includes('diagnostics') || ind.includes('drug') || ind.includes('medical')) {
    return 'Salud y Biotecnología'
  }
  if (sec === 'consumer cyclical' || sec === 'consumer defensive' || ind.includes('retail') || ind.includes('beverage')) {
    return 'Consumo y Marcas'
  }
  if (sec === 'financial services' || ind.includes('bank') || ind.includes('credit')) {
    return 'Finanzas y Fintech'
  }
  if (sec === 'real estate' || sec === 'utilities') {
    return 'Bienes Raíces y Servicios'
  }
  if (pos.quote_type === 'ETF') return 'ETFs Temáticos / Otros'
  return 'Otros Sectores'
}

interface GroupBucket {
  name: string
  color: string
  marketValue: number
  costBasis: number
  unrealizedPnl: number
  unrealizedPct: number
  weightPct: number
  positions: Position[]
}

export const SectorExposureCard: React.FC<Props> = ({
  positions,
  currency,
  onSelectSymbol,
}) => {
  const [mode, setMode] = useState<GroupingMode>('sector')
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null)
  const [hoveredGroup, setHoveredGroup] = useState<string | null>(null)
  const { maskMoney } = usePrivacy()

  const { groups, totalValue } = useMemo(() => {
    const total = positions.reduce((acc, p) => acc + Math.max(0, p.market_value), 0)
    const map = new Map<
      string,
      { marketValue: number; costBasis: number; unrealizedPnl: number; positions: Position[] }
    >()

    for (const pos of positions) {
      const key =
        mode === 'sector'
          ? classifySector(pos)
          : mode === 'industry'
            ? classifyIndustry(pos)
            : classifyTheme(pos)
      const curr = map.get(key) || {
        marketValue: 0,
        costBasis: 0,
        unrealizedPnl: 0,
        positions: [],
      }
      curr.marketValue += Math.max(0, pos.market_value)
      curr.costBasis += Math.max(0, pos.cost_basis)
      curr.unrealizedPnl += pos.unrealized_pnl
      curr.positions.push(pos)
      map.set(key, curr)
    }

    const sorted: GroupBucket[] = Array.from(map.entries())
      .map(([name, data]) => {
        const weightPct = total > 0 ? (data.marketValue / total) * 100 : 0
        const unrealizedPct =
          data.costBasis > 0 ? (data.unrealizedPnl / data.costBasis) * 100 : 0
        return {
          name,
          color: '#00C805',
          marketValue: data.marketValue,
          costBasis: data.costBasis,
          unrealizedPnl: data.unrealizedPnl,
          unrealizedPct,
          weightPct,
          positions: [...data.positions].sort((a, b) => b.market_value - a.market_value),
        }
      })
      .sort((a, b) => b.marketValue - a.marketValue)
      .map((item, idx) => ({
        ...item,
        color: PALETTE[idx % PALETTE.length],
      }))

    return { groups: sorted, totalValue: total }
  }, [positions, mode])

  if (positions.length === 0) return null

  const activeName = hoveredGroup || expandedGroup
  const activeBucket = groups.find((g) => g.name === activeName) || null

  return (
    <section className="min-w-0 rounded-lg border border-[#26292e] bg-[#121417]/80 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-[#00C805]" />
            <h2 className="text-[18px] font-bold tracking-tight text-white sm:text-[19px]">
              Exposición por{' '}
              {mode === 'sector' ? 'Sector' : mode === 'industry' ? 'Industria' : 'Temática'}
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-[#8c939a]">
            Distribución visual de tu capital invertido; toca un grupo para ver sus empresas
          </p>
        </div>

        <div className="inline-flex rounded-full border border-[#26292e] bg-[#0b0d0f] p-0.5 text-xs font-semibold">
          {(
            [
              { id: 'sector', label: 'Sectores' },
              { id: 'industry', label: 'Industrias' },
              { id: 'theme', label: 'Temáticas' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setMode(item.id)
                setExpandedGroup(null)
                setHoveredGroup(null)
              }}
              className={`rounded-full px-3 py-1 transition ${
                mode === item.id ? 'bg-[#26292e] text-white' : 'text-[#8c939a] hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 items-center gap-5 lg:grid-cols-12">
        {/* Donut Chart */}
        <div className="relative h-60 w-full lg:col-span-5">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={groups}
                dataKey="marketValue"
                nameKey="name"
                innerRadius="62%"
                outerRadius="88%"
                paddingAngle={2}
                stroke="#121417"
                strokeWidth={2}
                isAnimationActive={false}
                onMouseEnter={(_, idx) => setHoveredGroup(groups[idx]?.name ?? null)}
                onMouseLeave={() => setHoveredGroup(null)}
                onClick={(entry) =>
                  setExpandedGroup((curr) => (curr === entry.name ? null : entry.name))
                }
              >
                {groups.map((g) => {
                  const dimmed = activeName !== null && activeName !== g.name
                  return (
                    <Cell
                      key={g.name}
                      fill={g.color}
                      opacity={dimmed ? 0.35 : 1}
                      style={{ cursor: 'pointer', transition: 'opacity 150ms ease' }}
                    />
                  )
                })}
              </Pie>
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || !payload[0]) return null
                  const g = payload[0].payload as GroupBucket
                  return (
                    <div className="rounded-md border border-[#26292e] bg-[#0b0d0f]/95 px-3 py-2 text-xs shadow-xl">
                      <div className="font-bold text-white">{g.name}</div>
                      <div className="mt-0.5 text-[#d4d8dd] tabular-nums">
                        {maskMoney(formatCurrency(g.marketValue, currency))} · {g.weightPct.toFixed(1)}%
                      </div>
                    </div>
                  )
                }}
              />
            </PieChart>
          </ResponsiveContainer>

          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
            <span className="max-w-[130px] truncate text-[11px] font-medium text-[#8c939a]">
              {activeBucket ? activeBucket.name : 'Total invertido'}
            </span>
            <span className="mt-0.5 text-base font-bold text-white tabular-nums sm:text-lg">
              {maskMoney(formatCurrency(activeBucket ? activeBucket.marketValue : totalValue, currency))}
            </span>
            <span className="text-[11px] font-semibold text-[#00C805] tabular-nums">
              {activeBucket
                ? `${activeBucket.weightPct.toFixed(1)}%`
                : `${groups.length} ${groups.length === 1 ? 'grupo' : 'grupos'}`}
            </span>
          </div>
        </div>

        {/* Breakdown List */}
        <div className="space-y-2 lg:col-span-7">
          {groups.map((g) => {
            const isOpen = expandedGroup === g.name
            const isUp = g.unrealizedPnl >= 0
            return (
              <div
                key={g.name}
                onMouseEnter={() => setHoveredGroup(g.name)}
                onMouseLeave={() => setHoveredGroup(null)}
                className={`rounded-md border transition ${
                  isOpen
                    ? 'border-[#383d45] bg-[#171a1e]'
                    : 'border-[#26292e] bg-[#0b0d0f]/70 hover:border-[#343941]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setExpandedGroup((curr) => (curr === g.name ? null : g.name))}
                  className="w-full px-3.5 py-2.5 text-left"
                >
                  <div className="flex items-center justify-between gap-2 text-xs sm:text-[13px]">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: g.color }}
                      />
                      <span className="truncate font-semibold text-white">{g.name}</span>
                      <span className="shrink-0 text-[11px] text-[#8c939a]">
                        ({g.positions.length})
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-3 tabular-nums">
                      <span
                        className="hidden text-[11px] font-medium sm:inline"
                        style={{ color: isUp ? '#00C805' : '#FF5000' }}
                      >
                        {maskMoney(formatSignedCurrency(g.unrealizedPnl, currency))} ({formatPct(g.unrealizedPct)})
                      </span>
                      <span className="font-bold text-white">
                        {maskMoney(formatCurrency(g.marketValue, currency))}
                      </span>
                      <span className="w-11 text-right text-xs font-semibold text-[#d4d8dd]">
                        {g.weightPct.toFixed(1)}%
                      </span>
                    </div>
                  </div>

                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#1e2125]">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(2, Math.min(100, g.weightPct))}%`,
                        backgroundColor: g.color,
                      }}
                    />
                  </div>
                </button>

                {isOpen && (
                  <div className="flex flex-wrap gap-1.5 border-t border-[#26292e] px-3.5 py-2.5">
                    {g.positions.map((pos) => (
                      <button
                        key={pos.symbol}
                        type="button"
                        onClick={() => onSelectSymbol(pos.symbol)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#26292e] bg-[#121417] px-2.5 py-1 text-[11px] text-white transition hover:border-[#00C805]/60"
                      >
                        <CompanyLogo
                          symbol={pos.symbol}
                          domain={pos.website_domain}
                          size={16}
                        />
                        <span className="font-bold">{pos.symbol}</span>
                        <span className="text-[#8c939a] tabular-nums">
                          {pos.weight_pct.toFixed(1)}%
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
