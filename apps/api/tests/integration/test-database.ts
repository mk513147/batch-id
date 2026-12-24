/** Integration tests may erase data, so they refuse to run against anything but a *_test database. */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('Set TEST_DATABASE_URL to run integration tests. See docs/DEVELOPMENT_GUIDE.md.');
  if (!new URL(url).pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must name a database ending in _test.');
  }
  return url;
}
