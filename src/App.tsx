import { useState, useEffect, useCallback, useRef } from 'react'
import {
  BarChart2, RefreshCw, Search, TrendingUp, TrendingDown,
  ChevronRight, Plus, X, Loader, Bot, ChevronUp,
  TrendingUp as BuyIcon, Minus, AlertTriangle, XCircle,
  CheckCircle, ShieldAlert, Download,
} from 'lucide-react'
import './styles.css'

// ─── Types ───────────────────────────────────────────────
interface PortfolioItem {
  id: string
  symbol: string
  name: string
  qty: number
  avgCost: number
  market: 'US' | 'KR'
}

interface Quote {
  symbol:     string
  name?:      string
  price:      number
  change:     number
  changePct:  number
  high?:      number
  low?:       number
  open?:      number
  prevClose?: number
  currency:   string
  market:     string
  source:     string
  updatedAt:  string
}

interface SearchResult {
  symbol:   string
  name:     string
  nameEn:   string
  exchange: string
  market:   string
}

type Recommendation = '추가매수' | '유지' | '일부매도' | '전량매도'

interface AnalysisResult {
  recommendation: Recommendation
  summary:        string
  reasons:        string[]
  risks:          string[]
}

interface RecommendItem {
  symbol:  string
  name:    string
  sector:  string
  summary: string
  outlook: '긍정적' | '중립' | '주의'
  score:   number
  tags:    string[]
  reasons: string[]
  risks:   string[]
}

interface RecommendData {
  us:          RecommendItem[]
  kr:          RecommendItem[]
  generatedAt: string
}

// ─── 상수 ─────────────────────────────────────────────────
const INITIAL_ITEMS: PortfolioItem[] = [
  { id: '1', symbol: 'AAPL',   name: 'Apple Inc.',   qty: 5,  avgCost: 185.00, market: 'US' },
  { id: '2', symbol: 'NVDA',   name: 'NVIDIA Corp.', qty: 10, avgCost: 95.00,  market: 'US' },
  { id: '3', symbol: '005930', name: '삼성전자',       qty: 20, avgCost: 62000,  market: 'KR' },
]

const USD_TO_KRW      = 1350
const AUTO_REFRESH_MS = 60_000

// 추천 등급별 색상 클래스
const REC_META: Record<Recommendation, { cls: string; label: string; icon: React.ReactNode }> = {
  '추가매수': { cls: 'rec-buy',    label: '추가매수', icon: <BuyIcon size={13} /> },
  '유지':     { cls: 'rec-hold',   label: '유지',     icon: <Minus size={13} /> },
  '일부매도': { cls: 'rec-reduce', label: '일부매도', icon: <AlertTriangle size={13} /> },
  '전량매도': { cls: 'rec-sell',   label: '전량매도', icon: <XCircle size={13} /> },
}

// ─── 포맷 헬퍼 ───────────────────────────────────────────
function formatPrice(price: number, currency: string) {
  return currency === 'KRW'
    ? price.toLocaleString('ko-KR') + '원'
    : '$' + price.toFixed(2)
}
function formatKRW(v: number) {
  const a = Math.abs(v)
  if (a >= 100_000_000) return (v / 100_000_000).toFixed(1) + '억원'
  if (a >= 1_000_000)   return (v / 1_000_000).toFixed(1) + '백만원'
  return v.toLocaleString('ko-KR') + '원'
}
function formatUSD(v: number) {
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
}
function toKRWValue(price: number, currency: string) {
  return currency === 'KRW' ? price : price * USD_TO_KRW
}
function calcPnl(item: PortfolioItem, quote: Quote) {
  const curKRW  = toKRWValue(quote.price, quote.currency) * item.qty
  const costKRW = (item.market === 'KR' ? item.avgCost : item.avgCost * USD_TO_KRW) * item.qty
  const pnlAmt  = curKRW - costKRW
  const pnlRate = costKRW ? (pnlAmt / costKRW) * 100 : 0
  return { curKRW, costKRW, pnlAmt, pnlRate }
}

