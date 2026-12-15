export function formatCurrency(value: number, currency = 'USD'): string {
  const safe = Number.isFinite(value) ? value : 0
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe)
}

export function formatSignedCurrency(value: number, currency = 'USD'): string {
  const prefix = value > 0 ? '+' : ''
  return `${prefix}${formatCurrency(value, currency)}`
}

export function formatPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const prefix = value > 0 ? '+' : ''
  return `${prefix}${value.toFixed(2)}%`
}

export function formatShares(shares: number): string {
  return Number.isInteger(shares) ? String(shares) : shares.toFixed(4).replace(/\.?0+$/, '')
}

export function formatAxisDate(ts: string, timeframe: string): string {
  if (!ts) return ''
  if (timeframe === '1D') {
    return ts.slice(11, 16) || ts
  }
  if (timeframe === '1W') {
    return `${ts.slice(5, 10)} ${ts.slice(11, 16)}`.trim()
  }
  return ts.slice(0, 10)
}
