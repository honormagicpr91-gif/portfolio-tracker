import React, { useMemo, useState } from 'react'
import { geoNaturalEarth1, geoPath } from 'd3-geo'
import { feature } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import worldAtlas from 'world-atlas/countries-110m.json'
import type { Position } from '../types'
import { formatCurrency, formatPct } from '../utils/format'
import { usePrivacy } from '../context/PrivacyContext'
import { CompanyLogo } from './CompanyLogo'

interface CountryMeta {
  isoNum: string
  nameEs: string
  flag: string
  fallbackCoords?: [number, number] // [lon, lat] for micro-states not in 110m atlas
}

const COUNTRY_LOOKUP: Record<string, CountryMeta> = {
  'united states': { isoNum: '840', nameEs: 'Estados Unidos', flag: '🇺🇸' },
  usa: { isoNum: '840', nameEs: 'Estados Unidos', flag: '🇺🇸' },
  france: { isoNum: '250', nameEs: 'Francia', flag: '🇫🇷' },
  italy: { isoNum: '380', nameEs: 'Italia', flag: '🇮🇹' },
  japan: { isoNum: '392', nameEs: 'Japón', flag: '🇯🇵' },
  brazil: { isoNum: '076', nameEs: 'Brasil', flag: '🇧🇷' },
  uruguay: { isoNum: '858', nameEs: 'Uruguay', flag: '🇺🇾' },
  mexico: { isoNum: '484', nameEs: 'México', flag: '🇲🇽' },
  canada: { isoNum: '124', nameEs: 'Canadá', flag: '🇨🇦' },
  'united kingdom': { isoNum: '826', nameEs: 'Reino Unido', flag: '🇬🇧' },
  germany: { isoNum: '276', nameEs: 'Alemania', flag: '🇩🇪' },
  china: { isoNum: '156', nameEs: 'China', flag: '🇨🇳' },
  taiwan: { isoNum: '158', nameEs: 'Taiwán', flag: '🇹🇼', fallbackCoords: [121.0, 23.7] },
  'south korea': { isoNum: '410', nameEs: 'Corea del Sur', flag: '🇰🇷' },
  netherlands: { isoNum: '528', nameEs: 'Países Bajos', flag: '🇳🇱' },
  switzerland: { isoNum: '756', nameEs: 'Suiza', flag: '🇨🇭' },
  ireland: { isoNum: '372', nameEs: 'Irlanda', flag: '🇮🇪' },
  spain: { isoNum: '724', nameEs: 'España', flag: '🇪🇸' },
  australia: { isoNum: '036', nameEs: 'Australia', flag: '🇦🇺' },
  india: { isoNum: '356', nameEs: 'India', flag: '🇮🇳' },
  argentina: { isoNum: '032', nameEs: 'Argentina', flag: '🇦🇷' },
  israel: { isoNum: '376', nameEs: 'Israel', flag: '🇮🇱' },
  sweden: { isoNum: '752', nameEs: 'Suecia', flag: '🇸🇪' },
  denmark: { isoNum: '208', nameEs: 'Dinamarca', flag: '🇩🇰' },
  norway: { isoNum: '578', nameEs: 'Noruega', flag: '🇳🇴' },
  finland: { isoNum: '246', nameEs: 'Finlandia', flag: '🇫🇮' },
  belgium: { isoNum: '056', nameEs: 'Bélgica', flag: '🇧🇪' },
  austria: { isoNum: '040', nameEs: 'Austria', flag: '🇦🇹' },
  portugal: { isoNum: '620', nameEs: 'Portugal', flag: '🇵🇹' },
  poland: { isoNum: '616', nameEs: 'Polonia', flag: '🇵🇱' },
  chile: { isoNum: '152', nameEs: 'Chile', flag: '🇨🇱' },
  colombia: { isoNum: '170', nameEs: 'Colombia', flag: '🇨🇴' },
  peru: { isoNum: '604', nameEs: 'Perú', flag: '🇵🇪' },
  'south africa': { isoNum: '710', nameEs: 'Sudáfrica', flag: '🇿🇦' },
  'new zealand': { isoNum: '554', nameEs: 'Nueva Zelanda', flag: '🇳🇿' },
  indonesia: { isoNum: '360', nameEs: 'Indonesia', flag: '🇮🇩' },
  'saudi arabia': { isoNum: '682', nameEs: 'Arabia Saudita', flag: '🇸🇦' },
  'united arab emirates': { isoNum: '784', nameEs: 'Emiratos Árabes', flag: '🇦🇪' },
  luxembourg: { isoNum: '442', nameEs: 'Luxemburgo', flag: '🇱🇺', fallbackCoords: [6.13, 49.81] },
  singapore: { isoNum: '702', nameEs: 'Singapur', flag: '🇸🇬', fallbackCoords: [103.82, 1.35] },
  'hong kong': { isoNum: '344', nameEs: 'Hong Kong', flag: '🇭🇰', fallbackCoords: [114.17, 22.32] },
  bermuda: { isoNum: '060', nameEs: 'Bermudas', flag: '🇧🇲', fallbackCoords: [-64.75, 32.3] },
  'cayman islands': { isoNum: '136', nameEs: 'Islas Caimán', flag: '🇰🇾', fallbackCoords: [-81.25, 19.3] },
}

