import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BarChart2,
  Bell,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  Eye,
  EyeOff,
  FileSpreadsheet,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react'
import { api } from './api'
import { AlertsModal } from './components/AlertsModal'
import { AllocationChart } from './components/AllocationChart'
import { AnalyticsPanel } from './components/AnalyticsPanel'
import { AssetDetailModal } from './components/AssetDetailModal'
import { AuthScreen } from './components/AuthScreen'
import { ImportModal } from './components/ImportModal'
import { MarketPulseBar } from './components/MarketPulseBar'
import { usePrivacy } from './context/PrivacyContext'
import { PerformanceChart } from './components/PerformanceChart'
import { PositionsTable } from './components/PositionsTable'
import { SettingsModal } from './components/SettingsModal'
import { TransactionModal, TransactionsPanel } from './components/TransactionsPanel'
import { WorldExposureMap } from './components/WorldExposureMap'
import { SectorExposureCard } from './components/SectorExposureCard'
import type {
  AnalyticsResponse,
  AuthStatusResponse,
  AuthUser,
  BenchmarkItem,
  MarketPulseResponse,
  PerformanceResponse,
  PortfolioItem,
  PortfolioResponse,
  PriceAlert,
  SearchResult,
  Settings,
  Timeframe,
  Transaction,
} from './types'
import { formatCurrency, formatPct, formatSignedCurrency } from './utils/format'

type Tab = 'overview' | 'positions' | 'analytics' | 'transactions'