// ─── API 함수 ────────────────────────────────────────────
async function apiFetchQuotes(symbols: string[]): Promise<Record<string, Quote>> {
  if (!symbols.length) return {}
  const res  = await fetch(`/api/quotes?symbols=${symbols.join(',')}`)
  const data = await res.json()
  const map: Record<string, Quote> = {}
  ;(data.quotes ?? []).forEach((q: Quote) => { map[q.symbol] = q })
  return map
}
async function apiSearch(q: string): Promise<SearchResult[]> {
  const res  = await fetch(`/api/search?q=${encodeURIComponent(q)}`)
  const data = await res.json()
  return data.results ?? []
}
async function apiQuote(symbol: string): Promise<Quote> {
  const res = await fetch(`/api/quote?symbol=${symbol}`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}
async function apiGetRecommendations(): Promise<RecommendData> {
  const res = await fetch('/api/analyze?mode=recommendations')
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
    throw new Error(err.error ?? `HTTP ${res.status}`)
  }
  return res.json()
}

async function apiAnalyze(item: PortfolioItem, quote: Quote): Promise<AnalysisResult> {
  const res = await fetch('/api/analyze', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      symbol:    item.symbol,
      name:      item.name,
      price:     quote.price,
      avgCost:   item.avgCost,
      qty:       item.qty,
      currency:  quote.currency,
      changePct: quote.changePct,
    }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
    throw new Error(err.error ?? `HTTP ${res.status}`)
  }
  return res.json()
}

// ─── 미니 바 차트 ─────────────────────────────────────────
function MiniBarChart({ quote, isProfit }: { quote: Quote; isProfit: boolean }) {
  const color = isProfit ? 'var(--positive)' : 'var(--negative)'
  const open  = quote.open      ?? quote.price
  const high  = quote.high      ?? quote.price * 1.02
  const low   = quote.low       ?? quote.price * 0.98
  const close = quote.price
  const prev  = quote.prevClose ?? open
  const range = Math.max(high - low, close * 0.001)
  const norm  = (v: number) => Math.max(2, Math.min(100, ((v - low) / range) * 100))
  const pts   = [prev, open, open+(high-open)*0.4, high, high-(high-low)*0.3, low+(close-low)*0.3, close+(high-close)*0.15, close]
  const W = 64, H = 26, bw = 6, gap = 2
  return (
    <svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"
         style={{ display: 'block', marginTop: 6 }}>
      {pts.map((p, i) => {
        const h = (norm(p) / 100) * (H - 3) + 2
        return <rect key={i} x={i*(bw+gap)+1} y={H-h} width={bw} height={h}
                 rx={1.5} fill={color} opacity={0.35+(i/(pts.length-1))*0.65} />
      })}
    </svg>
  )
}

// ─── AI 분석 결과 패널 ────────────────────────────────────
function AnalysisPanel({ result }: { result: AnalysisResult }) {
  const meta = REC_META[result.recommendation] ?? REC_META['유지']
  return (
    <div className="analysis-panel">
      {/* 추천 배지 + 한 줄 요약 */}
      <div className="analysis-header">
        <span className={`rec-badge ${meta.cls}`}>
          {meta.icon}{meta.label}
        </span>
        <p className="analysis-summary">{result.summary}</p>
      </div>

      {/* 추천 이유 */}
      <div className="analysis-section">
        <div className="analysis-section-title">
          <CheckCircle size={12} />추천 이유
        </div>
        <ul className="analysis-list">
          {result.reasons.map((r, i) => (
            <li key={i} className="analysis-item reason">{r}</li>
          ))}
        </ul>
      </div>

      {/* 리스크 */}
      <div className="analysis-section">
        <div className="analysis-section-title risk">
          <ShieldAlert size={12} />투자 리스크
        </div>
        <ul className="analysis-list">
          {result.risks.map((r, i) => (
            <li key={i} className="analysis-item risk">{r}</li>
          ))}
        </ul>
      </div>

      {/* 면책 문구 */}
      <p className="analysis-disclaimer">
        ※ 본 분석은 AI가 생성한 참고 정보이며 투자 권유가 아닙니다.
        투자 결정은 본인 판단과 책임 하에 이루어져야 합니다.
      </p>
    </div>
  )
}

