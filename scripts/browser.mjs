import { chromium } from 'playwright-core';

/** Starts Chrome or Edge, whichever is installed. Nothing is downloaded. */
export async function launchBrowser() {
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch {
    return chromium.launch({ channel: 'msedge' });
  }
}
