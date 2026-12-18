import { H, defaults, names, init, replay, advance, scan } from './engine.mjs';
import { clock, barsFor, tickers, universe } from './feed.mjs';
const hosted = document.documentElement.dataset.public === 'true';
const $ = (id) => document.getElementById(id),
  put = (id, s) => ($(id).textContent = s),
  html = (id, s) => ($(id).innerHTML = s);
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[x]
  );
const num = (v, n = 2) =>
    Number.isFinite(v)
      ? v.toLocaleString('en-US', { minimumFractionDigits: n, maximumFractionDigits: n })
      : '—',
  sign = (v, n = 2) => (v > 0 ? '+' : '') + num(v, n),
  pct = (v) => (Number.isFinite(v) ? sign(v) + '%' : '—'),
  tone = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : 'neutral');
const money = (x) => num(x, x < 1 ? 5 : x < 20 ? 3 : 2),
  short = (s) => s.slice(0, -4);
const volume = (x) => (x >= 1e8 ? num(x / 1e8, 2) + ' 亿' : x >= 1e4 ? num(x / 1e4, 1) + ' 万' : num(x, 0));
const fmt = (t, hm = true) =>
  t
    ? new Date(t + 8 * H)
        .toISOString()
        .slice(5, hm ? 16 : 10)
        .replace('-', '/')
        .replace('T', ' ')
    : '—';
const glyphs = ['#ab9cf9', '#ffbd7d', '#79bbff', '#6ce1c1'],
  dot = (x, v) => '<span class="' + tone(v) + '">' + x + '</span>';
const active = (id, key, v) =>
  $(id)
    .querySelectorAll('[data-' + key + ']')
    .forEach((n) => n.setAttribute('aria-pressed', String(n.dataset[key] === String(v))));
const btn = (id, f) => ($(id).onclick = f);
const settingCopy = (c) => ({ ...c, enabled: [...c.enabled] });
let config = settingCopy(defaults),
  days = 30,
  page = 'test',
  log = 'test',
  mode = 'ret',
  base = true,
  filter = 'all',
  sleeve = -1,
  marketPage = 0,
  tradePage = 0,
  sort = 'volume',
  reverse = true;
let m,
  live,
  book,
  paper,
  universe0,
  view,
  marks = {},
  status = '',
  asOf = 0,
  refMap = {},
  fxData = [],
  busy = false,
  newCount = 0,
  conn,
  feedNote = '',
  chartState,
  lastSync = 0;
