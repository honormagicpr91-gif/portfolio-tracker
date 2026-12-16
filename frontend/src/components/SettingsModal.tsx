import React, { useState } from 'react'
import { Database, KeyRound, Trash2, X } from 'lucide-react'
import { api } from '../api'
import type { Settings } from '../types'

interface Props {
  settings: Settings
  hasTransactions: boolean
  portfolioId?: number | null
  onClose: () => void
  onUpdated: () => Promise<void>
  onRequestClearPortfolio: () => void
}

export const SettingsModal: React.FC<Props> = ({
  settings,
  hasTransactions,
  portfolioId,
  onClose,
  onUpdated,
  onRequestClearPortfolio,
}) => {
  const [displayCurrency, setDisplayCurrency] = useState(settings.display_currency || 'USD')
  const [refreshInterval, setRefreshInterval] = useState(settings.refresh_interval_sec || '30')
  const [finnhubKey, setFinnhubKey] = useState(settings.finnhub_api_key || '')
  const [saving, setSaving] = useState(false)

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.updateSettings({
        display_currency: displayCurrency,
        refresh_interval_sec: refreshInterval,
        finnhub_api_key: finnhubKey.trim(),
      })
      await onUpdated()
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const handleSeed = async () => {
    setSaving(true)
    try {
      await api.seedDemo(portfolioId)
      await onUpdated()
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-lg border border-[#26292e] bg-[#121417] p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">Configuración</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#8c939a] transition hover:bg-[#1a1d21] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-400">
              Moneda de visualización
            </label>
            <select
              value={displayCurrency}
              onChange={(e) => setDisplayCurrency(e.target.value)}
              className="mt-1 w-full rounded border border-[#26292e] bg-black px-3 py-2 text-sm text-white focus:border-[#00C805] focus:outline-none"
            >
              <option value="USD">USD — Dólar estadounidense</option>
              <option value="MXN">MXN — Peso mexicano (tipo de cambio en vivo)</option>
              <option value="EUR">EUR — Euro (tipo de cambio en vivo)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-400">
              Frecuencia de actualización automática
            </label>
            <select
              value={refreshInterval}
              onChange={(e) => setRefreshInterval(e.target.value)}
              className="mt-1 w-full rounded border border-[#26292e] bg-black px-3 py-2 text-sm text-white focus:border-[#00C805] focus:outline-none"
            >
              <option value="15">Cada 15 segundos</option>
              <option value="30">Cada 30 segundos</option>
              <option value="60">Cada 60 segundos</option>
              <option value="0">Manual (pausado)</option>
            </select>
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
              <KeyRound className="h-3.5 w-3.5 text-emerald-400" />
              Finnhub API Key (opcional, para tiempo real EE. UU.)
            </label>
            <input
              type="password"
              value={finnhubKey}
              onChange={(e) => setFinnhubKey(e.target.value)}
              placeholder="Dejar vacío para usar Yahoo Finance sin clave"
              className="mt-1 w-full rounded border border-[#26292e] bg-black px-3 py-2 text-sm text-white placeholder-[#6c737a] focus:border-[#00C805] focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Sin API key se usa Yahoo Finance automáticamente. Si agregas una key gratuita de Finnhub, las cotizaciones de acciones de EE. UU. se actualizan directo desde Finnhub.
            </p>
          </div>

          <div className="border-t border-[#26292e] pt-4">
            <div className="text-xs font-medium text-[#8c939a]">Datos de cartera</div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleSeed}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#26292e] bg-black px-3.5 py-1.5 text-xs font-semibold text-white hover:border-[#4b525a]"
              >
                <Database className="h-3.5 w-3.5 text-[#00C805]" />
                Cargar ejemplo
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onRequestClearPortfolio()
                }}
                disabled={saving || !hasTransactions}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#FF5000]/40 bg-[#FF5000]/10 px-3.5 py-1.5 text-xs font-semibold text-[#FF5000] hover:bg-[#FF5000]/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Borrar cartera
              </button>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-[#26292e] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1a1d21]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-full bg-[#00C805] px-5 py-2 text-xs font-bold text-black hover:opacity-90"
            >
              Guardar
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
