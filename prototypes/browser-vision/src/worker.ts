import { analyseFile, load, renderFile } from './processor.ts';

/** Runs one call at a time, so that the page stays responsive. */
const calls = { load: async () => void (await load()), analyse: analyseFile, render: renderFile };
export type Calls = typeof calls;

self.onmessage = async ({ data: { id, name, args } }: MessageEvent) => {
  try {
    const run = calls[name as keyof Calls] as (...args: unknown[]) => Promise<unknown>;
    self.postMessage({ id, result: await run(...args) });
  } catch (error) {
    self.postMessage({ id, error: String(error) });
  }
};
