import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { homepageSource } from '../homepage.js';

describe('homepageSource', () => {
  const file = join(tmpdir(), `mdbrowse-homepage-${process.pid}.md`);
  let server, base, body, status, headers, hits, lastRequest;

  before(async () => {
    await writeFile(file, '# Bundled');
    server = http.createServer((req, res) => {
      hits++;
      lastRequest = req;
      const current = headers.ETag && req.headers['if-none-match'] === headers.ETag;
      res.writeHead(current ? 304 : status, { 'Content-Type': 'text/plain', ...headers });
      res.end(current ? undefined : body);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}/homepage.md`;
  });
  after(() => server.close());
  beforeEach(() => {
    body = '# Remote';
    status = 200;
    headers = {};
    hits = 0;
  });

  test('reads the bundled file without a URL', async () => {
    assert.equal(await homepageSource({ file })(), '# Bundled');
  });

  test('serves the remote copy and caches it', async () => {
    const homepage = homepageSource({ url: base, file });
    assert.equal(await homepage(), '# Remote');
    body = '# Changed';
    assert.equal(await homepage(), '# Remote');
    assert.equal(hits, 1);
  });

  test('refetches once the copy expires', async () => {
    const homepage = homepageSource({ url: base, file, ttlMs: 0 });
    assert.equal(await homepage(), '# Remote');
    body = '# Changed';
    assert.equal(await homepage(), '# Changed');
  });

  test('falls back to the bundled file when the first fetch fails', async () => {
    status = 404;
    assert.equal(await homepageSource({ url: base, file })(), '# Bundled');
  });

  test('waits before trying again when the first fetch fails', async () => {
    status = 429;
    const homepage = homepageSource({ url: base, file, ttlMs: 200 });
    assert.equal(await homepage(), '# Bundled');
    status = 200;
    assert.equal(await homepage(), '# Bundled');
    assert.equal(hits, 1);
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(await homepage(), '# Remote');
  });

  for (const [form, value] of [
    ['seconds', () => '60'],
    ['a date', () => new Date(Date.now() + 60_000).toUTCString()],
  ]) {
    test(`waits as long as Retry-After asks in ${form}`, async () => {
      status = 429;
      headers = { 'Retry-After': value() };
      const homepage = homepageSource({ url: base, file, ttlMs: 0 });
      assert.equal(await homepage(), '# Bundled');
      status = 200;
      assert.equal(await homepage(), '# Bundled');
      assert.equal(hits, 1);
    });
  }

  test('a Retry-After it cannot read does not hold up the next try', async () => {
    status = 429;
    headers = { 'Retry-After': 'soon' };
    const homepage = homepageSource({ url: base, file, ttlMs: 0 });
    assert.equal(await homepage(), '# Bundled');
    status = 200;
    assert.equal(await homepage(), '# Remote');
  });

  test('keeps its copy when the ETag still matches, and replaces it when not', async () => {
    headers = { ETag: '"one"' };
    const homepage = homepageSource({ url: base, file, ttlMs: 0 });
    assert.equal(await homepage(), '# Remote');
    body = '# Not sent';
    assert.equal(await homepage(), '# Remote');
    assert.equal(lastRequest.headers['if-none-match'], '"one"');
    headers = { ETag: '"two"' };
    body = '# Changed';
    assert.equal(await homepage(), '# Changed');
    assert.equal(hits, 3);
  });

  test('keeps the last good copy when a later fetch fails', async () => {
    const homepage = homepageSource({ url: base, file, ttlMs: 0 });
    assert.equal(await homepage(), '# Remote');
    status = 500;
    assert.equal(await homepage(), '# Remote');
  });
});
