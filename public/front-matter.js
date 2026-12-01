import { load } from 'js-yaml';

// Front matter is read the way BonBon reads it: the first line is `---`, the
// block ends at the next line that is `---` or `...`, and what is between is
// YAML. Without a closing line there is no front matter. YAML that does not
// load, or is not a map, gives no fields, but the block is still removed.
export function splitFrontMatter(markdown) {
  const lines = markdown.split('\n');
  if (lines[0].trim() !== '---') return { meta: {}, body: markdown };
  const end = lines.findIndex((line, i) => i > 0 && (line.trim() === '---' || line.trim() === '...'));
  if (end === -1) return { meta: {}, body: markdown };
  let meta = {};
  try {
    const value = load(lines.slice(1, end).join('\n'));
    if (value !== null && typeof value === 'object') meta = value;
  } catch {
    // Unreadable YAML is dropped, as BonBon drops it.
  }
  return { meta, body: lines.slice(end + 1).join('\n') };
}

// The value at a dotted path, such as `source.title` or `feeds.0.url`. Maps
// and lists are not values, nor are dates, so they give undefined, as in
// BonBon.
export function metaValue(meta, path) {
  let value = meta;
  for (const part of path.split('.')) {
    value = value !== null && typeof value === 'object' && Object.hasOwn(value, part) ? value[part] : undefined;
  }
  return value === null || typeof value === 'object' ? undefined : value;
}

const MACRO = /\{\{\s*page\.([A-Za-z0-9_.]+)\s*\}\}/g;

// Splits text at its Jekyll-style `{{ page.key }}` macros. Each macro with a
// value becomes `{ key, value }`; one without a value stays in the text as
// written.
export function macroParts(text, meta) {
  const parts = [];
  let last = 0;
  for (const match of text.matchAll(MACRO)) {
    const value = metaValue(meta, match[1]);
    if (value === undefined) continue;
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push({ key: match[1], value });
    last = match.index + match[0].length;
  }
  if (last < text.length || !parts.length) parts.push(text.slice(last));
  return parts;
}

// The feeds a document lists in its `feeds` front matter, in order. Each is a
// map with a `url` and an optional `title` and `type`; a bare URL is accepted
// as an entry too.
export function frontMatterFeeds(meta) {
  if (!Array.isArray(meta.feeds)) return [];
  const text = (value) => (typeof value === 'string' ? value : undefined);
  return meta.feeds
    .map((entry) => (typeof entry === 'string' ? { url: entry } : { url: text(entry?.url), title: text(entry?.title), type: text(entry?.type) }))
    .filter((feed) => feed.url)
    .map(({ url, title, type }) => ({ url, title, type }));
}

// The types mdbrowse can show a feed of: RSS, and the generic XML types RSS
// is often served as.
const READABLE_FEED_TYPES = new Set(['application/rss+xml', 'text/xml', 'application/xml']);

// Whether mdbrowse can show a feed of this type. A feed with no type may
// well be RSS, so it counts.
export function isReadableFeedType(type) {
  return !type || READABLE_FEED_TYPES.has(type.split(';')[0].trim().toLowerCase());
}