// ─── 원형 점수 그래프 ─────────────────────────────────────
function CircleScore({ score }: { score: number }) {
  const r      = 22
  const cx     = 30, cy = 30
  const circum = 2 * Math.PI * r
  const dash   = (score / 100) * circum
  const color  = score >= 70 ? '#22c97a' : score >= 50 ? '#60a5fa' : '#fbbf24'
  return (
    <svg width="60" height="60" viewBox="0 0 60 60" style={{ flexShrink: 0 }}>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--border)" strokeWidth="4" />
      <circle
        cx={cx} cy={cy} r={r} fill="none" stroke={color} strokeWidth="4"
        strokeDasharray={`${dash} ${circum - dash}`} strokeLinecap="round"
        transform={`rotate(-90 ${cx} ${cy})`}
      />
      <text x={cx} y={cy + 5} textAnchor="middle" fill={color} fontSize="14" fontWeight="700">
        {score}
      </text>
    </svg>
  )
}

// ─── 추천 종목 카드 ───────────────────────────────────────
function RecommendCard({ item, rank, market }: { item: RecommendItem; rank: number; market: 'US' | 'KR' }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="rec-card" onClick={() => setExpanded(e => !e)}>
      <div className="rec-card-top">
        <div className="rec-rank">{rank}</div>
        <div className="rec-card-info">
          <div className="rec-card-header">
            <span className={`rec-market-badge ${market === 'US' ? 'us' : 'kr'}`}>{market}</span>
            <span className="rec-card-name">{item.name}</span>
            <span className="rec-card-symbol">{item.symbol}</span>
          </div>
          <div className="rec-tags">
            {item.tags.map((tag, i) => <span key={i} className="rec-tag">{tag}</span>)}
          </div>
          <p className="rec-summary">{item.summary}</p>
        </div>
        <CircleScore score={item.score} />
      </div>
      {expanded && (
        <div className="rec-detail">
          <div className="analysis-section">
            <div className="analysis-section-title">
              <CheckCircle size={12} />추천 이유
            </div>
            <ul className="analysis-list">
              {item.reasons.map((r, i) => <li key={i} className="analysis-item reason">{r}</li>)}
            </ul>
          </div>
          <div className="analysis-section">
            <div className="analysis-section-title risk">
              <ShieldAlert size={12} />투자 리스크
            </div>
            <ul className="analysis-list">
              {item.risks.map((r, i) => <li key={i} className="analysis-item risk">{r}</li>)}
            </ul>
          </div>
        </div>
      )}
      <div className="rec-card-footer">
        <span className="rec-expand-hint">{expanded ? '닫기 ▲' : '이유 보기 ▼'}</span>
      </div>
    </div>
  )
}

