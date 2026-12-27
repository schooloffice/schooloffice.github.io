// Знімає мініатюри для головної: відкриває в кожному редакторі «Файл → Відкрити приклад» і зберігає документ у previews/.
// Логотип Комп'ютерної науки знімає з itnauka.org у світлій і темній темі.
// Запуск із кореня, коли працює tests/serve-office.ps1 -Port 4180:  node tests/update-landing-previews.mjs
// Потрібні Chrome і Node 22+. Після цього запустіть update-cache-version.ps1.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const base = process.argv[2] || 'http://localhost:4180';
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
// crop: x, y, ширина в пікселях елемента; висота виходить із пропорції 9:4.
// text: заміни в прикладі, щоб на мініатюрі не було підказок «впишіть своє».
const shots = {
  text: { target: '#editor .page', crop: [88, 72, 640] },
  tables: { target: '#grid', crop: [0, 0, 680], text: { 'Витрати класу на поїздку до музею': 'Поїздка до музею' } },
  slides: { target: '#stage', crop: [0, 56, 960], text: { 'Назва теми презентації': 'Кругообіг води в природі', 'Ім’я та прізвище, клас': 'Природознавство, 5 клас', "Ім'я та прізвище, клас": 'Природознавство, 5 клас' } },
  flowcharts: { target: '#flowchart-canvas', crop: [48, 24, 1012] },
  paint: { target: '#drawingCanvas', crop: [0, 56, 1254] },
  vector: { target: '#drawingSvg', crop: [0, 48, 1200], text: { 'Змініть текст, кольори й фігури': 'Зі святом школи' } }
};
const width = 720;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'office-previews-'));
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1600,1200', '--no-first-run', 'about:blank']);
const endpoint = await new Promise((resolve, reject) => {
  let log = '';
  chrome.stderr.on('data', data => {
    log += data;
    const match = log.match(/ws:\/\/[^\s]+/);
    if (match) resolve(match[0]);
  });
  chrome.on('error', reject);
});

const socket = new WebSocket(endpoint);
await new Promise(resolve => { socket.onopen = resolve; });
let lastId = 0;
const pending = new Map();
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (!pending.has(message.id)) return;
  const { resolve, reject } = pending.get(message.id);
  pending.delete(message.id);
  if (message.error) reject(new Error(message.error.message));
  else resolve(message.result);
};
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  lastId += 1;
  pending.set(lastId, { resolve, reject });
  socket.send(JSON.stringify({ id: lastId, method, params, sessionId }));
});

try {
  fs.mkdirSync('previews', { recursive: true });
  for (const [service, shot] of Object.entries(shots)) {
    const { targetId } = await send('Target.createTarget', { url: `${base}/${service}/` });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const run = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true }, sessionId)).result.value;
    await wait(4000);
    await run(`(() => {
      const original = window.fetch;
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (!String(args[0]?.url || args[0]).includes('starters/') || !${Boolean(shot.text)}) return response;
        const text = Object.entries(${JSON.stringify(shot.text || {})}).reduce((all, [from, to]) => all.replaceAll(from, to), await response.text());
        return new Response(text, { status: 200, headers: { 'Content-Type': 'application/json' } });
      };
    })()`);
    await run(`document.querySelector('.menu-item[data-action="open-starter"]').click()`);
    await wait(5000);
    // Схеми повідомляють про завантаження вікном.
    await run(`[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'OK' && button.getClientRects().length)?.click()`);
    await run(`document.activeElement?.blur(); getSelection().removeAllRanges()`);
    await wait(800);
    const [left, top, cropWidth] = shot.crop;
    const origin = await run(`(() => { const r = document.querySelector('${shot.target}').getBoundingClientRect(); return { x: r.x, y: r.y }; })()`);
    const clip = { x: origin.x + left, y: origin.y + top, width: cropWidth, height: cropWidth * 4 / 9, scale: width / cropWidth };
    const { data } = await send('Page.captureScreenshot', { format: 'webp', quality: 82, clip }, sessionId);
    const file = `previews/${service}.webp`;
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    console.log(file, Math.round(fs.statSync(file).size / 1024), 'КБ');
    await send('Target.closeTarget', { targetId });
  }

  for (const theme of ['light', 'dark']) {
    const { targetId } = await send('Target.createTarget', { url: 'https://itnauka.org/' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await wait(5000);
    const { result } = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
      document.body.classList.toggle('dark-mode', ${theme === 'dark'});
      const header = document.querySelector('.header');
      const brand = header.querySelector('.brand');
      brand.querySelector('p').remove();
      document.body.replaceChildren(brand);
      for (const node of [document.documentElement, document.body]) node.style.cssText = 'background:transparent!important;transition:none';
      brand.style.cssText = 'position:absolute;left:0;top:0;width:max-content;height:36px';
      return { width: brand.getBoundingClientRect().width, height: 36 };
    })()` }, sessionId);
    await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } }, sessionId);
    await wait(800);
    const { data } = await send('Page.captureScreenshot', { format: 'webp', quality: 90, clip: { x: 0, y: 0, ...result.value, scale: 2 } }, sessionId);
    fs.writeFileSync(`previews/itnauka-${theme}.webp`, Buffer.from(data, 'base64'));
    console.log(`previews/itnauka-${theme}.webp`, result.value);
    await send('Target.closeTarget', { targetId });
  }
} finally {
  await send('Browser.close').catch(() => {});
}
