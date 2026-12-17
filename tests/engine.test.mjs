import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { H, quality, metrics, scan, replay, advance, init, cleanBars } from '../web/engine.mjs';
import { demo } from '../demo.mjs';
const m = demo(),
  b = replay(m);
test('samples with a gap, too little history or leverage are excluded', () => {
  assert.equal(b.count, 20);
  const asset = structuredClone(m.assets.DEMO01BUSDT);
  assert.equal(quality(asset, m.end, 792), '');
  assert.equal(quality({ ...asset, name: 'Example Bull 3X ETF' }, m.end, 792), '杠杆或反向');
  assert.equal(quality({ ...asset, bars: asset.bars.slice(-71) }, m.end), '样本不足');
  asset.bars.splice(-22, 1);
  assert.equal(quality(asset, m.end), '数据断档');
  assert.equal(
    cleanBars(
      [
        [0, 1, 1, 1, 1, 0, H - 1, 100],
        [H, 1, 1, 1, 1, 0, H * 2 - 1, 100],
      ],
      H
    ).length,
    1
  );
});
test('ledger reconciles per sleeve, fee, realized gain and marks', () => {
  assert(b.trades.length > 0);
  let cash = 10000,
    real = 0,
    totalFee = 0;
  const held = new Map();
  for (const x of b.trades) {
    const id = x.k + '/' + x.s,
      sign = x.side === '买入' ? 1 : -1,
      a = m.assets[x.s];
    assert(x.gross <= 500.00001 && x.gross >= a.minValue - 1e-8 && x.qty >= a.minQty);
    assert(Math.abs(x.qty / a.step - Math.round(x.qty / a.step)) < 1e-6);
    assert(Math.abs(x.px / a.tick - Math.round(x.px / a.tick)) < 1e-6);
    cash -= sign * x.gross + x.fee;
    real += x.gain || 0;
    totalFee += x.fee;
    held.set(id, (held.get(id) || 0) + sign * x.qty);
    assert(held.get(id) > -1e-8);
    assert(cash > -0.00001);
    const bar = a.bars.find((v) => v[0] === x.t);
    assert(x.side === '买入' ? x.px >= bar[1] : x.px <= bar[1]);
  }
  let open = 0,
    total = cash;
  for (const p of b.parts) {
    assert(p.cash >= -1e-8);
    for (const [s, o] of Object.entries(p.pos)) {
      assert(Math.abs(held.get(p.k + '/' + s) - o.qty) < 1e-6);
      total += o.qty * o.mark;
      open += o.qty * o.mark - o.cost;
    }
  }
  assert(Math.abs(b.equity - total) < 0.000001);
  assert(Math.abs(real + open + 10000 - total) < 1e-6);
  assert(Math.abs(totalFee - b.fees) < 1e-6);
  assert(Math.abs(Math.max(...b.curve.map((x) => x[2])) - b.dd) < 1e-9);
});
test('signals ignore the pending bar and all later data', () => {
  let a = structuredClone(m.assets.DEMO01BUSDT);
  const x = metrics('s', a, 72);
  for (let j = 72; j < a.bars.length; j++) a.bars[j][4] *= 10;
  assert.deepEqual(x, metrics('s', a, 72));
});
test('restart and chunk replay agree to the cent, no duplicated fills', () => {
  const anchor = m.end - 6 * H,
    b0 = init(anchor);
  const a = advance(b0, m),
    b2 = advance(advance(b0, { ...m, end: anchor + 3 * H }), m);
  assert.deepEqual(a, b2);
  assert.deepEqual(advance(a, m), a);
  assert.equal(b0.trades.length, 0);
  assert.equal(a.end, m.end);
  assert(a.trades.length > 0);
});
test('bad data or gaps in a held symbol cannot silently change positions', () => {
  const b0 = init(m.end - H),
    s = 'DEMO01BUSDT';
  b0.parts[0].pos[s] = { qty: 1, cost: 100, at: b0.start };
  const bad = { ...m, assets: { ...m.assets } };
  delete bad.assets[s];
  assert.throws(() => advance(b0, bad));
  assert.equal(b0.parts[0].pos[s].qty, 1);
});
test('no trading with invalid settings, zero eligible volume, or drawdown lock', () => {
  assert.throws(() => init(m.end, { capital: -1 }));
  assert.throws(() => init(m.end, { fee: NaN }));
  assert.equal(replay(m, 7, { liquidity: 1e15 }).trades.length, 0);
  const b0 = init(m.end - 2 * H);
  b0.stop = true;
  assert.equal(advance(b0, m).trades.length, 0);
});
test('no private API, secrets, network listener or execution endpoint', () => {
  for (const file of ['web/engine.mjs', 'web/feed.mjs', 'daemon.mjs']) {
    assert(
      !/apiKey|apiSecret|\/order|\/account|createServer|\.listen\(|\/sapi|hmac|privateKey/i.test(
        fs.readFileSync(file, 'utf8')
      )
    );
  }
});
test('volume participation is shared across strategies for each symbol and hour', () => {
  const filled = new Map();
  for (const t of b.trades) {
    const id = t.s + '@' + t.t,
      a = m.assets[t.s].bars;
    const i = a.findIndex((r) => r[0] === t.t);
    const gross = t.gross + (filled.get(id) || 0);
    assert(gross <= 0.005 * Math.min(a[i - 1][5], a[i][5]) + 1e-7);
    filled.set(id, gross);
  }
});
test('custom backtest settings leave subsequent defaults unchanged', () => {
  const other = replay(m, 7, { capital: 5000, enabled: [1, 2, 3] });
  assert.equal(other.parts[0].seed, 0);
  assert.equal(
    other.trades.some((t) => t.k === 0),
    false
  );
  assert.equal(init(m.start).equity, 10000);
  assert.deepEqual(replay(m), b);
});
test('prices are quoted only after a full warmup window', () => {
  const asset = m.assets.DEMO01BUSDT;
  assert.equal(metrics('test', asset, 71), undefined);
  assert.equal(metrics('test', asset, 72).close, asset.bars[71][4]);
  assert.equal(scan(m).ready, 20);
});