// ─── 종목 추천 탭 ─────────────────────────────────────────
function RecommendTab() {
  const [data, setData]       = useState<RecommendData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState('')
  const hasLoaded             = useRef(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await apiGetRecommendations()
      setData(result)
      hasLoaded.current = true
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : '추천 종목을 불러오지 못했습니다.'
      setError(msg)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { if (!hasLoaded.current) load() }, [load])

  return (
    <div className="rec-tab">
      <div className="refresh-bar">
        <span className="refresh-time">
          {data
            ? `${new Date(data.generatedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} 생성`
            : 'AI 종목 추천'}
        </span>
        <button className="refresh-btn" onClick={load} disabled={loading}>
          <RefreshCw size={13} className={loading ? 'spinning' : ''} />
          새로고침
        </button>
      </div>

      {loading && (
        <div className="rec-loading">
          <Loader size={28} className="spinning" />
          <p className="rec-loading-title">AI가 종목을 분석 중...</p>
          <p className="rec-loading-sub">약 10~20초 걸려요</p>
        </div>
      )}

      {error && !loading && (
        <div className="rec-error">
          <p>{error}</p>
          <button className="btn-primary" style={{ marginTop: 12, width: '100%' }} onClick={load}>
            다시 시도
          </button>
        </div>
      )}

      {data && !loading && (
        <>
          <div className="section-title">
            🇺🇸 미국 추천 종목<span className="count">{data.us.length}종목</span>
          </div>
          {data.us.map((item, i) => (
            <RecommendCard key={item.symbol} item={item} rank={i + 1} market="US" />
          ))}

          <div className="section-title" style={{ marginTop: 20 }}>
            🇰🇷 국내 추천 종목<span className="count">{data.kr.length}종목</span>
          </div>
          {data.kr.map((item, i) => (
            <RecommendCard key={item.symbol} item={item} rank={i + 1} market="KR" />
          ))}

          <p className="analysis-disclaimer" style={{ marginTop: 14 }}>
            ※ 본 추천은 AI가 생성한 참고 정보이며 투자 권유가 아닙니다.
            투자 결정은 본인 판단과 책임 하에 이루어져야 합니다.
          </p>
        </>
      )}
    </div>
  )
}

