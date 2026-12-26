import playwright from 'playwright-core';

/** Installed Chrome or Edge, or Playwright's own Firefox or WebKit. */
export const launch = (name) =>
  name === 'chrome' || name === 'msedge' ? playwright.chromium.launch({ channel: name }) : playwright[name].launch();
