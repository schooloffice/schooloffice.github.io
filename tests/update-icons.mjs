// Збирає vendor/lucide/icons.css: лише іконки, ужиті в коді як oi-<назва>.
// Запуск із кореня: npm pack lucide-static@1.96.0, розпакувати, потім
//   node tests/update-icons.mjs <шлях до розпакованого package>
// Хеш у THIRD_PARTY_NOTICES.md оновлюється тут же; після цього запустіть update-cache-version.ps1.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const source = process.argv[2];
if (!source) throw new Error('Вкажіть шлях до розпакованого пакета lucide-static');
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const { version } = JSON.parse(read(path.join(source, 'package.json')));

const files = fs.readdirSync('.').filter(name => /\.(html|js)$/.test(name));
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => {
  const file = `${dir}/${entry.name}`;
  if (entry.isDirectory()) walk(file);
  else if (/\.(html|js)$/.test(file)) files.push(file);
});
['text', 'tables', 'slides', 'paint', 'vector', 'flowcharts'].forEach(walk);
const names = new Set(files.flatMap(file => [...read(file).matchAll(/(?<![\w-])oi-([a-z0-9-]+)/g)].map(match => match[1])));

let css = `/* Lucide ${version} (lucide-static), https://lucide.dev — підмножина іконок у вигляді CSS-масок.
   Згенеровано tests/update-icons.mjs, вручну не правити. Контури без змін, stroke-width 1.75; *-filled — той самий контур із заливкою.
   Використання: <i class="oi oi-save" aria-hidden="true"></i>; колір — currentColor, розмір — від font-size.

${read(path.join(source, 'LICENSE')).trim().replaceAll('*/', '* /')}
*/
.oi{display:inline-block;flex:0 0 auto;width:1.25em;height:1.25em;vertical-align:-.25em;font-style:normal;background-color:currentColor;-webkit-mask:var(--oi) center/contain no-repeat;mask:var(--oi) center/contain no-repeat;-webkit-print-color-adjust:exact;print-color-adjust:exact}
@media (forced-colors:active){.oi{forced-color-adjust:none;background-color:CanvasText}}
`;
for (const name of [...names].sort()) {
  const filled = name.endsWith('-filled');
  let svg = read(path.join(source, 'icons', `${name.replace(/-filled$/, '')}.svg`))
    .replace(/<!--[\s\S]*?-->/g, '').replace(/\s*class="[^"]*"/, '').replace(/\s+/g, ' ')
    .replace(/> </g, '><').replace(/ (\/?>)/g, '$1').trim()
    .replace('stroke-width="2"', 'stroke-width="1.75"').replace(/currentColor/g, '#000');
  if (filled) svg = svg.replace('fill="none"', 'fill="#000"');
  const encoded = svg.replace(/"/g, "'").replace(/[%#<>]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  css += `.oi-${name}{--oi:url("data:image/svg+xml,${encoded}")}\n`;
}
fs.mkdirSync('vendor/lucide', { recursive: true });
fs.writeFileSync('vendor/lucide/icons.css', css);

const hash = crypto.createHash('sha256').update(css).digest('hex').toUpperCase();
const notices = fs.readFileSync('THIRD_PARTY_NOTICES.md', 'utf8');
fs.writeFileSync('THIRD_PARTY_NOTICES.md', notices.replace(
  /(`vendor\/lucide\/icons\.css` \| )[\d.]+( \|[^|]*\| `)[0-9A-F]{64}/, `$1${version}$2${hash}`));
console.log(`${names.size} icons, ${css.length} bytes, SHA-256 ${hash}`);
