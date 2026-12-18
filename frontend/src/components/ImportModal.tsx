import React, { useState } from 'react'
import { AlertCircle, CheckCircle2, FileSpreadsheet, Upload, X } from 'lucide-react'
import { api } from '../api'
import type { ImportPreviewResponse } from '../types'
import { formatCurrency, formatShares } from '../utils/format'

interface Props {
  hasExistingTransactions: boolean
  portfolioId?: number | null
  onClose: () => void
  onImported: () => Promise<void>
}

export const ImportModal: React.FC<Props> = ({
  hasExistingTransactions,
  portfolioId,
  onClose,
  onImported,
}) => {
  const [mode, setMode] = useState<'file' | 'text'>('file')
  const [pastedText, setPastedText] = useState('')
  const [fileName, setFileName] = useState('')
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null)
  const [replaceMode, setReplaceMode] = useState<'append' | 'replace_all' | 'replace_cash'>('append')
  const [loading, setLoading] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [error, setError] = useState('')

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setFileName(file.name)
    setError('')
    setLoading(true)
    try {
      const res = await api.previewImportFile(file)
      setPreview(res)
      if (res.cash_only && hasExistingTransactions) {
        setReplaceMode('replace_cash')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo leer el archivo')
      setPreview(null)
    } finally {
      setLoading(false)
    }
  }

  const handleParseText = async () => {
    if (!pastedText.trim()) return
    setError('')
    setLoading(true)
    try {
      const res = await api.previewImportText(pastedText)
      setPreview(res)
      if (res.cash_only && hasExistingTransactions) {
        setReplaceMode('replace_cash')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo analizar el texto CSV')
      setPreview(null)
    } finally {
      setLoading(false)
    }
  }

  const handleCommit = async () => {
    if (!preview || preview.rows.length === 0) return
    setCommitting(true)
    setError('')
    try {
      await api.commitImport(
        preview.rows,
        replaceMode === 'replace_all',
        portfolioId,
        replaceMode,
      )
      await onImported()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al importar operaciones')
    } finally {
      setCommitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-lg border border-[#26292e] bg-[#121417] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-[#00C805]/15 text-[#00C805]">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">Importar Excel o CSV</h2>
              <p className="text-xs text-[#8c939a]">
                Soporta .xlsx y .csv con columnas como Fecha, Tipo (Compra/Venta), Ticker, Cantidad, Precio, Moneda, Comision
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#8c939a] transition hover:bg-[#1a1d21] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode switch */}
        <div className="mt-4 inline-flex rounded border border-[#26292e] bg-black p-1">
          <button
            type="button"
            onClick={() => {
              setMode('file')
              setPreview(null)
              setError('')
            }}
            className={`rounded px-3.5 py-1.5 text-xs font-semibold transition ${
              mode === 'file' ? 'bg-[#1a1d21] text-white' : 'text-[#8c939a] hover:text-white'
            }`}
          >
            Subir archivo (.xlsx / .csv)
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('text')
              setPreview(null)
              setError('')
            }}
            className={`rounded px-3.5 py-1.5 text-xs font-semibold transition ${
              mode === 'text' ? 'bg-[#1a1d21] text-white' : 'text-[#8c939a] hover:text-white'
            }`}
          >
            Pegar texto CSV
          </button>
        </div>

        {mode === 'file' ? (
          <label className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-[#3a3f47] bg-black px-6 py-8 text-center transition hover:border-[#00C805]">
            <Upload className="h-7 w-7 text-[#00C805]" />
            <span className="mt-2 text-sm font-medium text-white">
              {fileName || 'Haz clic para seleccionar tu archivo Excel (.xlsx) o CSV (.csv)'}
            </span>
            <span className="mt-1 text-xs text-slate-400">
              Fechas aceptadas: DD/MM/AAAA o AAAA-MM-DD
            </span>
            <input
              type="file"
              accept=".xlsx,.xlsm,.csv,.tsv,.txt"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>
        ) : (
          <div className="mt-4 space-y-2">
            <textarea
              rows={6}
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
              placeholder={`Fecha,Tipo,Ticker,Mercado,Cantidad,Precio,Moneda,Comision\n29/10/2025,Compra,WM,NYSE,1.34,201.69,USD,1`}
              className="w-full rounded-xl border border-slate-800 bg-[#070b14] p-3 font-mono text-xs text-slate-200 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleParseText}
              disabled={loading || !pastedText.trim()}
              className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-40"
            >
              {loading ? 'Analizando...' : 'Analizar CSV'}
            </button>
          </div>
        )}

        {error && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {preview && (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#090e1a] px-4 py-3 text-xs">
              <div className="flex items-center gap-2 text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  <strong>{preview.valid_count}</strong> operaciones válidas listas para importar
                </span>
              </div>
              {preview.error_count > 0 && (
                <span className="text-amber-400">
                  {preview.error_count} fila(s) con error omitida(s)
                </span>
              )}
            </div>

            {preview.errors.length > 0 && (
              <div className="max-h-28 overflow-y-auto rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                {preview.errors.slice(0, 10).map((err, idx) => (
                  <div key={idx}>
                    Fila {err.row}: {err.message}
                  </div>
                ))}
              </div>
            )}

            {preview.rows.length > 0 && (
              <>
                <div className="max-h-56 overflow-auto rounded-xl border border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-[#090e1a] text-slate-400">
                      <tr>
                        <th className="px-3 py-2">Fecha</th>
                        <th className="px-3 py-2">Tipo</th>
                        <th className="px-3 py-2">{preview.cash_only ? 'Efectivo' : 'Ticker'}</th>
                        <th className="px-3 py-2 text-right">
                          {preview.cash_only ? 'TC (MXN/USD)' : 'Cantidad'}
                        </th>
                        <th className="px-3 py-2 text-right">
                          {preview.cash_only ? 'Monto (USD)' : 'Precio'}
                        </th>
                        <th className="px-3 py-2 text-right">
                          {preview.cash_only ? 'Total MXN' : 'Comisión'}
                        </th>
                        <th className="px-3 py-2">Notas</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {preview.rows.slice(0, 50).map((row, idx) => (
                        <tr key={idx}>
                          <td className="px-3 py-1.5 text-slate-300">{row.date}</td>
                          <td className="px-3 py-1.5 font-semibold text-slate-200">{row.type}</td>
                          <td className="px-3 py-1.5 font-semibold text-white">{row.symbol}</td>
                          <td className="px-3 py-1.5 text-right font-mono text-slate-300">
                            {preview.cash_only
                              ? row.fx_rate
                                ? row.fx_rate.toFixed(4)
                                : '—'
                              : row.shares > 0
                                ? formatShares(row.shares)
                                : '—'}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono text-white">
                            {formatCurrency(row.price, 'USD')}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono text-slate-400">
                            {preview.cash_only
                              ? row.fx_rate
                                ? formatCurrency(row.price * row.fx_rate, 'MXN')
                                : '—'
                              : formatCurrency(row.fee, 'USD')}
                          </td>
                          <td className="px-3 py-1.5 text-slate-400">{row.notes || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {preview.rows.length > 50 && (
                    <div className="bg-[#090e1a] px-3 py-2 text-center text-[11px] text-slate-400">
                      Mostrando las primeras 50 de {preview.rows.length} operaciones...
                    </div>
                  )}
                </div>

                {hasExistingTransactions && (
                  <div className="flex flex-col gap-2 rounded-xl border border-slate-800 bg-[#090e1a] px-4 py-3 text-xs text-slate-300 sm:flex-row sm:flex-wrap sm:gap-4">
                    {preview.cash_only && (
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="radio"
                          checked={replaceMode === 'replace_cash'}
                          onChange={() => setReplaceMode('replace_cash')}
                          className="accent-emerald-500"
                        />
                        <span className="font-semibold text-emerald-400">
                          Solo reemplazar depósitos/retiros (conserva tus acciones)
                        </span>
                      </label>
                    )}
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        checked={replaceMode === 'append'}
                        onChange={() => setReplaceMode('append')}
                        className="accent-emerald-500"
                      />
                      <span>Agregar a las operaciones existentes</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        checked={replaceMode === 'replace_all'}
                        onChange={() => setReplaceMode('replace_all')}
                        className="accent-rose-500"
                      />
                      <span className="text-rose-300">Reemplazar toda la cartera actual</span>
                    </label>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-[#26292e] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1a1d21]"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleCommit}
            disabled={committing || !preview || preview.rows.length === 0}
            className="rounded-full bg-[#00C805] px-5 py-2 text-xs font-bold text-black transition hover:opacity-90 disabled:opacity-40"
          >
            {committing
              ? 'Importando...'
              : preview && preview.rows.length > 0
                ? `Importar ${preview.rows.length} operaciones`
                : 'Importar'}
          </button>
        </div>
      </div>
    </div>
  )
}
