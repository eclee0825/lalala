/**
 * api/search.js
 * 종목 검색 API
 *  - 미국: Finnhub /search
 *  - 한국: 내장 종목 목록에서 검색 (6자리 숫자 코드 또는 한글/영문 회사명)
 *
 * GET /api/search?q=apple
 * GET /api/search?q=삼성
 */

const FINNHUB_API_KEY = process.env.FINNHUB_API_KEY;

// ─── 한국 주요 종목 목록 ────────────────────────────────────
const KR_STOCKS = [
  { code: '005930', name: '삼성전자',         nameEn: 'Samsung Electronics' },
  { code: '000660', name: 'SK하이닉스',        nameEn: 'SK Hynix' },
  { code: '005380', name: '현대차',            nameEn: 'Hyundai Motor' },
  { code: '035420', name: 'NAVER',             nameEn: 'NAVER' },
  { code: '051910', name: 'LG화학',            nameEn: 'LG Chem' },
  { code: '006400', name: '삼성SDI',           nameEn: 'Samsung SDI' },
  { code: '035720', name: '카카오',            nameEn: 'Kakao' },
  { code: '207940', name: '삼성바이오로직스',  nameEn: 'Samsung Biologics' },
  { code: '000270', name: '기아',              nameEn: 'Kia' },
  { code: '068270', name: '셀트리온',          nameEn: 'Celltrion' },
  { code: '096770', name: 'SK이노베이션',      nameEn: 'SK Innovation' },
  { code: '003550', name: 'LG',                nameEn: 'LG Corp' },
  { code: '105560', name: 'KB금융',            nameEn: 'KB Financial' },
  { code: '055550', name: '신한지주',          nameEn: 'Shinhan Financial' },
  { code: '066570', name: 'LG전자',            nameEn: 'LG Electronics' },
  { code: '028260', name: '삼성물산',          nameEn: 'Samsung C&T' },
  { code: '012330', name: '현대모비스',        nameEn: 'Hyundai Mobis' },
  { code: '032830', name: '삼성생명',          nameEn: 'Samsung Life Insurance' },
  { code: '017670', name: 'SK텔레콤',          nameEn: 'SK Telecom' },
  { code: '030200', name: 'KT',                nameEn: 'KT Corp' },
  { code: '086790', name: '하나금융지주',      nameEn: 'Hana Financial' },
  { code: '316140', name: '우리금융지주',      nameEn: 'Woori Financial' },
  { code: '003490', name: '대한항공',          nameEn: 'Korean Air' },
  { code: '000810', name: '삼성화재',          nameEn: 'Samsung Fire & Marine' },
  { code: '033780', name: 'KT&G',              nameEn: 'KT&G' },
  { code: '018260', name: '삼성에스디에스',   nameEn: 'Samsung SDS' },
  { code: '009150', name: '삼성전기',          nameEn: 'Samsung Electro-Mechanics' },
  { code: '034730', name: 'SK',                nameEn: 'SK Holdings' },
  { code: '373220', name: 'LG에너지솔루션',   nameEn: 'LG Energy Solution' },
  { code: '259960', name: '크래프톤',          nameEn: 'Krafton' },
  { code: '352820', name: '하이브',            nameEn: 'HYBE' },
  { code: '041510', name: 'SM엔터테인먼트',   nameEn: 'SM Entertainment' },
  { code: '035900', name: 'JYP엔터테인먼트',  nameEn: 'JYP Entertainment' },
  { code: '122630', name: 'KODEX 레버리지',   nameEn: 'KODEX Leverage' },
  { code: '229200', name: 'KODEX 코스닥150',  nameEn: 'KODEX KOSDAQ150' },
];

// ─── 한국 종목 검색 ─────────────────────────────────────────
function searchKrStocks(query) {
  const q = query.toLowerCase().trim();
  return KR_STOCKS
    .filter(s =>
      s.code.includes(q) ||
      s.name.toLowerCase().includes(q) ||
      s.nameEn.toLowerCase().includes(q)
    )
    .slice(0, 10)
    .map(s => ({
      symbol:      s.code,
      name:        s.name,
      nameEn:      s.nameEn,
      exchange:    'KRX',
      type:        'stock',
      market:      'KR',
    }));
}

// ─── Finnhub 미국 종목 검색 ────────────────────────────────
async function searchFinnhub(query) {
  if (!FINNHUB_API_KEY) return [];

  const url = `https://finnhub.io/api/v1/search?q=${encodeURIComponent(query)}&token=${FINNHUB_API_KEY}`;
  const res  = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) return [];

  const data = await res.json();
  return (data.result || [])
    .filter(item =>
      item.type === 'Common Stock' &&
      // 미국 거래소만 (심볼에 . 없는 것 = NYSE/NASDAQ)
      !item.symbol.includes('.') &&
      !item.symbol.includes('-')
    )
    .slice(0, 10)
    .map(item => ({
      symbol:   item.symbol,
      name:     item.description,
      nameEn:   item.description,
      exchange: item.displaySymbol,
      type:     'stock',
      market:   'US',
    }));
}

// ─── Handler ───────────────────────────────────────────────
export default async function handler(req, res) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const query = (req.query.q || '').trim();
  if (!query || query.length < 1) {
    return res.status(400).json({ error: 'q 파라미터가 필요합니다.' });
  }

  try {
    // 한국 종목과 미국 종목을 병렬 검색
    const [krResults, usResults] = await Promise.all([
      Promise.resolve(searchKrStocks(query)),
      searchFinnhub(query),
    ]);

    const results = [
      ...krResults,
      ...usResults.filter(us =>
        !krResults.some(kr => kr.symbol === us.symbol)
      ),
    ];

    return res.status(200).json({ query, results, total: results.length });
  } catch (err) {
    console.error('[search] error:', err);
    return res.status(500).json({ error: '검색 중 오류가 발생했습니다.' });
  }
}
