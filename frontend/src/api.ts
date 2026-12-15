import type {
  AssetDetailResponse,
  AuthStatusResponse,
  AuthUser,
  BenchmarkItem,
  CompanyProfile,
  ImportPreviewResponse,
  PerformanceResponse,
  PortfolioResponse,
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
  getPortfolio: () => request<PortfolioResponse>('/api/portfolio'),
  getPerformance: (timeframe: string, benchmarks: string[]) =>
    request<PerformanceResponse>(
      `/api/performance?timeframe=${encodeURIComponent(timeframe)}&benchmarks=${encodeURIComponent(benchmarks.join(','))}`,
    ),
  getAssetDetail: (symbol: string, timeframe: string, benchmark: string) =>
    request<AssetDetailResponse>(
      `/api/asset/${encodeURIComponent(symbol)}?timeframe=${encodeURIComponent(timeframe)}&benchmark=${encodeURIComponent(benchmark)}`,
    ),
  getAssetProfile: (symbol: string) =>
    request<CompanyProfile>(`/api/asset/${encodeURIComponent(symbol)}/profile`),
  getTransactions: () => request<Transaction[]>('/api/transactions'),
  createTransaction: (data: TransactionInput) =>
    request<Transaction>('/api/transactions', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateTransaction: (id: number, data: TransactionInput) =>
    request<Transaction>(`/api/transactions/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteTransaction: (id: number) =>
    request<{ deleted: boolean }>(`/api/transactions/${id}`, { method: 'DELETE' }),
  seedDemo: () => request<{ seeded: number }>('/api/transactions/seed', { method: 'POST' }),
  clearTransactions: () => request<{ cleared: boolean }>('/api/transactions', { method: 'DELETE' }),
  searchTickers: (q: string) => request<SearchResult[]>(`/api/search?q=${encodeURIComponent(q)}`),
  getBenchmarks: () => request<BenchmarkItem[]>('/api/benchmarks'),
  addBenchmark: (symbol: string, name: string) =>
    request<BenchmarkItem>('/api/benchmarks', {
      method: 'POST',
      body: JSON.stringify({ symbol, name }),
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
  commitImport: (rows: TransactionInput[], replace: boolean) =>
    request<{ imported: number }>('/api/import/commit', {
      method: 'POST',
      body: JSON.stringify({ rows, replace }),
    }),
}
