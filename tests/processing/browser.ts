import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import playwright, { type Browser, type LaunchOptions } from 'playwright-core';
import { build, preview, type InlineConfig } from 'vite';
import type { TestPage } from './page.ts';
import { fileOf } from './photos.ts';

declare global {
  interface Window {
    page: TestPage;
  }
}

const root = join(import.meta.dirname, '../..');
const work = join(root, 'test-results/processing');

/** Installed Chrome or Edge, or Playwright's own Firefox or WebKit. */
export function launch(name: string, options: LaunchOptions = {}): Promise<Browser> {
  if (name === 'chrome' || name === 'msedge') return playwright.chromium.launch({ channel: name, ...options });
  if (name === 'firefox' || name === 'webkit') return playwright[name].launch(options);
  throw new Error('BROWSER must be chrome, msedge, firefox or webkit.');
}

/** Builds the page like the web app, and serves it with the web app's security policy. */
export async function serve(name: string) {
  const headers = Object.fromEntries(
    [...readFileSync(join(root, 'apps/web/public/_headers'), 'utf8').matchAll(/^ {2}(Content-Security-Policy|Cross-Origin-\S+): (.*)$/gm)].map(
      ([, header, value]) => [header!, value!.trim()],
    ),
  );
  const config: InlineConfig = {
    configFile: false,
    root: import.meta.dirname,
    logLevel: 'error',
    worker: { format: 'es' },
    // One folder for each browser, so that several can be tested at the same time.
    build: { outDir: join(work, `page-${name}`), emptyOutDir: true },
    preview: { host: '127.0.0.1', port: 0, headers },
    plugins: [
      {
        name: 'test-files',
        configurePreviewServer: ({ middlewares }) =>
          void middlewares.use('/files', (request, response) => {
            const path = decodeURIComponent(new URL(request.url ?? '', 'http://localhost').pathname).slice(1);
            fileOf(path).then(
              (file) => (file ? response.end(file) : response.writeHead(404).end()),
              (error) => response.writeHead(500).end(String(error)),
            );
          }),
      },
    ],
  };
  await build(config);
  const server = await preview(config);
  return { url: server.resolvedUrls!.local[0]!, close: () => server.close() };
}
