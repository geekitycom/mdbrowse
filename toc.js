import { XMLParser, XMLValidator } from 'fast-xml-parser';

// A site's table of contents is an OPML outline at /.well-known/toc.opml,
// BonBon's convention. A page that names no previous or next page in its
// front matter gets them from the outline: the lines before and after it.

const TTL_MS = 5 * 60 * 1000;
const MAX_SITES = 100;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  parseTagValue: false,
  isArray: (name) => name === 'outline',
});

// Outline = { url?: string, type?: string, subs: Outline[] }
function toOutline(node, fileUrl) {
  if (!node || typeof node !== 'object') return { subs: [] };
  let url;
  try {
    url = typeof node['@url'] === 'string' ? new URL(node['@url'], fileUrl).href : undefined;
  } catch {
    url = undefined;
  }
  const type = typeof node['@type'] === 'string' ? node['@type'] : undefined;
  return { url, type, subs: (node.outline ?? []).map((sub) => toOutline(sub, fileUrl)) };
}

// The outline's body, with each line's url made absolute against the file's
// own URL. Returns null for anything that is not OPML.
export function parseOpml(xml, fileUrl) {
  if (typeof xml !== 'string' || XMLValidator.validate(xml) !== true) return null;
  const body = parser.parse(xml).opml?.body;
  if (body === undefined) return null;
  return toOutline(body, fileUrl);
}

const isInclude = (node) => node.type === 'include' && node.url !== undefined;

const includesIn = (node) => node.subs.flatMap((sub) => (isInclude(sub) ? [sub] : includesIn(sub)));

// The site's outline, with each include line's outline put under it, one
// level deep as BonBon does. An include that can't be read stays empty.
async function loadToc(origin, fetchText) {
  const tocUrl = `${origin}/.well-known/toc.opml`;
  const root = parseOpml(await fetchText(tocUrl), tocUrl);
  if (!root) return null;
  await Promise.all(includesIn(root).map(async (node) => {
    node.subs = parseOpml(await fetchText(node.url), node.url)?.subs ?? [];
  }));
  return root;
}

// A domain can hold several sites, each brought in by an include line. A
// page in the folder an include describes, the part of its URL before
// /.well-known/, is in that site's outline; any other page is in the root's.
export function siteOutline(root, pageUrl) {
  let site = root.subs;
  for (const node of root.subs) {
    if (!isInclude(node)) continue;
    const folder = node.url.slice(0, node.url.lastIndexOf('/.well-known/') + 1);
    if (folder && pageUrl.startsWith(folder)) site = node.subs;
  }
  return site;
}

const withoutHash = (url) => url.split('#')[0];

// The lines before and after the page, with the outline flattened top to
// bottom and children after their parent. The tour is a loop: the first
// line's previous is the last. The page is the line at its URL, or at the
// file the server said it was (Content-Location), so a folder and its readme
// are one page.
export function tocNeighbors(subs, pageUrl, fileUrl = pageUrl) {
  const stops = [];
  const walk = (nodes) => {
    for (const node of nodes) {
      if (node.url !== undefined && node.type !== 'include') stops.push(withoutHash(node.url));
      walk(node.subs);
    }
  };
  walk(subs);

  const page = withoutHash(pageUrl);
  const file = withoutHash(fileUrl);
  const isPage = (stop) => stop === page || stop === file;
  const first = stops.findIndex(isPage);
  if (first === -1) return {};
  const nearest = (from, step) => {
    for (let k = 1; k < stops.length; k++) {
      const stop = stops[(((from + step * k) % stops.length) + stops.length) % stops.length];
      if (!isPage(stop)) return stop;
    }
    return undefined;
  };
  const previous = nearest(first, -1);
  const next = nearest(stops.findLastIndex(isPage), 1);
  return { ...(previous && { previous }), ...(next && { next }) };
}

// Returns a function that gives a page's { previous, next } from its site's
// table of contents, or {} when it has none or the page is not in it.
// fetchText(url) answers a file's text, or null when it can't be had. Each
// site's outline, or the lack of one, is kept for ttlMs.
export function tocSource({ fetchText, ttlMs = TTL_MS }) {
  const cache = new Map();

  function tocFor(origin) {
    const now = Date.now();
    for (const [key, entry] of cache) if (now - entry.fetchedAt >= ttlMs) cache.delete(key);
    if (!cache.has(origin)) {
      // Oldest first, so a flood of sites can't hold more than MAX_SITES outlines.
      if (cache.size >= MAX_SITES) cache.delete(cache.keys().next().value);
      cache.set(origin, { toc: loadToc(origin, fetchText).catch(() => null), fetchedAt: now });
    }
    return cache.get(origin).toc;
  }

  return async (pageUrl, fileUrl) => {
    let page, file;
    try {
      page = new URL(pageUrl);
      file = fileUrl ? new URL(fileUrl, page) : page;
    } catch {
      return {};
    }
    if (page.protocol !== 'http:' && page.protocol !== 'https:') return {};
    const root = await tocFor(page.origin);
    return root ? tocNeighbors(siteOutline(root, page.href), page.href, file.href) : {};
  };
}
