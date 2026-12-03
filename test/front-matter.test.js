import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { frontMatterFeeds, isReadableFeedType, macroParts, metaValue, splitFrontMatter } from '../public/front-matter.js';

// The text a document shows once its macros are filled, each value as text.
const fill = (markdown) => {
  const { meta, body } = splitFrontMatter(markdown);
  return macroParts(body, meta).map((part) => (typeof part === 'string' ? part : String(part.value))).join('');
};

const DOC = `---
title: "That About \\"Wraps\\" It Up"
author: 'Brent Simmons'
pubDate: Tue, 22 Sep 2026 18:35:22 GMT
source:
  url: "https://inessential.com/xml/rss.xml"
  title: "inessential"
tags:
  - mac
urlPrev: "../../08/26/after-fixin-the-bugs.md"
---
`;

const meta = (yaml) => splitFrontMatter(`---\n${yaml}\n---\n`).meta;

describe('splitFrontMatter', () => {
  test('reads the fields as YAML, nested maps and lists included', () => {
    assert.deepEqual(splitFrontMatter(`${DOC}# Body\n`), {
      meta: {
        title: 'That About "Wraps" It Up',
        author: 'Brent Simmons',
        pubDate: 'Tue, 22 Sep 2026 18:35:22 GMT',
        source: { url: 'https://inessential.com/xml/rss.xml', title: 'inessential' },
        tags: ['mac'],
        urlPrev: '../../08/26/after-fixin-the-bugs.md',
      },
      body: '# Body\n',
    });
  });

  test('a block can close with ...', () => {
    assert.deepEqual(splitFrontMatter('---\ntitle: Hi\n...\nText'), { meta: { title: 'Hi' }, body: 'Text' });
  });

  test('fence lines may have spaces and CRLF endings around them', () => {
    assert.deepEqual(splitFrontMatter('--- \r\ntitle: Hi\r\n---\r\nText\r\n'), { meta: { title: 'Hi' }, body: 'Text\r\n' });
  });

  test('a bare date is read as a date', () => {
    assert.deepEqual(meta('updated: 2026-11-01').updated, new Date(Date.UTC(2026, 10, 1)));
  });

  test('YAML that does not load gives no fields, but the block is still removed', () => {
    assert.deepEqual(splitFrontMatter('---\ntitle: [unclosed\n---\nText'), { meta: {}, body: 'Text' });
  });

  test('YAML that is not a map gives no fields', () => {
    assert.deepEqual(splitFrontMatter('---\njust a line\n---\nText'), { meta: {}, body: 'Text' });
  });

  test('without a closing line there is no front matter', () => {
    const markdown = '---\ntitle: Hi\n\nText';
    assert.deepEqual(splitFrontMatter(markdown), { meta: {}, body: markdown });
  });

  test('a document without front matter is returned whole', () => {
    assert.deepEqual(splitFrontMatter('# Hi\n'), { meta: {}, body: '# Hi\n' });
  });
});

describe('metaValue', () => {
  const fields = meta('title: Hi\ncount: 3\nsource:\n  title: inessential\nfeeds:\n  - title: Posts\nupdated: 2026-11-01\nempty:');

  test('reads top-level and dotted paths, through lists too', () => {
    assert.equal(metaValue(fields, 'title'), 'Hi');
    assert.equal(metaValue(fields, 'count'), 3);
    assert.equal(metaValue(fields, 'source.title'), 'inessential');
    assert.equal(metaValue(fields, 'feeds.0.title'), 'Posts');
  });

  test('maps, lists, dates, nulls and missing fields have no value', () => {
    for (const path of ['source', 'feeds', 'updated', 'empty', 'missing', 'title.length', 'source.missing.deeper', 'constructor']) {
      assert.equal(metaValue(fields, path), undefined, path);
    }
  });
});

describe('macroParts', () => {
  test('fills macros with and without spaces', () => {
    assert.equal(
      fill(`${DOC}# {{page.title}}\n\nBy {{ page.author }} on {{  page.pubDate}}.\n`),
      '# That About "Wraps" It Up\n\nBy Brent Simmons on Tue, 22 Sep 2026 18:35:22 GMT.\n',
    );
  });

  test('gives each filled macro its key, so the page can format it', () => {
    const { meta: fields } = splitFrontMatter(DOC);
    assert.deepEqual(macroParts('On {{page.pubDate}}', fields), ['On ', { key: 'pubDate', value: 'Tue, 22 Sep 2026 18:35:22 GMT' }]);
  });

  test('fills a dotted path from a nested map', () => {
    assert.equal(fill(`${DOC}From [{{page.source.title}}]({{page.source.url}})`), 'From [inessential](https://inessential.com/xml/rss.xml)');
  });

  test('leaves a missing key, a map, and non-page variables as written', () => {
    const text = '{{page.missing}} {{ page.source }} {{site.title}} {{page.title.extra}}';
    assert.equal(fill(`${DOC}${text}`), text);
  });

  test('leaves macros alone in a document without front matter', () => {
    assert.deepEqual(macroParts('# {{page.title}}', {}), ['# {{page.title}}']);
  });

  test('a value that is not a string is still filled', () => {
    assert.equal(fill('---\ncount: 3\n---\n{{page.count}} items'), '3 items');
  });
});

describe('frontMatterFeeds', () => {
  test('lists feeds in order with their titles and types', () => {
    assert.deepEqual(frontMatterFeeds(meta(`feeds:
  - url: /feed/
    title: Posts
  - url: /comments/feed/
    type: application/rss+xml
  - https://example.com/podcast.xml`)), [
      { url: '/feed/', title: 'Posts', type: undefined },
      { url: '/comments/feed/', title: undefined, type: 'application/rss+xml' },
      { url: 'https://example.com/podcast.xml', title: undefined, type: undefined },
    ]);
  });

  test('reads a list written at its key\'s own indent', () => {
    assert.deepEqual(frontMatterFeeds(meta('feeds:\n- url: /a/\n  title: A\n- url: /b/')), [
      { url: '/a/', title: 'A', type: undefined },
      { url: '/b/', title: undefined, type: undefined },
    ]);
  });

  test('skips an entry without a url and keeps the rest', () => {
    assert.deepEqual(frontMatterFeeds(meta('feeds:\n  - title: Missing\n  - 42\n  - url: /feed/')), [
      { url: '/feed/', title: undefined, type: undefined },
    ]);
  });

  test('no feeds field, or one that is not a list, means no feeds', () => {
    assert.deepEqual(frontMatterFeeds(meta('title: Home')), []);
    assert.deepEqual(frontMatterFeeds(meta('feeds: /feed/')), []);
  });
});

describe('isReadableFeedType', () => {
  const readable = [undefined, 'application/rss+xml', 'Application/RSS+XML; charset=utf-8', 'text/xml', 'application/xml'];
  const unreadable = ['application/atom+xml', 'application/feed+json', 'application/json', 'text/html'];
  for (const type of readable) test(`${type} can be shown`, () => assert.equal(isReadableFeedType(type), true));
  for (const type of unreadable) test(`${type} is left out`, () => assert.equal(isReadableFeedType(type), false));
});
