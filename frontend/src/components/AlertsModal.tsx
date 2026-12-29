import React, { useEffect, useState } from 'react'
import {
  Bell,
  BellRing,
  Check,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Send,
  Smartphone,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react'
import { api } from '../api'
import type { Position, PriceAlert } from '../types'
import { formatCurrency } from '../utils/format'
import { CompanyLogo } from './CompanyLogo'

interface Props {
  alerts: PriceAlert[]
  positions: Position[]
  currency: string
  ntfyTopic: string
  preset?: { symbol: string; currentPrice?: number } | null
  onAlertsChanged: (alerts: PriceAlert[]) => void
  onNtfySaved: (topic: string) => void
  onSelectSymbol?: (symbol: string) => void
  onClose: () => void
}

export const AlertsModal: React.FC<Props> = ({
  alerts,
  positions,
  currency,
  ntfyTopic,
  preset,
  onAlertsChanged,
  onNtfySaved,
  onSelectSymbol,
  onClose,
}) => {
  const [symbol, setSymbol] = useState(preset?.symbol ?? positions[0]?.symbol ?? '')
  const [targetPrice, setTargetPrice] = useState(
    preset?.currentPrice && preset.currentPrice > 0 ? preset.currentPrice.toFixed(2) : '',
  )
  const [direction, setDirection] = useState<'above' | 'below'>('below')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const [pushExpanded, setPushExpanded] = useState(false)
  const [topicInput, setTopicInput] = useState(ntfyTopic)
  const [savingTopic, setSavingTopic] = useState(false)
  const [testingPush, setTestingPush] = useState(false)
  const [pushMsg, setPushMsg] = useState('')

  useEffect(() => {
    setTopicInput(ntfyTopic)
  }, [ntfyTopic])

  const matchedPosition = positions.find(
    (p) => p.symbol.toUpperCase() === symbol.trim().toUpperCase(),
  )
  const referencePrice =
    matchedPosition?.current_price ??
    (preset && preset.symbol.toUpperCase() === symbol.trim().toUpperCase()
      ? preset.currentPrice
      : undefined)

  // Auto-suggest direction when user types a target price compared to live price
  const handleTargetChange = (val: string) => {
    setTargetPrice(val)
    const num = Number(val)
    if (referencePrice && Number.isFinite(num) && num > 0) {
      setDirection(num >= referencePrice ? 'above' : 'below')
    }
  }

  const parsedTarget = Number(targetPrice)
  const previewDistancePct =
    referencePrice && referencePrice > 0 && Number.isFinite(parsedTarget) && parsedTarget > 0
      ? ((parsedTarget / referencePrice) - 1) * 100
      : null

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanSym = symbol.trim().toUpperCase()
    const numPrice = Number(targetPrice)
    if (!cleanSym) {
      setError('Escribe un ticker (ej. AAPL, NVDA, META).')
      return
    }
    if (!Number.isFinite(numPrice) || numPrice <= 0) {
      setError('Escribe un precio objetivo válido mayor a 0.')
      return
    }
    setError('')
    setSaving(true)
    try {
      const created = await api.createAlert({
        symbol: cleanSym,
        target_price: numPrice,
        direction,
        note: note.trim(),
      })
      onAlertsChanged([created, ...alerts])
      setTargetPrice('')
      setNote('')
      if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {})
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear la alerta')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: number) => {
    await api.deleteAlert(id)
    onAlertsChanged(alerts.filter((a) => a.id !== id))
  }

  const handleReset = async (id: number) => {
    const updated = await api.resetAlert(id)
    onAlertsChanged(alerts.map((a) => (a.id === id ? updated : a)))
  }

  const handleSaveTopic = async () => {
    setSavingTopic(true)
    setPushMsg('')
    try {
      const clean = topicInput.trim()
      await api.updateSettings({ ntfy_topic: clean })
      onNtfySaved(clean)
      setPushMsg(clean ? 'Canal guardado. Pulsa "Probar aviso" para verificar.' : 'Canal desconectado.')
    } catch (err) {
      setPushMsg(err instanceof Error ? err.message : 'Error guardando canal')
    } finally {
      setSavingTopic(false)
    }
  }

  const handleTestPush = async () => {
    setTestingPush(true)
    setPushMsg('')
    try {
      const clean = topicInput.trim()
      if (clean !== ntfyTopic) {
        await api.updateSettings({ ntfy_topic: clean })
        onNtfySaved(clean)
      }
      await api.testAlertPush()
      setPushMsg('¡Notificación enviada! Revisa tu celular en la app ntfy.')
    } catch (err) {
      setPushMsg(err instanceof Error ? err.message : 'No se pudo enviar la prueba')
    } finally {
      setTestingPush(false)
    }
  }

  const triggeredAlerts = alerts.filter((a) => a.triggered && !a.active)
  const activeAlerts = [...alerts.filter((a) => a.active)].sort((a, b) => {
    const da = a.distance_pct !== null ? Math.abs(a.distance_pct) : 9999
    const db = b.distance_pct !== null ? Math.abs(b.distance_pct) : 9999
    return da - db
  })
  const nearCount = activeAlerts.filter(
    (a) => a.distance_pct !== null && Math.abs(a.distance_pct) <= 5,
  ).length

  const posBySymbol = new Map<string, Position>()
  for (const p of positions) {
    posBySymbol.set(p.symbol.toUpperCase(), p)
  }

  const getProximityStyle = (absDist: number | null) => {
    if (absDist === null) {
      return {
        label: 'Sin precio',
        accent: '#8c939a',
        cardCls: 'border-[#26292e] bg-[#0e1013]',
        badgeCls: 'bg-[#1a1d21] text-[#8c939a]',
        barPct: 0,
      }
    }
    if (absDist <= 3) {
      return {
        label: '¡A punto!',
        accent: '#00C805',
        cardCls: 'border-[#00C805]/45 bg-[#00C805]/[0.08]',
        badgeCls: 'bg-[#00C805]/20 text-[#00C805]',
        barPct: Math.max(88, Math.min(99, 100 - absDist * 3)),
      }
    }
    if (absDist <= 10) {
      return {
        label: 'Acercándose',
        accent: '#fbbf24',
        cardCls: 'border-[#f59e0b]/40 bg-[#f59e0b]/[0.07]',
        badgeCls: 'bg-[#f59e0b]/20 text-[#fbbf24]',
        barPct: Math.max(60, 88 - (absDist - 3) * 4),
      }
    }
    if (absDist <= 20) {
      return {
        label: 'En rango',
        accent: '#60a5fa',
        cardCls: 'border-[#3b82f6]/35 bg-[#3b82f6]/[0.05]',
        badgeCls: 'bg-[#3b82f6]/20 text-[#60a5fa]',
        barPct: Math.max(32, 60 - (absDist - 10) * 2.8),
      }
    }
    return {
      label: 'Lejos',
      accent: '#8c939a',
      cardCls: 'border-[#26292e] bg-[#0e1013]',
      badgeCls: 'bg-[#1a1d21] text-[#8c939a]',
      barPct: Math.max(8, 32 - Math.min(24, (absDist - 20) * 0.8)),
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-2.5 backdrop-blur-sm sm:p-5"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#26292e] bg-[#0b0d10] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#1e2125] px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#00C805]/15 text-[#00C805]">
              <Bell className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[16px] font-bold text-white sm:text-[17px]">
                Radar de Alertas de Precio
              </h2>
              <p className="text-[11px] text-[#8c939a]">
                Ordenadas por cercanía al objetivo · Verde (≤3%) · Ámbar (≤10%) · Azul (≤20%) · Gris (&gt;20%)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-[#8c939a] transition hover:bg-[#1a1d21] hover:text-white"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left Column: Create Form + ntfy */}
            <div className="space-y-4 lg:col-span-5">
          {/* Quick Create Form */}
          <form onSubmit={handleCreate} className="space-y-3 rounded-lg border border-[#26292e] bg-[#121417] p-3.5">
            {positions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {positions.slice(0, 8).map((pos) => {
                  const selected = pos.symbol === symbol.trim().toUpperCase()
                  return (
                    <button
                      key={pos.symbol}
                      type="button"
                      onClick={() => {
                        setSymbol(pos.symbol)
                        if (!targetPrice) {
                          setTargetPrice(pos.current_price.toFixed(2))
                        }
                      }}
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                        selected
                          ? 'bg-[#00C805] text-black'
                          : 'border border-[#26292e] bg-black text-[#9ba3ab] hover:border-[#4b525a] hover:text-white'
                      }`}
                    >
                      {pos.symbol}
                    </button>
                  )
                })}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#8c939a]">Ticker</label>
                <input
                  type="text"
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                  placeholder="Ej. AAPL"
                  className="h-9 w-full rounded-md border border-[#26292e] bg-black px-3 text-xs font-bold uppercase text-white placeholder-[#525860] focus:border-[#00C805] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#8c939a]">
                  <span>Precio objetivo ({currency})</span>
                  {referencePrice ? (
                    <span className="text-[10px] text-[#6c737a] tabular-nums">
                      Hoy: {formatCurrency(referencePrice, currency)}
                    </span>
                  ) : null}
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  value={targetPrice}
                  onChange={(e) => handleTargetChange(e.target.value)}
                  placeholder="0.00"
                  className="h-9 w-full rounded-md border border-[#26292e] bg-black px-3 text-xs font-semibold text-white placeholder-[#525860] tabular-nums focus:border-[#00C805] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-md border border-[#26292e] bg-black p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setDirection('above')}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-1 transition ${
                    direction === 'above'
                      ? 'bg-[#00C805]/20 text-[#00C805]'
                      : 'text-[#8c939a] hover:text-white'
                  }`}
                >
                  <TrendingUp className="h-3 w-3" />
                  Suba a ≥
                </button>
                <button
                  type="button"
                  onClick={() => setDirection('below')}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-1 transition ${
                    direction === 'below'
                      ? 'bg-[#FF5000]/20 text-[#FF5000]'
                      : 'text-[#8c939a] hover:text-white'
                  }`}
                >
                  <TrendingDown className="h-3 w-3" />
                  Baje a ≤
                </button>
              </div>

              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Nota opcional (ej. Zona de compra)"
                className="h-8 min-w-[140px] flex-1 rounded-md border border-[#26292e] bg-black px-2.5 text-xs text-white placeholder-[#525860] focus:border-[#4b525a] focus:outline-none"
              />
            </div>

            {previewDistancePct !== null && (
              <div className="text-[11px] text-[#8c939a] tabular-nums">
                Distancia desde el precio actual:{' '}
                <strong
                  className="font-semibold"
                  style={{ color: previewDistancePct >= 0 ? '#00C805' : '#FF5000' }}
                >
                  {previewDistancePct > 0 ? '+' : ''}
                  {previewDistancePct.toFixed(2)}%
                </strong>
              </div>
            )}

            {error && <div className="text-xs text-[#FF5000]">{error}</div>}

            <button
              type="submit"
              disabled={saving}
              className="flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-[#00C805] text-xs font-bold text-black transition hover:opacity-90 disabled:opacity-50"
            >
              <Bell className="h-3.5 w-3.5" />
              {saving ? 'Guardando...' : 'Crear alerta de precio'}
            </button>
          </form>

          {/* Triggered & Active Alerts Column */}
          </div>

          <div className="space-y-4 lg:col-span-7">
            {/* Summary Strip */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-lg border border-[#26292e] bg-[#121417] px-3 py-2">
                <div className="text-[10px] text-[#8c939a]">Vigilando</div>
                <div className="text-sm font-bold text-white tabular-nums">{activeAlerts.length}</div>
              </div>
              <div className="rounded-lg border border-[#00C805]/30 bg-[#00C805]/5 px-3 py-2">
                <div className="text-[10px] text-[#00C805]">Muy cerca (≤5%)</div>
                <div className="text-sm font-bold text-[#00C805] tabular-nums">{nearCount}</div>
              </div>
              <div className="rounded-lg border border-[#26292e] bg-[#121417] px-3 py-2">
                <div className="text-[10px] text-[#8c939a]">Alcanzadas</div>
                <div className="text-sm font-bold text-white tabular-nums">{triggeredAlerts.length}</div>
              </div>
            </div>

          {/* Triggered Alerts */}
          {triggeredAlerts.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#00C805]">
                <BellRing className="h-3.5 w-3.5" />
                Alertas alcanzadas ({triggeredAlerts.length})
              </div>
              <div className="space-y-2">
                {triggeredAlerts.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[#00C805]/35 bg-[#00C805]/10 px-3 py-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (onSelectSymbol) {
                          onClose()
                          onSelectSymbol(a.symbol)
                        }
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <CompanyLogo symbol={a.symbol} size={28} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-white">{a.symbol}</span>
                          <span className="rounded-full bg-[#00C805] px-1.5 py-0.5 text-[9px] font-bold uppercase text-black">
                            Tocó objetivo
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#d4d8dd] tabular-nums">
                          {a.direction === 'above' ? '≥' : '≤'}{' '}
                          {formatCurrency(a.target_price, currency)}
                          {a.triggered_price !== null && (
                            <span className="text-[#9ba3ab]">
                              {' '}
                              · Alcanzó {formatCurrency(a.triggered_price, currency)}
                            </span>
                          )}
                        </div>
                        {a.note && <div className="truncate text-[10px] text-[#9ba3ab]">{a.note}</div>}
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleReset(a.id)}
                        className="rounded-md p-1.5 text-[#9ba3ab] transition hover:bg-black/40 hover:text-white"
                        title="Reactivar alerta"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(a.id)}
                        className="rounded-md p-1.5 text-[#9ba3ab] transition hover:bg-black/40 hover:text-[#FF5000]"
                        title="Eliminar alerta"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Active Alerts */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#8c939a]">
              <span>Vigilando ahora ({activeAlerts.length})</span>
              <span className="font-normal normal-case text-[#6c737a]">
                Más cercanas arriba
              </span>
            </div>
            {activeAlerts.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#26292e] py-8 text-center text-xs text-[#6c737a]">
                No tienes alertas activas. Crea una a la izquierda para vigilar cualquier acción.
              </div>
            ) : (
              <div className="space-y-2.5">
                {activeAlerts.map((a) => {
                  const absDist = a.distance_pct !== null ? Math.abs(a.distance_pct) : null
                  const prox = getProximityStyle(absDist)
                  const pos = posBySymbol.get(a.symbol.toUpperCase())
                  const diffAmount =
                    a.current_price !== null ? a.target_price - a.current_price : null

                  return (
                    <div
                      key={a.id}
                      className={`rounded-lg border p-3.5 transition ${prox.cardCls}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            if (onSelectSymbol) {
                              onClose()
                              onSelectSymbol(a.symbol)
                            }
                          }}
                          className="flex min-w-0 flex-1 items-start gap-3 text-left"
                        >
                          <CompanyLogo
                            symbol={a.symbol}
                            domain={pos?.website_domain}
                            size={32}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-white">{a.symbol}</span>
                              {pos?.name && (
                                <span className="max-w-[160px] truncate text-[11px] text-[#8c939a]">
                                  {pos.name}
                                </span>
                              )}
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${prox.badgeCls}`}
                              >
                                {prox.label}
                              </span>
                            </div>

                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
                              <span className="text-[#9ba3ab]">
                                Actual:{' '}
                                <strong className="text-white">
                                  {a.current_price !== null
                                    ? formatCurrency(a.current_price, currency)
                                    : 'N/D'}
                                </strong>
                              </span>
                              <span className="text-[#6c737a]">→</span>
                              <span
                                className="font-semibold"
                                style={{ color: a.direction === 'above' ? '#00C805' : '#FF5000' }}
                              >
                                {a.direction === 'above' ? 'Meta ≥' : 'Meta ≤'}{' '}
                                {formatCurrency(a.target_price, currency)}
                              </span>
                            </div>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-2">
                          <div className="text-right tabular-nums">
                            {a.distance_pct !== null && (
                              <div
                                className="text-sm font-bold"
                                style={{ color: prox.accent }}
                              >
                                {a.distance_pct > 0 ? '+' : ''}
                                {a.distance_pct.toFixed(1)}%
                              </div>
                            )}
                            {diffAmount !== null && (
                              <div className="text-[10px] text-[#8c939a]">
                                {diffAmount >= 0 ? '+' : ''}
                                {formatCurrency(diffAmount, currency)}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDelete(a.id)}
                            className="rounded-md p-1.5 text-[#6c737a] transition hover:bg-black/40 hover:text-[#FF5000]"
                            title="Eliminar alerta"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Proximity Progress Bar */}
                      {absDist !== null && (
                        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-black/50">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${prox.barPct}%`,
                              backgroundColor: prox.accent,
                            }}
                          />
                        </div>
                      )}

                      {a.note && (
                        <div className="mt-2 rounded bg-black/35 px-2.5 py-1 text-[11px] text-[#9ba3ab]">
                          {a.note}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
          </div>
          </div>

          {/* Optional 24/7 Phone Push Setup (ntfy.sh) — Collapsible so modal stays ultra-clean */}
          <div className="mt-5 rounded-lg border border-[#26292e] bg-[#0e1013]">
            <button
              type="button"
              onClick={() => setPushExpanded((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left"
            >
              <div className="flex items-center gap-2">
                <Smartphone className="h-3.5 w-3.5 text-[#00C805]" />
                <span className="text-xs font-semibold text-white">
                  Avisos al celular 24/7 (opcional)
                </span>
                {ntfyTopic && (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-[#00C805]/15 px-2 py-0.5 text-[10px] font-semibold text-[#00C805]">
                    <Check className="h-2.5 w-2.5" /> Activo
                  </span>
                )}
              </div>
              {pushExpanded ? (
                <ChevronUp className="h-3.5 w-3.5 text-[#8c939a]" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-[#8c939a]" />
              )}
            </button>

            {pushExpanded && (
              <div className="space-y-2.5 border-t border-[#1e2125] px-3.5 py-3 text-[11px] text-[#9ba3ab]">
                <p>
                  Instala la app gratuita <strong className="text-white">ntfy</strong> en Android o
                  iPhone, suscríbete a un nombre de canal privado (ej.{' '}
                  <code className="text-white">mi-cartera-alertas-91</code>) y pégalo aquí. Te
                  avisará aunque la web esté cerrada.
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={topicInput}
                    onChange={(e) => setTopicInput(e.target.value)}
                    placeholder="mi-canal-privado-91"
                    className="h-8 flex-1 rounded-md border border-[#26292e] bg-black px-2.5 text-xs text-white placeholder-[#525860] focus:border-[#00C805] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSaveTopic}
                    disabled={savingTopic}
                    className="rounded-md border border-[#26292e] bg-[#181b1f] px-3 text-xs font-semibold text-white hover:border-[#4b525a] disabled:opacity-50"
                  >
                    {savingTopic ? '...' : 'Guardar'}
                  </button>
                  <button
                    type="button"
                    onClick={handleTestPush}
                    disabled={testingPush || !topicInput.trim()}
                    className="inline-flex items-center gap-1 rounded-md bg-[#00C805]/15 px-2.5 text-xs font-semibold text-[#00C805] hover:bg-[#00C805]/25 disabled:opacity-40"
                  >
                    <Send className="h-3 w-3" />
                    Probar
                  </button>
                </div>
                {pushMsg && <div className="text-[11px] text-[#d4d8dd]">{pushMsg}</div>}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