interface CountryGroup {
  key: string
  isoNum: string
  nameEs: string
  flag: string
  fallbackCoords?: [number, number]
  value: number
  weightPct: number
  positions: Position[]
}

interface Props {
  positions: Position[]
  currency: string
  onSelectSymbol: (symbol: string) => void
}

const MAP_WIDTH = 960
const MAP_HEIGHT = 440

export const WorldExposureMap: React.FC<Props> = ({
  positions,
  currency,
  onSelectSymbol,
}) => {
  const [includeEtfs, setIncludeEtfs] = useState(true)
  const [selectedIso, setSelectedIso] = useState<string | null>(null)
  const { maskMoney } = usePrivacy()
  const [hoveredIso, setHoveredIso] = useState<string | null>(null)

  const { countryFeatures, pathGenerator, projection } = useMemo(() => {
    const topo = worldAtlas as unknown as Topology<{
      countries: GeometryCollection<{ name?: string }>
    }>
    const fc = feature(topo, topo.objects.countries)
    // Exclude Antarctica (010) for a cleaner, more spacious world map
    const filtered = fc.features.filter((f) => String(f.id).padStart(3, '0') !== '010')
    const proj = geoNaturalEarth1().fitExtent(
      [
        [14, 14],
        [MAP_WIDTH - 14, MAP_HEIGHT - 14],
      ],
      { type: 'FeatureCollection', features: filtered }
    )
    const gen = geoPath().projection(proj)
    return { countryFeatures: filtered, pathGenerator: gen, projection: proj }
  }, [])

  const countryGroups = useMemo<CountryGroup[]>(() => {
    const filtered = includeEtfs
      ? positions
      : positions.filter((p) => (p.quote_type || 'EQUITY').toUpperCase() !== 'ETF')

    const totalVal = filtered.reduce((acc, p) => acc + Math.max(0, p.market_value), 0)
    const map = new Map<string, CountryGroup>()

    for (const pos of filtered) {
      const rawCountry = (pos.country || '').trim()
      const norm = rawCountry.toLowerCase()
      const meta = COUNTRY_LOOKUP[norm]
      const key = meta ? meta.isoNum : rawCountry ? `OTHER:${norm}` : 'OTHER:unknown'

      let group = map.get(key)
      if (!group) {
        group = {
          key,
          isoNum: meta?.isoNum || key,
          nameEs: meta?.nameEs || rawCountry || 'Global / Otros',
          flag: meta?.flag || '🌍',
          fallbackCoords: meta?.fallbackCoords,
          value: 0,
          weightPct: 0,
          positions: [],
        }
        map.set(key, group)
      }
      group.value += Math.max(0, pos.market_value)
      group.positions.push(pos)
    }

    const list = Array.from(map.values()).map((g) => ({
      ...g,
      weightPct: totalVal > 0 ? (g.value / totalVal) * 100 : 0,
      positions: [...g.positions].sort((a, b) => b.market_value - a.market_value),
    }))
    list.sort((a, b) => b.value - a.value)
    return list
  }, [positions, includeEtfs])

  const groupByIso = useMemo(() => {
    const m = new Map<string, CountryGroup>()
    for (const g of countryGroups) {
      m.set(g.isoNum, g)
    }
    return m
  }, [countryGroups])

  const activeIso = hoveredIso || selectedIso || countryGroups[0]?.isoNum || null
  const activeGroup = activeIso ? groupByIso.get(activeIso) ?? null : null

  const getCountryFill = (iso: string, isHighlighted: boolean): string => {
    const grp = groupByIso.get(iso)
    if (!grp) return '#1d2229'
    if (isHighlighted) return '#39ff14'
    // Vibrant Robinhood green shades so every active country pops unmistakably
    const w = grp.weightPct
    if (w >= 45) return '#00C805'
    if (w >= 15) return '#00b305'
    if (w >= 5) return '#07990d'
    return '#14801a'
  }

  // Compute pin markers for all active countries
  const countryPins = useMemo(() => {
    const featureByIso = new Map<string, (typeof countryFeatures)[number]>()
    for (const f of countryFeatures) {
      featureByIso.set(String(f.id).padStart(3, '0'), f)
    }

    const pins: Array<{ iso: string; x: number; y: number; group: CountryGroup }> = []
    for (const grp of countryGroups) {
      const f = featureByIso.get(grp.isoNum)
      let pt: [number, number] | null = null
      if (f) {
        const c = pathGenerator.centroid(f)
        if (Number.isFinite(c[0]) && Number.isFinite(c[1])) {
          // Special visual centroid for France (avoid French Guiana pulling centroid into Atlantic)
          if (grp.isoNum === '250') {
            pt = projection([2.2, 46.6]) as [number, number] | null
          } else if (grp.isoNum === '840') {
            pt = projection([-98.5, 39.8]) as [number, number] | null
          } else {
            pt = [c[0], c[1]]
          }
        }
      } else if (grp.fallbackCoords) {
        const p = projection(grp.fallbackCoords)
        if (p) pt = [p[0], p[1]]
      }
      if (pt) {
        pins.push({ iso: grp.isoNum, x: pt[0], y: pt[1], group: grp })
      }
    }
    return pins
  }, [countryFeatures, countryGroups, pathGenerator, projection])

  if (positions.length === 0) return null

  return (
    <section className="min-w-0 border-b border-[#26292e] pb-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-[20px] font-bold tracking-tight text-white">
            Origen Geográfico de tu Cartera
          </h2>
          <p className="mt-0.5 text-xs text-[#8c939a]">
            {countryGroups.length}{' '}
            {countryGroups.length === 1 ? 'país representado' : 'países representados'} · Toca o pasa el cursor sobre un país iluminado
          </p>
        </div>

        <div className="flex items-center gap-3 text-[13px] font-semibold">
          <button
            type="button"
            onClick={() => setIncludeEtfs(true)}
            className={`border-b-2 pb-1 transition ${
              includeEtfs
                ? 'border-[#00C805] text-[#00C805]'
                : 'border-transparent text-[#8c939a] hover:text-white'
            }`}
          >
            Todo
          </button>
          <button
            type="button"
            onClick={() => setIncludeEtfs(false)}
            className={`border-b-2 pb-1 transition ${
              !includeEtfs
                ? 'border-[#00C805] text-[#00C805]'
                : 'border-transparent text-[#8c939a] hover:text-white'
            }`}
          >
            Solo acciones
          </button>
        </div>
      </div>

      {/* Map + Active Country Inspector */}
      <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Vector World Map */}
        <div className="min-w-0 overflow-hidden rounded-md border border-[#26292e] bg-[#080a0c] lg:col-span-8">
          <svg
            viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
            className="block h-auto w-full select-none"
            role="img"
            aria-label="Mapa mundial de empresas en cartera"
          >
            <g>
              {countryFeatures.map((f) => {
                const iso = String(f.id).padStart(3, '0')
                const grp = groupByIso.get(iso)
                const isActive = activeIso === iso
                const d = pathGenerator(f) || ''
                return (
                  <path
                    key={iso}
                    d={d}
                    fill={getCountryFill(iso, isActive)}
                    stroke={isActive && grp ? '#ffffff' : grp ? '#00ff19' : '#2d333c'}
                    strokeWidth={isActive && grp ? 1.2 : grp ? 0.7 : 0.55}
                    className={grp ? 'cursor-pointer transition-colors duration-150' : ''}
                    onMouseEnter={() => grp && setHoveredIso(iso)}
                    onMouseLeave={() => setHoveredIso(null)}
                    onClick={() => grp && setSelectedIso(iso)}
                  />
                )
              })}
            </g>

            {/* Glowing markers on each active country */}
            <g>
              {countryPins.map(({ iso, x, y, group }) => {
                const isActive = activeIso === iso
                const r = Math.min(8, Math.max(4, 3.2 + Math.sqrt(group.weightPct) * 0.55))
                return (
                  <g
                    key={`pin-${iso}`}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredIso(iso)}
                    onMouseLeave={() => setHoveredIso(null)}
                    onClick={() => setSelectedIso(iso)}
                  >
                    <circle cx={x} cy={y} r={r} fill="#00C805" opacity={0.45}>
                      <animate
                        attributeName="r"
                        values={`${r};${r + 7};${r}`}
                        dur="2.4s"
                        repeatCount="indefinite"
                      />
                      <animate
                        attributeName="opacity"
                        values="0.55;0;0.55"
                        dur="2.4s"
                        repeatCount="indefinite"
                      />
                    </circle>
                    <circle
                      cx={x}
                      cy={y}
                      r={isActive ? 5 : 3.5}
                      fill={isActive ? '#ffffff' : '#00C805'}
                      stroke="#000000"
                      strokeWidth={1.4}
                    />
                  </g>
                )
              })}
            </g>
          </svg>
        </div>

        {/* Selected Country Details Card */}
        <div className="flex min-w-0 flex-col rounded-md border border-[#26292e] bg-[#121417] p-4 lg:col-span-4">
          {activeGroup ? (
            <>
              <div className="flex items-start justify-between gap-2 border-b border-[#26292e] pb-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xl leading-none">{activeGroup.flag}</span>
                    <h3 className="truncate text-[16px] font-bold text-white">
                      {activeGroup.nameEs}
                    </h3>
                  </div>
                  <div className="mt-1 text-xs text-[#8c939a] tabular-nums">
                    {activeGroup.positions.length}{' '}
                    {activeGroup.positions.length === 1 ? 'empresa' : 'empresas'} ·{' '}
                    {maskMoney(formatCurrency(activeGroup.value, currency))}
                  </div>
                </div>
                <span className="shrink-0 rounded bg-[#00C805]/15 px-2 py-1 text-xs font-bold text-[#00C805] tabular-nums">
                  {activeGroup.weightPct.toFixed(1)}%
                </span>
              </div>

              <div className="mt-2 max-h-[250px] flex-1 divide-y divide-[#1e2125] overflow-y-auto pr-0.5">
                {activeGroup.positions.map((pos) => {
                  const isUp = pos.unrealized_pnl >= 0
                  return (
                    <button
                      key={pos.symbol}
                      type="button"
                      onClick={() => onSelectSymbol(pos.symbol)}
                      className="flex w-full items-center justify-between gap-2.5 py-2.5 text-left transition hover:bg-[#1a1d21]"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <CompanyLogo symbol={pos.symbol} domain={pos.website_domain} size={24} />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white">{pos.symbol}</div>
                          <div className="truncate text-[11px] text-[#8c939a]">{pos.name}</div>
                        </div>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <div className="text-xs font-semibold text-white">
                          {maskMoney(formatCurrency(pos.market_value, currency))}
                        </div>
                        <div
                          className="text-[11px] font-semibold"
                          style={{ color: isUp ? '#00C805' : '#FF5000' }}
                        >
                          {formatPct(pos.unrealized_pct)}
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center py-8 text-xs text-[#8c939a]">
              Sin datos geográficos disponibles
            </div>
          )}
        </div>
      </div>

      {/* Country Breakdown Chips */}
      <div className="mt-4 flex flex-wrap gap-2">
        {countryGroups.map((grp) => {
          const isSelected = activeIso === grp.isoNum
          return (
            <button
              key={grp.key}
              type="button"
              onMouseEnter={() => setHoveredIso(grp.isoNum)}
              onMouseLeave={() => setHoveredIso(null)}
              onClick={() => setSelectedIso(grp.isoNum)}
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                isSelected
                  ? 'border-[#00C805] bg-[#00C805]/15 text-white'
                  : 'border-[#26292e] bg-[#121417] text-[#d4d8dd] hover:border-[#4b525a]'
              }`}
            >
              <span>{grp.flag}</span>
              <span>{grp.nameEs}</span>
              <span className="font-bold text-[#00C805] tabular-nums">
                {grp.weightPct.toFixed(1)}%
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
