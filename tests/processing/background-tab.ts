// Measures whether photos are still processed while the user looks at another tab. Opens a Chrome or Edge
// window for about half a minute. Run: node tests/processing/background-tab.ts [chrome|msedge]
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { launch, serve, work } from './browser.ts';

const SECONDS = 10;
const name = process.argv[2] ?? 'chrome';
const photo = existsSync(work) && readdirSync(join(work, 'photos')).find((file) => file.endsWith('.jpg'));
if (!photo) throw new Error('Record the test photos first: npm run test:processing:record');

// Playwright makes every page believe it is visible, so it is only used to find the browser.
const found = await launch(name);
const version = found.version();
await found.close();
const paths = {
  chrome: ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'],
  msedge: ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/microsoft-edge'],
};
const program = paths[name as keyof typeof paths].find(existsSync) ?? chromium.executablePath();

const server = await serve(`${name}-tab`);
const profile = mkdtempSync(join(tmpdir(), 'batch-id-tab-'));
const browser = spawn(program, [`--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', 'about:blank']);
try {
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  const address = `http://127.0.0.1:${readFileSync(portFile, 'utf8').split('\n')[0]}/json`;
  const openTab = async (url: string) =>
    (await (await fetch(`${address}/new?${url}`, { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string };

  const tab = new WebSocket((await openTab(server.url)).webSocketDebuggerUrl);
  await new Promise((resolve) => tab.addEventListener('open', resolve, { once: true }));
  let id = 0;
  const evaluate = (expression: string) =>
    new Promise<string>((resolve) => {
      const call = ++id;
      tab.addEventListener('message', function listen({ data }) {
        const reply = JSON.parse(String(data));
        if (reply.id !== call) return;
        tab.removeEventListener('message', listen);
        resolve(reply.result.result.value);
      });
      tab.send(JSON.stringify({ id: call, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
  for (let i = 0; i < 100 && !(await evaluate('!!window.page')); i++) await sleep(100);

  const measure = async (when: string) => {
    const result = await evaluate(`window.page.countFor('${photo}', ${SECONDS * 1000}).then(JSON.stringify)`);
    const { photos, hidden } = JSON.parse(result) as { photos: number; hidden: boolean };
    console.log(`${name} ${version}, ${when}: ${photos} photos in ${SECONDS} s (page ${hidden ? 'hidden' : 'visible'})`);
  };
  await measure('on the tab');
  await openTab('about:blank');
  await sleep(1000);
  await measure('on another tab');
  tab.close();
} finally {
  const ended = new Promise((resolve) => browser.once('exit', resolve));
  browser.kill();
  await ended;
  await server.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
