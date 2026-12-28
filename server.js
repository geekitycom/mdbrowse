import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { aboutSource } from './about.js';
import { markdownAlternate } from './alternate.js';
import { FEED_TYPES, parseRss } from './feed.js';
import { githubRawUrl } from './github.js';
import { homepageSource } from './homepage.js';
import { isMarkdownType } from './markdown-type.js';
import { FetchError, isPublicAddress, readBody, safeGet } from './safe-fetch.js';
import { tocSource } from './toc.js';

const PORT = Number(process.env.PORT) || 3000;
const ROOT = import.meta.dirname;
const MAX_BYTES = 5 * 1024 * 1024;
// For local development against servers on this machine or the LAN.
const isAllowed = process.env.MDBROWSE_ALLOW_PRIVATE === 'true' ? () => true : isPublicAddress;

const homepage = homepageSource({ url: process.env.MDBROWSE_HOMEPAGE_URL, file: join(ROOT, 'homepage.md') });

const STATIC = {
  '/app.js': 'public/app.js',
  '/sanitize.js': 'public/sanitize.js',
  '/front-matter.js': 'public/front-matter.js',
  '/viewer-link.js': 'public/viewer-link.js',
  '/manifest.webmanifest': 'public/manifest.webmanifest',
  '/favicon.ico': 'public/icons/favicon.ico',
  '/favicon.svg': 'public/icons/favicon.svg',
  '/apple-touch-icon.png': 'public/icons/apple-touch-icon.png',
  '/icon-192.png': 'public/icons/icon-192.png',
  '/icon-512.png': 'public/icons/icon-512.png',
  '/icon-maskable-512.png': 'public/icons/icon-maskable-512.png',
  '/vendor/marked.js': 'node_modules/marked/lib/marked.esm.js',
  '/vendor/purify.js': 'node_modules/dompurify/dist/purify.es.mjs',
  '/vendor/js-yaml.js': 'node_modules/js-yaml/dist/js-yaml.mjs',
  '/vendor/github-markdown.css': 'node_modules/github-markdown-css/github-markdown.css',
};

const MIME = { '.md': 'text/markdown; charset=utf-8', '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

// iOS also asks for sized and -precomposed variants of the icon by name.
const APPLE_ICON = /^\/apple-touch-icon(-\d+x\d+)?(-precomposed)?\.png$/;

const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);

function looksLikeHtml(body) {
  const head = body.slice(0, 1024).replace(/^﻿/, '').replace(/^\s*(<!--[\s\S]*?-->\s*)*/, '').toLowerCase();
  return /^<(!doctype html|html|head|body)[\s>]/.test(head);
}