const rules = [
  '以 24 小时均价为中线。每档间距取 1.2% 与相对标准差的 0.75 倍中较大者，最多三档。价格回到中线后退出。',
  '14 小时简单 RSI 低于 30 且收盘价跌破均价下方 1.8 个标准差时筛选。RSI 回升到 55 或价格回到均价时退出。',
  '12 小时与 36 小时指数均线差超过 0.3%，收盘价高于短均线、24 小时动量为正且 RSI 低于 76 时筛选。均线反转或自高位回撤 5% 时退出。',
  '每 24 小时按过去 24 小时和 72 根 K 线间的动量排序，权重 55% 和 45%。筛选长短动量均为正、价格高于长均线的前四名。',
];
const useBook = () => (page === 'paper' || (page === 'fills' && log === 'paper') ? paper : book);
function toast(s) {
  $('notice').hidden = !s;
  put('notice', s);
}
function open(title, s) {
  put('dialogTitle', title);
  $('settings').hidden = true;
  $('detail').hidden = false;
  html('detail', s);
  if (!$('dialog').open) $('dialog').showModal();
  $('dialog').scrollTop = 0;
}
const pairLine = (a, b) => '<div class="row"><span class="muted">' + a + '</span><b>' + b + '</b></div>';
function about() {
  open(
    '策略与数据说明',
    (m.demo
      ? '<p>本次为离线演示，标的、报价和所有盈亏均由本地生成。下列行情来源与时序说明适用于公开行情模式。</p>'
      : '') +
      '<h3>模拟账户和组合回测</h3><p>模拟账户从北京时间 ' +
      fmt(m.start) +
      ' 以 10,000 USDT 空仓开始，首根完整小时 K 线在 ' +
      fmt(m.start + H) +
      ' 结束。网页根据币安已收盘小时线独立复算。若行情延迟或数据被修订，结果可能不同。公开版仅在本浏览器保存模拟起点，超过 30 天后再次打开将开始新周期。</p>' +
      '<p>回测是截至 ' +
      fmt(m.end) +
      ' 的固定历史样本。取当时可交易的 ' +
      Object.keys(m.assets).length +
      ' 个 bStocks/USDT 交易对。剔除区间加 72 小时预热中有断档、历史不足及已识别杠杆或反向产品的标的，存在样本选择和幸存者偏差。未复原已下架标的、分红及历史最小订单规则。行情扫描和模拟账户使用固定的初始名单及默认参数，回测参数仅影响历史回测。</p>' +
      '<h3>成交和风险控制</h3><p>信号只看已收盘的小时线，模拟按下一小时开盘价加不利滑点，按报价步长向不利方向取整。该小时收盘后才记入账本。成交额不超过上一小时与执行小时较小成交额的 0.5%，不模拟逐笔排队。回测不使用当前盘口判断过去的成交。</p>' +
      '<p>默认单边费率和滑点各 0.10%。每笔最多初始本金的 5%，同一标的新增仓位按前收盘估值控制在 10% 内。各策略最多同时持有 4 个标的，仅做多，不借币。默认近 24 小时成交额至少 10 万 USDT，上小时至少 500 USDT，24 小时涨跌幅绝对值低于 30%。</p>' +
      '<p>按小时收盘检查，单仓亏损 6% 或持有满 72 小时后尝试退出。北京时间当日亏损达 3% 暂停开仓，组合回撤达 10% 停止开仓并逐步退出。成交受流动性限制，阈值不保证实际亏损上限。回撤按每小时净值相对历史峰值计算，胜率按净盈利的卖出笔数计算。</p>' +
      names.map((n, k) => '<h3>' + n + '</h3><p>' + rules[k] + '</p>').join('') +
      '<h3>行情来源</h3><p><a target="_blank" rel="noopener" href="https://www.binance.com/zh-CN/bstocks-landing">币安 bStocks</a> 现货目录、公开 K 线和盘口。基准为同期持有 SPYB 的价格涨跌幅，不含交易成本。美股参考来自腾讯行情，以 USDC/USDT 中间价近似美元折算。参考价格可能延迟，未校正公司行为，折溢价只供观察。</p>'
  );
}
function rerun() {
  book = replay(m, days, config);
  tradePage = 0;
  render();
}
function fillParams(c) {
  const f = $('settings').elements;
  f.capital.value = c.capital;
  f.fee.value = (c.fee / 100).toFixed(2);
  f.slip.value = (c.slip / 100).toFixed(2);
  f.liquidity.value = c.liquidity;
  html(
    'toggles',
    names
      .map(
        (n, k) =>
          '<label><input type="checkbox" value="' +
          k +
          '" ' +
          (c.enabled.includes(k) ? 'checked' : '') +
          '>' +
          n +
          '</label>'
      )
      .join('')
  );
  put('formMsg', '');
}
btn('tune', () => {
  if (!book) return;
  open('回测参数', '');
  $('settings').hidden = false;
  $('detail').hidden = true;
  fillParams(config);
});
btn('reset', () => fillParams(defaults));
btn('close', () => $('dialog').close());
btn('how', () => m && about());
btn('about', () => m && about());
$('settings').onsubmit = (e) => {
  e.preventDefault();
  const f = e.target.elements;
  const c = {
    capital: +f.capital.value,
    fee: +f.fee.value * 100,
    slip: +f.slip.value * 100,
    liquidity: +f.liquidity.value,
    enabled: [...$('toggles').querySelectorAll(':checked')].map((x) => +x.value),
  };
  if (!c.enabled.length) {
    put('formMsg', '请至少选择一个策略。');
    return;
  }
  try {
    const b = replay(m, days, c);
    config = c;
    book = b;
    page = 'test';
    $('dialog').close();
    render();
  } catch (err) {
    put('formMsg', err.message);
  }
};
function render() {
  if (!book) return;
  $('screen').hidden = false;
  $('loading').hidden = true;
  const b = useBook(),
    test = page === 'test',
    on = page === 'paper',
    mk = page === 'market',
    tr = page === 'fills';
  put('title', { test: '多策略组合', paper: '模拟账户', market: '行情扫描', fills: '成交记录' }[page]);
  put(
    'subtitle',
    test
      ? fmt(b.start) + ' – ' + fmt(b.end) + ' · ' + b.count + ' 个标的 · 1 小时'
      : on
        ? '独立复算 · 起点 ' +
          fmt(b.start) +
          ' · ' +
          (b.end === b.start ? '等待首小时结算 · ' + fmt(b.start + H) : '已结算至 ' + fmt(b.end))
        : mk
          ? (m.demo ? '合成行情 · ' : '币安现货 · ') +
            Object.keys(m.assets).length +
            ' 个 USDT 交易对 · ' +
            fmt(asOf)
          : '成交时间按执行小时起点显示 · ' + fmt(b.start) + ' – ' + fmt(b.end)
  );
  active('nav', 'page', page);
  active('period', 'days', days);
  active('journal', 'log', log);
  for (const [id, v] of Object.entries({
    overview: test || on,
    period: test,
    journal: tr,
    refresh: (mk || on) && !m.demo,
    scan: test || mk,
    positions: on,
    audit: on && !m.demo && !hosted,
    transactions: tr,
  }))
    $(id).hidden = !v;
  toast(on || mk || (tr && log === 'paper') ? status : '');
  if (test || on) {
    put('eqLabel', test ? '期末净值 · USDT' : '模拟净值 · USDT');
    put('value', num(b.equity));
    const p = (b.equity / b.c.capital - 1) * 100;
    put('pct', pct(p));
    $('pct').className = 'pill ' + tone(p);
    html(
      'mini',
      [
        ['净盈亏', dot(sign(b.equity - b.c.capital), p)],
        ['最大回撤', b.dd ? num(b.dd * 100) + '%' : '0.00%'],
        ['卖出胜率', b.closed ? num((100 * b.wins) / b.closed, 1) + '%' : '—'],
      ]
        .map(([k, v]) => '<div><small>' + k + '</small><b>' + v + '</b></div>')
        .join('')
    );
    html(
      'under',
      [
        '本金 ' + num(b.c.capital, 0),
        '成交 ' + num(b.trades.length, 0) + ' 笔',
        '手续费 ' + num(b.fees) + ' USDT',
      ]
        .map((x) => '<span>' + x + '</span>')
        .join('')
    );
    const max = Math.max(1, ...b.parts.map((s) => Math.abs(s.nav - s.seed)));
    html(
      'parts',
      b.parts
        .map((p) => {
          const v = p.nav - p.seed;
          return (
            '<button class="part" data-part="' +
            p.k +
            '"><div class="row"><strong>' +
            p.name +
            '</strong>' +
            dot(p.seed ? sign(v) : '未启用', v) +
            '</div><div class="track"><i style="--tone:var(--' +
            tone(v) +
            ');width:' +
            (Math.abs(v) * 100) / max +
            '%"></i></div><div class="row"><small>' +
            p.sells +
            ' 笔卖出</small><small>' +
            (p.seed ? pct((100 * v) / p.seed) : '—') +
            '</small></div></button>'
          );
        })
        .join('')
    );
    html(
      'risk',
      '<b>' +
        (test
          ? '回测样本 ' + b.count + ' / ' + Object.keys(m.assets).length
          : b.stop
            ? '组合回撤保护'
            : b.halt
              ? '日内暂停开仓'
              : '按小时模拟 · 无实盘权限') +
        '</b>' +
        (test
          ? '单边费率 ' + num(b.c.fee / 100) + '% · 滑点 ' + num(b.c.slip / 100) + '%'
          : '可用资金 ' + num(b.parts.reduce((s, p) => s + p.cash, 0)) + ' USDT')
    );
    draw();
  }
  if (hosted && !m.demo) {
    const fallback = m.catalogFallback ? '部分交易对信息采用 2026/12/18 的公开目录。' : '';
    const note =
      (on || (tr && log === 'paper') ? '本浏览器独立模拟，仅保存起点，未连接私人账本。' : '') + fallback;
    $('hostingNote').hidden = !note;
    put('hostingNote', note);
  }
  if (mk || test) marketTable();
  if (on) positions(b);
  if (tr) transactions();
}
function draw() {
  if (!book || $('overview').hidden) return;
  const b = useBook(),
    dd = mode === 'dd',
    w = $('canvas').clientWidth,
    h = $('canvas').clientHeight;
  if (!w) return;
  put('seriesLabel', dd ? '组合回撤' : '组合收益');
  $('seriesLabel').style.setProperty('--accent', dd ? '#ff8894' : '#dafa80');
  $('tip').hidden = true;
  active('modes', 'mode', mode);
  $('benchmark').disabled = dd;
  $('benchmark').setAttribute('aria-pressed', String(!dd && base));
  if (b.curve.length < 2) {
    chartState = null;
    html(
      'canvas',
      '<div class="empty" style="height:100%">等待首个完整小时结算<br>有数据后生成净值曲线</div>'
    );
    return;
  }
  const series = b.curve.map(([t, v, d, r]) => [
    t,
    dd ? -d * 100 : (v / b.c.capital - 1) * 100,
    r ? (r / b.c.capital - 1) * 100 : 0,
  ]);
  const hasBenchmark = b.curve.length > 1 && b.curve.every((r) => Number.isFinite(r[3]));
  $('benchmark').disabled = dd || !hasBenchmark;
  $('benchmark').setAttribute('aria-pressed', String(!dd && base && hasBenchmark));
  $('benchmark').textContent = m.demo ? '合成基准' : hasBenchmark ? 'SPYB 基准' : '无基准数据';
  const compare = !dd && base && hasBenchmark,
    all = series.flatMap((x) => (compare ? [x[1], x[2]] : [x[1]]));
  let hi = Math.max(0, ...all),
    lo = Math.min(0, ...all),
    tick = Math.max(0.01, Math.ceil((hi - lo) * 2.5) / 10);
  hi = Math.ceil(hi / tick) * tick;
  lo = Math.floor(lo / tick) * tick;
  if (hi <= lo) hi = lo + 0.1;
  const width = w - 58,
    X = (i) => +(3 + (i * width) / (series.length - 1)).toFixed(2),
    Y = (x) => +(9 + ((h - 37) * (hi - x)) / (hi - lo)).toFixed(2);
  const col = dd ? '#ff8894' : '#dafa80',
    path = (k) => series.map((x, i) => (i ? 'L' : 'M') + X(i) + ' ' + Y(x[k])).join(' ');
  let svg =
    '<svg viewBox="0 0 ' +
    w +
    ' ' +
    h +
    '"><defs><linearGradient id="shade" x1="0" x2="0" y1="0" y2="1"><stop stop-color="' +
    col +
    '" stop-opacity=".17"/><stop offset="1" stop-color="' +
    col +
    '" stop-opacity=".01"/></linearGradient></defs>';
  const ticks = Math.max(1, Math.min(6, Math.round((hi - lo) / tick)));
  for (let i = 0; i <= ticks; i++) {
    const v = hi - ((hi - lo) * i) / ticks,
      y = Y(v);
    svg +=
      '<path d="M3 ' +
      y +
      'h' +
      width +
      '" stroke="' +
      (Math.abs(v) < 0.001 ? '#455160' : '#2a343e') +
      '" stroke-dasharray="3 4"/><text x="' +
      (w - 1) +
      '" y="' +
      (y + 4) +
      '" text-anchor="end">' +
      num(Math.abs(v) < 0.0001 ? 0 : v, tick < 0.1 ? 2 : 1) +
      '%</text>';
  }
  const count = Math.min(series.length - 1, w < 470 ? 3 : 5);
  for (let i = 0; i <= count; i++) {
    const j = Math.round((i * (series.length - 1)) / count);
    if (i && j === Math.round(((i - 1) * (series.length - 1)) / count)) continue;
    svg +=
      '<text x="' +
      X(j) +
      '" y="' +
      (h - 2) +
      '" text-anchor="' +
      (!i ? 'start' : i === count ? 'end' : 'middle') +
      '">' +
      (series.length < 25 ? fmt(series[j][0]).slice(-5) : fmt(series[j][0], false)) +
      '</text>';
  }
  const line = path(1);
  svg +=
    '<path d="' + line + ' L' + (width + 3) + ' ' + (h - 28) + 'L3 ' + (h - 28) + 'Z" fill="url(#shade)"/>';
  if (compare)
    svg +=
      '<path d="' +
      path(2) +
      '" fill="none" stroke="#91a7ff" stroke-dasharray="5 4" stroke-width="1.4" opacity=".87"/>';
  svg +=
    '<path d="' +
    line +
    '" fill="none" stroke="' +
    col +
    '" stroke-width="2" stroke-linejoin="round"/><circle cx="' +
    (width + 3) +
    '" cy="' +
    Y(series.at(-1)[1]) +
    '" r="3.4" fill="' +
    col +
    '"/></svg>';
  html('canvas', svg);
  chartState = { series, w, X, compare, index: series.length - 1 };
}
function tip(i) {
  const a = chartState;
  if (!a) return;
  i = Math.min(a.series.length - 1, Math.max(i, 0));
  a.index = i;
  const r = a.series[i];
  html('tip', fmt(r[0]) + '<br>组合 ' + pct(r[1]) + (a.compare ? '<br>基准 ' + pct(r[2]) : ''));
  $('tip').hidden = false;
  $('tip').style.top = '10px';
  $('tip').style.left = Math.max(4, Math.min(a.w - $('tip').offsetWidth - 4, a.X(i) - 62)) + 'px';
}
$('chart').onpointermove = (e) => {
  if (chartState)
    tip(
      Math.round(
        ((e.clientX - $('chart').getBoundingClientRect().left - 3) / (chartState.w - 58)) *
          (chartState.series.length - 1)
      )
    );
};
$('chart').onpointerleave = () => ($('tip').hidden = true);
$('chart').onkeydown = (e) => {
  if (chartState && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
    e.preventDefault();
    tip(chartState.index + (e.key === 'ArrowLeft' ? -1 : 1));
  }
};
new ResizeObserver(draw).observe($('canvas'));
function spark(a, large = false) {
  if (a.bars.length < 2) return '<small>样本不足</small>';
  const p = a.bars.slice(-48).map((r) => r[4]),
    l = Math.min(...p),
    h = Math.max(...p),
    w = large ? 380 : 96,
    d = large ? 95 : 36;
  const path = p
    .map(
      (n, i) =>
        (i ? 'L' : 'M') +
        (2 + ((w - 4) * i) / (p.length - 1)).toFixed(1) +
        ' ' +
        (d - 3 - ((d - 6) * (n - l)) / (h - l || 1)).toFixed(1)
    )
    .join('');
  return (
    '<svg width="' +
    w +
    '" height="' +
    d +
    '" viewBox="0 0 ' +
    w +
    ' ' +
    d +
    '" preserveAspectRatio="none" aria-label="最近 48 根小时线"><path d="' +
    path +
    '" fill="none" stroke="var(--' +
    (p.at(-1) >= p[0] ? 'pos' : 'neg') +
    ')" stroke-width="' +
    (large ? 2 : 1.5) +
    '" stroke-linejoin="round"/></svg>'
  );
}
const table = (head, rows, msg = '没有匹配的记录') =>
  rows.length
    ? '<div class="scroll"><table><thead><tr>' +
      head.map((s) => '<th>' + s + '</th>').join('') +
      '</tr></thead><tbody>' +
      rows.join('') +
      '</tbody></table></div>'
    : '<div class="empty">' + msg + '</div>';
