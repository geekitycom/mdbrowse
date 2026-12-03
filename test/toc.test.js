import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { tocSource } from '../toc.js';

const fixture = (name) => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');

const SITES = {
  'https://repo1.bonbonweb.org/.well-known/toc.opml': fixture('repo1-toc.opml'),
  'https://dave.writersweb.org/.well-known/toc.opml': fixture('dave-root-toc.opml'),
  'https://dave.writersweb.org/scripting/.well-known/toc.opml': fixture('dave-scripting-toc.opml'),
};

// A toc source that reads `files` instead of the network, and counts the
// requests it makes.
function source(files = SITES, options = {}) {
  const requests = [];
  const toc = tocSource({
    fetchText: async (url) => {
      requests.push(url);
      // Endless requests would hang the run, so they fail instead.
      if (requests.length > 1000) throw new Error('too many requests');
      return files[url] ?? null;
    },
    ...options,
  });
  const neighbors = async (...args) => {
    const { contents, ...links } = await toc.links(...args);
    return links;
  };
  return Object.assign(neighbors, { toc, requests });
}

const opml = (outlines) => `<?xml version="1.0"?><opml version="2.0"><head/><body>${outlines}</body></opml>`;

const REPO1 = 'https://repo1.bonbonweb.org';
const SCRIPTING = 'https://dave.writersweb.org/scripting';

describe('toc neighbors', () => {
  test('a page gets the lines before and after it, children after their parent', async () => {
    assert.deepEqual(await source()(`${REPO1}/examples/screenshots/`), {
      previous: `${REPO1}/examples/readme.md`,
      next: `${REPO1}/examples/screenshots/example0.png`,
    });
  });

  test('a folder and the readme the server answered it with are one page', async () => {
    assert.deepEqual(await source()(`${REPO1}/examples/`, `${REPO1}/examples/readme.md`), {
      previous: `${REPO1}/readme.md`,
      next: `${REPO1}/examples/screenshots/`,
    });
  });

  test('the tour is a loop: the first line comes after the last', async () => {
    assert.deepEqual(await source()(`${REPO1}/`, `${REPO1}/readme.md`), {
      previous: `${REPO1}/examples/scriptingInMarkdown/archive.zip`,
      next: `${REPO1}/examples/`,
    });
    assert.deepEqual(await source()(`${REPO1}/examples/scriptingInMarkdown/archive.zip`), {
      previous: `${REPO1}/examples/scriptingInMarkdown/`,
      next: `${REPO1}/readme.md`,
    });
  });

  test('without Content-Location, a folder whose readme is listed apart is not found by its address alone', async () => {
    assert.deepEqual(await source()(`${REPO1}/`), {});
  });

  test('a page that is not in the outline gets nothing', async () => {
    assert.deepEqual(await source()(`${REPO1}/elsewhere.md`), {});
  });

  test('a fragment in the page URL or a line\'s URL is ignored', async () => {
    const links = source({ 'https://example.com/.well-known/toc.opml': opml('<outline url="/a.md#top"/><outline url="/b.md"/><outline url="/c.md"/>') });
    assert.deepEqual(await links('https://example.com/b.md#intro'), { previous: 'https://example.com/a.md', next: 'https://example.com/c.md' });
  });

  test('relative lines are resolved against the outline\'s own URL', async () => {
    const links = source({ 'https://example.com/.well-known/toc.opml': opml('<outline url="../a.md"/><outline url="b.md"/>') });
    assert.deepEqual(await links('https://example.com/a.md'), {
      previous: 'https://example.com/.well-known/b.md',
      next: 'https://example.com/.well-known/b.md',
    });
  });

  test('a page that is the only line has no neighbors', async () => {
    const links = source({ 'https://example.com/.well-known/toc.opml': opml('<outline text="no url"/><outline url="/a.md"/>') });
    assert.deepEqual(await links('https://example.com/a.md'), {});
  });

  test('a site without an outline, or with one that is not OPML, gets nothing', async () => {
    assert.deepEqual(await source()('https://example.com/a.md'), {});
    assert.deepEqual(await source({ 'https://example.com/.well-known/toc.opml': '<html><body>404</body></html>' })('https://example.com/a.md'), {});
  });

  test('a URL that is not http(s) gets nothing and fetches nothing', async () => {
    const links = source();
    assert.deepEqual(await links('not a url'), {});
    assert.deepEqual(await links('ftp://repo1.bonbonweb.org/readme.md'), {});
    assert.deepEqual(links.requests, []);
  });
});

