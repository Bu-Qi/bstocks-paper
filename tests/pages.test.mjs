import test from 'node:test';
import assert from 'node:assert/strict';
import { H } from '../web/engine.mjs';
import { selectPairs, browserStart } from '../web/pages.mjs';
import { pairs } from '../web/pairs.mjs';

test('public directory contains only instrument metadata', () => {
  const catalog = selectPairs(Object.fromEntries(Object.keys(pairs).map((s) => [s, null])));
  assert.equal(Object.keys(catalog).length, Object.keys(pairs).length);
  for (const [symbol, values] of Object.entries(pairs)) {
    assert.match(symbol, /^[A-Z0-9]{1,20}USDT$/);
    assert.equal(values.length, 5);
    assert.equal(typeof values[0], 'string');
    assert(values.slice(1).every((v) => Number.isFinite(v) && v > 0));
  }
});
test('filter suspended pairs, enforce USDT spot and use exchange rounding', () => {
  const listing = {
    NVDABUSDT: 'NVIDIA (bStocks)',
    SPYBUSDT: 'index',
    OTHERUSDT: 'invalid',
    '<img>USDT': 'unsafe',
  };
  const raw = {
    status: 'TRADING',
    quoteAsset: 'USDT',
    isSpotTradingAllowed: true,
    filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.0001' }],
  };
  const result = selectPairs(
    listing,
    new Map([
      ['NVDABUSDT', raw],
      ['SPYBUSDT', { ...raw, status: 'HALT' }],
      ['OTHERUSDT', { ...raw, quoteAsset: 'OTHER' }],
      ['<img>USDT', raw],
    ])
  );
  assert.deepEqual(Object.keys(result), ['NVDABUSDT']);
  assert.equal(result.NVDABUSDT.name, 'NVIDIA');
  assert.equal(result.NVDABUSDT.tick, 0.0001);
});
test('browser paper account stores only a valid start time and ignores stale values', () => {
  const end = Date.UTC(2025, 0, 1);
  const storage = {
    value: 0,
    getItem() {
      return this.value;
    },
    setItem(key, v) {
      this.value = v;
    },
  };
  assert.equal(browserStart(end, storage), end + H);
  assert.equal(storage.value, String(end + H));
  assert.equal(browserStart(end + 5 * H, storage), end + H);
  assert.equal(browserStart(end + 800 * H, storage), end + 801 * H);
  storage.value = 'invalid';
  assert.equal(browserStart(end, storage), end + H);
  assert.equal(browserStart(end), end + H);
});
