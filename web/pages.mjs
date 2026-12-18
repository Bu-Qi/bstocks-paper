import { H, WARM, quality } from './engine.mjs';
import { api, get, clock, universe, barsFor, tickers } from './feed.mjs';
import { pairs } from './pairs.mjs';

const symbolOK = (s) => /^[A-Z0-9]{1,20}USDT$/.test(s);
const windowSize = 30 * 24 + WARM;

// If the product directory is temporarily unavailable, continue with the
// reviewed instrument list. No candle data or personal ledger is shipped.
export function selectPairs(names, info) {
  const result = {};
  for (const [s, value] of Object.entries(names)) {
    if (!symbolOK(s)) continue;
    const row = info?.get(s);
    if (
      info &&
      (!row || row.status !== 'TRADING' || !row.isSpotTradingAllowed || row.quoteAsset !== 'USDT')
    )
      continue;
    const [label, step, tick, minQty, minValue] = pairs[s] || [];
    const filters = Object.fromEntries((row?.filters || []).map((f) => [f.filterType, f]));
    const a = {
      name: String(value || label || s)
        .replace(/\s*[（(]bStocks[）)]\s*/g, '')
        .trim(),
      step: Number(filters.LOT_SIZE?.stepSize ?? step),
      tick: Number(filters.PRICE_FILTER?.tickSize ?? tick),
      minQty: Number(filters.LOT_SIZE?.minQty ?? minQty),
      minValue: Number(filters.NOTIONAL?.minNotional ?? filters.MIN_NOTIONAL?.minNotional ?? minValue),
    };
    if ([a.step, a.tick, a.minQty, a.minValue].every((v) => Number.isFinite(v) && v > 0)) result[s] = a;
  }
  return result;
}

export function browserStart(end, storage) {
  const key = 'bstocks-paper/v1/start';
  const next = end + H;
  try {
    const prev = Number(storage.getItem(key));
    if (Number.isSafeInteger(prev) && prev > 0 && prev % H === 0 && prev <= next && prev >= end - 720 * H)
      return prev;
    storage.setItem(key, String(next));
  } catch {}
  return next;
}

export async function marketSample(report) {
  report('正在核对币安行情时间', 0);
  const now = await clock();
  const end = Math.floor((now - 30000) / H) * H;
  report('正在核对 bStocks 交易对', 0.02);
  const names = await universe().catch(() => null);
  const seed = Object.fromEntries(Object.entries(pairs).map(([s, [name]]) => [s, name]));
  const requested = names || seed;
  const list = Object.keys(requested).filter(symbolOK);
  let info;
  try {
    const url =
      api + 'exchangeInfo?showPermissionSets=false&symbols=' + encodeURIComponent(JSON.stringify(list));
    const payload = await get(url, 8500);
    if (payload.symbols?.length) info = new Map(payload.symbols.map((r) => [r.symbol, r]));
  } catch (err) {
    if (/\b(418|429|451|403)\b/.test(err.message)) throw err;
  }
  const catalog = selectPairs(requested, info);
  if (!Object.keys(catalog).length) throw Error('无有效交易对');
  const count = Object.keys(catalog).length;
  report('正在读取 ' + count + ' 个交易对的小时线', 0.05);
  const series = await barsFor(
    catalog,
    end,
    windowSize,
    (done, n) => {
      report('正在读取小时线 · ' + done + ' / ' + n, 0.05 + (0.88 * done) / n);
    },
    6
  );
  if (!Object.values(series.assets).some((a) => !quality(a, end, windowSize))) throw Error('样本历史不足');
  report('正在计算各策略净值', 0.95);
  const quotes = await tickers(Object.keys(catalog));
  for (const [s, a] of Object.entries(series.assets)) {
    if (!quotes[s]) throw Error('报价缺失');
    a.quote = quotes[s];
  }
  let storage;
  try {
    storage = globalThis.localStorage;
  } catch {}
  return {
    ...series,
    schema: 1,
    now: Math.max(now, ...Object.values(quotes).map((q) => q[5])),
    start: browserStart(end, storage),
    fx: [],
    refs: {},
    publicPage: true,
    catalogFallback: !names || !info,
  };
}
