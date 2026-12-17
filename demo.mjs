// Reproducible local fixtures. No market data, credentials or network access.
import { H, WARM } from './web/engine.mjs';

export function demo() {
  const end = Date.UTC(2025, 1, 1, 16);
  const size = 30 * 24 + WARM;
  const assets = {};
  for (let j = 0; j < 20; j++) {
    const s = j === 0 ? 'SPYBUSDT' : 'DEMO' + String(j).padStart(2, '0') + 'BUSDT';
    let price = 20 + 3 * j;
    const bars = [];
    for (let i = 0; i < size; i++) {
      const t = end - (size - i) * H;
      const phase = (i + j * 17) * (0.023 + j * 0.002);
      const next =
        Math.round(
          (20 + 3 * j) *
            (1 +
              0.046 * Math.sin(phase) +
              0.021 * Math.sin(i * 0.19 + j) +
              0.008 * Math.cos(i * 0.41 + j) +
              0.000025 * i) *
            100
        ) / 100;
      const volume = 18000 + ((i * 3089 + j * 7379) % 250000);
      bars.push([t, price, Math.max(price, next) + 0.02, Math.min(price, next) - 0.02, next, volume]);
      price = next;
    }
    const change = 100 * (price / bars.at(-25)[4] - 1);
    const volume = bars.slice(-24).reduce((v, row) => v + row[5], 0);
    assets[s] = {
      name: j === 0 ? '合成基准' : '虚拟标的 ' + j,
      step: 0.001,
      tick: 0.01,
      minQty: 0.001,
      minValue: 5,
      bars,
      quote: [price, change, volume, price - 0.01, price + 0.01, end, 100, 100],
    };
  }
  return { schema: 1, demo: true, assets, now: end, end, start: end - 24 * H, refs: {}, fx: [] };
}
