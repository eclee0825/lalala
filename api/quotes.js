/**
 * api/quotes.js
 * 복수 종목 일괄 주가 조회
 *  - 각 종목은 api/quote.js 의 getQuote() 로 처리
 *  - 병렬 요청, 실패 종목은 error 필드에 담아 부분 성공 반환
 *
 * GET  /api/quotes?symbols=AAPL,NVDA,005930
 * POST /api/quotes   body: { "symbols": ["AAPL","NVDA","005930"] }
 */

import { getQuote } from './quote.js';

const MAX_SYMBOLS = 20; // 한 번에 최대 조회 수

// ─── Handler ───────────────────────────────────────────────
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  // 심볼 목록 파싱 (GET: ?symbols=A,B,C  /  POST: body.symbols)
  let symbols = [];

  if (req.method === 'GET') {
    const raw = req.query.symbols || req.query.symbol || '';
    symbols = raw.split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  } else if (req.method === 'POST') {
    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      symbols = (body?.symbols || []).map(s => String(s).trim().toUpperCase()).filter(Boolean);
    } catch {
      return res.status(400).json({ error: 'body JSON 파싱 실패' });
    }
  } else {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (symbols.length === 0) {
    return res.status(400).json({ error: 'symbols 파라미터가 필요합니다.' });
  }

  // 중복 제거 및 최대 개수 제한
  const uniqueSymbols = [...new Set(symbols)].slice(0, MAX_SYMBOLS);

  // 병렬 조회 (각 실패는 개별 error로 처리)
  const results = await Promise.allSettled(
    uniqueSymbols.map(sym => getQuote(sym))
  );

  const quotes    = [];
  const errors    = [];
  let   succeeded = 0;
  let   failed    = 0;

  results.forEach((result, i) => {
    const sym = uniqueSymbols[i];
    if (result.status === 'fulfilled') {
      quotes.push(result.value);
      succeeded++;
    } else {
      errors.push({ symbol: sym, error: result.reason?.message || '알 수 없는 오류' });
      failed++;
    }
  });

  // 1분 캐시
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=30');

  return res.status(200).json({
    quotes,
    errors,
    meta: {
      requested: uniqueSymbols.length,
      succeeded,
      failed,
      timestamp: new Date().toISOString(),
    },
  });
}
