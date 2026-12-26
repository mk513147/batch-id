import { PhotoError } from './photo-file.ts';
import { process, type Request } from './process.ts';

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    self.postMessage({ result: await process(data) });
  } catch (error) {
    self.postMessage({ problem: error instanceof PhotoError ? error.reason : 'failed' });
  }
};
