// Capture one consistent universe and start the forward ledger next hour.
// Run in the project root after fetch_history.py, optionally sync_quotes.py.
import fs from 'node:fs';
import { replay, H, WARM, checkBar } from './web/engine.mjs';
const write = (file, obj) => {
  fs.writeFileSync(file + '.next', JSON.stringify(obj));
  fs.renameSync(file + '.next', file);
};
if (!fs.existsSync('data/market.json')) throw Error('请先执行 python3 fetch_history.py');
const m = JSON.parse(fs.readFileSync('data/market.json', 'utf8'));
if (m.schema !== 1 || m.demo || !Number.isSafeInteger(m.end) || m.end % H || !Object.keys(m.assets).length)
  throw Error('行情样本无效');
const start = m.end + H;
const assets = {};
for (const [s, a] of Object.entries(m.assets)) {
  if (
    !/^[A-Z0-9]{1,20}USDT$/.test(s) ||
    typeof a.name !== 'string' ||
    ![a.step, a.tick, a.minQty, a.minValue].every((v) => Number.isFinite(v) && v > 0)
  )
    throw Error('交易规则无效 ' + s);
  if (
    !a.bars.length ||
    a.bars.some((x, i) => !checkBar(x) || x[0] >= m.end || (i > 0 && x[0] <= a.bars[i - 1][0]))
  )
    throw Error('K 线无效 ' + s);
  a.bars = a.bars.slice(-(30 * 24 + WARM));
  assets[s] = { name: a.name, step: a.step, tick: a.tick, minQty: a.minQty, minValue: a.minValue };
}
const catalog = { schema: 1, start, assets };
// Avoid silently changing the baseline of an existing paper account.
if (fs.existsSync('catalog.json')) {
  const old = JSON.parse(fs.readFileSync('catalog.json', 'utf8'));
  if (JSON.stringify(old) !== JSON.stringify(catalog))
    throw Error('已有其他起点或样本。请在新的目录生成新实验，保留原账本。');
}
m.start = start;
m.refs ??= {};
m.fx ??= [];
function record(b) {
  const n = b.c.capital;
  const base = b.curve.at(-1)[3];
  return {
    period: (b.end - b.start) / 86400000,
    count: b.count,
    fees: b.fees,
    net: b.equity - n,
    return: 100 * (b.equity / n - 1),
    dd: b.dd * 100,
    closed: b.closed,
    wins: b.wins,
    fills: b.trades.length,
    netRealized: b.realized,
    benchmark: base === null ? null : (base / n - 1) * 100,
    parts: b.parts.map((p) => ({ name: p.name, pnl: p.nav - p.seed })),
  };
}
const books = [7, 14, 30].map((days) => replay(m, days));
const report = books.map(record);
write('data/report.json', report);
write('data/result.json', books.at(-1));
write('web/sample.json', m);
write('catalog.json', catalog);
console.table(report.map(({ parts, ...row }) => row));
console.log('模拟开始时间 (UTC)', new Date(start).toISOString());