describe('included outlines', () => {
  test('a page in an included folder steps through that folder\'s outline', async () => {
    assert.deepEqual(await source()(`${SCRIPTING}/2026/12/01/a121450.md`), {
      previous: `${SCRIPTING}/2026/12/index.md`,
      next: `${SCRIPTING}/2026/11/index.md`,
    });
  });

  test('the folder\'s first page loops to its own last page, not to the root\'s lines', async () => {
    const files = {
      ...SITES,
      'https://dave.writersweb.org/.well-known/toc.opml': opml(`<outline url="/about.md"/>
        <outline type="include" url="${SCRIPTING}/.well-known/toc.opml"/>`),
    };
    assert.deepEqual(await source(files)(`${SCRIPTING}/2026/12/index.md`), {
      previous: `${SCRIPTING}/2017/05/03/151242.md`,
      next: `${SCRIPTING}/2026/12/01/a121450.md`,
    });
    assert.deepEqual(await source(files)('https://dave.writersweb.org/about.md'), {
      previous: `${SCRIPTING}/2017/05/03/151242.md`,
      next: `${SCRIPTING}/2026/12/index.md`,
    });
  });

  test('an include that can\'t be read stays empty', async () => {
    const { [`${SCRIPTING}/.well-known/toc.opml`]: _, ...files } = SITES;
    assert.deepEqual(await source(files)(`${SCRIPTING}/2026/12/01/a121450.md`), {});
  });

  test('includes inside an included outline are not followed', async () => {
    const links = source({
      'https://example.com/.well-known/toc.opml': opml('<outline type="include" url="https://example.com/a/.well-known/toc.opml"/>'),
      'https://example.com/a/.well-known/toc.opml': opml('<outline url="/a/1.md"/><outline type="include" url="https://example.com/b/.well-known/toc.opml"/><outline url="/a/2.md"/>'),
      'https://example.com/b/.well-known/toc.opml': opml('<outline url="/b/1.md"/>'),
    });
    assert.deepEqual(await links('https://example.com/a/1.md'), { previous: 'https://example.com/a/2.md', next: 'https://example.com/a/2.md' });
    assert.ok(!links.requests.includes('https://example.com/b/.well-known/toc.opml'));
  });

  test('an outline that includes itself is read once more and no further', async () => {
    const url = 'https://example.com/.well-known/toc.opml';
    const { toc, requests } = source({
      [url]: opml(`<outline text="Page" url="/page.md"/><outline text="Again" type="include" url="${url}"/>`),
    });
    assert.deepEqual(await toc.contents('https://example.com/page.md'), [
      { text: 'Page', url: 'https://example.com/page.md', subs: [] },
      { text: 'Again', url: undefined, subs: [] },
    ]);
    assert.deepEqual(requests, [url, url]);
  });

  test('outlines that include each other are read once each', async () => {
    const a = 'https://example.com/.well-known/toc.opml';
    const b = 'https://example.com/b/.well-known/toc.opml';
    const { toc, requests } = source({
      [a]: opml(`<outline text="Page" url="/page.md"/><outline text="B" type="include" url="${b}"/>`),
      [b]: opml(`<outline text="B page" url="/b/page.md"/><outline text="A" type="include" url="${a}"/>`),
    });
    assert.deepEqual(await toc.contents('https://example.com/page.md'), [
      { text: 'Page', url: 'https://example.com/page.md', subs: [] },
      { text: 'B', url: undefined, subs: [
        { text: 'B page', url: 'https://example.com/b/page.md', subs: [] },
        { text: 'A', url: undefined, subs: [] },
      ] },
    ]);
    assert.deepEqual(requests, [a, b]);
  });
});

describe('caching', () => {
  test('a site\'s outline, or its lack of one, is fetched once while fresh', async () => {
    const links = source();
    await links(`${REPO1}/readme.md`);
    await links(`${REPO1}/examples/`);
    await links('https://example.com/a.md');
    await links('https://example.com/b.md');
    assert.deepEqual(links.requests, [`${REPO1}/.well-known/toc.opml`, 'https://example.com/.well-known/toc.opml']);
  });

  test('an expired outline is fetched again', async () => {
    const links = source(SITES, { ttlMs: 0 });
    await links(`${REPO1}/readme.md`);
    await links(`${REPO1}/readme.md`);
    assert.equal(links.requests.length, 2);
  });

  test('a fetch that throws is no outline, not an error', async () => {
    const links = tocSource({ fetchText: async () => { throw new Error('boom'); } });
    assert.deepEqual(await links.links(`${REPO1}/readme.md`), {});
  });
});

describe('contents', () => {
  test('a page its site\'s outline does not list still gets the contents', async () => {
    const { toc } = source();
    assert.deepEqual(await toc.links(`${REPO1}/elsewhere.md`), { contents: true });
    const lines = await toc.contents(`${REPO1}/elsewhere.md`);
    assert.deepEqual(lines[0], { text: 'readme.md', url: `${REPO1}/readme.md`, subs: [] });
    assert.equal(lines[1].subs[0].url, `${REPO1}/examples/readme.md`);
  });

  test('a page in an included folder gets that folder\'s lines', async () => {
    const [year] = await source().toc.contents(`${SCRIPTING}/2026/12/01/a121450.md`);
    assert.equal(year.text, '2026');
    assert.equal(year.subs[0].url, `${SCRIPTING}/2026/12/index.md`);
  });

  test('an include line does not link to its OPML file', async () => {
    const [line] = await source().toc.contents('https://dave.writersweb.org/');
    assert.equal(line.text, 'Scripting News');
    assert.equal(line.url, undefined);
    assert.equal(line.subs[0].text, '2026');
  });

  test('a site without an outline has none', async () => {
    const { toc } = source();
    assert.deepEqual(await toc.links('https://example.com/a.md'), {});
    assert.deepEqual(await toc.contents('https://example.com/a.md'), []);
    assert.deepEqual(await toc.contents('not a url'), []);
  });

  test('an outline with many includes does not start a request for each', async () => {
    const includes = Array.from({ length: 500 }, (_, i) => `<outline type="include" url="https://other.example/${i}.opml"/>`).join('');
    const { toc, requests } = source({ 'https://example.com/.well-known/toc.opml': opml(includes) });
    await toc.contents('https://example.com/');
    assert.ok(requests.length <= 21);
  });

  test('only so many sites are kept, the oldest dropped first', async () => {
    const { toc, requests } = source({});
    for (let i = 0; i <= 100; i++) await toc.links(`https://s${i}.example/`);
    await toc.links('https://s100.example/');
    assert.equal(requests.length, 101);
    await toc.links('https://s0.example/');
    assert.equal(requests.length, 102);
  });
});
