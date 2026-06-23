/**
 * api/quote.js
 * 단일 종목 실시간 주가 조회
 *  - 미국: Finnhub /quote  (실패 시 Yahoo Finance)
 *  - 한국: 네이버 증권 API (실패 시 Yahoo Finance .KS)
 *
 * GET /api/quote?symbol=AAPL
 * GET /api/quote?symbol=005930
 */

const FINNHUB_API_KEY = process.env.FINNHUB_API_KEY;

// ─── 종목 구분 ─────────────────────────────────────────────
function isKorean(symbol) {
  return /^\d{6}$/.test(symbol);
}

// ─── 미국 주가: Finnhub ────────────────────────────────────
async function fetchFinnhubQuote(symbol) {
  if (!FINNHUB_API_KEY) throw new Error('FINNHUB_API_KEY 없음');

  const url = `https://finnhub.io/api/v1/quote?symbol=${symbol}&token=${FINNHUB_API_KEY}`;
  const res  = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Finnhub HTTP ${res.status}`);

  const d = await res.json();
  if (!d.c || d.c === 0) throw new Error('Finnhub: 데이터 없음');

  return {
    symbol,
    price:     d.c,
    change:    d.d,
    changePct: d.dp,
    high:      d.h,
    low:       d.l,
    open:      d.o,
    prevClose: d.pc,
    currency:  'USD',
    market:    'US',
    source:    'finnhub',
    updatedAt: new Date().toISOString(),
  };
}

// ─── 한국 주가: 네이버 증권 ────────────────────────────────
async function fetchNaverQuote(symbol) {
  const url = `https://m.stock.naver.com/api/stock/${symbol}/basic`;
  const res  = await fetch(url, {
    signal: AbortSignal.timeout(5000),
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`Naver HTTP ${res.status}`);

  const d = await res.json();

  const price     = Number(String(d.closePrice || d.stockPrice || '0').replace(/,/g, ''));
  const prevClose = Number(String(d.compareToPreviousClosePrice || '0').replace(/,/g, ''));
  const changePct = parseFloat(d.fluctuationsRatio || '0');
  const change    = price - prevClose || price * (changePct / 100);

  if (!price) throw new Error('Naver: 데이터 없음');

  return {
    symbol,
    name:      d.stockName || d.corporateName || '',
    price,
    change,
    changePct,
    high:      Number(String(d.highPrice  || '0').replace(/,/g, '')),
    low:       Number(String(d.lowPrice   || '0').replace(/,/g, '')),
    open:      Number(String(d.openPrice  || '0').replace(/,/g, '')),
    prevClose,
    currency:  'KRW',
    market:    'KR',
    source:    'naver',
    updatedAt: new Date().toISOString(),
  };
}

// ─── 공통 대체: Yahoo Finance ──────────────────────────────
async function fetchYahooQuote(symbol, market) {
  const ticker = market === 'KR' ? `${symbol}.KS` : symbol;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&range=1d`;
  const res  = await fetch(url, {
    signal: AbortSignal.timeout(6000),
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);

  const json = await res.json();
  const meta = json?.chart?.result?.[0]?.meta;
  if (!meta) throw new Error('Yahoo: 데이터 없음');

  const price     = meta.regularMarketPrice || 0;
  const prevClose = meta.previousClose || meta.chartPreviousClose || 0;
  const change    = price - prevClose;
  const changePct = prevClose ? (change / prevClose) * 100 : 0;

  return {
    symbol,
    name:      meta.longName || meta.shortName || symbol,
    price,
    change,
    changePct,
    high:      meta.regularMarketDayHigh || 0,
    low:       meta.regularMarketDayLow  || 0,
    open:      meta.regularMarketOpen    || 0,
    prevClose,
    currency:  meta.currency || (market === 'KR' ? 'KRW' : 'USD'),
    market,
    source:    'yahoo',
    updatedAt: new Date().toISOString(),
  };
}

// ─── 종목별 주가 조회 (외부에서도 사용) ────────────────────
export async function getQuote(symbol) {
  const market = isKorean(symbol) ? 'KR' : 'US';

  if (market === 'KR') {
    // 네이버 → Yahoo Finance(.KS) 순서
    try { return await fetchNaverQuote(symbol); }
    catch (e1) {
      console.warn(`[quote] Naver 실패 (${symbol}):`, e1.message);
      try { return await fetchYahooQuote(symbol, 'KR'); }
      catch (e2) {
        throw new Error(`KR 주가 조회 실패: ${e2.message}`);
      }
    }
  } else {
    // Finnhub → Yahoo Finance 순서
    try { return await fetchFinnhubQuote(symbol); }
    catch (e1) {
      console.warn(`[quote] Finnhub 실패 (${symbol}):`, e1.message);
      try { return await fetchYahooQuote(symbol, 'US'); }
      catch (e2) {
        throw new Error(`US 주가 조회 실패: ${e2.message}`);
      }
    }
  }
}

// ─── Handler ───────────────────────────────────────────────
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const symbol = (req.query.symbol || '').trim().toUpperCase();
  if (!symbol) return res.status(400).json({ error: 'symbol 파라미터가 필요합니다.' });

  try {
    const quote = await getQuote(symbol);
    // 1분 캐시 (Vercel Edge Cache)
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=30');
    return res.status(200).json(quote);
  } catch (err) {
    console.error(`[quote] error (${symbol}):`, err.message);
    return res.status(502).json({ error: err.message, symbol });
  }
}
