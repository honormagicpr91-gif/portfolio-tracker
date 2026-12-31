export type TxType = 'BUY' | 'SELL' | 'DIVIDEND' | 'DEPOSIT' | 'WITHDRAWAL'

export type Timeframe = '1D' | '1W' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '5Y' | 'ALL'

export interface Transaction {
  id: number
  date: string
  type: TxType
  symbol: string
  shares: number
  price: number
  fee: number
  currency: string
  fx_rate?: number | null
  notes: string
  created_at: string
}

export interface TransactionInput {
  date: string
  type: TxType
  symbol: string
  shares: number
  price: number
  fee: number
  currency?: string
  fx_rate?: number | null
  notes?: string
}

export interface SplitEvent {
  date: string
  ratio: number
  label: string
}

export interface Position {
  symbol: string
  name: string
  sector: string
  industry?: string
  country?: string
  website_domain?: string
  quote_type?: string
  currency: string
  shares: number
  avg_cost: number
  current_price: number
  previous_close: number
  price_available: boolean
  quote_source: string
  market_state: string
  cost_basis: number
  market_value: number
  unrealized_pnl: number
  unrealized_pct: number
  realized_pnl: number
  dividends: number
  day_change: number
  day_change_pct: number
  day_pnl: number
  weight_pct: number
  first_buy_date: string | null
  splits_applied?: SplitEvent[]
}

export interface PortfolioSummary {
  total_value: number
  holdings_value: number
  cash_balance: number
  cost_basis: number
  unrealized_pnl: number
  unrealized_pct: number
  realized_pnl: number
  total_dividends: number
  auto_dividends_count?: number
  total_return: number
  day_pnl: number
  day_pnl_pct: number
  total_deposited: number
  total_withdrawn: number
  fx_rate: number
  usd_to_mxn?: number
  total_value_mxn?: number
  net_deposited_mxn?: number
  mxn_funding_pnl?: number
  mxn_funding_pnl_pct?: number
}

export interface PortfolioResponse {
  summary: PortfolioSummary
  positions: Position[]
  closed_positions: Position[]
  display_currency: string
  last_updated: string
  data_sources: string[]
  unavailable_quotes: number
  transaction_count: number
}

export interface PerformancePoint {
  ts: string
  portfolio_pct: number
  portfolio_value: number
  invested_capital: number
  total_pnl?: number
  session?: 'pre' | 'regular' | 'post'
  [benchmarkSymbol: string]: number | string | null | undefined
}

export interface PerformanceResponse {
  timeframe: string
  series: PerformancePoint[]
  metrics: {
    portfolio_return_pct: number
    benchmarks: Record<string, number>
    alpha_vs_primary: number
    max_drawdown_pct: number
  }
  display_currency: string
  usd_to_mxn?: number
  benchmarks_requested: string[]
}

export interface CompanyProfile {
  symbol: string
  name: string
  country: string
  sector: string
  quote_type: string
  website_domain: string
  tagline: string
  business_model: string
  summary: string
  how_it_makes_money: Array<{ title: string; detail: string }>
  moat: string
  risks: string[]
  source: 'curated' | 'ai' | 'fallback' | string
}

export interface EarningsInfo {
  symbol: string
  earnings_date: string | null
  earnings_date_end: string | null
  days_until: number | null
  eps_estimate: number | null
  revenue_estimate: number | null
  ex_dividend_date: string | null
}

export interface EarningsCalendarResponse {
  items: EarningsInfo[]
  count: number
}

export interface QuarterForensic {
  quarter_end: string
  revenue: number | null
  gross_profit: number | null
  operating_income: number | null
  net_income: number | null
  eps: number | null
  diluted_shares: number | null
  operating_cash_flow: number | null
  capex: number | null
  fcf: number | null
  sbc: number | null
  buybacks: number | null
  cash: number | null
  total_debt: number | null
  net_debt: number | null
  inventory: number | null
  receivables: number | null
  gross_margin_pct: number | null
  operating_margin_pct: number | null
  net_margin_pct: number | null
  fcf_margin_pct: number | null
  fcf_to_net_income_pct: number | null
  sbc_pct_rev: number | null
  capex_pct_rev: number | null
}

export interface EarningsWatchItem {
  metric: string
  why_it_matters: string
  current_signal: string
  bull_vs_bear: string
}

export interface EarningsAiVerdict {
  headline: string
  quality_score: 'Alta' | 'Media' | 'Precaución' | string
  quality_reason: string
  deep_memo?: {
    business_cycle?: string
    earnings_audit?: string
    valuation_view?: string
  }
  scenarios?: {
    bull?: string
    base?: string
    bear?: string
  }
  watch_items: EarningsWatchItem[]
  red_flags: string[]
  bull_drivers: string[]
  guidance_focus: string
  grounded_search?: boolean
  model?: string
  cached_at?: string
}