// `linkedAsMarkdown` is for a page's Markdown alternate, which the page has
// already said is Markdown, so it is read as Markdown when served as text/plain.
async function fetchOne(target, { linkedAsMarkdown = false } = {}) {
  let url;
  try {
    url = new URL(target);
  } catch {
    return { ok: false, url: target, error: 'Not a valid URL.' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, url: target, error: 'Only http and https URLs are supported.' };
  }

  const failedTo = (err) => {
    if (err instanceof FetchError) return err.message;
    if (err.name === 'TimeoutError' || err.name === 'AbortError') return `Timed out fetching from ${url.host}.`;
    return `Could not connect to ${url.host}.`;
  };

  let finalUrl, res;
  try {
    ({ url: finalUrl, response: res } = await safeGet(url, {
      headers: {
        Accept: 'text/markdown, text/x-markdown;q=0.9, text/plain;q=0.8',
        'Accept-Encoding': 'identity',
        'User-Agent': 'mdbrowse',
      },
      timeoutMs: 15000,
      isAllowed,
    }));
  } catch (err) {
    return { ok: false, url: url.href, error: failedTo(err) };
  }

  const status = res.statusCode;
  const ok = status >= 200 && status < 300;
  const contentType = (res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  const fail = (error) => {
    res.destroy();
    return { ok: false, url: finalUrl.href, status, error: ok ? error : `Server responded ${status} ${res.statusMessage}.` };
  };

  const plainLinkedAsMarkdown = linkedAsMarkdown && contentType === 'text/plain';
  if (!plainLinkedAsMarkdown && !isMarkdownType(contentType, finalUrl.href)) {
    const error = `Not markdown: server returned ${contentType}.`;
    if (ok && FEED_TYPES.has(contentType)) {
      const feed = await readBody(res, MAX_BYTES).then(parseRss, () => null);
      return feed ? { ok: true, url: finalUrl.href, status, contentType, feed } : fail(error);
    }
    if (!ok || !HTML_TYPES.has(contentType)) return fail(error);
    const alternate = await readBody(res, MAX_BYTES).then((html) => markdownAlternate(html, finalUrl), () => null);
    return { ...fail(error), alternate };
  }
  if (Number(res.headers['content-length']) > MAX_BYTES) {
    return fail('Document is larger than 5 MB.');
  }

  let markdown;
  try {
    markdown = await readBody(res, MAX_BYTES);
  } catch (err) {
    return { ok: false, url: finalUrl.href, status, error: failedTo(err) };
  }
  if (looksLikeHtml(markdown)) {
    const error = `Not markdown: ${contentType || 'response'} body is an HTML document.`;
    return { ...fail(error), alternate: ok && markdownAlternate(markdown, finalUrl) };
  }
  if (!ok && !markdown.trim()) return fail();
  return { ok: true, url: finalUrl.href, status, contentType: contentType || 'unknown', markdown, ...contentLocation(res, finalUrl) };
}

// The file a server says it answered with, as when it answers a folder's
// address with its readme.
function contentLocation(res, finalUrl) {
  try {
    const value = res.headers['content-location'];
    return value ? { contentLocation: new URL(value, finalUrl).href } : {};
  } catch {
    return {};
  }
}

// The text of a site's table of contents, or of an outline it includes, or
// null when it can't be had.
async function fetchOutline(target) {
  try {
    const { response } = await safeGet(new URL(target), {
      headers: {
        Accept: 'text/x-opml, text/xml;q=0.9, application/xml;q=0.8',
        'Accept-Encoding': 'identity',
        'User-Agent': 'mdbrowse',
      },
      timeoutMs: 15000,
      isAllowed,
    });
    if (response.statusCode < 200 || response.statusCode >= 300) {
      response.destroy();
      return null;
    }
    return await readBody(response, MAX_BYTES);
  } catch {
    return null;
  }
}

const toc = tocSource({ fetchText: fetchOutline });
const about = aboutSource({ fetchDocument: fetchOne });

// An HTML page can point to its Markdown version with
// <link rel="alternate" type="text/markdown">, which is shown in its place.
// A Markdown file's page on GitHub is replaced by the raw file without
// fetching the page; if the raw file can't be had, the page is fetched.
async function fetchPage(target) {
  const raw = githubRawUrl(target);
  if (raw) {
    const file = await fetchOne(raw, { linkedAsMarkdown: true });
    if (file.ok && file.status < 300) return { ...file, alternateOf: target };
  }
  const { alternate, ...result } = await fetchOne(target);
  if (!alternate) return result;
  const { alternate: _, ...markdown } = await fetchOne(alternate, { linkedAsMarkdown: true });
  return markdown.ok && markdown.status < 300 ? { ...markdown, alternateOf: result.url } : result;
}

function isSiteRoot(target) {
  try {
    const { pathname, search } = new URL(target);
    return pathname === '/' && !search;
  } catch {
    return false;
  }
}

// Where a site whose homepage has no markdown may still have some, in the order
// tried: the homepage's own Markdown version, as static sites publish it, then
// an overview of the site (https://llmstxt.org).
const ROOT_FALLBACKS = ['/index.md', '/llms.txt'];

async function fetchSite(target) {
  const result = await fetchPage(target);
  if (result.ok || !result.status || !isSiteRoot(target)) return result;
  for (const path of ROOT_FALLBACKS) {
    const fallback = await fetchOne(new URL(path, result.url).href);
    if (fallback.ok && fallback.status < 300) return { ...fallback, fallbackFrom: result.url };
  }
  return result;
}

function candidatesFor(input) {
  const trimmed = input.trim();
  return /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? [trimmed] : [`https://${trimmed}`, `http://${trimmed}`];
}

// Tries https then http for an address typed without a scheme, and keeps the
// requested #fragment, which is never sent to the server and so is missing
// from the final URL.
async function fetchMarkdown(input) {
  let result;
  for (const candidate of candidatesFor(input)) {
    const attempt = await fetchSite(candidate);
    result ??= attempt;
    if (attempt.ok) {
      result = attempt;
      break;
    }
  }
  const fragment = input.includes('#') ? input.slice(input.indexOf('#')) : '';
  if (fragment && !result.url.includes('#')) result.url += fragment;
  return result;
}

// Opening /?url= in a new tab fetches on the server. A page that is not
// markdown is redirected to, so it opens as a normal page, but only when the
// link was followed from mdbrowse itself; otherwise anyone could use
// /?url= as an open redirect to send people anywhere.
async function serveBrowser(req, res, target) {
  const result = target ? await fetchMarkdown(target) : null;
  if (result && !result.ok && result.status && req.headers['sec-fetch-site'] === 'same-origin') {
    res.writeHead(302, { Location: result.url });
    return res.end();
  }
  const page = await readFile(join(ROOT, 'public/index.html'), 'utf8');
  const initial = result
    ? `<script id="initial-result" type="application/json">${JSON.stringify(result).replace(/</g, '\\u003c')}</script>`
    : '';
  // A function, because a $ in a replacement string can have a special meaning.
  send(res, 200, 'text/html; charset=utf-8', page.replace('<!--initial-result-->', () => initial));
}

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type });
  res.end(body);
}

