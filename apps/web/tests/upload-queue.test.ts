import type { Upload } from '@batch-id/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '../src/lib/api-client.ts';
import { UploadQueue, type QueueDependencies } from '../src/features/uploads/upload-queue.ts';

const file = (name = 'a.jpg') => ({ file: new File(['x'], name) });
const accepted = (key: string): Upload => ({
  key, kind: 'photo', name: 'a.jpg', status: 'accepted', rejection: null, acceptedCount: 1, rejectedFiles: [],
});
const networkError = () => new ApiClientError('NETWORK', 'Offline.');

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(send: QueueDependencies['send']) {
  const deps = {
    send: vi.fn(send),
    cancel: vi.fn(async () => undefined),
    refreshSession: vi.fn(async () => undefined),
    onDone: vi.fn(),
  };
  return { queue: new UploadQueue(deps), ...deps };
}

describe('upload queue', () => {
  it('uploads three files at a time until all are done', async () => {
    const finish: (() => void)[] = [];
    const t = setup(({ key }) => new Promise((resolve) => finish.push(() => resolve(accepted(key)))));
    t.queue.add([file(), file(), file(), file(), file()]);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.send).toHaveBeenCalledTimes(3);
    while (finish.length) {
      finish.shift()!();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(t.onDone).toHaveBeenCalledTimes(5);
    expect(t.queue.getItems()).toEqual([]);
  });

  it('retries with the same key, renewing the session, then lets the user retry', async () => {
    let online = false;
    const t = setup(async ({ key }) => {
      if (!online) throw networkError();
      return accepted(key);
    });
    t.queue.add([file()]);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(t.queue.getItems()[0]).toMatchObject({ status: 'failed', error: 'Offline.' });
    expect(t.send).toHaveBeenCalledTimes(3);
    expect(t.refreshSession).toHaveBeenCalledTimes(2);
    online = true;
    t.queue.retry(t.queue.getItems()[0]!.key);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.onDone).toHaveBeenCalledTimes(1);
    expect(new Set(t.send.mock.calls.map(([options]) => options.key)).size).toBe(1);
  });

  it('does not retry an error that would repeat', async () => {
    const t = setup(async () => {
      throw new ApiClientError('BATCH_CLOSED', 'Closed.');
    });
    t.queue.add([file()]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.queue.getItems()[0]!.status).toBe('failed');
  });

  it('cancels a running upload, tells the API and starts the next file', async () => {
    const t = setup(({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(networkError()))));
    t.queue.add([file('1.jpg'), file('2.jpg'), file('3.jpg'), file('4.jpg')]);
    const [first, , , fourth] = t.queue.getItems();
    await t.queue.cancel(first!.key);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.cancel).toHaveBeenCalledExactlyOnceWith(first!.key);
    expect(t.onDone).not.toHaveBeenCalled();
    expect(t.queue.getItems().map((item) => item.name)).toEqual(['2.jpg', '3.jpg', '4.jpg']);
    expect(t.send.mock.lastCall![0].key).toBe(fourth!.key);
  });

  it('frees its place at once when cancelled between retries', async () => {
    const t = setup(async () => {
      throw networkError();
    });
    t.queue.add([file(), file(), file(), file()]);
    await vi.advanceTimersByTimeAsync(100);
    expect(t.send).toHaveBeenCalledTimes(3);
    await t.queue.cancel(t.queue.getItems()[0]!.key);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.send).toHaveBeenCalledTimes(4);
  });

  it('never sends files refused in advance or cancelled while waiting', async () => {
    const t = setup(() => new Promise(() => {}));
    t.queue.add([{ ...file(), rejection: 'unsupported_type' }, file(), file(), file(), file()]);
    await t.queue.cancel(t.queue.getItems()[4]!.key);
    await t.queue.cancel(t.queue.getItems()[0]!.key);
    expect(t.send).toHaveBeenCalledTimes(3);
    expect(t.cancel).not.toHaveBeenCalled();
  });
});
