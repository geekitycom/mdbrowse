import { siteCache } from './site-cache.js';

// A site's profile is a Markdown file at /.well-known/about.md, AboutSpec's
// convention (https://aboutspec.org).

// Answers the URL of the profile of the site a page is on, or null when it
// has none. fetchDocument(url) answers { ok, status, url }, where ok means the
// response is Markdown, whatever its status.
export function aboutSource({ fetchDocument, ttlMs }) {
  const aboutFor = siteCache(async (origin) => {
    const doc = await fetchDocument(`${origin}/.well-known/about.md`);
    return doc.ok && doc.status < 300 ? doc.url : null;
  }, { ttlMs });

  return async (pageUrl) => {
    if (!URL.canParse(pageUrl)) return null;
    const { protocol, origin } = new URL(pageUrl);
    return protocol === 'http:' || protocol === 'https:' ? aboutFor(origin) : null;
  };
}
