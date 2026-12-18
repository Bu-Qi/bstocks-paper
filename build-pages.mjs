// Build a static publication from a positive list. Never copy a local sample,
// state directory, configuration or the repository root into the Pages tree.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('./', import.meta.url));
const dest = path.join(source, 'pages-dist');
fs.mkdirSync(dest, { recursive: true });
const pageFiles = [
  'web/index.html',
  'web/style.css',
  'web/engine.mjs',
  'web/feed.mjs',
  'web/ui.mjs',
  'web/pages.mjs',
  'web/pairs.mjs',
  'demo.mjs',
];
const outName = (file) => path.basename(file).replace(/\.mjs$/, '.js');
const publication = new Set([...pageFiles.map(outName), '.nojekyll']);
if (fs.readdirSync(dest).some((f) => !publication.has(f)))
  throw Error('Unexpected data in pages-dist. Use a clean build directory.');
for (const file of pageFiles) {
  let body = fs.readFileSync(path.join(source, file), 'utf8');
  if (file === 'web/index.html') {
    body = body
      .replace('<html lang="zh-CN"', '<html data-public="true" lang="zh-CN"')
      .replace('src="ui.mjs"', 'src="ui.js"')
      .replace(
        '<head>',
        `<head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https://data-api.binance.vision https://www.binance.com https://qt.gtimg.cn wss://data-stream.binance.vision; object-src 'none'; base-uri 'none'; form-action 'none'">`
      );
  } else if (file.endsWith('.mjs')) {
    body = body.replaceAll('./web/engine.mjs', './engine.mjs').replaceAll(".mjs'", ".js'");
  }
  fs.writeFileSync(path.join(dest, outName(file)), body);
}
fs.writeFileSync(path.join(dest, '.nojekyll'), '');
console.log('Static files ready in pages-dist');