// ─── 주식 카드 ───────────────────────────────────────────
function StockCard({
  item, quote, onDelete,
  analysis, analyzing, expanded, onAnalyzeClick,
}: {
  item:            PortfolioItem
  quote?:          Quote
  onDelete:        (id: string) => void
  analysis?:       AnalysisResult
  analyzing:       boolean
  expanded:        boolean
  onAnalyzeClick:  () => void
}) {
  if (!quote) {
    return (
      <div className="stock-card">
        <div className="card-top-bar" style={{ background: 'var(--border)' }} />
        <div className="card-header">
          <div>
            <div className="stock-ticker">{item.symbol}</div>
            <div className="stock-name">{item.name}</div>
          </div>
          <button className="card-delete-btn" onClick={e => { e.stopPropagation(); onDelete(item.id) }}>
            <X size={12} />
          </button>
        </div>
        <div className="card-loading"><Loader size={14} className="spinning" /><span>조회 중</span></div>
        <div className="skeleton-price" /><div className="skeleton-row" />
      </div>
    )
  }

  const { pnlAmt, pnlRate } = calcPnl(item, quote)
  const holdPos  = pnlRate >= 0
  const dayPos   = quote.changePct >= 0
  const topColor = holdPos ? 'var(--positive)' : 'var(--negative)'

  return (
    <div className={`stock-card ${holdPos ? 'card-profit' : 'card-loss'} ${expanded ? 'card-expanded' : ''}`}>
      <div className="card-top-bar" style={{ background: topColor }} />

      {/* 헤더 */}
      <div className="card-header">
        <div>
          <div className="stock-ticker">{item.symbol}</div>
          <div className="stock-name">{item.name}</div>
        </div>
        <button className="card-delete-btn" onClick={e => { e.stopPropagation(); onDelete(item.id) }}>
          <X size={12} />
        </button>
      </div>

      {/* 현재가 */}
      <div className="stock-price">{formatPrice(quote.price, quote.currency)}</div>

      {/* 당일 등락 */}
      <div className="stock-row">
        <span className={`stock-change ${dayPos ? 'positive' : 'negative'}`}>
          {dayPos ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
          {dayPos ? '+' : ''}{quote.changePct.toFixed(2)}%
        </span>
        <span className="stock-qty">{item.qty}주</span>
      </div>

      {/* 미니 차트 */}
      <MiniBarChart quote={quote} isProfit={holdPos} />

      {/* 보유 손익 */}
      <div className={`stock-pnl ${holdPos ? 'positive' : 'negative'}`}>
        {holdPos ? '+' : ''}{pnlRate.toFixed(1)}%
        &nbsp;<span className="stock-pnl-amt">
          ({holdPos ? '+' : ''}{formatKRW(Math.round(pnlAmt))})
        </span>
      </div>

      <div className="stock-updated">
        {quote.source} · {new Date(quote.updatedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}
      </div>

      {/* AI 분석 버튼 */}
      <button
        className={`ai-btn ${expanded ? 'ai-btn-active' : ''} ${analyzing ? 'ai-btn-loading' : ''}`}
        onClick={onAnalyzeClick}
        disabled={analyzing}
      >
        {analyzing
          ? <><Loader size={12} className="spinning" /> 분석 중...</>
          : expanded
            ? <><ChevronUp size={12} /> 닫기</>
            : <><Bot size={12} /> AI 분석</>
        }
      </button>

      {/* 분석 결과 패널 */}
      {expanded && !analyzing && analysis && <AnalysisPanel result={analysis} />}

      {/* 분석 에러 */}
      {expanded && !analyzing && !analysis && (
        <div className="analysis-error">분석 결과를 불러오지 못했습니다.</div>
      )}
    </div>
  )
}

// ─── 포트폴리오 탭 ────────────────────────────────────────
function PortfolioTab({
  items, quotes, loading, lastUpdated, onRefresh, onDelete,
}: {
  items:       PortfolioItem[]
  quotes:      Record<string, Quote>
  loading:     boolean
  lastUpdated: Date | null
  onRefresh:   () => void
  onDelete:    (id: string) => void
}) {
  // AI 분석 상태
  const [analysisCache, setAnalysisCache] = useState<Record<string, AnalysisResult>>({})
  const [expandedId, setExpandedId]       = useState<string | null>(null)
  const [analyzingId, setAnalyzingId]     = useState<string | null>(null)

  async function handleAnalyzeClick(item: PortfolioItem) {
    // 이미 열려 있으면 닫기
    if (expandedId === item.id) { setExpandedId(null); return }

    // 캐시 있으면 바로 열기
    if (analysisCache[item.symbol]) { setExpandedId(item.id); return }

    const quote = quotes[item.symbol]
    if (!quote) return

    setExpandedId(item.id)
    setAnalyzingId(item.id)
    try {
      const result = await apiAnalyze(item, quote)
      setAnalysisCache(prev => ({ ...prev, [item.symbol]: result }))
    } catch (e) {
      console.error('[AI 분석] 실패:', e)
      // 에러 시에도 패널은 열어두되 analysis=undefined 상태
    } finally {
      setAnalyzingId(null)
    }
  }

  const valid      = items.filter(i => quotes[i.symbol])
  const totalKRW   = valid.reduce((s, i) => s + calcPnl(i, quotes[i.symbol]).curKRW, 0)
  const totalCost  = valid.reduce((s, i) => s + calcPnl(i, quotes[i.symbol]).costKRW, 0)
  const totalPnL   = totalKRW - totalCost
  const totalRate  = totalCost ? (totalPnL / totalCost) * 100 : 0
  const totalUSD   = totalKRW / USD_TO_KRW

  return (
    <>
      {/* 새로고침 바 */}
      <div className="refresh-bar">
        <span className="refresh-time">
          {loading ? '업데이트 중...'
            : lastUpdated
              ? `${lastUpdated.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })} 기준`
              : '불러오는 중...'}
        </span>
        <button className="refresh-btn" onClick={onRefresh} disabled={loading}>
          <RefreshCw size={13} className={loading ? 'spinning' : ''} />
          새로고침
        </button>
      </div>

      {loading && <div className="loading-bar"><div className="loading-bar-fill" /></div>}

      {/* 요약 카드 */}
      <div className="summary-grid">
        <div className="summary-card-wide">
          <div className="s-label">총 평가금액</div>
          <div className="s-value">{totalKRW ? formatKRW(Math.round(totalKRW)) : '—'}</div>
          {totalKRW > 0 && <div className="s-value-usd">{formatUSD(totalUSD)}</div>}
          <div className="s-sub">
            투자원금 {totalCost ? formatKRW(Math.round(totalCost)) : '—'}
            {totalCost > 0 && ` · ${formatUSD(totalCost / USD_TO_KRW)}`}
          </div>
        </div>
        <div className="summary-card">
          <div className="s-label">총 손익</div>
          <div className={`s-value ${totalPnL >= 0 ? 'positive' : 'negative'}`}>
            {totalKRW ? (totalPnL >= 0 ? '+' : '') + formatKRW(Math.round(totalPnL)) : '—'}
          </div>
          {totalKRW > 0 && (
            <div className={`s-sub-colored ${totalPnL >= 0 ? 'positive' : 'negative'}`}>
              {totalPnL >= 0 ? '+' : ''}{formatUSD(totalPnL / USD_TO_KRW)}
            </div>
          )}
        </div>
        <div className="summary-card">
          <div className="s-label">수익률</div>
          <div className={`s-value ${totalRate >= 0 ? 'positive' : 'negative'}`}>
            {totalKRW ? (totalRate >= 0 ? '+' : '') + totalRate.toFixed(2) + '%' : '—'}
          </div>
        </div>
      </div>

      {/* 종목 목록 */}
      <div className="section-title">
        보유 종목<span className="count">{items.length}종목</span>
      </div>
      <div className="stock-grid">
        {items.map(item => (
          <StockCard
            key={item.id}
            item={item}
            quote={quotes[item.symbol]}
            onDelete={onDelete}
            analysis={analysisCache[item.symbol]}
            analyzing={analyzingId === item.id}
            expanded={expandedId === item.id}
            onAnalyzeClick={() => handleAnalyzeClick(item)}
          />
        ))}
      </div>
    </>
  )
}

// ─── 종목 추가 탭 ─────────────────────────────────────────
function AddStockTab({ onAdd }: { onAdd: (item: Omit<PortfolioItem, 'id'>) => void }) {
  const [market, setMarket]         = useState<'US' | 'KR'>('US')
  const [query, setQuery]           = useState('')
  const [results, setResults]       = useState<SearchResult[]>([])
  const [searching, setSearching]   = useState(false)
  const [selected, setSelected]     = useState<SearchResult | null>(null)
  const [preview, setPreview]       = useState<Quote | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [qty, setQty]               = useState('')
  const [avgCost, setAvgCost]       = useState('')
  const [error, setError]           = useState('')
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!query.trim() || selected) return
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(async () => {
      setSearching(true)
      try { setResults((await apiSearch(query.trim())).filter(r => r.market === market)) }
      catch { setResults([]) }
      finally { setSearching(false) }
    }, 400)
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [query, market, selected])

  useEffect(() => {
    setQuery(''); setResults([]); setSelected(null); setPreview(null); setError('')
  }, [market])

  async function handleSelect(result: SearchResult) {
    setSelected(result); setQuery(result.name); setResults([])
    setPreview(null); setPreviewing(true); setError('')
    try {
      const q = await apiQuote(result.symbol)
      setPreview(q)
      if (!avgCost) setAvgCost(q.price.toString())
    } catch { setError('주가 조회에 실패했습니다.') }
    finally { setPreviewing(false) }
  }

  function handleClear() {
    setSelected(null); setPreview(null); setQuery(''); setResults([])
    setError(''); setQty(''); setAvgCost('')
  }

  function handleAdd() {
    if (!selected) return setError('종목을 선택해주세요.')
    const q = Number(qty), avg = Number(avgCost)
    if (!q || q <= 0)     return setError('수량을 올바르게 입력해주세요.')
    if (!avg || avg <= 0) return setError('평균매수가를 올바르게 입력해주세요.')
    onAdd({ symbol: selected.symbol, name: selected.name, qty: q, avgCost: avg, market })
    handleClear()
  }

  return (
    <div className="add-form">
      <div className="market-toggle">
        <button className={market === 'US' ? 'active' : ''} onClick={() => setMarket('US')}>🇺🇸 미국</button>
        <button className={market === 'KR' ? 'active' : ''} onClick={() => setMarket('KR')}>🇰🇷 국내</button>
      </div>
      <div className="form-group">
        <label>종목 검색</label>
        <div className="search-box">
          <Search size={15} className="search-icon" />
          <input value={query}
            onChange={e => { setQuery(e.target.value); if (selected) { setSelected(null); setPreview(null) } }}
            placeholder={market === 'US' ? 'AAPL, Apple Inc...' : '005930, 삼성전자...'} />
          {(query || selected) && <button className="search-clear" onClick={handleClear}><X size={14} /></button>}
          {searching && <Loader size={14} className="spinning search-loader" />}
        </div>
        {results.length > 0 && !selected && (
          <ul className="search-results">
            {results.map(r => (
              <li key={r.symbol} className="search-result-item" onClick={() => handleSelect(r)}>
                <span className="sr-symbol">{r.symbol}</span>
                <span className="sr-name">{r.name}</span>
                <span className="sr-market">{r.exchange}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {previewing && (
        <div className="quote-preview loading">
          <Loader size={16} className="spinning" /><span>주가 조회 중...</span>
        </div>
      )}
      {preview && !previewing && (
        <div className="quote-preview">
          <div className="qp-header">
            <span className="qp-symbol">{preview.symbol}</span>
            <span className={`qp-change ${preview.changePct >= 0 ? 'positive' : 'negative'}`}>
              {preview.changePct >= 0 ? '+' : ''}{preview.changePct.toFixed(2)}%
            </span>
          </div>
          <div className="qp-price">{formatPrice(preview.price, preview.currency)}</div>
          <div className="qp-sub">
            고가 {formatPrice(preview.high ?? preview.price, preview.currency)} ·
            저가 {formatPrice(preview.low  ?? preview.price, preview.currency)}
          </div>
        </div>
      )}
      <div className="form-row">
        <div className="form-group">
          <label>수량 (주)</label>
          <input type="number" min="1" value={qty}
            onChange={e => setQty(e.target.value)} placeholder="예) 10" />
        </div>
        <div className="form-group">
          <label>평균매수가 ({market === 'KR' ? '원' : 'USD'})</label>
          <input type="number" min="0" step={market === 'KR' ? '100' : '0.01'}
            value={avgCost} onChange={e => setAvgCost(e.target.value)}
            placeholder={market === 'KR' ? '예) 62000' : '예) 185.00'} />
        </div>
      </div>
      {error && <p className="form-error">{error}</p>}
      <button className="btn-primary" onClick={handleAdd} disabled={!selected}>
        <Plus size={16} />종목 추가하기
      </button>
    </div>
  )
}

// ─── 설정 탭 ─────────────────────────────────────────────
function SettingsTab({ itemCount }: { itemCount: number }) {
  return (
    <div>
      <div className="settings-section-title">앱 정보</div>
      <div className="settings-list">
        {[
          { label: '앱 버전',      value: '1.0.0' },
          { label: '보유 종목 수', value: `${itemCount}종목` },
          { label: '데이터 출처',  value: 'Finnhub · 네이버 증권' },
          { label: 'AI 모델',      value: 'Groq / LLaMA-3.3-70B' },
        ].map(item => (
          <div key={item.label} className="settings-item">
            <span>{item.label}</span>
            <span className="s-right">{item.value}</span>
          </div>
        ))}
      </div>
      <div className="settings-section-title">환경설정</div>
      <div className="settings-list">
        {[
          { label: '통화 기준',     value: 'KRW · USD' },
          { label: '환율 기준',     value: '1 USD = 1,350원' },
          { label: '자동 새로고침', value: '1분마다' },
        ].map(item => (
          <div key={item.label} className="settings-item">
            <span>{item.label}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="s-right">{item.value}</span>
              <ChevronRight size={14} color="var(--text-muted)" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ─── 앱 루트 ─────────────────────────────────────────────
type Tab = 'portfolio' | 'add' | 'recommend' | 'settings'

export default function App() {
  const [activeTab, setActiveTab]     = useState<Tab>('portfolio')
  const [items, setItems]             = useState<PortfolioItem[]>(INITIAL_ITEMS)
  const [quotes, setQuotes]           = useState<Record<string, Quote>>({})
  const [loading, setLoading]         = useState(false)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)

  // PWA 설치 프롬프트
  const [installPrompt, setInstallPrompt] = useState<Event & { prompt: () => Promise<void> } | null>(null)
  const [installed, setInstalled]         = useState(false)

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault()
      setInstallPrompt(e as Event & { prompt: () => Promise<void> })
    }
    window.addEventListener('beforeinstallprompt', handler)
    window.addEventListener('appinstalled', () => { setInstalled(true); setInstallPrompt(null) })
    return () => { window.removeEventListener('beforeinstallprompt', handler) }
  }, [])

  async function handleInstall() {
    if (!installPrompt) return
    await installPrompt.prompt()
    setInstallPrompt(null)
  }

  const loadQuotes = useCallback(async () => {
    if (!items.length) return
    setLoading(true)
    try {
      const map = await apiFetchQuotes(items.map(i => i.symbol))
      setQuotes(prev => ({ ...prev, ...map }))
      setLastUpdated(new Date())
    } catch (e) { console.error('[App] 주가 로드 실패:', e) }
    finally { setLoading(false) }
  }, [items])

  useEffect(() => { loadQuotes() }, [loadQuotes])
  useEffect(() => {
    const id = setInterval(loadQuotes, AUTO_REFRESH_MS)
    return () => clearInterval(id)
  }, [loadQuotes])

  function addItem(item: Omit<PortfolioItem, 'id'>) {
    const newItem = { ...item, id: Date.now().toString() }
    setItems(prev => [...prev, newItem])
    apiFetchQuotes([item.symbol]).then(map =>
      setQuotes(prev => ({ ...prev, ...map }))
    )
    setActiveTab('portfolio')
  }

  function deleteItem(id: string) {
    setItems(prev => prev.filter(i => i.id !== id))
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: 'portfolio', label: '포트폴리오' },
    { id: 'add',       label: '종목 추가' },
    { id: 'recommend', label: '종목 추천' },
    { id: 'settings',  label: '설정' },
  ]

  return (
    <div className="app">
      <header className="header">
        <div className="header-logo"><BarChart2 size={18} /></div>
        <h1 className="header-title">MyStock <span>Lab</span></h1>
        {!installed && installPrompt && (
          <button className="install-btn" onClick={handleInstall} title="홈화면에 설치">
            <Download size={14} />
            <span>설치</span>
          </button>
        )}
      </header>
      <nav className="tabs">
        {tabs.map(t => (
          <button key={t.id}
            className={`tab-btn ${activeTab === t.id ? 'active' : ''}`}
            onClick={() => setActiveTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      <main className="content">
        {activeTab === 'portfolio' && (
          <PortfolioTab items={items} quotes={quotes} loading={loading}
            lastUpdated={lastUpdated} onRefresh={loadQuotes} onDelete={deleteItem} />
        )}
        {activeTab === 'add'       && <AddStockTab onAdd={addItem} />}
        {activeTab === 'recommend' && <RecommendTab />}
        {activeTab === 'settings'  && <SettingsTab itemCount={items.length} />}
      </main>
    </div>
  )
}
