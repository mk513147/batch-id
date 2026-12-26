/** A page to try the prototype by hand. The tests use `startWorker` and `direct`. */
import * as direct from './processor.ts';
import type { Calls } from './worker.ts';

export function startWorker() {
  const worker = new Worker('/worker.js');
  const waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
  let next = 0;
  worker.onmessage = ({ data }) => {
    const call = waiting.get(data.id)!;
    waiting.delete(data.id);
    if (data.error) call.reject(new Error(data.error));
    else call.resolve(data.result as never);
  };
  const call = <Name extends keyof Calls>(name: Name, ...args: Parameters<Calls[Name]>): ReturnType<Calls[Name]> =>
    new Promise((resolve, reject) => {
      waiting.set(next, { resolve, reject });
      worker.postMessage({ id: next++, name, args });
    }) as ReturnType<Calls[Name]>;
  return { call, stop: () => worker.terminate() };
}

const PRESET = { width: 413, height: 531, eyeLine: 0.46, headHeight: 0.74 };
Object.assign(window, { prototype: { startWorker, direct, PRESET } });

const input = document.querySelector('input')!;
const list = document.querySelector('ul')!;
// A worker keeps the page responsive, but needs OffscreenCanvas to draw.
const canUseWorker = 'OffscreenCanvas' in window;
let worker: ReturnType<typeof startWorker> | undefined;
input.addEventListener('change', async () => {
  if (canUseWorker) worker ??= startWorker();
  for (const file of input.files ?? []) {
    const item = list.appendChild(document.createElement('li'));
    item.textContent = `${file.name}: working…`;
    try {
      const { crop, flags, times } = await (worker?.call('analyse', file, PRESET) ?? direct.analyseFile(file, PRESET));
      const { content, time } = await (worker?.call('render', file, crop, PRESET, 300, 'jpeg') ??
        direct.renderFile(file, crop, PRESET, 300, 'jpeg'));
      const image = new Image();
      image.src = URL.createObjectURL(content);
      const total = Math.round(times.decode + times.analyse + time);
      item.replaceChildren(image, `${file.name}: ${total} ms. ${flags.join(', ') || 'ready'}`);
    } catch {
      item.textContent = `${file.name}: could not be read`;
    }
  }
});
