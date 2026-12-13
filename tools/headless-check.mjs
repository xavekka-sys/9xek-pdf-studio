// Opens a page of the app in headless Microsoft Edge and prints the result of its built-in self test.
// Usage: node tools/headless-check.mjs <url-or-file> [seconds]
// Example: node tools/headless-check.mjs dist/9XEK-PDF-Studio.html
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const arg = process.argv[2];
const limit = +(process.argv[3] || 150);
if (!arg) { console.error('give a URL or an HTML file'); process.exit(2); }
let url = /^https?:/.test(arg) ? arg : pathToFileURL(path.resolve(arg)).href;
if (!process.env.EVAL_FILE) url += (url.includes('?') ? '&' : '?') + 'selftest=1';

const candidates = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'];
const exe = candidates.find(p => fs.existsSync(p));
if (!exe) { console.error('Edge or Chrome not found'); process.exit(2); }
const port = 9300 + Math.floor(Math.random() * 400);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfstudio-check-'));
const child = spawn(exe, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--window-size=1400,900', url], { stdio: 'ignore' });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// The browser hands over to helper processes, so stopping the first process is not enough.
// Every process of this run carries the unique profile folder in its command line: stop exactly those.
const stopBrowser = () => {
  try { child.kill(); } catch (_) {}
  const mark = path.basename(profile);
  try { execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*" + mark + "*' -and $_.Name -ne 'powershell.exe' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"], { stdio: 'ignore' }); } catch (_) {}
};
let exitCode = 1;
try {
  let target = null;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(500);
    try { const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json(); target = list.find(t => t.type === 'page' && t.url.startsWith(url.slice(0, 20))); } catch (_) {}
  }
  if (!target) throw new Error('the browser did not open the page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('debugger connection failed')); });
  let id = 0; const waiting = new Map(); const problems = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m.result); waiting.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') problems.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push('console.error: ' + m.params.args.map(a => a.value || a.description || '').join(' ').slice(0, 300));
  };
  const send = (method, params) => new Promise(res => { const n = ++id; waiting.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
  await send('Runtime.enable');
  if (process.env.EVAL_FILE) {
    // debugging aid: run a script in the page and print what it returns
    await sleep(2500);
    const r = await send('Runtime.evaluate', { expression: fs.readFileSync(process.env.EVAL_FILE, 'utf8'), awaitPromise: true, returnByValue: true });
    const val = r.result ? r.result.value : JSON.stringify(r);
    if (process.env.OUT_FILE) { fs.writeFileSync(process.env.OUT_FILE, String(val)); console.log('result written to ' + process.env.OUT_FILE + ' (' + String(val).length + ' chars)'); }
    else console.log(val);
    if (problems.length) console.log('page problems:\n  ' + problems.slice(0, 8).join('\n  '));
    ws.close(); stopBrowser(); await sleep(800);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
    process.exit(0);
  }
  const t0 = Date.now();
  let title = '', report = '';
  while ((Date.now() - t0) / 1000 < limit) {
    await sleep(1000);
    const r = await send('Runtime.evaluate', { expression: 'JSON.stringify([document.title, (document.getElementById("selftest")||{}).textContent||((window.PS&&PS.ui&&PS.ui.selfLines)||[]).join("\\n"), location.protocol, !!window.__PS_INLINE__])', returnByValue: true });
    const v = JSON.parse(r.result.value);
    title = v[0]; report = v[1];
    if (title.startsWith('SELFTEST')) { console.log('page: ' + url + '\nprotocol: ' + v[2] + ' | single-file edition: ' + v[3] + ' | ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s'); break; }
  }
  console.log(title || 'NO RESULT');
  console.log(report);
  if (problems.length) console.log('page problems:\n  ' + problems.slice(0, 8).join('\n  '));
  exitCode = title === 'SELFTEST PASS' ? 0 : 1;
  ws.close();
} catch (e) { console.error('check failed:', e.message); }
finally {
  stopBrowser();
  await sleep(800);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
}
process.exit(exitCode);
