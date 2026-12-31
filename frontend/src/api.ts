import type {
  AnalyticsResponse,
  AssetDetailResponse,
  AuthStatusResponse,
  AuthUser,
  BenchmarkItem,
  CompanyProfile,
  EarningsAnalysisResponse,
  EarningsCalendarResponse,
  ImportPreviewResponse,
  MarketPulseResponse,
  PerformanceResponse,
  PortfolioItem,
  PortfolioResponse,
  PriceAlert,
  PriceAlertInput,
  SearchResult,
  Settings,
  Transaction,
  TransactionInput,
} from './types'

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  })
  if (!res.ok) {
    let detail = `Error ${res.status}`
    try {
      const err = await res.json()
      if (err?.detail) detail = String(err.detail)
    } catch {
      // ignore parse errors
    }
    throw new Error(detail)
  }
  return res.json() as Promise<T>
}

function withPid(path: string, portfolioId?: number | null): string {
  if (!portfolioId) return path
  const sep = path.includes('?') ? '&' : '?'
  return `${path}${sep}portfolio_id=${encodeURIComponent(String(portfolioId))}`
}

export const api = {
  getAuthStatus: () => request<AuthStatusResponse>('/api/auth/status'),
  login: (username: string, password: string) =>
    request<{ user: AuthUser; authenticated: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  register: (payload: {
    username: string
    display_name: string
    password: string
    invite_code?: string
  }) =>
    request<{ user: AuthUser; authenticated: boolean }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => request<{ logged_out: boolean }>('/api/auth/logout', { method: 'POST' }),
  listPortfolios: () => request<PortfolioItem[]>('/api/portfolios'),
  createPortfolio: (name: string) =>
    request<PortfolioItem>('/api/portfolios', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  renamePortfolio: (portfolioId: number, name: string) =>
    request<PortfolioItem>(`/api/portfolios/${portfolioId}`, {
      method: 'PUT',
      body: JSON.stringify({ name }),
    }),
  deletePortfolio: (portfolioId: number) =>
    request<{ deleted: boolean }>(`/api/portfolios/${portfolioId}`, { method: 'DELETE' }),
  getPortfolio: (portfolioId?: number | null) =>
    request<PortfolioResponse>(withPid('/api/portfolio', portfolioId)),
  getPerformance: (
    timeframe: string,
    benchmarks: string[],
    portfolioId?: number | null,
    includePrePost = true,
  ) =>
    request<PerformanceResponse>(
      withPid(
        `/api/performance?timeframe=${encodeURIComponent(timeframe)}&benchmarks=${encodeURIComponent(benchmarks.join(','))}&include_pre_post=${includePrePost}`,
        portfolioId,
      ),
    ),
  getAnalytics: (portfolioId?: number | null) =>
    request<AnalyticsResponse>(withPid('/api/analytics', portfolioId)),
  listAlerts: () => request<PriceAlert[]>('/api/alerts'),
  createAlert: (payload: PriceAlertInput) =>
    request<PriceAlert>('/api/alerts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  resetAlert: (alertId: number) =>
    request<PriceAlert>(`/api/alerts/${alertId}/reset`, { method: 'POST' }),
  deleteAlert: (alertId: number) =>
    request<{ deleted: boolean }>(`/api/alerts/${alertId}`, { method: 'DELETE' }),
  testAlertPush: () =>
    request<{ sent: boolean; topic: string }>('/api/alerts/test-push', { method: 'POST' }),
  getAssetDetail: (
    symbol: string,
    timeframe: string,
    benchmark: string,
    portfolioId?: number | null,
    includePrePost = true,
  ) =>
    request<AssetDetailResponse>(
      withPid(
        `/api/asset/${encodeURIComponent(symbol)}?timeframe=${encodeURIComponent(timeframe)}&benchmark=${encodeURIComponent(benchmark)}&include_pre_post=${includePrePost}`,
        portfolioId,
      ),
    ),
  getAssetProfile: (symbol: string) =>
    request<CompanyProfile>(`/api/asset/${encodeURIComponent(symbol)}/profile`),
  getAssetEarningsAnalysis: (
    symbol: string,
    mode: 'auto' | 'pre' | 'post' = 'auto',
    refresh = false,
  ) =>
    request<EarningsAnalysisResponse>(
      `/api/asset/${encodeURIComponent(symbol)}/earnings-analysis?mode=${mode}&refresh=${refresh}`,
    ),
  askAssetQuestion: (
    symbol: string,
    question: string,
    history: Array<{ role: 'user' | 'assistant'; content: string }> = [],
  ) =>
    request<{ answer: string; ok: boolean; model?: string }>(
      `/api/asset/${encodeURIComponent(symbol)}/ask`,
      {
        method: 'POST',
        body: JSON.stringify({ question, history }),
      },
    ),
  getEarningsCalendar: (portfolioId?: number | null) =>
    request<EarningsCalendarResponse>(withPid('/api/earnings-calendar', portfolioId)),
  getTransactions: (portfolioId?: number | null) =>
    request<Transaction[]>(withPid('/api/transactions', portfolioId)),
  createTransaction: (data: TransactionInput, portfolioId?: number | null) =>
    request<Transaction>(withPid('/api/transactions', portfolioId), {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateTransaction: (id: number, data: TransactionInput, portfolioId?: number | null) =>
    request<Transaction>(withPid(`/api/transactions/${id}`, portfolioId), {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteTransaction: (id: number, portfolioId?: number | null) =>
    request<{ deleted: boolean }>(withPid(`/api/transactions/${id}`, portfolioId), {
      method: 'DELETE',
    }),
  seedDemo: (portfolioId?: number | null) =>
    request<{ seeded: number }>(withPid('/api/transactions/seed', portfolioId), {
      method: 'POST',
    }),
  clearTransactions: (portfolioId?: number | null) =>
    request<{ cleared: boolean }>(withPid('/api/transactions', portfolioId), {
      method: 'DELETE',
    }),
  searchTickers: (q: string) => request<SearchResult[]>(`/api/search?q=${encodeURIComponent(q)}`),
  getMarketPulse: () => request<MarketPulseResponse>('/api/market-pulse'),
  getBenchmarks: () => request<BenchmarkItem[]>('/api/benchmarks'),
  addBenchmark: (symbol: string, name: string) =>
    request<BenchmarkItem>('/api/benchmarks', {
      method: 'POST',
      body: JSON.stringify({ symbol, name }),
    }),
  deleteBenchmark: (symbol: string) =>
    request<{ deleted: boolean }>(`/api/benchmarks/${encodeURIComponent(symbol)}`, {
      method: 'DELETE',
    }),
  getSettings: () => request<Settings>('/api/settings'),
  updateSettings: (data: Partial<Settings>) =>
    request<Settings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  previewImportFile: async (file: File): Promise<ImportPreviewResponse> => {
    const form = new FormData()
    form.append('file', file)
    const res = await fetch('/api/import/preview-file', { method: 'POST', body: form })
    if (!res.ok) throw new Error(`Error ${res.status}`)
    return res.json() as Promise<ImportPreviewResponse>
  },
  previewImportText: (text: string) =>
    request<ImportPreviewResponse>('/api/import/preview-text', {
      method: 'POST',
      body: JSON.stringify({ text, filename: 'pasted.csv' }),
    }),
  commitImport: (
    rows: TransactionInput[],
    replace: boolean,
    portfolioId?: number | null,
    replaceMode?: 'append' | 'replace_all' | 'replace_cash',
  ) =>
    request<{ imported: number }>(withPid('/api/import/commit', portfolioId), {
      method: 'POST',
      body: JSON.stringify({ rows, replace, replace_mode: replaceMode }),
    }),
  getExportExcelUrl: (portfolioId?: number | null) =>
    withPid('/api/export/excel', portfolioId),
}
