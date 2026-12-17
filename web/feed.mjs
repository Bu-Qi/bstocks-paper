import { cleanBars, H, WARM } from './engine.mjs';
export const api = 'https://data-api.binance.vision/api/v3/';
export const catUrl =
  'https://www.binance.com/bapi/asset/v2/public/asset-service/product/get-products?includeEtf=true';
export async function get(url, ms = 12000) {
  const ac = new AbortController(),
    timer = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, {
      signal: ac.signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });
    if (!r.ok) throw Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}
export async function clock() {
  const t = (await get(api + 'time')).serverTime;
  if (!Number.isSafeInteger(t) || Math.abs(Date.now() - t) > 120000)
    throw Error('交易所时间与本机差异过大');
  return t;
}
export async function universe() {
  const data = (await get(catUrl, 7000)).data;
  if (!Array.isArray(data)) throw Error('目录不可用');
  const listed = data
    .filter(
      (a) =>
        a.q === 'USDT' &&
        a.st === 'TRADING' &&
        a.tags?.includes('bStocks') &&
        /^[A-Z0-9]{1,20}USDT$/.test(a.s)
    )
    .map((a) => [a.s, a.an]);
  if (!listed.length) throw Error('目录为空');
  return Object.fromEntries(listed);
}
export async function tickers(symbols) {
  const response = await get(api + 'ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(symbols)));
  const result = {};
  for (const t of response) {
    const q = [
      t.lastPrice,
      t.priceChangePercent,
      t.quoteVolume,
      t.bidPrice,
      t.askPrice,
      t.closeTime,
      t.bidQty,
      t.askQty,
    ].map(Number);
    if (q.every(Number.isFinite) && q[0] > 0 && q[2] >= 0 && q[5] > 0) result[t.symbol] = q;
  }
  return result;
}
export async function barsFor(catalog, end, count, progress = () => {}, parallel = 5) {
  if (count > 1000 || count < 72 || !Number.isInteger(count) || end % H) throw Error('超出历史窗口');
  const keys = Object.keys(catalog).sort(),
    assets = {},
    errors = [];
  let cursor = 0,
    done = 0,
    limited = false;
  async function worker() {
    while (cursor < keys.length && !limited) {
      const s = keys[cursor++];
      if (!/^[A-Z0-9]{1,20}USDT$/.test(s)) throw Error('异常交易对');
      try {
        const raw = await get(
          api + 'klines?symbol=' + s + '&interval=1h&limit=' + count + '&endTime=' + (end - 1),
          18000
        );
        const bars = cleanBars(raw, end);
        if (!bars.length || bars.at(-1)[0] !== end - H) throw Error('末根 K 线不完整');
        assets[s] = { ...catalog[s], bars };
      } catch (e) {
        errors.push(s + ' ' + e.message);
        if (/418|429|451|403/.test(e.message) || errors.length >= 5) limited = true;
      }
      progress(++done, keys.length);
      await new Promise((r) => setTimeout(r, 115));
    }
  }
  await Promise.all(Array.from({ length: parallel }, worker));
  if (errors.length) throw Error('未提交本轮，缺失 ' + errors.length + ' ' + errors.slice(0, 2).join(' '));
  return { assets, end };
}
export async function catchup(book, catalog, end, advance, progress) {
  let b = book;
  while (b.end < end) {
    const target = Math.min(end, b.end + 900 * H);
    const data = await barsFor(catalog, target, WARM + (target - b.end) / H, progress);
    b = advance(b, data);
  }
  return b;
}
