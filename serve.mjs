// Local viewer. Only these six URLs are readable, never the runtime directory.
import http from 'node:http';
import fs from 'node:fs';
import { demo } from './demo.mjs';

const offline = process.argv.includes('--demo');
const types = new Map([
  ['index.html', 'text/html'],
  ['style.css', 'text/css'],
  ['engine.mjs', 'text/javascript'],
  ['feed.mjs', 'text/javascript'],
  ['ui.mjs', 'text/javascript'],
  ['sample.json', 'application/json'],
]);
const assets = new Map();
for (const [file, mime] of types) {
  const path = new URL('./web/' + file, import.meta.url);
  if (file === 'sample.json' && !offline && !fs.existsSync(path)) {
    console.error('缺少样本。请先采集行情并执行 npm run build，或用 npm run demo 离线演示。');
    process.exit(1);
  }
  const body =
    file === 'sample.json' && offline ? Buffer.from(JSON.stringify(demo())) : fs.readFileSync(path);
  assets.set('/' + file, { body, mime });
}
const port = 8787,
  host = '127.0.0.1';
const sources = offline
  ? "'self'"
  : "'self' https://data-api.binance.vision https://www.binance.com https://qt.gtimg.cn wss://data-stream.binance.vision";
const server = http.createServer((req, res) => {
  const name = req.url.split('?')[0];
  const file = assets.get(name === '/' ? '/index.html' : name);
  if (!file || !['GET', 'HEAD'].includes(req.method) || req.headers.host !== host + ':' + port) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, {
    'Content-Type': file.mime + '; charset=utf-8',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src " +
      sources +
      "; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(req.method === 'HEAD' ? undefined : file.body);
});
server.listen(port, host, () =>
  console.log((offline ? '离线演示' : '公开行情') + ' · http://' + host + ':' + port + '/')
);