function RobinhoodFeatherIcon({ color }: { color: string }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M19.5 3.5C14.2 3.8 9.7 6.9 7.3 11.7L5 16.5L6.5 17.5L8.6 13.7C9.6 14.3 10.8 14.5 12 14.3C10.5 16.1 8.4 17.3 6 17.8L4.5 20.5H6.8L8.1 18.2C13.9 17.5 18.8 12.6 19.5 6.8V3.5Z"
        fill={color}
      />
    </svg>
  )
}

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null)
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null)
  const [authChecked, setAuthChecked] = useState(false)

  const [portfolios, setPortfolios] = useState<PortfolioItem[]>([])
  const [activePortfolioId, setActivePortfolioId] = useState<number | null>(null)
  const [portfolioMenuOpen, setPortfolioMenuOpen] = useState(false)
  const [newPortfolioName, setNewPortfolioName] = useState('')
  const [creatingPortfolio, setCreatingPortfolio] = useState(false)
  const [renamingId, setRenamingId] = useState<number | null>(null)
  const [renameText, setRenameText] = useState('')
  const portfolioMenuRef = useRef<HTMLDivElement | null>(null)

  const [tab, setTab] = useState<Tab>('overview')
  const [portfolio, setPortfolio] = useState<PortfolioResponse | null>(null)
  const [performance, setPerformance] = useState<PerformanceResponse | null>(null)
  const [marketPulse, setMarketPulse] = useState<MarketPulseResponse | null>(null)
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null)
  const [loadingAnalytics, setLoadingAnalytics] = useState(false)
  const [alerts, setAlerts] = useState<PriceAlert[]>([])
  const [alertsModalOpen, setAlertsModalOpen] = useState(false)
  const [alertPreset, setAlertPreset] = useState<{ symbol: string; currentPrice?: number } | null>(null)
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [benchmarks, setBenchmarks] = useState<BenchmarkItem[]>([])
  const [settings, setSettings] = useState<Settings>({
    display_currency: 'USD',
    default_benchmark: '^GSPC',
    refresh_interval_sec: '30',
    finnhub_api_key: '',
    ntfy_topic: '',
  })

  const [timeframe, setTimeframe] = useState<Timeframe>('1Y')
  const [selectedBenchmarks, setSelectedBenchmarks] = useState<string[]>(['^GSPC'])
  const [loadingPortfolio, setLoadingPortfolio] = useState(true)
  const [loadingPerf, setLoadingPerf] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const [searchQuery, setSearchQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [marketResults, setMarketResults] = useState<SearchResult[]>([])
  const [searchingMarket, setSearchingMarket] = useState(false)
  const searchBoxRef = useRef<HTMLDivElement | null>(null)
  const mobileSearchRef = useRef<HTMLDivElement | null>(null)
  const [buyingPowerExpanded, setBuyingPowerExpanded] = useState(true)

  const [txModalOpen, setTxModalOpen] = useState(false)
  const [presetBuy, setPresetBuy] = useState<{ symbol: string; price?: number } | null>(null)
  const [importModalOpen, setImportModalOpen] = useState(false)
  const [editingTx, setEditingTx] = useState<Transaction | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [clearModalOpen, setClearModalOpen] = useState(false)
  const [clearingPortfolio, setClearingPortfolio] = useState(false)
  const [selectedAsset, setSelectedAsset] = useState<{
    symbol: string
    name?: string
  } | null>(null)

  const checkAuth = useCallback(async () => {
    try {
      const st = await api.getAuthStatus()
      setAuthStatus(st)
      setCurrentUser(st.authenticated ? st.user : null)
    } catch {
      setCurrentUser(null)
    } finally {
      setAuthChecked(true)
    }
  }, [])

  useEffect(() => {
    checkAuth()
  }, [checkAuth])

  const loadPortfolios = useCallback(async (user: AuthUser) => {
    try {
      const list = await api.listPortfolios()
      setPortfolios(list)
      const storageKey = `pt_active_portfolio_${user.id}`
      const savedRaw = localStorage.getItem(storageKey)
      const savedId = savedRaw ? Number(savedRaw) : null
      setActivePortfolioId((prev) => {
        if (prev && list.some((p) => p.id === prev)) return prev
        if (savedId && list.some((p) => p.id === savedId)) return savedId
        return list[0]?.id ?? null
      })
    } catch {
      // handled gracefully
    }
  }, [])

  useEffect(() => {
    if (currentUser) {
      loadPortfolios(currentUser)
    } else {
      setPortfolios([])
      setActivePortfolioId(null)
    }
  }, [currentUser, loadPortfolios])

  const loadAlerts = useCallback(async () => {
    if (!currentUser) return
    try {
      const list = await api.listAlerts()
      setAlerts(list)
      if ('Notification' in window && Notification.permission === 'granted') {
        for (const a of list) {
          if (a.newly_triggered) {
            const arrow = a.direction === 'above' ? 'subió a' : 'bajó a'
            new Notification(`Alerta de precio: ${a.symbol}`, {
              body: `${a.symbol} ${arrow} ${a.triggered_price ?? a.target_price}${a.note ? ` · ${a.note}` : ''}`,
            })
          }
        }
      }
    } catch {
      // handled gracefully
    }
  }, [currentUser])

  const loadAnalytics = useCallback(async () => {
    if (!currentUser || !activePortfolioId) return
    setLoadingAnalytics(true)
    try {
      const res = await api.getAnalytics(activePortfolioId)
      setAnalytics(res)
    } catch {
      // handled gracefully
    } finally {
      setLoadingAnalytics(false)
    }
  }, [currentUser, activePortfolioId])

  const loadMarketPulse = useCallback(async () => {
    if (!currentUser) return
    try {
      const pulse = await api.getMarketPulse()
      setMarketPulse(pulse)
    } catch {
      // handled gracefully
    }
  }, [currentUser])

  const loadCore = useCallback(async () => {
    if (!currentUser || !activePortfolioId) return
    try {
      const [portRes, txRes, benchRes, setRes, listRes] = await Promise.all([
        api.getPortfolio(activePortfolioId),
        api.getTransactions(activePortfolioId),
        api.getBenchmarks(),
        api.getSettings(),
        api.listPortfolios(),
      ])
      setPortfolio(portRes)
      setTransactions(txRes)
      setBenchmarks(benchRes)
      setSettings(setRes)
      setPortfolios(listRes)
      setErrorMsg('')
      try {
        const snapKey = `pt_snap_v1_${currentUser.id}_${activePortfolioId}`
        const prevRaw = localStorage.getItem(snapKey)
        const prevSnap = prevRaw ? JSON.parse(prevRaw) : {}
        localStorage.setItem(
          snapKey,
          JSON.stringify({
            ...prevSnap,
            portfolio: portRes,
            benchmarks: benchRes,
            savedAt: Date.now(),
          }),
        )
      } catch {
        // ignore storage quota errors
      }
      loadAlerts()
      loadMarketPulse()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error conectando con el servidor')
    } finally {
      setLoadingPortfolio(false)
    }
  }, [currentUser, activePortfolioId, loadAlerts, loadMarketPulse])

  const [includePrePost, setIncludePrePost] = useState(true)
  const { privacyMode, togglePrivacy, maskMoney } = usePrivacy()
  const perfReqIdRef = useRef(0)

  const loadPerformance = useCallback(async () => {
    if (!currentUser || !activePortfolioId) return
    const reqId = ++perfReqIdRef.current
    setLoadingPerf(true)
    try {
      const perf = await api.getPerformance(
        timeframe,
        selectedBenchmarks,
        activePortfolioId,
        includePrePost,
      )
      if (reqId === perfReqIdRef.current) {
        setPerformance(perf)
        if (timeframe === '1Y') {
          try {
            const snapKey = `pt_snap_v1_${currentUser.id}_${activePortfolioId}`
            const prevRaw = localStorage.getItem(snapKey)
            const prevSnap = prevRaw ? JSON.parse(prevRaw) : {}
            localStorage.setItem(
              snapKey,
              JSON.stringify({ ...prevSnap, performance: perf, savedAt: Date.now() }),
            )
          } catch {
            // ignore storage quota errors
          }
        }
      }
    } catch {
      // handled gracefully in chart empty state
    } finally {
      if (reqId === perfReqIdRef.current) {
        setLoadingPerf(false)
      }
    }
  }, [currentUser, activePortfolioId, timeframe, selectedBenchmarks, includePrePost])

  useEffect(() => {
    if (currentUser && activePortfolioId) {
      let hydrated = false
      try {
        const snapRaw = localStorage.getItem(`pt_snap_v1_${currentUser.id}_${activePortfolioId}`)
        if (snapRaw) {
          const snap = JSON.parse(snapRaw)
          if (snap?.portfolio) {
            setPortfolio(snap.portfolio)
            if (snap.performance) setPerformance(snap.performance)
            if (Array.isArray(snap.benchmarks)) setBenchmarks(snap.benchmarks)
            setLoadingPortfolio(false)
            hydrated = true
          }
        }
      } catch {
        // ignore malformed cache
      }
      if (!hydrated) {
        setLoadingPortfolio(true)
      }
      loadCore()
    }
  }, [currentUser, activePortfolioId, loadCore])

  useEffect(() => {
    if (currentUser && activePortfolioId) {
      loadPerformance()
    }
  }, [currentUser, activePortfolioId, loadPerformance])

  useEffect(() => {
    if (currentUser && activePortfolioId && tab === 'analytics') {
      loadAnalytics()
    }
  }, [currentUser, activePortfolioId, tab, loadAnalytics])

  useEffect(() => {
    setAnalytics(null)
  }, [activePortfolioId])

  const handleSelectPortfolio = (id: number) => {
    setActivePortfolioId(id)
    if (currentUser) {
      localStorage.setItem(`pt_active_portfolio_${currentUser.id}`, String(id))
    }
    setPortfolioMenuOpen(false)
    setSelectedAsset(null)
    setTab('overview')
  }

  const handleCreatePortfolio = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = newPortfolioName.trim()
    if (!clean) return
    setCreatingPortfolio(true)
    try {
      const created = await api.createPortfolio(clean)
      setPortfolios((prev) => [...prev, created])
      setNewPortfolioName('')
      handleSelectPortfolio(created.id)
    } finally {
      setCreatingPortfolio(false)
    }
  }

  const handleRenamePortfolio = async (id: number) => {
    const clean = renameText.trim()
    if (!clean) {
      setRenamingId(null)
      return
    }
    const updated = await api.renamePortfolio(id, clean)
    setPortfolios((prev) => prev.map((p) => (p.id === id ? updated : p)))
    setRenamingId(null)
  }

  const handleDeletePortfolio = async (id: number) => {
    if (portfolios.length <= 1) return
    await api.deletePortfolio(id)
    const remaining = portfolios.filter((p) => p.id !== id)
    setPortfolios(remaining)
    if (activePortfolioId === id && remaining.length > 0) {
      handleSelectPortfolio(remaining[0].id)
    }
  }

  const handleLogout = async () => {
    try {
      await api.logout()
    } finally {
      setCurrentUser(null)
      setPortfolios([])
      setActivePortfolioId(null)
      setPortfolioMenuOpen(false)
      setPortfolio(null)
      setPerformance(null)
      setTransactions([])
      setSelectedAsset(null)
      setTab('overview')
      await checkAuth()
    }
  }

  const handleManualRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await Promise.all([loadCore(), loadPerformance()])
    } finally {
      setRefreshing(false)
    }
  }, [loadCore, loadPerformance])

  // Auto-refresh quotes + live 15s Market Pulse ticker
  useEffect(() => {
    if (!currentUser) return
    const sec = Number(settings.refresh_interval_sec || 0)
    if (!Number.isFinite(sec) || sec <= 0) return
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        loadCore()
      }
    }, sec * 1000)
    return () => clearInterval(interval)
  }, [currentUser, settings.refresh_interval_sec, loadCore])

  useEffect(() => {
    if (!currentUser) return
    const pulseTimer = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        loadMarketPulse()
      }
    }, 15000)
    return () => clearInterval(pulseTimer)
  }, [currentUser, loadMarketPulse])

  const handleToggleBenchmark = (sym: string) => {
    setSelectedBenchmarks((prev) => {
      if (prev.includes(sym)) {
        return prev.length > 1 ? prev.filter((s) => s !== sym) : prev
      }
      return [...prev, sym]
    })
  }

  const handleAddCustomBenchmark = async (symbol: string, name: string) => {
    const added = await api.addBenchmark(symbol, name)
    setBenchmarks((prev) => (prev.some((b) => b.symbol === added.symbol) ? prev : [...prev, added]))
    setSelectedBenchmarks((prev) => (prev.includes(added.symbol) ? prev : [...prev, added.symbol]))
  }

  const handleDeleteBenchmark = async (symbol: string) => {
    await api.deleteBenchmark(symbol)
    setBenchmarks((prev) => prev.filter((b) => b.symbol !== symbol))
    setSelectedBenchmarks((prev) => prev.filter((s) => s !== symbol))
  }

  const handleSeedDemo = async () => {
    setRefreshing(true)
    try {
      await api.seedDemo(activePortfolioId)
      await Promise.all([loadCore(), loadPerformance()])
    } finally {
      setRefreshing(false)
    }
  }

  const handleDeleteTx = async (id: number) => {
    await api.deleteTransaction(id, activePortfolioId)
    await Promise.all([loadCore(), loadPerformance()])
  }

  // Close global search & portfolio switcher dropdowns on outside click
  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      const target = e.target as Node
      const insideDesktop = searchBoxRef.current?.contains(target)
      const insideMobile = mobileSearchRef.current?.contains(target)
      if (!insideDesktop && !insideMobile) {
        setSearchOpen(false)
      }
      if (portfolioMenuRef.current && !portfolioMenuRef.current.contains(target)) {
        setPortfolioMenuOpen(false)
        setRenamingId(null)
      }
    }
    document.addEventListener('mousedown', onDocMouseDown)
    return () => document.removeEventListener('mousedown', onDocMouseDown)
  }, [])

  // Live global market ticker search (e.g. KKR, AAPL, QQQ, BTC-USD)
  useEffect(() => {
    if (!currentUser) return
    const q = searchQuery.trim()
    if (!q) {
      setMarketResults([])
      setSearchingMarket(false)
      return
    }
    let active = true
    setSearchingMarket(true)
    const timer = setTimeout(() => {
      api
        .searchTickers(q)
        .then((res) => {
          if (active) setMarketResults(res)
        })
        .catch(() => {
          if (active) setMarketResults([])
        })
        .finally(() => {
          if (active) setSearchingMarket(false)
        })
    }, 220)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [searchQuery])

  const handleClearPortfolio = async () => {
    setClearingPortfolio(true)
    try {
      await api.clearTransactions(activePortfolioId)
      setClearModalOpen(false)
      setSelectedAsset(null)
      setTab('overview')
      await Promise.all([loadCore(), loadPerformance()])
    } finally {
      setClearingPortfolio(false)
    }
  }

  const activePortfolio = useMemo(
    () => portfolios.find((p) => p.id === activePortfolioId) ?? portfolios[0] ?? null,
    [portfolios, activePortfolioId]
  )

  const currency = portfolio?.display_currency ?? settings.display_currency ?? 'USD'
  const summary = portfolio?.summary ?? null
  const positions = portfolio?.positions ?? []
  const isEmpty = !loadingPortfolio && (portfolio?.transaction_count ?? 0) === 0

  const matchingOwnedPositions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return []
    return positions.filter(
      (p) =>
        p.symbol.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.sector.toLowerCase().includes(q)
    )
  }, [positions, searchQuery])

  const selectedPositionObj = useMemo(
    () =>
      selectedAsset
        ? positions.find((p) => p.symbol === selectedAsset.symbol) ??
          (portfolio?.closed_positions ?? []).find((p) => p.symbol === selectedAsset.symbol) ??
          null
        : null,
    [selectedAsset, positions, portfolio?.closed_positions]
  )

  // Signature Robinhood dynamic accent: #00C805 (green) vs #FF5000 (red-orange)
  const isPositivePeriod = useMemo(() => {
    if (timeframe === '1D' && summary) return summary.day_pnl >= 0
    if (performance?.metrics) return performance.metrics.portfolio_return_pct >= 0
    return (summary?.unrealized_pnl ?? 0) >= 0
  }, [timeframe, summary, performance])

  const accentColor = isPositivePeriod ? '#00C805' : '#FF5000'

  const handleSelectSymbol = (sym: string, name?: string) => {
    const clean = sym.trim().toUpperCase()
    if (!clean) return
    setSelectedAsset({ symbol: clean, name })
    setSearchOpen(false)
  }

  const handleQuickCompareFromSearch = async (symbol: string, name: string) => {
    await handleAddCustomBenchmark(symbol, name || symbol)
    setSearchOpen(false)
    setSearchQuery('')
    setTab('overview')
  }

  const lastUpdatedLabel = portfolio?.last_updated
    ? new Date(portfolio.last_updated).toLocaleTimeString('es-MX', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—'

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black text-sm text-[#8c939a]">
        Cargando portafolio...
      </div>
    )
  }

  if (!currentUser && authStatus) {
    return (
      <AuthScreen
        status={authStatus}
        onAuthenticated={(user) => {
          setCurrentUser(user)
          setAuthStatus((prev) =>
            prev ? { ...prev, authenticated: true, user, has_users: true } : prev
          )
        }}
      />
    )
  }

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-black text-white">
      {/* Robinhood Minimalist Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-[#1e2125] bg-black/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-[1260px] items-center justify-between gap-2 px-4 sm:h-16 sm:gap-4 sm:px-6">
          {/* Left: Brand mark + Portfolio Switcher + Desktop inline search */}
          <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-5">
            <div ref={portfolioMenuRef} className="relative min-w-0 shrink-0">
              <button
                type="button"
                onClick={() => setPortfolioMenuOpen((v) => !v)}
                className="flex min-w-0 items-center gap-1.5 rounded-md py-1 pr-1.5 text-left transition hover:bg-[#121417]"
                title="Cambiar o crear portafolio"
              >
                <RobinhoodFeatherIcon color={accentColor} />
                <span className="max-w-[130px] truncate text-[15px] font-bold tracking-tight text-white sm:max-w-[175px] sm:text-[16px]">
                  {activePortfolio?.name || currentUser?.display_name || 'Portafolio'}
                </span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-[#8c939a] transition-transform ${
                    portfolioMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {portfolioMenuOpen && (
                <div className="absolute left-0 top-11 z-50 w-72 rounded-md border border-[#3a3f47] bg-[#121417] p-2 shadow-2xl">
                  <div className="flex items-center justify-between px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#8c939a]">
                    <span>Mis Portafolios</span>
                    <span className="font-normal normal-case text-[#6c737a]">
                      @{currentUser?.username}
                    </span>
                  </div>

                  <div className="max-h-60 space-y-0.5 overflow-y-auto">
                    {portfolios.map((p) => {
                      const isActive = p.id === activePortfolio?.id
                      const isEditing = renamingId === p.id
                      return (
                        <div
                          key={p.id}
                          className={`flex items-center justify-between gap-1.5 rounded px-2.5 py-2 transition ${
                            isActive ? 'bg-[#00C805]/10' : 'hover:bg-[#1a1d21]'
                          }`}
                        >
                          {isEditing ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault()
                                handleRenamePortfolio(p.id)
                              }}
                              className="flex flex-1 items-center gap-1"
                            >
                              <input
                                type="text"
                                value={renameText}
                                onChange={(e) => setRenameText(e.target.value)}
                                autoFocus
                                className="min-w-0 flex-1 rounded border border-[#00C805] bg-black px-2 py-1 text-xs text-white focus:outline-none"
                              />
                              <button
                                type="submit"
                                className="rounded bg-[#00C805] px-2 py-1 text-[10px] font-bold text-black"
                              >
                                OK
                              </button>
                            </form>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => handleSelectPortfolio(p.id)}
                                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                              >
                                <span
                                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                                    isActive ? 'text-[#00C805]' : 'text-transparent'
                                  }`}
                                >
                                  <Check className="h-3.5 w-3.5 stroke-[2.8]" />
                                </span>
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-bold text-white">
                                    {p.name}
                                  </div>
                                  <div className="text-[10px] text-[#8c939a] tabular-nums">
                                    {p.transaction_count}{' '}
                                    {p.transaction_count === 1 ? 'operación' : 'operaciones'}
                                  </div>
                                </div>
                              </button>
                              <div className="flex shrink-0 items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenamingId(p.id)
                                    setRenameText(p.name)
                                  }}
                                  className="rounded p-1 text-[#6c737a] hover:bg-[#26292e] hover:text-white"
                                  title="Renombrar portafolio"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                                {portfolios.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeletePortfolio(p.id)}
                                    className="rounded p-1 text-[#6c737a] hover:bg-[#FF5000]/15 hover:text-[#FF5000]"
                                    title="Eliminar portafolio"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      )
                    })}
                  </div>

                  {/* Create new portfolio inline */}
                  <form
                    onSubmit={handleCreatePortfolio}
                    className="mt-2 flex items-center gap-1.5 border-t border-[#26292e] pt-2"
                  >
                    <input
                      type="text"
                      value={newPortfolioName}
                      onChange={(e) => setNewPortfolioName(e.target.value)}
                      placeholder="+ Nuevo portafolio (ej. Trading)"
                      className="min-w-0 flex-1 rounded border border-[#26292e] bg-black px-2.5 py-1.5 text-xs text-white placeholder-[#6c737a] focus:border-[#00C805] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={creatingPortfolio || !newPortfolioName.trim()}
                      className="shrink-0 rounded bg-[#00C805] px-2.5 py-1.5 text-xs font-bold text-black transition hover:opacity-90 disabled:opacity-40"
                    >
                      Crear
                    </button>
                  </form>
                </div>
              )}
            </div>

            <div ref={searchBoxRef} className="relative hidden max-w-md flex-1 md:block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6c737a]" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setSearchOpen(true)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearchOpen(false)
                    return
                  }
                  if (e.key === 'Enter') {
                    const q = searchQuery.trim()
                    if (!q) return
                    if (matchingOwnedPositions.length > 0) {
                      handleSelectSymbol(matchingOwnedPositions[0].symbol, matchingOwnedPositions[0].name)
                    } else if (marketResults.length > 0) {
                      handleSelectSymbol(marketResults[0].symbol, marketResults[0].name)
                    } else {
                      handleSelectSymbol(q.toUpperCase())
                    }
                  }
                }}
                placeholder="Buscar acción o ticker (ej. KKR, AAPL, NVDA, QQQ)"
                className="h-9 w-full rounded border border-[#26292e] bg-black pl-9 pr-8 text-[13px] text-white placeholder-[#6c737a] transition focus:border-[#4b525a] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('')
                    setMarketResults([])
                    setSearchOpen(false)
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-[#6c737a] hover:text-white"
                  aria-label="Limpiar búsqueda"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}

              {/* Robinhood Global Search Dropdown (Desktop) */}
              {searchOpen && searchQuery.trim().length > 0 && (
                <div className="absolute left-0 right-0 top-10 z-50 max-h-[420px] overflow-y-auto rounded-md border border-[#3a3f47] bg-[#121417] shadow-2xl">
                  {matchingOwnedPositions.length > 0 && (
                    <div>
                      <div className="border-b border-[#1e2125] px-3.5 py-2 text-[10px] font-bold uppercase tracking-wider text-[#8c939a]">
                        En tu cartera
                      </div>
                      {matchingOwnedPositions.map((pos) => (
                        <div
                          key={pos.symbol}
                          className="flex items-center justify-between gap-2 px-3.5 py-2.5 transition hover:bg-[#1a1d21]"
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectSymbol(pos.symbol, pos.name)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-white">{pos.symbol}</span>
                              <span className="truncate text-xs text-[#9ba3ab]">{pos.name}</span>
                            </div>
                          </button>
                          <div className="flex shrink-0 items-center gap-2">
                            <span
                              className="text-xs font-semibold tabular-nums"
                              style={{ color: pos.day_change_pct >= 0 ? '#00C805' : '#FF5000' }}
                            >
                              {formatPct(pos.day_change_pct)}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleQuickCompareFromSearch(pos.symbol, pos.symbol)}
                              className="inline-flex items-center gap-1 rounded-full border border-[#26292e] bg-black px-2 py-0.5 text-[10px] font-semibold text-[#d4d8dd] hover:border-[#60a5fa] hover:text-white"
                              title="Comparar en gráfica principal"
                            >
                              <TrendingUp className="h-3 w-3 text-[#60a5fa]" />
                              Comparar
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between border-b border-[#1e2125] px-3.5 py-2 text-[10px] font-bold uppercase tracking-wider text-[#8c939a]">
                      <span>Mercado global</span>
                      {searchingMarket && <span className="text-[#00C805]">Buscando...</span>}
                    </div>

                    {!searchingMarket && marketResults.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => handleSelectSymbol(searchQuery.trim().toUpperCase())}
                        className="flex w-full items-center justify-between px-3.5 py-3 text-left text-xs transition hover:bg-[#1a1d21]"
                      >
                        <span className="text-[#d4d8dd]">
                          Abrir ticker directo{' '}
                          <strong className="text-white">{searchQuery.trim().toUpperCase()}</strong>
                        </span>
                        <span className="text-[11px] font-semibold text-[#00C805]">Ver gráfica →</span>
                      </button>
                    ) : (
                      marketResults.map((item) => (
                        <div
                          key={`${item.symbol}-${item.exchange}`}
                          className="flex items-center justify-between gap-2 px-3.5 py-2.5 transition hover:bg-[#1a1d21]"
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectSymbol(item.symbol, item.name)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-white">{item.symbol}</span>
                              <span className="truncate text-xs text-[#9ba3ab]">{item.name}</span>
                            </div>
                            <div className="mt-0.5 text-[10px] text-[#6c737a]">
                              {item.exchange} · {item.type}
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleQuickCompareFromSearch(item.symbol, item.symbol)}
                              className="inline-flex items-center gap-1 rounded-full border border-[#26292e] bg-black px-2 py-0.5 text-[10px] font-semibold text-[#d4d8dd] hover:border-[#60a5fa] hover:text-white"
                              title="Agregar a la gráfica comparativa"
                            >
                              <TrendingUp className="h-3 w-3 text-[#60a5fa]" />
                              Comparar
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSearchOpen(false)
                                setEditingTx(null)
                                setPresetBuy({ symbol: item.symbol })
                                setTxModalOpen(true)
                              }}
                              className="rounded-full bg-[#00C805]/15 px-2 py-0.5 text-[10px] font-bold text-[#00C805] hover:bg-[#00C805]/25"
                            >
                              + Comprar
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Flat Robinhood nav links + action controls */}
          <div className="flex items-center gap-1 sm:gap-4">
            <nav className="hidden items-center gap-5 md:flex">
              {[
                { id: 'overview', label: 'Inversión' },
                { id: 'positions', label: 'Posiciones' },
                { id: 'analytics', label: 'Análisis' },
                { id: 'transactions', label: 'Historial' },
              ].map((item) => {
                const active = tab === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id as Tab)}
                    style={active ? { color: accentColor } : undefined}
                    className={`py-1 text-[13px] font-semibold transition ${
                      active ? '' : 'text-white hover:text-[#9ba3ab]'
                    }`}
                  >
                    {item.label}
                  </button>
                )
              })}
            </nav>

            <span className="hidden h-4 w-px bg-[#26292e] md:block" />

            <div className="flex items-center gap-1 sm:gap-1.5">
              <button
                type="button"
                onClick={togglePrivacy}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition ${
                  privacyMode
                    ? 'bg-[#00C805]/15 text-[#00C805]'
                    : 'text-[#9ba3ab] hover:bg-[#1a1d21] hover:text-white'
                }`}
                title={privacyMode ? 'Mostrar cantidades de cartera' : 'Ocultar cantidades (Modo privacidad)'}
                aria-label={privacyMode ? 'Mostrar cantidades' : 'Ocultar cantidades'}
              >
                {privacyMode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={() => {
                  setAlertPreset(null)
                  setAlertsModalOpen(true)
                }}
                className="relative inline-flex h-8 w-8 items-center justify-center rounded-full text-[#9ba3ab] transition hover:bg-[#1a1d21] hover:text-white"
                title="Alertas de precio objetivo"
              >
                <Bell className="h-4 w-4" />
                {alerts.some((a) => a.triggered && !a.active) && (
                  <span className="absolute right-1 top-1 flex h-2.5 w-2.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#00C805] opacity-75" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#00C805]" />
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={refreshing}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#9ba3ab] transition hover:bg-[#1a1d21] hover:text-white disabled:opacity-40"
                title={`Actualizar cotizaciones (${lastUpdatedLabel})`}
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#9ba3ab] transition hover:bg-[#1a1d21] hover:text-white"
                title="Importar Excel o CSV"
              >
                <FileSpreadsheet className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex h-8 items-center gap-1 rounded-full px-2 text-xs font-semibold text-[#9ba3ab] transition hover:bg-[#1a1d21] hover:text-white"
                title="Ajustes y moneda"
              >
                <SettingsIcon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{currency}</span>
              </button>

              {!isEmpty && (
                <button
                  type="button"
                  onClick={() => setClearModalOpen(true)}
                  className="hidden h-8 w-8 items-center justify-center rounded-full text-[#6c737a] transition hover:bg-[#1a1d21] hover:text-[#FF5000] sm:inline-flex"
                  title="Borrar toda la cartera"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setEditingTx(null)
                  setPresetBuy(null)
                  setTxModalOpen(true)
                }}
                style={{ backgroundColor: accentColor }}
                className="ml-0.5 hidden h-9 items-center gap-1 rounded-full px-4 text-[13px] font-bold text-black transition hover:opacity-90 active:scale-[0.98] md:inline-flex"
              >
                <Plus className="h-4 w-4 stroke-[2.5]" />
                <span>Operar</span>
              </button>

              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#26292e] px-2.5 text-xs font-semibold text-[#9ba3ab] transition hover:border-[#4b525a] hover:text-white"
                title={`Cerrar sesión (${currentUser?.username ?? ''}) o cambiar de cartera`}
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">Salir</span>
              </button>
            </div>
          </div>
        </div>

        {/* Dedicated Full-Width Mobile Search Bar (< md) */}
        <div ref={mobileSearchRef} className="border-t border-[#16191d] px-4 py-2 md:hidden">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6c737a]" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                setSearchOpen(true)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchOpen(false)
                  return
                }
                if (e.key === 'Enter') {
                  const q = searchQuery.trim()
                  if (!q) return
                  if (matchingOwnedPositions.length > 0) {
                    handleSelectSymbol(matchingOwnedPositions[0].symbol, matchingOwnedPositions[0].name)
                  } else if (marketResults.length > 0) {
                    handleSelectSymbol(marketResults[0].symbol, marketResults[0].name)
                  } else {
                    handleSelectSymbol(q.toUpperCase())
                  }
                }
              }}
              placeholder="Buscar acción (ej. KKR, AAPL, NVDA)..."
              className="h-9 w-full rounded-md border border-[#26292e] bg-[#121417] pl-9 pr-8 text-[15px] text-white placeholder-[#6c737a] focus:border-[#4b525a] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('')
                  setMarketResults([])
                  setSearchOpen(false)
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-[#8c939a]"
                aria-label="Limpiar búsqueda"
              >
                <X className="h-4 w-4" />
              </button>
            )}

            {searchOpen && searchQuery.trim().length > 0 && (
              <div className="absolute left-0 right-0 top-10 z-50 max-h-[60vh] overflow-y-auto rounded-md border border-[#3a3f47] bg-[#121417] shadow-2xl">
                {matchingOwnedPositions.length > 0 && (
                  <div>
                    <div className="border-b border-[#1e2125] px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#8c939a]">
                      En tu cartera
                    </div>
                    {matchingOwnedPositions.map((pos) => (
                      <button
                        key={pos.symbol}
                        type="button"
                        onClick={() => handleSelectSymbol(pos.symbol, pos.name)}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left active:bg-[#1a1d21]"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white">{pos.symbol}</div>
                          <div className="truncate text-[11px] text-[#9ba3ab]">{pos.name}</div>
                        </div>
                        <span
                          className="shrink-0 text-xs font-semibold tabular-nums"
                          style={{ color: pos.day_change_pct >= 0 ? '#00C805' : '#FF5000' }}
                        >
                          {formatPct(pos.day_change_pct)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between border-b border-[#1e2125] px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#8c939a]">
                    <span>Mercado global</span>
                    {searchingMarket && <span className="text-[#00C805]">Buscando...</span>}
                  </div>
                  {!searchingMarket && marketResults.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => handleSelectSymbol(searchQuery.trim().toUpperCase())}
                      className="flex w-full items-center justify-between px-3 py-3 text-left text-xs"
                    >
                      <span className="text-[#d4d8dd]">
                        Abrir <strong className="text-white">{searchQuery.trim().toUpperCase()}</strong>
                      </span>
                      <span className="font-semibold text-[#00C805]">Ver →</span>
                    </button>
                  ) : (
                    marketResults.map((item) => (
                      <div
                        key={`mob-${item.symbol}-${item.exchange}`}
                        className="flex items-center justify-between gap-2 border-b border-[#1a1d21] px-3 py-2.5 last:border-b-0"
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectSymbol(item.symbol, item.name)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="text-xs font-bold text-white">{item.symbol}</div>
                          <div className="truncate text-[11px] text-[#9ba3ab]">{item.name}</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickCompareFromSearch(item.symbol, item.symbol)}
                          className="shrink-0 rounded-full border border-[#26292e] bg-black px-2.5 py-1 text-[10px] font-semibold text-[#d4d8dd]"
                        >
                          Comparar
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1260px] px-4 pb-24 pt-5 sm:px-6 md:pb-10">
        {errorMsg && (
          <div className="mb-6 flex items-center gap-2 rounded-md border border-[#FF5000]/40 bg-[#FF5000]/10 px-4 py-3 text-sm text-[#FF5000]">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {(portfolio?.unavailable_quotes ?? 0) > 0 && (
          <div className="mb-6 flex items-center gap-2 rounded-md border border-[#26292e] bg-[#121417] px-4 py-2.5 text-xs text-[#9ba3ab]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#FFD600]" />
            <span>
              Algunas cotizaciones no estuvieron disponibles temporalmente; se usa el costo promedio como referencia.
            </span>
          </div>
        )}

        {isEmpty ? (
          <div className="mx-auto max-w-2xl rounded-lg border border-[#26292e] bg-[#121417] p-8 text-center sm:p-12">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#00C805]/15">
              <RobinhoodFeatherIcon color="#00C805" />
            </div>
            <h1 className="mt-4 text-2xl font-bold text-white">
              Empieza tu portafolio
            </h1>
            <p className="mx-auto mt-2 max-w-md text-sm text-[#9ba3ab]">
              Registra tu primera compra o depósito, importa un archivo CSV/Excel, o carga un portafolio de ejemplo con acciones reales.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setEditingTx(null)
                  setPresetBuy(null)
                  setTxModalOpen(true)
                }}
                className="inline-flex items-center gap-2 rounded-full bg-[#00C805] px-6 py-2.5 text-sm font-bold text-black transition hover:opacity-90"
              >
                <Plus className="h-4 w-4 stroke-[2.5]" />
                Registrar operación
              </button>
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="inline-flex items-center gap-2 rounded-full border border-[#26292e] bg-black px-5 py-2.5 text-sm font-semibold text-white transition hover:border-[#4b525a]"
              >
                <FileSpreadsheet className="h-4 w-4 text-[#00C805]" />
                Importar CSV / Excel
              </button>
              <button
                type="button"
                onClick={handleSeedDemo}
                disabled={refreshing}
                className="inline-flex items-center gap-2 rounded-full border border-[#26292e] bg-black px-5 py-2.5 text-sm font-semibold text-[#9ba3ab] transition hover:border-[#4b525a] hover:text-white"
              >
                <Database className="h-4 w-4" />
                Cargar ejemplo
              </button>
            </div>
          </div>
        ) : (
          <>
            {tab === 'overview' && (
              <div className="min-w-0 space-y-8">
                {/* Live Minimalist Market Pulse Bar (SPY, QQQ, DOW, VIX, BTC vs Portfolio) */}
                <div>
                  <MarketPulseBar
                    pulse={marketPulse}
                    summary={summary}
                    onSelectSymbol={handleSelectSymbol}
                  />

                  {/* Full-Width Hero Robinhood Chart vs S&P 500 */}
                  <PerformanceChart
                    summary={summary}
                    performance={performance}
                    loading={loadingPerf}
                    timeframe={timeframe}
                    onTimeframeChange={setTimeframe}
                    selectedBenchmarks={selectedBenchmarks}
                    onToggleBenchmark={handleToggleBenchmark}
                    availableBenchmarks={benchmarks}
                    onAddCustomBenchmark={handleAddCustomBenchmark}
                    onDeleteBenchmark={handleDeleteBenchmark}
                    includePrePost={includePrePost}
                    onTogglePrePost={() => setIncludePrePost((v) => !v)}
                    currency={currency}
                    accentColor={accentColor}
                  />
                </div>

                {/* Classic Robinhood Expandable Buying Power & Account Summary Row */}
                <section className="border-b border-[#26292e] pb-5">
                  <button
                    type="button"
                    onClick={() => setBuyingPowerExpanded((v) => !v)}
                    className="flex w-full items-center justify-between py-1 text-left transition hover:opacity-85"
                  >
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                      <span className="text-[15px] font-bold text-white">Resumen y Poder de compra</span>
                      {summary && (
                        <span className="hidden text-xs text-[#8c939a] tabular-nums sm:inline">
                          Plusvalía abierta:{' '}
                          <strong
                            className="font-semibold"
                            style={{ color: summary.unrealized_pnl >= 0 ? '#00C805' : '#FF5000' }}
                          >
                            {maskMoney(formatSignedCurrency(summary.unrealized_pnl, currency))} (
                            {formatPct(summary.unrealized_pct)})
                          </strong>
                          {' · '}
                          Retorno total:{' '}
                          <strong
                            className="font-semibold"
                            style={{ color: summary.total_return >= 0 ? '#00C805' : '#FF5000' }}
                          >
                            {maskMoney(formatSignedCurrency(summary.total_return, currency))}
                          </strong>
                          {summary.total_dividends > 0 && (
                            <>
                              {' · '}
                              Dividendos:{' '}
                              <strong className="font-semibold text-[#00C805]">
                                {privacyMode ? '••••••' : `+${formatCurrency(summary.total_dividends, currency)}`}
                              </strong>
                            </>
                          )}
                          {summary.net_deposited_mxn && summary.net_deposited_mxn > 0 && (
                            <>
                              {' · '}
                              Fondeo MXN:{' '}
                              <strong
                                className="font-semibold"
                                style={{
                                  color:
                                    (summary.mxn_funding_pnl ?? 0) >= 0 ? '#00C805' : '#FF5000',
                                }}
                              >
                                {maskMoney(formatSignedCurrency(summary.mxn_funding_pnl ?? 0, 'MXN'))} (
                                {formatPct(summary.mxn_funding_pnl_pct ?? 0)})
                              </strong>
                            </>
                          )}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-[15px] font-bold text-white tabular-nums">
                        {summary ? maskMoney(formatCurrency(summary.cash_balance, currency)) : '—'}
                      </span>
                      {buyingPowerExpanded ? (
                        <ChevronUp className="h-4 w-4 text-[#8c939a]" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-[#8c939a]" />
                      )}
                    </div>
                  </button>

                  {buyingPowerExpanded && summary && (
                    <div className="mt-4 grid grid-cols-2 gap-x-8 gap-y-3 border-t border-[#1e2125] pt-4 text-[13px] sm:grid-cols-3 lg:grid-cols-6">
                      <div>
                        <div className="text-[#8c939a]">Valor en activos</div>
                        <div className="mt-0.5 font-semibold text-white tabular-nums">
                          {maskMoney(formatCurrency(summary.holdings_value, currency))}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#8c939a]">Costo invertido</div>
                        <div className="mt-0.5 font-semibold text-white tabular-nums">
                          {maskMoney(formatCurrency(summary.cost_basis, currency))}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#8c939a]">Plusvalía abierta</div>
                        <div
                          className="mt-0.5 font-semibold tabular-nums"
                          style={{ color: summary.unrealized_pnl >= 0 ? '#00C805' : '#FF5000' }}
                        >
                          {maskMoney(formatSignedCurrency(summary.unrealized_pnl, currency))}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#8c939a]">Ganancia realizada</div>
                        <div
                          className="mt-0.5 font-semibold tabular-nums"
                          style={{ color: summary.realized_pnl >= 0 ? '#00C805' : '#FF5000' }}
                        >
                          {maskMoney(formatSignedCurrency(summary.realized_pnl, currency))}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#8c939a]">
                          Dividendos{summary.auto_dividends_count ? ' (brutos)' : ''}
                        </div>
                        <div className="mt-0.5 font-semibold text-[#00C805] tabular-nums">
                          {maskMoney(formatCurrency(summary.total_dividends, currency))}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#8c939a]">Retorno acumulado</div>
                        <div
                          className="mt-0.5 font-semibold tabular-nums"
                          style={{ color: summary.total_return >= 0 ? '#00C805' : '#FF5000' }}
                        >
                          {maskMoney(formatSignedCurrency(summary.total_return, currency))}
                        </div>
                      </div>
                      {summary.net_deposited_mxn !== undefined && summary.net_deposited_mxn > 0 && (
                        <>
                          <div>
                            <div className="text-[#8c939a]">Transferido (MXN)</div>
                            <div className="mt-0.5 font-semibold text-white tabular-nums">
                              {maskMoney(formatCurrency(summary.net_deposited_mxn, 'MXN'))}
                            </div>
                          </div>
                          <div>
                            <div className="text-[#8c939a]">Vale hoy (MXN)</div>
                            <div className="mt-0.5 font-semibold text-white tabular-nums">
                              {maskMoney(formatCurrency(summary.total_value_mxn ?? 0, 'MXN'))}
                            </div>
                          </div>
                          <div>
                            <div className="text-[#8c939a]">Ganancia real (MXN)</div>
                            <div
                              className="mt-0.5 font-semibold tabular-nums"
                              style={{
                                color: (summary.mxn_funding_pnl ?? 0) >= 0 ? '#00C805' : '#FF5000',
                              }}
                            >
                              {maskMoney(formatSignedCurrency(summary.mxn_funding_pnl ?? 0, 'MXN'))} (
                              {formatPct(summary.mxn_funding_pnl_pct ?? 0)})
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </section>

                {/* Full-Width Mapa de Calor with Company Logos */}
                <AllocationChart
                  positions={positions}
                  cashBalance={summary?.cash_balance ?? 0}
                  currency={currency}
                  onSelectSymbol={handleSelectSymbol}
                />

                {/* Interactive World Map of Portfolio Company Origins */}
                <WorldExposureMap
                  positions={positions}
                  currency={currency}
                  onSelectSymbol={handleSelectSymbol}
                />

                {/* Interactive Sector, Industry & Thematic Exposure */}
                <SectorExposureCard
                  positions={positions}
                  currency={currency}
                  onSelectSymbol={handleSelectSymbol}
                />
              </div>
            )}

            {tab === 'positions' && (
              <PositionsTable
                positions={positions}
                closedPositions={portfolio?.closed_positions ?? []}
                currency={currency}
                portfolioId={activePortfolioId}
                onSelectSymbol={handleSelectSymbol}
              />
            )}

            {tab === 'analytics' && (
              <AnalyticsPanel
                analytics={analytics}
                loading={loadingAnalytics}
                currency={currency}
                positions={positions}
                onSelectSymbol={handleSelectSymbol}
              />
            )}

            {tab === 'transactions' && (
              <TransactionsPanel
                transactions={transactions}
                exportExcelUrl={api.getExportExcelUrl(activePortfolioId)}
                onOpenNew={() => {
                  setEditingTx(null)
                  setTxModalOpen(true)
                }}
                onOpenImport={() => setImportModalOpen(true)}
                onEdit={(tx) => {
                  setEditingTx(tx)
                  setTxModalOpen(true)
                }}
                onDelete={handleDeleteTx}
                onRequestClearPortfolio={() => setClearModalOpen(true)}
              />
            )}
          </>
        )}
      </main>

      {txModalOpen && (
        <TransactionModal
          initial={editingTx}
          presetSymbol={presetBuy?.symbol}
          presetPrice={presetBuy?.price}
          liveUsdToMxn={summary?.usd_to_mxn}
          portfolioId={activePortfolioId}
          onClose={() => {
            setTxModalOpen(false)
            setEditingTx(null)
            setPresetBuy(null)
          }}
          onSaved={async () => {
            await Promise.all([loadCore(), loadPerformance()])
          }}
        />
      )}

      {importModalOpen && (
        <ImportModal
          hasExistingTransactions={transactions.length > 0}
          portfolioId={activePortfolioId}
          onClose={() => setImportModalOpen(false)}
          onImported={async () => {
            await Promise.all([loadCore(), loadPerformance()])
          }}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          hasTransactions={transactions.length > 0}
          portfolioId={activePortfolioId}
          onClose={() => setSettingsOpen(false)}
          onUpdated={async () => {
            await Promise.all([loadCore(), loadPerformance()])
          }}
          onRequestClearPortfolio={() => setClearModalOpen(true)}
        />
      )}

      {clearModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-lg border border-[#26292e] bg-[#121417] p-6">
            <h2 className="text-lg font-bold text-white">¿Borrar toda la cartera?</h2>
            <p className="mt-1 text-xs text-[#8c939a]">Esta acción no se puede deshacer.</p>
            <p className="mt-4 text-sm text-[#d4d8dd]">
              Se eliminarán las <strong>{transactions.length}</strong>{' '}
              {transactions.length === 1 ? 'operación registrada' : 'operaciones registradas'} y tu
              cartera quedará limpia para empezar de cero.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setClearModalOpen(false)}
                disabled={clearingPortfolio}
                className="rounded-full border border-[#26292e] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1a1d21]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleClearPortfolio}
                disabled={clearingPortfolio}
                className="rounded-full bg-[#FF5000] px-5 py-2 text-xs font-bold text-black transition hover:opacity-90 disabled:opacity-50"
              >
                {clearingPortfolio ? 'Borrando...' : 'Sí, borrar cartera'}
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedAsset && (
        <AssetDetailModal
          symbol={selectedAsset.symbol}
          initialName={selectedAsset.name}
          position={selectedPositionObj}
          portfolioId={activePortfolioId}
          currency={currency}
          benchmark={selectedBenchmarks[0] ?? '^GSPC'}
          onCompareSymbol={handleAddCustomBenchmark}
          onBuySymbol={(sym, price) => {
            setSelectedAsset(null)
            setEditingTx(null)
            setPresetBuy({ symbol: sym, price })
            setTxModalOpen(true)
          }}
          onSetAlert={(sym, price) => {
            setSelectedAsset(null)
            setAlertPreset({ symbol: sym, currentPrice: price })
            setAlertsModalOpen(true)
          }}
          onClose={() => setSelectedAsset(null)}
        />
      )}

      {alertsModalOpen && (
        <AlertsModal
          alerts={alerts}
          positions={positions}
          currency={currency}
          ntfyTopic={settings.ntfy_topic ?? ''}
          preset={alertPreset}
          onAlertsChanged={setAlerts}
          onNtfySaved={(topic) => setSettings((prev) => ({ ...prev, ntfy_topic: topic }))}
          onSelectSymbol={(sym) => handleSelectSymbol(sym)}
          onClose={() => {
            setAlertsModalOpen(false)
            setAlertPreset(null)
          }}
        />
      )}
      {/* Mobile Robinhood Bottom Tab Bar */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-[#1e2125] bg-black/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden">
        <div className="mx-auto grid h-16 max-w-md grid-cols-5 items-center">
          <button
            type="button"
            onClick={() => setTab('overview')}
            style={tab === 'overview' ? { color: accentColor } : undefined}
            className={`flex flex-col items-center justify-center gap-1 text-[10px] font-semibold ${
              tab === 'overview' ? '' : 'text-[#8c939a]'
            }`}
          >
            <TrendingUp className="h-5 w-5" />
            <span>Inversión</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('positions')}
            style={tab === 'positions' ? { color: accentColor } : undefined}
            className={`flex flex-col items-center justify-center gap-1 text-[10px] font-semibold ${
              tab === 'positions' ? '' : 'text-[#8c939a]'
            }`}
          >
            <BarChart2 className="h-5 w-5" />
            <span>Posiciones</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('analytics')}
            style={tab === 'analytics' ? { color: accentColor } : undefined}
            className={`flex flex-col items-center justify-center gap-1 text-[10px] font-semibold ${
              tab === 'analytics' ? '' : 'text-[#8c939a]'
            }`}
          >
            <Calendar className="h-5 w-5" />
            <span>Análisis</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('transactions')}
            style={tab === 'transactions' ? { color: accentColor } : undefined}
            className={`flex flex-col items-center justify-center gap-1 text-[10px] font-semibold ${
              tab === 'transactions' ? '' : 'text-[#8c939a]'
            }`}
          >
            <Clock className="h-5 w-5" />
            <span>Historial</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingTx(null)
              setPresetBuy(null)
              setTxModalOpen(true)
            }}
            className="flex flex-col items-center justify-center gap-1 text-[10px] font-bold"
            style={{ color: accentColor }}
          >
            <span
              className="flex h-7 w-7 items-center justify-center rounded-full text-black"
              style={{ backgroundColor: accentColor }}
            >
              <Plus className="h-4 w-4 stroke-[2.8]" />
            </span>
            <span>Operar</span>
          </button>
        </div>
      </nav>
    </div>
  )
}
