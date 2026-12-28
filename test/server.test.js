import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';

const HTML = ['text/html', '<!doctype html><title>Home</title>'];
const INDEX = ['text/markdown', '# Index'];
const LLMS = ['text/plain', '# Overview'];

let app, appUrl;
const sites = [];

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

// Serves the given files, { path: [type, body] }, and 404s the rest.
async function site(files) {
  const server = http.createServer((req, res) => {
    const [type, body] = files[req.url] ?? [];
    res.writeHead(body ? 200 : 404, { 'Content-Type': type ?? 'text/html' });
    res.end(body ?? '<!doctype html>Not found');
  });
  sites.push(server);
  return listen(server);
}

async function browse(url) {
  const res = await fetch(`${appUrl}/api/fetch?url=${encodeURIComponent(url)}`);
  return res.json();
}

before(async () => {
  const probe = http.createServer();
  appUrl = await listen(probe);
  probe.close();
  await once(probe, 'close');
  app = spawn(process.execPath, [join(import.meta.dirname, '../server.js')], {
    env: { ...process.env, PORT: new URL(appUrl).port, MDBROWSE_ALLOW_PRIVATE: 'true' },
    stdio: 'ignore',
  });
  for (let tries = 0; tries < 100; tries++) {
    if (await fetch(`${appUrl}/healthz`).then((r) => r.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('mdbrowse did not start');
});

after(() => {
  app?.kill();
  for (const server of sites) server.close();
});

test('a root without markdown shows /index.md ahead of /llms.txt', async () => {
  const url = await site({ '/': HTML, '/index.md': INDEX, '/llms.txt': LLMS });
  const result = await browse(url);
  assert.equal(result.url, `${url}/index.md`);
  assert.equal(result.markdown, '# Index');
  assert.equal(result.fallbackFrom, `${url}/`);
});

test('a root without markdown or /index.md shows /llms.txt', async () => {
  const url = await site({ '/': HTML, '/llms.txt': LLMS });
  assert.equal((await browse(url)).url, `${url}/llms.txt`);
});

test('an /index.md that answers with HTML is passed over', async () => {
  const url = await site({ '/': HTML, '/index.md': HTML, '/llms.txt': LLMS });
  assert.equal((await browse(url)).url, `${url}/llms.txt`);
});

test('a root with markdown is shown as it is', async () => {
  const url = await site({ '/': ['text/markdown', '# Home'], '/index.md': INDEX });
  assert.equal((await browse(url)).markdown, '# Home');
});

test('a page other than the root does not fall back', async () => {
  const url = await site({ '/post': HTML, '/index.md': INDEX, '/llms.txt': LLMS });
  const result = await browse(`${url}/post`);
  assert.equal(result.ok, false);
  assert.equal(result.url, `${url}/post`);
});

// fetch would tidy the path, so the request is made with http.
function statusOf(path) {
  return new Promise((resolve, reject) => {
    const { hostname, port } = new URL(appUrl);
    http.get({ hostname, port, path, agent: false }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject);
  });
}

test('a path that is not a valid URL is refused and the server stays up', async () => {
  assert.equal(await statusOf('//%3fpp%3denv&v=jwdjrA'), 400);
  assert.equal(await statusOf('/healthz'), 200);
});

// The page opened at /?url=, split around the document embedded in it.
async function openPage(url) {
  const html = await fetch(`${appUrl}/?url=${encodeURIComponent(url)}`).then((r) => r.text());
  const [before, after] = (await readFile(join(import.meta.dirname, '../public/index.html'), 'utf8')).split('<!--initial-result-->');
  const open = `${before}<script id="initial-result" type="application/json">`;
  const close = `</script>${after}`;
  assert.ok(html.startsWith(open) && html.endsWith(close), 'the page around the document is unchanged');
  return html.slice(open.length, -close.length);
}

for (const text of ["cost $' end", 'cost $` end', 'cost $& end', 'cost $$ end', '</script><p>', '<!-- <script>', 'a\u2028b\u2029c']) {
  test(`a page opened with ${JSON.stringify(text)} in its document embeds the text as it is`, async () => {
    const url = await site({ '/a.md': ['text/markdown; charset=utf-8', text] });
    const embedded = await openPage(`${url}/a.md`);
    assert.equal(JSON.parse(embedded).markdown, text);
    assert.ok(!embedded.includes('<'), 'nothing in the document can end the script element');
  });
}

test('an address with a $ in its fragment is embedded as it is', async () => {
  const url = await site({ '/a.md': ['text/markdown', '# A'] });
  assert.equal(JSON.parse(await openPage(`${url}/a.md#$'`)).url, `${url}/a.md#$'`);
});
