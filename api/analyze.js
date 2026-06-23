/**
 * api/analyze.js
 * Groq AI 기반 주식 분석 API
 *
 * [기능 1] 종목 분석
 *   POST /api/analyze
 *   Body: { symbol, name, price, avgCost, qty, currency, changePct }
 *   → { recommendation, summary, reasons, risks }
 *
 * [기능 2] 오늘의 추천 종목
 *   GET  /api/analyze?mode=recommendations
 *   → { us: [...10], kr: [...10], generatedAt }
 */

const GROQ_API_KEY = process.env.GROQ_API_KEY
const GROQ_MODEL   = 'llama-3.3-70b-versatile'
const GROQ_URL     = 'https://api.groq.com/openai/v1/chat/completions'

// ─── Groq 호출 공통 함수 ─────────────────────────────────
async function callGroq(systemPrompt, userPrompt, maxTokens = 800) {
  if (!GROQ_API_KEY) throw new Error('GROQ_API_KEY가 설정되지 않았습니다.')

  const res = await fetch(GROQ_URL, {
    method:  'POST',
    headers: {
      'Authorization': `Bearer ${GROQ_API_KEY}`,
      'Content-Type':  'application/json',
    },
    body: JSON.stringify({
      model:       GROQ_MODEL,
      max_tokens:  maxTokens,
      temperature: 0.4,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user',   content: userPrompt   },
      ],
    }),
    signal: AbortSignal.timeout(20000),
  })

  if (!res.ok) {
    const err = await res.text().catch(() => '')
    throw new Error(`Groq API 오류 ${res.status}: ${err.slice(0, 200)}`)
  }

  const data    = await res.json()
  const content = data.choices?.[0]?.message?.content ?? ''
  return content.trim()
}

// ─── JSON 파싱 헬퍼 (마크다운 코드블록 제거) ─────────────
function extractJSON(text) {
  // ```json ... ``` 혹은 ``` ... ``` 제거
  const stripped = text.replace(/```(?:json)?\s*/gi, '').replace(/```/g, '').trim()
  // 첫 { 에서 마지막 } 까지만 추출
  const start = stripped.indexOf('{')
  const end   = stripped.lastIndexOf('}')
  if (start === -1 || end === -1) throw new Error('JSON을 찾을 수 없습니다.')
  return JSON.parse(stripped.slice(start, end + 1))
}

// ─── 기능 1: 종목 분석 ───────────────────────────────────
async function analyzeStock(body) {
  const { symbol, name, price, avgCost, qty, currency = 'USD', changePct = 0 } = body

  if (!symbol || !name || price == null || avgCost == null || qty == null) {
    throw new Error('필수 파라미터 누락: symbol, name, price, avgCost, qty')
  }

  const pnlRate    = avgCost > 0 ? ((price - avgCost) / avgCost) * 100 : 0
  const pnlSign    = pnlRate >= 0 ? '+' : ''
  const currSymbol = currency === 'KRW' ? '원' : 'USD'
  const market     = currency === 'KRW' ? '한국(KRX)' : '미국(NYSE/NASDAQ)'

  const systemPrompt = `당신은 전문 주식 애널리스트입니다.
사용자의 보유 종목 데이터를 받아 투자 판단을 도와주는 역할을 합니다.
반드시 아래 JSON 형식으로만 응답하세요. 다른 텍스트나 설명은 절대 포함하지 마세요.

{
  "recommendation": "추가매수" | "유지" | "일부매도" | "전량매도",
  "summary": "한 줄 핵심 요약 (50자 이내)",
  "reasons": ["근거1", "근거2", "근거3"],
  "risks": ["리스크1", "리스크2"]
}`

  const userPrompt = `다음 종목을 분석해주세요.

- 종목명: ${name} (${symbol})
- 시장: ${market}
- 현재가: ${price.toLocaleString()} ${currSymbol}
- 평균매수가: ${Number(avgCost).toLocaleString()} ${currSymbol}
- 보유 수량: ${qty}주
- 수익률: ${pnlSign}${pnlRate.toFixed(2)}%
- 당일 등락: ${changePct >= 0 ? '+' : ''}${Number(changePct).toFixed(2)}%

위 데이터와 ${name}에 대한 일반적인 시장 지식을 종합하여 분석해주세요.
JSON 형식으로만 답변하세요.`

  const raw    = await callGroq(systemPrompt, userPrompt, 600)
  const result = extractJSON(raw)

  // 필수 필드 검증 및 보정
  const validRec = ['추가매수', '유지', '일부매도', '전량매도']
  if (!validRec.includes(result.recommendation)) result.recommendation = '유지'
  if (!Array.isArray(result.reasons)) result.reasons = [result.reasons ?? '분석 데이터 부족']
  if (!Array.isArray(result.risks))   result.risks   = [result.risks   ?? '시장 변동성']
  if (!result.summary) result.summary = `${name} 투자 의견: ${result.recommendation}`

  return result
}

