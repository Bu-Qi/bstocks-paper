/* Public data only. One decision per completed hour. No signing or trade API. */
export const H = 3600000,
  WARM = 72,
  defaults = { capital: 10000, fee: 10, slip: 10, liquidity: 100000, enabled: [0, 1, 2, 3] };
export const names = ['分层网格', '超跌反弹', '趋势跟随', '强势轮动'];
const sum = (a) => a.reduce((u, v) => u + v, 0);
const cnDay = (t) => Math.floor((t + 8 * H) / (24 * H));
const lever = /\b[23]X\b|Bull |Bear |Short |UltraPro|Ultra VIX/i;
export function quality(a, end, hours = 72) {
  const b = a.bars || [],
    last = b.at(-1);
  if (!last || last[0] !== end - H) return '行情缺失';
  if (b.length < hours) return '样本不足';
  if (b[b.length - hours][0] !== end - hours * H) return '数据断档';
  if (lever.test(a.name)) return '杠杆或反向';
  return '';
}
export function checkBar(r) {
  return (
    r.length === 6 &&
    r.every(Number.isFinite) &&
    r[0] % H === 0 &&
    r[1] >= r[3] &&
    r[1] <= r[2] &&
    r[3] > 0 &&
    r[4] <= r[2] &&
    r[4] >= r[3] &&
    r[5] >= 0
  );
}
export function cleanBars(series, end) {
  const result = [];
  for (const k of series) {
    if (+k[6] >= end || k[0] + H - 1 !== k[6] || k[0] % H) continue;
    const r = [k[0], +k[1], +k[2], +k[3], +k[4], Math.round(+k[7] * 1000) / 1000];
    if (!checkBar(r) || (result.length && r[0] <= result.at(-1)[0])) throw Error('K 线校验失败');
    result.push(r);
  }
  return result;
}
export function init(start, settings = {}) {
  const c = { ...defaults, ...settings },
    cap = c.capital;
  if (
    ![cap, c.fee, c.slip, c.liquidity, start].every(Number.isFinite) ||
    cap < 100 ||
    cap > 1e7 ||
    start % H ||
    c.fee < 0 ||
    c.fee > 100 ||
    c.slip < 0 ||
    c.slip > 300 ||
    c.liquidity < 0 ||
    !c.enabled.length ||
    c.enabled.some((n) => !names[n]) ||
    new Set(c.enabled).size !== c.enabled.length
  )
    throw Error('参数超出范围');
  return {
    schema: 1,
    c,
    start,
    end: start,
    high: cap,
    day: cnDay(start),
    dayStart: cap,
    halt: false,
    stop: false,
    dd: 0,
    equity: cap,
    fees: 0,
    closed: 0,
    wins: 0,
    realized: 0,
    trades: [],
    curve: [[start, cap, 0, cap]],
    base: 0,
    parts: names.map((name, k) => {
      const cash = c.enabled.includes(k) ? cap / c.enabled.length : 0;
      return {
        name,
        k,
        cash,
        seed: cash,
        nav: cash,
        pos: {},
        retry: {},
        fees: 0,
        sells: 0,
        wins: 0,
        realized: 0,
      };
    }),
  };
}
// The last known price here is always the CLOSE of t-1, never t.
export function metrics(s, a, i = a.bars.length) {
  const b = a.bars;
  if (i < WARM || b[i - 1][0] - b[i - WARM][0] !== H * (WARM - 1)) return;
  let fast = b[i - WARM][4],
    slow = fast,
    total = 0,
    square = 0,
    up = 0,
    down = 0,
    volume = 0;
  for (let j = i - WARM; j < i; j++) {
    const p = b[j][4];
    fast += ((p - fast) * 2) / 13;
    slow += ((p - slow) * 2) / 37;
    if (j >= i - 24) {
      total += p;
      square += p * p;
      volume += b[j][5];
    }
    if (j >= i - 14) {
      const d = p - b[j - 1][4];
      if (d > 0) up += d;
      else down -= d;
    }
  }
  const close = b[i - 1][4],
    mean = total / 24,
    stdev = Math.sqrt(Math.max(0, square / 24 - mean * mean));
  const rsi = up + down > 0 ? (100 * up) / (up + down) : 50;
  const band = Math.max(0.012, (stdev / mean) * 0.75),
    diff = close / mean - 1,
    trend = fast / slow - 1;
  const momentum = close / b[i - 25][4] - 1,
    week = close / b[i - WARM][4] - 1;
  const levels = Math.min(3, Math.max(0, Math.floor(-diff / band)));
  return {
    s,
    close,
    volume,
    rsi,
    fast,
    slow,
    trend,
    band,
    levels,
    mean,
    diff,
    momentum,
    score: 0.55 * momentum + 0.45 * week,
    grid: levels > 0 && Math.abs(trend) < 0.017 && momentum > -0.08,
    dip: rsi < 30 && close < mean - 1.8 * stdev && momentum > -0.13,
    breakout: trend > 0.003 && close > fast && rsi < 76 && momentum > 0,
    rotate: momentum > 0 && close > slow && week > 0,
    previousVolume: b[i - 1][5],
  };
}
const cmp = (a, b) => (a.s < b.s ? -1 : a.s > b.s ? 1 : 0);
export function choices(items, c) {
  const ok = items.filter(
    (x) => x.volume >= c.liquidity && x.previousVolume >= 500 && Math.abs(x.momentum) < 0.3
  );
  const top = (f, fn, n = 4) =>
    ok
      .filter((x) => x[f])
      .sort((a, b) => fn(b) - fn(a) || cmp(a, b))
      .slice(0, n);
  return [
    top('grid', (x) => x.levels - x.diff),
    top('dip', (x) => -x.rsi),
    top('breakout', (x) => x.trend),
    top('rotate', (x) => x.score),
  ];
}
export function scan(m, config = defaults) {
  const signals = {},
    counts = [0, 0, 0, 0],
    rows = [],
    by = {};
  for (const s of Object.keys(m.assets).sort()) {
    const a = m.assets[s],
      skip = quality(a, m.end),
      x = metrics(s, a);
    by[s] = { skip, x, tags: [] };
    if (!skip && x) rows.push(x);
  }
  choices(rows, config).forEach((list, k) =>
    list.forEach((x) => {
      by[x.s].tags.push(k);
      counts[k]++;
    })
  );
  return { by, counts, signals, ready: rows.length };
}
export function step(book, frames) {
  const t = book.end,
    c = book.c,
    feeRate = c.fee / 10000,
    slip = c.slip / 10000;
  const namesOf = Object.keys(frames).sort(),
    all = [],
    last = {},
    fills = {},
    maxSize = c.capital * 0.05;
  for (const s of namesOf) {
    const { a, i } = frames[s],
      b = a.bars;
    if (!b[i] || b[i][0] !== t || !checkBar(b[i])) throw Error('未对齐 ' + s);
    const x = metrics(s, a, i);
    if (!x || b[i - 1][0] !== t - H || lever.test(a.name)) continue;
    last[s] = x;
    all.push(x);
    // The realized volume is only a participation cap on a submitted order.
    fills[s] = 0.005 * Math.min(x.previousVolume, b[i][5]);
  }
  for (const p of book.parts)
    for (const s in p.pos) {
      if (!last[s] || Math.abs(frames[s].a.bars[frames[s].i][4] / last[s].close - 1) > 0.4)
        throw Error('持仓出现数据断档或异常跳价，暂停核查 ' + s);
    }
  if (!all.length) throw Error('没有同一时点的完整行情');
  const plans = choices(all, c),
    slot = Math.min(c.capital * 0.05, c.capital / c.enabled.length / 4);
  const exposure = {};
  for (const p of book.parts)
    for (const [s, o] of Object.entries(p.pos)) exposure[s] = (exposure[s] || 0) + o.qty * last[s].close;
  if (cnDay(t) !== book.day) {
    book.day = cnDay(t);
    book.dayStart = book.equity;
    book.halt = false;
  }
  const bookStopped = book.stop;
  function perform(p, x, sell, budget, reason) {
    const { s } = x,
      { a, i } = frames[s],
      bar = a.bars[i],
      o = p.pos[s];
    const px =
      a.tick *
      (sell
        ? Math.floor((bar[1] * (1 - slip)) / a.tick + 1e-9)
        : Math.ceil((bar[1] * (1 + slip)) / a.tick - 1e-9));
    if (!(px > 0 && fills[s] > 0)) return;
    const headroom = Math.max(0, c.capital * 0.1 - (exposure[s] || 0));
    const target = sell ? Math.min(budget, o.qty * px) : Math.min(budget, p.cash / (1 + feeRate), headroom);
    let qty = Math.floor(Math.min(target, maxSize, fills[s]) / px / a.step + 1e-8) * a.step;
    qty = +Math.min(qty, sell ? o.qty : Infinity).toFixed(9);
    // Partial exits must leave a tradable remainder. Never discard dust.
    const reserve = Math.max(a.minQty, Math.ceil((2 * a.minValue) / px / a.step) * a.step);
    if (sell && qty < o.qty && o.qty - qty < reserve) qty = +Math.max(0, o.qty - reserve).toFixed(9);
    if (qty < a.minQty || qty * px + 1e-8 < a.minValue || (!sell && !o && qty < reserve)) return;
    const gross = qty * px,
      fee = feeRate * gross;
    let gain = null;
    if (sell) {
      const cost = (o.cost * qty) / o.qty;
      gain = gross - fee - cost;
      o.cost -= cost;
      o.qty = +(o.qty - qty).toFixed(9);
      p.cash += gross - fee;
      p.sells++;
      book.closed++;
      p.realized += gain;
      book.realized += gain;
      if (gain > 0) {
        p.wins++;
        book.wins++;
      }
      if (o.qty < a.step / 2) {
        delete p.pos[s];
        p.retry[s] = t + 4 * H;
      }
    } else {
      if (p.cash + 1e-7 < gross + fee) throw Error('超出可用模拟资金');
      const h = (p.pos[s] ??= { qty: 0, cost: 0, at: t, high: x.close });
      h.qty = +(h.qty + qty).toFixed(9);
      h.cost += gross + fee;
      p.cash -= gross + fee;
    }
    p.fees += fee;
    book.fees += fee;
    fills[s] -= gross;
    exposure[s] = Math.max(0, (exposure[s] || 0) + (sell ? -1 : 1) * qty * x.close);
    book.trades.push({
      t,
      s,
      k: p.k,
      side: sell ? '卖出' : '买入',
      qty,
      px: +px.toFixed(9),
      gross,
      fee,
      gain,
      reason,
    });
  }
  for (const p of book.parts)
    for (const [s, o] of Object.entries(p.pos)) {
      const x = last[s],
        cost = o.cost / o.qty;
      o.high = Math.max(o.high, x.close);
      let why = o.exit || '';
      if (bookStopped) why = '组合回撤保护';
      else if (x.close < cost * 0.94) why = '持仓保护';
      else if (t - o.at >= 72 * H) why = '持仓满 72 小时';
      else if (p.k === 0 && x.diff >= 0) why = '回到网格中线';
      else if (p.k === 1 && (x.rsi >= 55 || x.close >= x.mean)) why = '反弹离场';
      else if (p.k === 2 && (x.trend <= 0 || x.close <= o.high * 0.95)) why = '趋势转弱';
      else if (p.k === 3 && (t - book.start) % (24 * H) === 0 && !plans[3].some((y) => y.s === s))
        why = '轮动调出';
      if (why) {
        o.exit = why;
        perform(p, x, true, Infinity, why);
      } else if (p.k === 0 && o.qty * x.close - (slot * Math.max(1, x.levels)) / 3 >= slot * 0.22) {
        perform(p, x, true, o.qty * x.close - (slot * Math.max(1, x.levels)) / 3, '网格减仓');
      }
    }
  if (!bookStopped && !book.halt)
    for (const p of book.parts) {
      if (!p.seed || (p.k === 3 && (t - book.start) % (24 * H) !== 0)) continue;
      for (const x of plans[p.k]) {
        const o = p.pos[x.s];
        if (
          (p.retry[x.s] || 0) > t ||
          o?.exit ||
          (!o && Object.keys(p.pos).length >= 4) ||
          (o && p.k !== 0)
        )
          continue;
        const target = p.k ? slot : (slot * x.levels) / 3,
          amount = target - (o?.qty || 0) * x.close;
        if (!o || amount >= slot * 0.22)
          perform(p, x, false, amount, ['网格分层', 'RSI 超跌', '双均线趋势', '动量调入'][p.k]);
      }
    }
  for (const p of book.parts) {
    p.nav = p.cash;
    for (const [s, o] of Object.entries(p.pos)) {
      const { a, i } = frames[s];
      o.mark = a.bars[i][4];
      p.nav += o.qty * o.mark;
    }
    if (!Number.isFinite(p.nav) || p.cash < -0.0001) throw Error('账本不平');
  }
  book.end = t + H;
  book.equity = sum(book.parts.map((p) => p.nav));
  book.high = Math.max(book.high, book.equity);
  const loss = 1 - book.equity / book.high;
  book.dd = Math.max(book.dd, loss);
  if (book.equity <= 0.97 * book.dayStart) book.halt = true;
  if (loss >= 0.1) book.stop = true;
  const ref = frames.SPYBUSDT;
  if (ref && !book.base) book.base = ref.a.bars[ref.i][1];
  book.curve.push([
    book.end,
    book.equity,
    loss,
    ref && book.base ? (c.capital * ref.a.bars[ref.i][4]) / book.base : null,
  ]);
}
export function replay(m, days = 30, settings = {}) {
  if (![7, 14, 30].includes(days)) throw Error('回测天数无效');
  const len = days * 24,
    book = init(m.end - len * H, settings),
    frames = {};
  let continuous = 0;
  for (const [s, a] of Object.entries(m.assets)) {
    const reason = quality(a, m.end, len + WARM);
    if (!reason || reason === '杠杆或反向') continuous++;
    if (!reason) frames[s] = { a, i: a.bars.length - len };
  }
  for (let j = 0; j < len; j++) {
    step(book, frames);
    for (const f of Object.values(frames)) f.i++;
  }
  book.continuous = continuous;
  book.count = Object.keys(frames).length;
  return book;
}
export function advance(book, m) {
  if (book.end > m.end || book.end % H || m.end % H) throw Error('时间戳异常');
  const draft = JSON.parse(JSON.stringify(book));
  for (let t = book.end; t < m.end; t += H) {
    const frames = {};
    for (const [s, a] of Object.entries(m.assets)) {
      const i = a.bars.findIndex((r) => r[0] === t);
      if (i >= WARM) frames[s] = { a, i };
    }
    if (Object.keys(frames).length < Math.min(20, Object.keys(m.assets).length) * 0.9)
      throw Error('缺少足够的行情，暂停结算');
    step(draft, frames);
  }
  return draft;
}