async function handle(req, res) {
  // A path such as //%3f reads as a host, and not a valid one.
  if (!URL.canParse(req.url, 'http://localhost')) return send(res, 400, 'text/plain', 'Bad request');
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');

  if (pathname === '/healthz') return send(res, 200, 'text/plain', 'ok');

  if (pathname === '/api/fetch') {
    const result = await fetchMarkdown(searchParams.get('url') ?? '');
    return send(res, 200, 'application/json', JSON.stringify(result));
  }

  if (pathname === '/api/toc') {
    const links = await toc.links(searchParams.get('url') ?? '', searchParams.get('file'));
    return send(res, 200, 'application/json', JSON.stringify(links));
  }

  if (pathname === '/api/about') {
    const url = await about(searchParams.get('url') ?? '');
    return send(res, 200, 'application/json', JSON.stringify({ url }));
  }

  if (pathname === '/api/contents') {
    const contents = await toc.contents(searchParams.get('url') ?? '');
    return send(res, 200, 'application/json', JSON.stringify(contents));
  }

  if (pathname === '/') return serveBrowser(req, res, searchParams.get('url'));

  if (pathname === '/homepage.md') {
    try {
      return send(res, 200, MIME['.md'], await homepage());
    } catch {
      return send(res, 500, 'text/plain', 'Could not read file');
    }
  }

  const file = STATIC[APPLE_ICON.test(pathname) ? '/apple-touch-icon.png' : pathname];
  if (!file) return send(res, 404, 'text/plain', 'Not found');
  try {
    const body = await readFile(join(ROOT, file));
    send(res, 200, MIME[extname(file)] ?? 'application/octet-stream', body);
  } catch {
    send(res, 500, 'text/plain', 'Could not read file');
  }
}

http
  .createServer(async (req, res) => {
    // An error left uncaught here would stop the server for everyone.
    try {
      await handle(req, res);
    } catch (err) {
      console.error(`Could not answer ${req.method} ${req.url}:`, err);
      if (res.headersSent) res.destroy();
      else send(res, 500, 'text/plain', 'Something went wrong');
    }
  })
  .listen(PORT, () => console.log(`mdbrowse on http://localhost:${PORT}`));