function pager(id, n, i, len) {
  $(id).hidden = n <= len;
  html(
    id,
    '<span>共 ' +
      n +
      ' 条 · ' +
      (i + 1) +
      ' / ' +
      Math.ceil(n / len) +
      '</span><button class="btn" data-pg="-1" ' +
      (!i ? 'disabled' : '') +
      '>上一页</button><button class="btn" data-pg="1" ' +
      ((i + 1) * len >= n ? 'disabled' : '') +
      '>下一页</button>'
  );
}
function bias(s, q) {
  const ref = refMap[s],
    fx = fxData;
  if (
    !ref ||
    !fx?.length ||
    !q ||
    Math.abs(asOf - q[5]) > 120000 ||
    Math.abs(ref[1] - q[5]) > 120000 ||
    Math.abs(ref[1] - fx[1]) > 120000 ||
    ref[0] <= 0 ||
    fx[0] <= 0
  )
    return null;
  const ratio = q[0] / (ref[0] * fx[0]);
  return Math.abs(ratio - 1) > 0.25 ? null : 100 * (ratio - 1);
}
const badges = (s) => {
  const { skip, tags } = view.by[s];
  return tags.length
    ? tags
        .map((k) => '<span class="signal" style="--tone:' + glyphs[k] + '">' + names[k] + '</span>')
        .join('')
    : '<small>' + (skip || '观察') + '</small>';
};
function marketTable() {
  if (!m || $('scan').hidden || !view) return;
  const subset = page === 'test',
    spread = filter === 'spread',
    q = $('search').value.trim().toUpperCase();
  active('filters', 'filter', filter);
  const all = Object.entries(live.assets).map(([s, a]) => {
    const quote = marks[s],
      gap = bias(s, quote),
      [price, change, volume, bid, ask, time] = quote;
    return {
      s,
      a,
      price,
      change,
      volume,
      gap,
      bid,
      ask,
      time,
      depth: ask >= bid && bid > 0 ? 100 * (ask / bid - 1) : null,
    };
  });
  let list = all.filter(
    (x) =>
      (!q || (x.s + ' ' + x.a.name).toUpperCase().includes(q)) &&
      (filter === 'all' || (spread ? x.gap != null : view.by[x.s].tags.length))
  );
  list.sort(
    (a, b) =>
      (reverse ? -1 : 1) *
      (sort === 's'
        ? a.s.localeCompare(b.s)
        : sort === 'gap'
          ? Math.abs(a.gap) - Math.abs(b.gap)
          : (a[sort] ?? -Infinity) - (b[sort] ?? -Infinity))
  );
  const len = subset ? 6 : 15;
  marketPage = Math.max(0, Math.min(Math.ceil(list.length / len) - 1, marketPage));
  if (subset) marketPage = 0;
  let visible = list.slice(marketPage * len, (marketPage + 1) * len);
  const focused = document.activeElement;
  const elem = $('marketTable').querySelector('.scroll'),
    left = elem?.scrollLeft || 0;
  const sortBtn = (k, t) =>
    '<button data-sort="' +
    k +
    '" aria-pressed="' +
    (sort === k) +
    '">' +
    t +
    (sort === k ? (reverse ? ' ↓' : ' ↑') : '') +
    '</button>';
  put('cover', all.length + ' 对');
  put('stamp', fmt(asOf) + ' · ' + feedNote);
  put('mobileQuote', fmt(asOf) + ' · ' + feedNote);
  $('more').hidden = !subset;
  put(
    'quoteNote',
    spread
      ? '参考美股价 × USDC/USDT 中间价，时间差不超过 2 分钟。仅作观察，不计入模拟收益。'
      : (subset ? '' : feedNote + ' · ') +
          '信号截至 ' +
          fmt(live.end) +
          '，候选不等于已成交。' +
          (newCount ? '另有 ' + newCount + ' 个新交易对待加入样本。' : '')
  );
  const rows = visible.map(
    ({ s, a, price, change, volume: v, gap, bid, ask, time, depth }) =>
      '<tr><td><button class="openRow" data-symbol="' +
      s +
      '"><span class="initial" style="--tone:' +
      glyphs[short(s).charCodeAt(0) % 4] +
      '">' +
      short(s).slice(0, 2) +
      '</span><span><strong>' +
      short(s) +
      '</strong><small>' +
      esc(a.name) +
      '</small></span></button></td>' +
      '<td>' +
      money(price) +
      (asOf - time > 120000 ? '<small>旧报价</small>' : '') +
      '</td>' +
      (spread
        ? '<td>' +
          dot(pct(gap), gap) +
          '</td><td>' +
          money(refMap[s][0]) +
          '</td><td>' +
          fmt(refMap[s][1]) +
          '</td>'
        : '<td>' +
          dot(pct(change), change) +
          '</td><td class="optional">' +
          spark(a) +
          '</td><td>' +
          volume(v) +
          '</td>') +
      '<td>' +
      (depth === null ? '—' : num(depth, 3) + '%') +
      '</td><td>' +
      badges(s) +
      '</td></tr>'
  );
  const head = [
    sortBtn('s', '交易对'),
    sortBtn('price', '价格 USDT'),
    ...(spread
      ? [sortBtn('gap', '折溢价'), '美股 USD', '参考时间']
      : [sortBtn('change', '24h 涨跌'), '48h 走势', sortBtn('volume', '24h 成交额')]),
    sortBtn('depth', '买卖价差'),
    '策略候选',
  ];
  html(
    'marketTable',
    table(
      head,
      rows,
      spread
        ? '未找到时间对齐的美股参考价。美股休市、报价延迟或数据源不可用时暂停比较。'
        : '没有匹配的交易对'
    )
  );
  const container = $('marketTable').querySelector('.scroll');
  if (container) {
    if (!spread) container.querySelector('th:nth-child(4)').classList.add('optional');
    container.scrollLeft = left;
  }
  if (focused?.dataset?.symbol)
    container
      ?.querySelector('[data-symbol="' + focused.dataset.symbol + '"]')
      ?.focus({ preventScroll: true });
  pager('marketPager', list.length, marketPage, len);
  if (subset) $('marketPager').hidden = true;
}
function details(s) {
  const a = live.assets[s],
    q = marks[s],
    { x, skip, tags } = view.by[s],
    ref = bias(s, q);
  open(
    short(s) + ' / USDT',
    '<p>' +
      esc(a.name) +
      ' · ' +
      fmt(q[5]) +
      '</p>' +
      badges(s) +
      spark(a, true) +
      pairLine('最新价（USDT）', money(q[0])) +
      pairLine('买一 / 卖一', money(q[3]) + ' / ' + money(q[4])) +
      pairLine('24 小时成交额', volume(q[2]) + ' USDT') +
      pairLine('RSI 14', num(x?.rsi, 1)) +
      pairLine('24 小时均价', money(x?.mean)) +
      pairLine('美股参考（USD）', ref == null ? '未对齐' : money(refMap[s][0])) +
      pairLine('折溢价', ref == null ? '—' : dot(pct(ref), ref)) +
      '<p>信号截至 ' +
      fmt(live.end) +
      '。' +
      (skip
        ? '该标的当前仅观察。'
        : tags.length
          ? tags.map((k) => rules[k]).join(' ')
          : '未进入本小时候选。') +
      '</p>'
  );
}
function positions(b) {
  const rows = b.parts.flatMap((p) =>
    Object.entries(p.pos).map(
      ([s, o]) =>
        '<tr><td>' +
        short(s) +
        '</td><td>' +
        p.name +
        '</td><td>' +
        o.qty +
        '</td><td>' +
        money(o.cost / o.qty) +
        '</td><td>' +
        money(o.mark) +
        '</td><td>' +
        dot(sign(o.mark * o.qty - o.cost), o.mark * o.qty - o.cost) +
        '</td></tr>'
    )
  );
  html(
    'positions',
    '<div class="row"><h2>模拟持仓 <small>' +
      rows.length +
      ' 项</small></h2><button class="bare slim" data-record="paper">查看成交</button></div>' +
      table(
        ['交易对', '策略', '数量', '平均成本', '结算价', '浮动盈亏'],
        rows,
        '当前空仓。仅按已收盘的小时线结算。'
      )
  );
}
function filtered() {
  const q = $('fillSearch').value.trim().toUpperCase();
  return useBook()
    .trades.filter((t) => (sleeve < 0 || t.k === sleeve) && t.s.includes(q))
    .reverse();
}
function transactions() {
  const a = filtered(),
    len = 16;
  active('sleeve', 'k', sleeve);
  tradePage = Math.max(0, Math.min(tradePage, Math.ceil(a.length / len) - 1));
  put('journalCount', a.length + ' 笔');
  const rows = a
    .slice(tradePage * len, (tradePage + 1) * len)
    .map(
      (x) =>
        '<tr><td><strong>' +
        short(x.s) +
        '</strong><small>' +
        fmt(x.t) +
        '</small></td><td>' +
        dot(x.side, x.side === '买入' ? 1 : -1) +
        '</td><td>' +
        names[x.k] +
        '</td><td>' +
        x.px +
        '</td><td>' +
        x.qty +
        '</td><td>' +
        num(x.gross) +
        '</td><td>' +
        num(x.fee, 4) +
        '</td><td>' +
        (x.gain === null ? '—' : dot(sign(x.gain), x.gain)) +
        '</td><td>' +
        x.reason +
        '</td></tr>'
    );
  html(
    'tradeTable',
    table(
      ['交易对 / 北京时间', '操作', '策略', '执行价', '数量', '金额', '手续费', '已实现盈亏', '触发条件'],
      rows,
      '暂无对应的模拟成交'
    )
  );
  pager('tradePager', a.length, tradePage, len);
  $('download').disabled = !a.length;
}
btn('download', () => {
  const data = [
    [
      '北京时间',
      '交易对',
      '策略',
      '操作',
      '执行价',
      '数量',
      '成交额USDT',
      '手续费USDT',
      '已实现盈亏USDT',
      '原因',
    ],
    ...filtered().map((t) => [
      new Date(t.t + 8 * H).toISOString().slice(0, 16).replace('T', ' '),
      t.s,
      names[t.k],
      t.side,
      t.px,
      t.qty,
      t.gross.toFixed(6),
      t.fee.toFixed(6),
      t.gain?.toFixed(6) ?? '',
      t.reason,
    ]),
  ];
  const url = URL.createObjectURL(
    new Blob(['\uFEFF' + data.map((r) => r.join(',')).join('\r\n')], { type: 'text/csv;charset=UTF-8' })
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'bStocks-' + log + '-' + useBook().end + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
function showPart(k) {
  const b = useBook(),
    p = b.parts[k];
  open(
    p.name,
    '<p>' +
      rules[k] +
      '</p>' +
      pairLine('分配本金', num(p.seed)) +
      pairLine('策略净值', num(p.nav)) +
      pairLine('已实现盈亏', sign(p.realized)) +
      pairLine('浮动盈亏', sign(p.nav - p.seed - p.realized)) +
      pairLine('累计手续费', num(p.fees)) +
      pairLine('盈利卖出 / 全部卖出', p.wins + ' / ' + p.sells) +
      '<div class="modalActions"><button class="btn ok" data-record="' +
      (page === 'paper' ? 'paper' : 'test') +
      '" data-scope="' +
      k +
      '">查看策略成交</button></div>'
  );
}
function goto(next) {
  if (!book) return;
  if (next === 'fills' && page !== 'fills') {
    log = page === 'paper' ? 'paper' : 'test';
    sleeve = -1;
    tradePage = 0;
    $('fillSearch').value = '';
  }
  page = next;
  marketPage = 0;
  mode = 'ret';
  render();
  window.scrollTo(0, 0);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !book) return;
  const d = b.dataset;
  if (d.page) goto(d.page);
  if (d.days) {
    days = +d.days;
    rerun();
  }
  if (d.mode) {
    mode = d.mode;
    draw();
  }
  if (d.part) showPart(+d.part);
  if (d.symbol) details(d.symbol);
  if (d.record) {
    $('dialog').close();
    goto('fills');
    log = d.record;
    sleeve = d.scope !== undefined ? +d.scope : -1;
    render();
  }
  if (d.log) {
    log = d.log;
    tradePage = 0;
    render();
  }
  if (d.k) {
    sleeve = +d.k;
    tradePage = 0;
    transactions();
  }
  if (d.filter) {
    filter = d.filter;
    sort = filter === 'spread' ? 'gap' : 'volume';
    marketPage = 0;
    reverse = true;
    marketTable();
  }
  if (d.sort) {
    reverse = sort === d.sort ? !reverse : true;
    sort = d.sort;
    marketPage = 0;
    marketTable();
  }
  if (d.pg) {
    const trade = page === 'fills';
    if (trade) {
      tradePage += +d.pg;
      transactions();
    } else {
      marketPage += +d.pg;
      marketTable();
    }
    $(trade ? 'transactions' : 'scan').scrollIntoView({ block: 'start' });
  }
});
btn('benchmark', () => {
  base = !base;
  draw();
});
btn('more', () => goto('market'));
$('search').oninput = () => {
  marketPage = 0;
  marketTable();
};
$('fillSearch').oninput = () => {
  tradePage = 0;
  transactions();
};
$('upload').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    if (file.size > 10000000) throw Error();
    const { revision, book: b, updated } = JSON.parse(await file.text());
    if (
      revision !== 1 ||
      b.start !== m.start ||
      b.c.capital !== 10000 ||
      ![b.end, b.equity, b.dd, updated].every(Number.isFinite)
    )
      throw Error();
    const cmp =
      b.end !== paper.end
        ? '结算时点不同'
        : Math.abs(b.equity - paper.equity) < 0.005 && Math.abs(b.dd - paper.dd) < 1e-7
          ? '净值及最大回撤一致'
          : '数据有差异，请按后台账本核查';
    put('auditResult', '文件记录于 ' + fmt(updated) + '，净值 ' + num(b.equity) + ' USDT。' + cmp + '。');
  } catch {
    put('auditResult', '无法核验文件，请选择此模拟服务的 state.json。');
  }
  e.target.value = '';
};
async function references() {
  // US Eastern quotes only. Reject out-of-session and unaligned timestamps.
  const valid = Object.keys(universe0)
    .filter((s) => !universe0[s].name.includes('- HK ') && s !== 'BRKBBUSDT')
    .map((s) => s.slice(0, -5));
  const zone = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const offset = zone.format(asOf).replace(' ', 'T');
  const diff = Date.parse(offset + 'Z') - Math.floor(asOf / 1000) * 1000;
  const refs = {};
  for (let i = 0; i < valid.length; i += 40) {
    try {
      const url =
        'https://qt.gtimg.cn/q=' +
        valid
          .slice(i, i + 40)
          .map((s) => 'us' + s)
          .join(',');
      const r = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(9000) });
      if (!r.ok) continue;
      const lines = new TextDecoder('gb18030').decode(await r.arrayBuffer()).split('\n');
      for (const line of lines) {
        const g = /^v_us([A-Z0-9]+)="([^"]+)";$/.exec(line.trim());
        if (!g) continue;
        const id = g[1],
          a = g[2].split('~'),
          s = id + 'BUSDT';
        if (!valid.includes(id) || a[35] !== 'USD' || !a[2].startsWith(id + '.') || !(+a[3] > 0)) continue;
        const local = Date.parse(a[30].replace(' ', 'T') + 'Z'),
          mins = (local % 86400000) / 60000;
        if (mins >= 570 && mins <= 960 && Math.abs(local - diff - asOf) < 120000)
          refs[s] = [+a[3], local - diff];
      }
    } catch {}
  }
  if (Object.keys(refs).length) {
    refMap = refs;
    marketTable();
  }
}
function ws() {
  if (conn || document.hidden) return;
  try {
    conn = new WebSocket('wss://data-stream.binance.vision/ws');
    conn.onopen = () =>
      conn?.send(
        JSON.stringify({
          method: 'SUBSCRIBE',
          params: [...Object.keys(universe0), 'USDCUSDT'].map((s) => s.toLowerCase() + '@ticker'),
          id: 1,
        })
      );
    conn.onmessage = (e) => {
      const x = JSON.parse(e.data);
      if (x.e !== '24hrTicker' || Math.abs(Date.now() - x.E) > 120000) return;
      const q = [+x.c, +x.P, +x.q, +x.b, +x.a, x.E, +x.B, +x.A];
      if (!q.every(Number.isFinite) || q[0] <= 0 || q[3] <= 0 || q[4] < q[3]) return;
      if (x.s === 'USDCUSDT') fxData = [(q[3] + q[4]) / 2, x.E];
      else if (marks[x.s] && x.E > marks[x.s][5]) {
        marks[x.s] = q;
        asOf = Math.max(asOf, x.E);
        feedNote = '实时推送';
      }
    };
    conn.onclose = () => {
      conn = null;
      if (feedNote === '实时推送') feedNote = '定时读取';
    };
  } catch {
    conn = null;
  }
}
async function sync() {
  if (busy || !m || m.demo || document.hidden) return;
  busy = true;
  $('refresh').disabled = true;
  put('refresh', '更新中…');
  try {
    const now = await clock(),
      end = Math.floor((now - 30000) / H) * H;
    if (!lastSync || now - lastSync > 6 * H) {
      lastSync = now;
      universe()
        .then((d) => {
          newCount = Object.keys(d).filter((s) => !universe0[s]).length;
        })
        .catch(() => {});
    }
    const quotes = await tickers([...Object.keys(universe0), 'USDCUSDT']);
    const usable = Object.keys(universe0).filter(
      (s) => quotes[s]?.[0] > 0 && Math.abs(quotes[s][5] - now) < 120000
    );
    if (usable.length < Object.keys(universe0).length * 0.8) throw Error('报价时间异常');
    for (const s of usable) if (quotes[s][5] > marks[s][5]) marks[s] = quotes[s];
    asOf = Math.max(now, ...usable.map((s) => marks[s][5]));
    feedNote = conn?.readyState === 1 ? '实时行情' : '定时读取';
    const q = quotes.USDCUSDT;
    if (q?.[3] > 0 && q[4] >= q[3]) fxData = [(q[3] + q[4]) / 2, q[5]];
    marketTable();
    void references();
    ws();
    status = '';
    if (end > live.end || end > paper.end) {
      let baseEnd = Math.max(paper.start, paper.end),
        next = Math.min(end, baseEnd + 900 * H);
      do {
        const progress = (a, b) => {
          if (a % 8 === 0) put('refresh', a + ' / ' + b);
        };
        const delta = await barsFor(universe0, next, 72 + Math.max(0, (next - baseEnd) / H), progress, 5);
        if (next > paper.end) {
          paper = advance(paper, delta);
        }
        live = delta;
        view = scan(live);
        baseEnd = next;
        next = Math.min(end, baseEnd + 900 * H);
      } while (next > baseEnd);
    }
  } catch {
    status = '部分行情暂不可用。仅显示已有数据，不以缺失行情补造模拟成交。';
    if (Date.now() - asOf > 120000) feedNote = '历史快照';
  } finally {
    busy = false;
    $('refresh').disabled = false;
    put('refresh', '刷新行情');
    if (page !== 'test') render();
    else marketTable();
  }
}
btn('refresh', () => void sync());
async function start() {
  if (hosted) {
    $('sourceLink').hidden = false;
    const requestedDemo = new URLSearchParams(location.search).get('demo') === '1';
    if (!requestedDemo) {
      $('loadExtra').hidden = false;
      put('subtitle', '仅模拟交易 · 读取公开行情');
      try {
        const { marketSample } = await import('./pages.mjs');
        m = await marketSample((text, progress) => {
          put('loadText', text);
          $('loadProgress').value = progress;
        });
      } catch {
        $('loadProgress').hidden = true;
        put('loadText', '暂时无法取得完整行情');
        put('loadInfo', '请检查网络或稍后刷新。也可使用合成数据体验看板。');
        const retry = document.createElement('a');
        retry.className = 'btn';
        retry.href = './';
        retry.textContent = '重试';
        $('loadExtra').querySelector('.loadActions').append(retry);
        return;
      }
    } else {
      const { demo } = await import('./demo.mjs');
      m = demo();
    }
  } else {
    const snapshot = await fetch('./sample.json');
    if (!snapshot.ok) throw Error('样本暂不可用');
    m = await snapshot.json();
  }
  live = m;
  asOf = m.now;
  feedNote = m.publicPage ? '公开报价' : '历史快照';
  refMap = m.refs;
  fxData = m.fx;
  universe0 = Object.fromEntries(Object.entries(m.assets).map(([s, { bars, quote, ...a }]) => [s, a]));
  marks = Object.fromEntries(Object.entries(m.assets).map(([s, a]) => [s, a.quote]));
  paper = init(m.start);
  if (m.publicPage && m.start < m.end) {
    try {
      paper = advance(paper, m);
    } catch {
      status = '当前账本需要完整的小时数据，暂停结算。';
    }
  }
  if (m.publicPage) lastSync = m.now;
  view = scan(live);
  html(
    'sleeve',
    ['全部', ...names].map((n, i) => '<button data-k="' + (i - 1) + '">' + n + '</button>').join('')
  );
  if (m.demo) {
    paper = advance(paper, m);
    feedNote = '合成行情';
    $('demoNote').hidden = false;
    if (hosted) {
      const back = document.createElement('a');
      back.textContent = '切换到公开行情';
      back.href = './';
      $('demoNote').append(' ', back);
    }
    $('filters').querySelector('[data-filter="spread"]').hidden = true;
    $('benchmark').textContent = '合成基准';
    rerun();
    return;
  }
  rerun();
  void sync();
  setInterval(() => {
    if (!document.hidden && Date.now() - asOf > 120000 && feedNote !== '历史快照') {
      feedNote = '报价延迟';
      marketTable();
    }
  }, 15000);
  setInterval(() => {
    if (
      !document.hidden &&
      (page === 'test' || page === 'market') &&
      !$('dialog').open &&
      !$('marketTable').contains(document.activeElement) &&
      !$('marketTable').matches(':hover')
    )
      marketTable();
  }, 8000);
  setInterval(() => {
    if (!document.hidden) void sync();
  }, 90000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) conn?.close();
    else void sync();
  });
}
start().catch(() => {
  $('loadProgress').hidden = true;
  put('loadText', '行情样本加载失败，请检查网络后刷新页面。');
});