// ─── 기능 2: 오늘의 추천 종목 ───────────────────────────
async function getRecommendations() {
  const today = new Date().toLocaleDateString('ko-KR', {
    year: 'numeric', month: 'long', day: 'numeric', weekday: 'long',
  })

  const systemPrompt = `당신은 전문 주식 애널리스트입니다.
오늘의 투자 유망 종목을 추천하는 역할입니다.
반드시 아래 JSON 형식으로만 응답하세요. 다른 텍스트는 절대 포함하지 마세요.

{
  "us": [
    {
      "symbol": "티커",
      "name": "회사명(영문)",
      "sector": "업종",
      "summary": "한 줄 투자 포인트 (40자 이내, 한국어)",
      "outlook": "긍정적" | "중립" | "주의",
      "score": 85,
      "tags": ["AI", "반도체"],
      "reasons": ["추천 이유1", "추천 이유2", "추천 이유3"],
      "risks": ["리스크1", "리스크2"]
    }
  ],
  "kr": [
    {
      "symbol": "6자리숫자코드",
      "name": "회사명(한글)",
      "sector": "업종",
      "summary": "한 줄 투자 포인트 (40자 이내, 한국어)",
      "outlook": "긍정적" | "중립" | "주의",
      "score": 78,
      "tags": ["반도체", "수출"],
      "reasons": ["추천 이유1", "추천 이유2", "추천 이유3"],
      "risks": ["리스크1", "리스크2"]
    }
  ]
}`

  const userPrompt = `오늘(${today}) 기준으로 주목할 만한 종목을 추천해주세요.

조건:
- 미국 주식 10개 (NYSE/NASDAQ 상장 종목)
- 한국 주식 10개 (KOSPI/KOSDAQ 상장 종목, 반드시 6자리 숫자 코드)
- score: 투자 매력도 0~100 정수 (outlook 긍정적=70~95, 중립=45~69, 주의=25~44)
- tags: 2~3개 테마 키워드 배열 (예: ["AI", "반도체", "배당"])
- reasons: 3개 구체적 추천 이유 (한국어, 각 30자 이내)
- risks: 2개 주요 리스크 (한국어, 각 30자 이내)
- 다양한 업종(테크, 반도체, 바이오, 금융, 소비재, 에너지 등) 포함
- 시가총액 상위 + 테마 성장주 혼합
- 모든 텍스트 한국어로 작성

JSON 형식으로만 답변하세요.`

  const raw    = await callGroq(systemPrompt, userPrompt, 3000)
  const result = extractJSON(raw)

  if (!Array.isArray(result.us)) result.us = []
  if (!Array.isArray(result.kr)) result.kr = []

  const validOutlook = ['긍정적', '중립', '주의']
  const normalize = (list) => list.slice(0, 10).map(item => ({
    symbol:  String(item.symbol  ?? ''),
    name:    String(item.name    ?? ''),
    sector:  String(item.sector  ?? '기타'),
    summary: String(item.summary ?? item.reason ?? ''),
    outlook: validOutlook.includes(item.outlook) ? item.outlook : '중립',
    score:   Math.min(100, Math.max(0, parseInt(item.score) || 60)),
    tags:    Array.isArray(item.tags) ? item.tags.slice(0, 3).map(String) : [String(item.sector ?? '기타')],
    reasons: Array.isArray(item.reasons) ? item.reasons.slice(0, 3).map(String) : ['정보 없음'],
    risks:   Array.isArray(item.risks)   ? item.risks.slice(0, 2).map(String)   : ['시장 변동성'],
  }))

  return {
    us:          normalize(result.us),
    kr:          normalize(result.kr),
    generatedAt: new Date().toISOString(),
  }
}

// ─── Handler ─────────────────────────────────────────────
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin',  '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (req.method === 'OPTIONS') return res.status(200).end()

  try {
    // ── 기능 2: 오늘의 추천 종목 ──
    if (req.method === 'GET') {
      const mode = req.query?.mode ?? ''
      if (mode !== 'recommendations') {
        return res.status(400).json({
          error: '지원하는 mode: recommendations | POST 요청으로 종목 분석 가능',
        })
      }
      const result = await getRecommendations()
      // 추천 결과는 10분 캐시
      res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=60')
      return res.status(200).json(result)
    }

    // ── 기능 1: 종목 분석 ──
    if (req.method === 'POST') {
      const body = typeof req.body === 'string'
        ? JSON.parse(req.body)
        : (req.body ?? {})

      const result = await analyzeStock(body)
      // 분석 결과는 5분 캐시
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=60')
      return res.status(200).json(result)
    }

    return res.status(405).json({ error: 'Method not allowed' })

  } catch (err) {
    console.error('[analyze] error:', err.message)

    // Groq API 키 미설정
    if (err.message.includes('GROQ_API_KEY')) {
      return res.status(503).json({ error: 'AI 서비스 키가 설정되지 않았습니다.' })
    }
    // JSON 파싱 실패 → 폴백 응답
    if (err.message.includes('JSON')) {
      return res.status(502).json({ error: 'AI 응답 파싱 실패. 다시 시도해주세요.' })
    }
    return res.status(500).json({ error: err.message })
  }
}
