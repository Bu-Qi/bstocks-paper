import fs from 'node:fs';
import { H, init, advance, scan } from './web/engine.mjs';
import { clock, barsFor, tickers, universe } from './web/feed.mjs';
const catalogPath = new URL('./catalog.json', import.meta.url);
if (!fs.existsSync(catalogPath)) throw Error('找不到 catalog.json，请先生成公开行情样本。');
const manifest = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
if (manifest.schema !== 1 || manifest.demo) throw Error('需要有效的公开行情目录。');
const dir = process.env.STATE_DIRECTORY || new URL('./runtime/', import.meta.url);
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.chdir(fs.realpathSync(dir));
const { assets, start } = manifest,
  syms = Object.keys(assets).sort();
const load = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);
function commit(file, record) {
  const temp = file + '.next';
  const fd = fs.openSync(temp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(record));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(temp, file);
}
const log = (s, v) => console.log(new Date().toISOString(), s, JSON.stringify(v));
const once = process.argv.includes('--once');
const hold = (ms) => new Promise((r) => setTimeout(r, ms));
if (syms.length === 0 || !Number.isInteger(start) || start % H) throw Error('目录异常');
let state = load('state.json');
if (!state && fs.existsSync('initialized')) throw Error('账本缺失，拒绝重置');
if (!state) {
  state = {
    revision: 1,
    book: init(start),
    settled: 0,
    signalsAt: 0,
    signals: [],
    quotes: {},
    catalogTime: 0,
  };
  commit('state.json', state);
  fs.writeFileSync('initialized', String(start), { mode: 0o600 });
}
if (
  state.revision !== 1 ||
  state.book.start !== start ||
  state.book.end % H ||
  state.book.c.capital !== 10000
)
  throw Error('账本版本或起点不匹配');
async function tick() {
  const now = await clock(),
    end = Math.floor((now - 30000) / H) * H;
  const draft = { ...state };
  if (!draft.catalogAttempt || now - draft.catalogAttempt > 6 * H) {
    draft.catalogAttempt = now;
    try {
      const listed = await universe();
      draft.catalogTime = now;
      draft.catalogStatus = 'updated';
      draft.additions = Object.keys(listed).filter((s) => !assets[s]);
      draft.missing = syms.filter((s) => !(s in listed));
    } catch {
      draft.catalogStatus = 'cached';
      log('catalog', { fallback: syms.length });
    }
  }
  let extra = draft.additions || [];
  const active = syms.filter((s) => !(draft.missing || []).includes(s));
  if (active.length !== syms.length) throw Error('样本有交易对变更，暂停原组合结算并保留账本');
  const q = await tickers([...active, ...extra]);
  const fresh = syms.filter((s) => q[s] && Math.abs(q[s][5] - now) < 120000);
  if (fresh.length < syms.length * 0.8) throw Error('最新行情覆盖不足');
  draft.quotes = q;
  draft.fresh = fresh.length;
  draft.quoteAt = now;
  let book = state.book;
  if (state.signalsAt !== end || book.end < end) {
    const target = Math.min(end, book.end + 900 * H);
    const m = await barsFor(assets, target, 72 + Math.max(0, (target - book.end) / H), () => {}, 4);
    if (book.end < target) book = advance(book, m);
    const view = scan(m);
    draft.signalsAt = m.end;
    draft.scanned = Object.keys(m.assets).length;
    draft.eligible = view.ready;
    draft.signals = Object.entries(view.by)
      .filter(([s, x]) => x.tags.length)
      .map(([s, x]) => [s, x.tags]);
    if (target >= start) draft.settled = book.end;
    if (book.trades.length > 4000) {
      const removed = book.trades.splice(0, book.trades.length - 2500);
      draft.archivedFills = (draft.archivedFills || 0) + removed.length;
      commit('trades-' + removed[0].t + '-' + removed.at(-1).t + '.json', removed);
    }
    if (book.curve.length > 9000) {
      const removed = book.curve.splice(0, book.curve.length - 8000);
      commit('curve-' + removed[0][0] + '.json', removed);
    }
    draft.book = book;
  }
  draft.updated = Date.now();
  commit('state.json', draft);
  state = draft;
  const status = {
    source: 'BINANCE_PUBLIC',
    mode: 'PAPER_ONLY',
    at: now,
    universe: syms.length,
    quotes: fresh.length,
    extra: extra.length,
    scanned: draft.scanned,
    eligible: draft.eligible,
    signals: draft.signals.length,
    catalog: draft.catalogStatus,
    start,
    end: draft.settled,
    nav: book.equity,
    dd: book.dd,
    fees: book.fees,
    fills: (draft.archivedFills || 0) + book.trades.length,
  };
  commit('health.json', status);
  log('OK', status);
}
let failures = 0;
for (;;) {
  try {
    await tick();
    failures = 0;
  } catch (e) {
    log('PAUSE', String(e.message).slice(0, 230));
    failures++;
    if (once) process.exitCode = 1;
  }
  if (once) break;
  // One public snapshot every 5 min, first scan at least 30 s after the hour.
  const ms = Date.now();
  await hold(
    failures
      ? Math.min(900000, 60000 * 2 ** Math.min(failures, 4))
      : Math.max(16000, Math.min(300000, H + 36000 - (ms % H)))
  );
}