export interface EarningsAnalysisResponse {
  symbol: string
  name: string
  sector: string
  industry: string
  quote_type: string
  mode: 'pre' | 'post'
  earnings: EarningsInfo
  quarters: QuarterForensic[]
  annuals?: QuarterForensic[]
  signals: {
    latest_quarter?: string
    quarters_count?: number
    rev_yoy_pct?: number | null
    gross_margin_pct?: number | null
    gross_margin_delta_pp?: number | null
    operating_margin_pct?: number | null
    operating_margin_delta_pp?: number | null
    fcf_margin_pct?: number | null
    fcf_to_net_income_pct?: number | null
    share_count_delta_pct?: number | null
    sbc_pct_rev?: number | null
    capex_pct_rev?: number | null
    net_debt?: number | null
    inventory_vs_rev_gap_pp?: number | null
  }
  valuation?: {
    market_cap?: number | null
    pe_trailing?: number | null
    pe_forward?: number | null
    ev_to_ebitda?: number | null
    price_to_fcf?: number | null
    fcf_yield_pct?: number | null
    roe_pct?: number | null
    roa_pct?: number | null
    current_ratio?: number | null
  }
  ai_analysis: EarningsAiVerdict | null
  ai_status: string
}

export interface AssetDetailResponse {
  symbol: string
  benchmark: string
  timeframe: string
  display_currency: string
  quote: {
    price?: number
    previous_close?: number
    extended_price?: number | null
    extended_session?: 'pre' | 'post' | null
    name?: string
    sector?: string
    currency?: string
    market_state?: string
    source?: string
    updated_at?: string
  }
  series: Array<{
    ts: string
    price: number
    asset_pct: number
    benchmark_pct: number | null
    session?: 'pre' | 'regular' | 'post'
  }>
  transactions: Transaction[]
  splits_applied?: SplitEvent[]
  earnings?: EarningsInfo | null
}

export interface BenchmarkItem {
  symbol: string
  name: string
}

export interface SearchResult {
  symbol: string
  name: string
  exchange: string
  type: string
}

export interface Settings {
  display_currency: string
  default_benchmark: string
  refresh_interval_sec: string
  finnhub_api_key: string
  ntfy_topic?: string
}

export interface MonthlyReturnYear {
  year: number
  months: Record<string, number>
  annual_pct: number
}

export interface DividendMonthPoint {
  ym: string
  label: string
  amount: number
  count: number
}

export interface DividendSymbolRow {
  symbol: string
  name: string
  is_open: boolean
  total_received: number
  annual_estimated: number
  yield_on_cost_pct: number
  current_yield_pct: number
  payments_count: number
  last_ex_date: string | null
  last_amount: number
}

export interface DividendEventItem {
  date: string
  symbol: string
  name: string
  amount: number
  shares: number
  auto: boolean
}

export interface AnalyticsResponse {
  display_currency: string
  monthly_returns: {
    years: MonthlyReturnYear[]
    stats: {
      best_month: { ym: string; year: number; month: number; pct: number } | null
      worst_month: { ym: string; year: number; month: number; pct: number } | null
      positive_months: number
      total_months: number
      win_rate_pct: number
      annualized_volatility_pct: number
      avg_monthly_pct: number
    }
  }
  dividends_breakdown: {
    summary: {
      total_received: number
      last_12m_received: number
      estimated_annual: number
      estimated_monthly_avg: number
      yield_on_cost_pct: number
      portfolio_yield_pct: number
    }
    by_month: DividendMonthPoint[]
    by_symbol: DividendSymbolRow[]
    recent_events: DividendEventItem[]
  }
}

export interface PriceAlert {
  id: number
  symbol: string
  name: string
  target_price: number
  current_price: number | null
  direction: 'above' | 'below'
  note: string
  active: boolean
  triggered: boolean
  triggered_at: string | null
  triggered_price: number | null
  distance_pct: number | null
  newly_triggered?: boolean
  created_at: string
}

export interface PriceAlertInput {
  symbol: string
  target_price: number
  direction: 'above' | 'below'
  note?: string
}

export interface MarketPulseItem {
  symbol: string
  label: string
  subtitle: string
  price: number | null
  previous_close: number | null
  change: number
  change_pct: number
  is_vix: boolean
  vix_regime: string
  sparkline: number[]
}

export interface MarketPulseResponse {
  market_state: string
  market_label: string
  updated_at: string
  items: MarketPulseItem[]
}

export interface PortfolioItem {
  id: number
  name: string
  created_at: string
  transaction_count: number
}

export interface AuthUser {
  id: number
  username: string
  display_name: string
  is_admin: boolean
  created_at: string
}

export interface AuthStatusResponse {
  authenticated: boolean
  user: AuthUser | null
  has_users: boolean
  legacy_tx_count: number
  requires_invite_code: boolean
}

export interface ImportPreviewResponse {
  rows: TransactionInput[]
  errors: Array<{ row: number; message: string }>
  total_rows: number
  valid_count: number
  error_count: number
  cash_only?: boolean
  detected_columns: Record<string, number>
}
