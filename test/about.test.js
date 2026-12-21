import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { aboutSource } from '../about.js';

const ABOUT = 'https://example.com/.well-known/about.md';

function source(documents, options) {
  const requests = [];
  const about = aboutSource({
    fetchDocument: async (url) => {
      requests.push(url);
      return documents[url] ?? { ok: false, status: 404, url };
    },
    ...options,
  });
  return Object.assign(about, { requests });
}

describe('about', () => {
  test('a page gets the profile at the root of its site', async () => {
    const about = source({ [ABOUT]: { ok: true, status: 200, url: ABOUT } });
    assert.equal(await about('https://example.com/2026/12/post.md?a=1#top'), ABOUT);
  });

  test('a profile that redirects is linked where it ends up', async () => {
    const about = source({ [ABOUT]: { ok: true, status: 200, url: 'https://example.com/about.md' } });
    assert.equal(await about('https://example.com/'), 'https://example.com/about.md');
  });

  test('a site without a profile gets none', async () => {
    assert.equal(await source({})('https://example.com/'), null);
  });

  test('a Markdown error page is not a profile', async () => {
    const about = source({ [ABOUT]: { ok: true, status: 404, url: ABOUT } });
    assert.equal(await about('https://example.com/'), null);
  });

  test('another subdomain is another site', async () => {
    const about = source({ [ABOUT]: { ok: true, status: 200, url: ABOUT } });
    assert.equal(await about('https://blog.example.com/'), null);
  });

  test('an address that is not http(s) is not looked up', async () => {
    const about = source({});
    assert.equal(await about('nonsense'), null);
    assert.equal(await about('file:///etc/passwd'), null);
    assert.deepEqual(about.requests, []);
  });

  test('a site is asked once while the answer is fresh', async () => {
    const about = source({});
    await about('https://example.com/a.md');
    await about('https://example.com/b.md');
    assert.deepEqual(about.requests, [ABOUT]);
  });

  test('a fetch that throws is no profile, not an error', async () => {
    const about = aboutSource({ fetchDocument: async () => { throw new Error('boom'); } });
    assert.equal(await about('https://example.com/'), null);
  });
});
