import React, { useEffect, useState } from 'react'
import { Download, FileSpreadsheet, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { api } from '../api'
import type { SearchResult, Transaction, TransactionInput, TxType } from '../types'
import { formatCurrency, formatShares } from '../utils/format'

const TX_LABELS: Record<TxType, { label: string; badge: string }> = {
  BUY: { label: 'Compra', badge: 'bg-[#00C805]/15 text-[#00C805]' },
  SELL: { label: 'Venta', badge: 'bg-[#FF5000]/15 text-[#FF5000]' },
  DIVIDEND: { label: 'Dividendo', badge: 'bg-[#60a5fa]/15 text-[#60a5fa]' },
  DEPOSIT: { label: 'Depósito', badge: 'bg-[#FFD600]/15 text-[#FFD600]' },
  WITHDRAWAL: { label: 'Retiro', badge: 'bg-[#26292e] text-[#d4d8dd]' },
}

interface ModalProps {
  initial?: Transaction | null
  presetSymbol?: string
  presetPrice?: number
  liveUsdToMxn?: number
  portfolioId?: number | null
  onClose: () => void
  onSaved: () => Promise<void>
}

export const TransactionModal: React.FC<ModalProps> = ({
  initial,
  presetSymbol,
  presetPrice,
  liveUsdToMxn,
  portfolioId,
  onClose,
  onSaved,
}) => {
  const todayStr = new Date().toISOString().slice(0, 10)
  const [type, setType] = useState<TxType>(initial?.type ?? 'BUY')
  const [date, setDate] = useState(initial?.date ?? todayStr)
  const [symbol, setSymbol] = useState(initial?.symbol ?? presetSymbol ?? '')
  const [shares, setShares] = useState(initial ? String(initial.shares) : '')
  const [price, setPrice] = useState(
    initial ? String(initial.price) : presetPrice && presetPrice > 0 ? String(presetPrice) : ''
  )
  const [fxRate, setFxRate] = useState(
    initial?.fx_rate && initial.fx_rate > 0 ? String(initial.fx_rate) : ''
  )
  const [mxnTotal, setMxnTotal] = useState(() => {
    if (initial?.fx_rate && initial.fx_rate > 0 && initial.price > 0) {
      return (initial.price * initial.fx_rate).toFixed(2)
    }
    return ''
  })
  const [fee, setFee] = useState(initial ? String(initial.fee) : '0')
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const [searchResults, setSearchResults] = useState<SearchResult[]>([])
  const [searching, setSearching] = useState(false)

  const needsSymbol = type === 'BUY' || type === 'SELL' || type === 'DIVIDEND'
  const needsShares = type === 'BUY' || type === 'SELL'
  const isCashFlow = type === 'DEPOSIT' || type === 'WITHDRAWAL'

  const handleUsdChange = (val: string) => {
    setPrice(val)
    const usdNum = Number(val)
    const fxNum = Number(fxRate)
    if (Number.isFinite(usdNum) && usdNum > 0 && Number.isFinite(fxNum) && fxNum > 0) {
      setMxnTotal((usdNum * fxNum).toFixed(2))
    } else if (!val) {
      setMxnTotal('')
    }
  }

  const handleFxChange = (val: string) => {
    setFxRate(val)
    const usdNum = Number(price)
    const fxNum = Number(val)
    if (Number.isFinite(usdNum) && usdNum > 0 && Number.isFinite(fxNum) && fxNum > 0) {
      setMxnTotal((usdNum * fxNum).toFixed(2))
    } else if (!val) {
      setMxnTotal('')
    }
  }

  const handleMxnChange = (val: string) => {
    setMxnTotal(val)
    const mxnNum = Number(val)
    const usdNum = Number(price)
    const fxNum = Number(fxRate)
    if (Number.isFinite(mxnNum) && mxnNum > 0) {
      if (Number.isFinite(usdNum) && usdNum > 0) {
        setFxRate((mxnNum / usdNum).toFixed(4))
      } else if (Number.isFinite(fxNum) && fxNum > 0) {
        setPrice((mxnNum / fxNum).toFixed(2))
      }
    } else if (!val) {
      setFxRate('')
    }
  }

  useEffect(() => {
    if (!needsSymbol || symbol.trim().length < 2) {
      setSearchResults([])
      return
    }
    const timer = setTimeout(() => {
      setSearching(true)
      api
        .searchTickers(symbol.trim())
        .then(setSearchResults)
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false))
    }, 300)
    return () => clearTimeout(timer)
  }, [symbol, needsSymbol])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const parsedShares = needsShares ? Number(shares) : 0
    const parsedPrice = Number(price)
    const parsedFee = Number(fee || 0)

    if (needsSymbol && !symbol.trim()) {
      setError('Ingresa el ticker del activo (ej. AAPL, VOO, MSFT).')
      return
    }
    if (needsShares && (!Number.isFinite(parsedShares) || parsedShares <= 0)) {
      setError('La cantidad de títulos debe ser mayor que 0.')
      return
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setError(needsShares ? 'El precio unitario debe ser mayor que 0.' : 'El monto debe ser mayor que 0.')
      return
    }

    const parsedFx = isCashFlow && Number(fxRate) > 0 ? Number(fxRate) : null

    const payload: TransactionInput = {
      date,
      type,
      symbol: needsSymbol ? symbol.trim().toUpperCase() : 'CASH',
      shares: parsedShares,
      price: parsedPrice,
      fee: Number.isFinite(parsedFee) && parsedFee >= 0 ? parsedFee : 0,
      currency: 'USD',
      fx_rate: parsedFx,
      notes: notes.trim(),
    }

    setSaving(true)
    try {
      if (initial) {
        await api.updateTransaction(initial.id, payload, portfolioId)
      } else {
        await api.createTransaction(payload, portfolioId)
      }
      await onSaved()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la operación')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-lg border border-[#26292e] bg-[#121417] p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">
            {initial ? 'Editar Operación' : 'Registrar Operación'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#8c939a] transition hover:bg-[#1a1d21] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-400">Tipo de movimiento</label>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
              {(['BUY', 'SELL', 'DIVIDEND', 'DEPOSIT', 'WITHDRAWAL'] as TxType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setType(t)}
                  className={`rounded border px-2 py-2 text-xs font-semibold transition ${
                    type === t
                      ? t === 'SELL'
                        ? 'border-[#FF5000] bg-[#FF5000]/15 text-[#FF5000]'
                        : 'border-[#00C805] bg-[#00C805]/15 text-[#00C805]'
                      : 'border-[#26292e] bg-black text-[#8c939a] hover:text-white'
                  }`}
                >
                  {TX_LABELS[t].label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-400">Fecha</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="mt-1 w-full rounded border border-[#26292e] bg-black px-3 py-2 text-sm text-white focus:border-[#00C805] focus:outline-none"
              />
            </div>

            {needsSymbol && (
              <div className="relative">
                <label className="block text-xs font-medium text-slate-400">
                  Ticker (ej. AAPL, VOO, NVDA, BTC-USD)
                </label>
                <div className="relative mt-1">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                  <input
                    type="text"
                    value={symbol}
                    onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                    placeholder="Buscar símbolo..."
                    className="w-full rounded border border-[#26292e] bg-black py-2 pl-9 pr-3 text-sm text-white placeholder-[#6c737a] focus:border-[#00C805] focus:outline-none"
                  />
                </div>
                {(searching || searchResults.length > 0) && (
                  <div className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-md border border-[#3a3f47] bg-[#121417] shadow-xl">
                    {searching && (
                      <div className="px-3 py-2 text-xs text-[#8c939a]">Buscando...</div>
                    )}
                    {searchResults.map((item) => (
                      <button
                        key={`${item.symbol}-${item.exchange}`}
                        type="button"
                        onClick={() => {
                          setSymbol(item.symbol)
                          setSearchResults([])
                        }}
                        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-[#1a1d21]"
                      >
                        <div className="truncate">
                          <span className="font-bold text-white">{item.symbol}</span>
                          <span className="ml-2 text-slate-400">{item.name}</span>
                        </div>
                        <span className="ml-2 shrink-0 text-[10px] text-slate-500">
                          {item.exchange}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {needsShares && (
              <div>
                <label className="block text-xs font-medium text-slate-400">Títulos / Acciones</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={shares}
                  onChange={(e) => setShares(e.target.value)}
                  placeholder="10"
                  required
                  className="mt-1 w-full rounded border border-[#26292e] bg-black px-3 py-2 text-sm text-white focus:border-[#00C805] focus:outline-none"
                />
              </div>
            )}

            <div className={needsShares ? '' : 'sm:col-span-2'}>
              <label className="block text-xs font-medium text-slate-400">
                {needsShares
                  ? 'Precio por acción (USD)'
                  : isCashFlow
                    ? 'USD comprados / transferidos'
                    : 'Monto total (USD)'}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={price}
                onChange={(e) => handleUsdChange(e.target.value)}
                placeholder={isCashFlow ? '100.00' : '185.50'}
                required
                className="mt-1 w-full rounded border border-[#26292e] bg-black px-3 py-2 text-sm text-white focus:border-[#00C805] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400">Comisión (USD)</label>
              <input
                type="number"
                step="any"
                min="0"
                value={fee}
                onChange={(e) => setFee(e.target.value)}
                className="mt-1 w-full rounded border border-[#26292e] bg-black px-3 py-2 text-sm text-white focus:border-[#00C805] focus:outline-none"
              />
            </div>
          </div>

          {isCashFlow && (
            <div className="rounded-lg border border-[#26292e] bg-black/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#d4d8dd]">
                  Fondeo en MXN (opcional)
                </span>
                {liveUsdToMxn && liveUsdToMxn > 1 && (
                  <button
                    type="button"
                    onClick={() => handleFxChange(liveUsdToMxn.toFixed(2))}
                    className="text-[10px] font-medium text-[#00C805] hover:underline"
                  >
                    Usar TC actual (${liveUsdToMxn.toFixed(2)})
                  </button>
                )}
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#8c939a]">Tipo de cambio (MXN/USD)</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={fxRate}
                    onChange={(e) => handleFxChange(e.target.value)}
                    placeholder="Ej. 17.00"
                    className="mt-1 w-full rounded border border-[#26292e] bg-[#121417] px-2.5 py-1.5 text-xs text-white placeholder-[#525860] tabular-nums focus:border-[#00C805] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#8c939a]">Total transferido (MXN)</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={mxnTotal}
                    onChange={(e) => handleMxnChange(e.target.value)}
                    placeholder="Ej. 1700.00"
                    className="mt-1 w-full rounded border border-[#26292e] bg-[#121417] px-2.5 py-1.5 text-xs text-white placeholder-[#525860] tabular-nums focus:border-[#00C805] focus:outline-none"
                  />
                </div>
              </div>
              <p className="mt-1.5 text-[10px] text-[#6c737a]">
                Escribe el tipo de cambio o los pesos transferidos (el otro se calcula solo). No afecta tu % TWR de bolsa.
              </p>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-400">Notas (opcional)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej. Compra mensual, toma de utilidades..."
              className="mt-1 w-full rounded border border-[#26292e] bg-black px-3 py-2 text-sm text-white placeholder-[#6c737a] focus:border-[#00C805] focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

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
              className="rounded-full bg-[#00C805] px-5 py-2 text-xs font-bold text-black transition hover:opacity-90 disabled:opacity-50"
            >
              {saving ? 'Guardando...' : initial ? 'Guardar Cambios' : 'Registrar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

interface PanelProps {
  transactions: Transaction[]
  exportExcelUrl?: string
  onOpenNew: () => void
  onOpenImport: () => void
  onEdit: (tx: Transaction) => void
  onDelete: (id: number) => Promise<void>
  onRequestClearPortfolio: () => void
}

export const TransactionsPanel: React.FC<PanelProps> = ({
  transactions,
  exportExcelUrl,
  onOpenNew,
  onOpenImport,
  onEdit,
  onDelete,
  onRequestClearPortfolio,
}) => {
  const [filter, setFilter] = useState('')

  const filtered = [...transactions]
    .reverse()
    .filter(
      (t) =>
        !filter.trim() ||
        t.symbol.toLowerCase().includes(filter.toLowerCase()) ||
        t.notes.toLowerCase().includes(filter.toLowerCase()) ||
        TX_LABELS[t.type].label.toLowerCase().includes(filter.toLowerCase()),
    )

  return (
    <div className="bg-black">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-[22px] font-bold tracking-tight text-white">Historial de Movimientos</h2>
          <p className="text-xs text-[#8c939a]">
            Registro completo de compras, ventas, dividendos y efectivo
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filtrar por ticker o nota..."
            className="w-full rounded border border-[#26292e] bg-black px-3 py-2 text-sm text-white placeholder-[#6c737a] focus:border-[#4b525a] focus:outline-none sm:w-auto sm:py-1.5 sm:text-xs"
          />
          {transactions.length > 0 && (
            <button
              type="button"
              onClick={onRequestClearPortfolio}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#FF5000]/40 bg-[#FF5000]/10 px-3 py-1.5 text-xs font-semibold text-[#FF5000] transition hover:bg-[#FF5000]/20"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Limpiar
            </button>
          )}
          {exportExcelUrl && transactions.length > 0 && (
            <a
              href={exportExcelUrl}
              download="Fondeo_y_Movimientos.xlsx"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#26292e] bg-[#121417] px-3.5 py-1.5 text-xs font-semibold text-white hover:border-[#00C805]/60 hover:text-[#00C805]"
            >
              <Download className="h-3.5 w-3.5 text-[#00C805]" />
              Exportar Excel
            </a>
          )}
          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#26292e] bg-[#121417] px-3.5 py-1.5 text-xs font-semibold text-white hover:border-[#4b525a]"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#00C805]" />
            Importar
          </button>
          <button
            type="button"
            onClick={onOpenNew}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#00C805] px-4 py-1.5 text-xs font-bold text-black hover:opacity-90"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" />
            Nueva Operación
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-12 text-center text-sm text-[#8c939a]">
          No hay movimientos registrados que coincidan con el filtro.
        </div>
      ) : (
        <>
          {/* Mobile Native History List (< md) */}
          <div className="mt-4 divide-y divide-[#1e2125] border-t border-[#26292e] md:hidden">
            {filtered.map((tx) => {
              const meta = TX_LABELS[tx.type]
              const isShareTx = tx.type === 'BUY' || tx.type === 'SELL'
              const total = isShareTx ? tx.shares * tx.price + tx.fee : tx.price
              return (
                <div key={tx.id} className="flex items-start justify-between gap-3 py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-white">{tx.symbol}</span>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${meta.badge}`}>
                        {meta.label}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-[#8c939a] tabular-nums">
                      {tx.date}
                      {isShareTx
                        ? ` · ${formatShares(tx.shares)} × ${formatCurrency(tx.price, 'USD')}`
                        : tx.fx_rate && tx.fx_rate > 0
                          ? ` · ${formatCurrency(tx.price * tx.fx_rate, 'MXN')} (TC $${tx.fx_rate.toFixed(2)})`
                          : ''}
                    </div>
                    {tx.notes && (
                      <div className="mt-0.5 truncate text-[11px] text-[#6c737a]">{tx.notes}</div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <div className="text-sm font-bold text-white tabular-nums">
                      {formatCurrency(total, 'USD')}
                    </div>
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onEdit(tx)}
                        className="rounded p-1.5 text-[#8c939a] active:bg-[#1a1d21] active:text-white"
                        title="Editar"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(tx.id)}
                        className="rounded p-1.5 text-[#8c939a] active:bg-[#FF5000]/15 active:text-[#FF5000]"
                        title="Eliminar"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          {/* Desktop Table (>= md) */}
          <div className="mt-5 hidden overflow-x-auto md:block">
            <table className="w-full min-w-[720px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#26292e] text-[11px] font-semibold uppercase tracking-wider text-[#8c939a]">
                  <th className="pb-3">Fecha</th>
                  <th className="pb-3">Tipo</th>
                  <th className="pb-3">Activo</th>
                  <th className="pb-3 text-right">Títulos</th>
                  <th className="pb-3 text-right">Precio / Monto</th>
                  <th className="pb-3 text-right">Total</th>
                  <th className="pb-3 pl-4">Notas</th>
                  <th className="pb-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e2125]">
                {filtered.map((tx) => {
                  const meta = TX_LABELS[tx.type]
                  const isShareTx = tx.type === 'BUY' || tx.type === 'SELL'
                  const total = isShareTx ? tx.shares * tx.price + tx.fee : tx.price
                  return (
                    <tr key={tx.id} className="hover:bg-[#121417]">
                      <td className="py-3.5 text-[#d4d8dd] tabular-nums">{tx.date}</td>
                      <td className="py-3.5">
                        <span className={`rounded px-2 py-0.5 text-xs font-semibold ${meta.badge}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="py-3.5 font-bold text-white">{tx.symbol}</td>
                      <td className="py-3.5 text-right text-[#d4d8dd] tabular-nums">
                        {isShareTx ? formatShares(tx.shares) : '—'}
                      </td>
                      <td className="py-3.5 text-right text-[#d4d8dd] tabular-nums">
                        {formatCurrency(tx.price, 'USD')}
                      </td>
                      <td className="py-3.5 text-right font-semibold text-white tabular-nums">
                        <div>{formatCurrency(total, 'USD')}</div>
                        {!isShareTx && tx.fx_rate && tx.fx_rate > 0 && (
                          <div className="text-[10px] font-normal text-[#8c939a]">
                            {formatCurrency(total * tx.fx_rate, 'MXN')} (TC ${tx.fx_rate.toFixed(2)})
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 pl-4 text-xs text-[#8c939a]">{tx.notes || '—'}</td>
                      <td className="py-3.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onEdit(tx)}
                            className="rounded p-1.5 text-[#8c939a] hover:bg-[#1a1d21] hover:text-white"
                            title="Editar"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDelete(tx.id)}
                            className="rounded p-1.5 text-[#8c939a] hover:bg-[#FF5000]/15 hover:text-[#FF5000]"
                            title="Eliminar"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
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
    </div>
  )
}
