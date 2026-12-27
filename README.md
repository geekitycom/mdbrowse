# mdbrowse

A browser for the web of Markdown, running inside your browser. Type a URL in
the address bar and mdbrowse fetches it asking for Markdown, then renders it as
GitHub-flavored Markdown. Links open inside mdbrowse, and Back, Forward and
`#section` links work the way they do in a normal browser.

- Requests send `Accept: text/markdown, text/x-markdown;q=0.9, text/plain;q=0.8`.
  A response is shown only if it is one of those types and its body is not an
  HTML document. A `text/plain` response counts only when its file name ends
  in `.md` or `.markdown`, or is `llms.txt` or `llms-full.txt`, since the
  llms.txt format is Markdown but sites serve it as `text/plain`.
- An address without a scheme tries `https://` first, then `http://`.
- Clicking a link that turns out not to be Markdown opens it in the same tab
  as a normal web page, and Back returns to mdbrowse. Cmd-click, Ctrl-click
  and "Open in new tab" open the link in mdbrowse in a new tab, which goes on
  to the normal page when it is not Markdown. An address typed into the bar,
  or a `/?url=` link from another site, shows an error for a non-Markdown page
  instead, so `/?url=` can't be used to send people to arbitrary sites. The
  error has a plain link to the page, to open it in the browser.
- An RSS 2.0 feed, served as `application/rss+xml`, `text/xml` or
  `application/xml`, is shown as a list of its items in feed order, each
  with its title linked to its page, or its date when it has no title. An
  item's body is shown only when the feed carries it as Markdown in
  [`<source:markdown>`](https://source.scripting.com); HTML descriptions
  are never shown. Other XML is not Markdown.
- An HTML page that links to a Markdown version of itself with
  `<link rel="alternate" type="text/markdown" href="...">` in its head shows
  that version instead.
- When a site's root page has no Markdown, mdbrowse tries the site's
  `/index.md`, then its [`/llms.txt`](https://llmstxt.org), and goes to the
  first that is Markdown.
- An error response with a Markdown body is shown, with its status code in the
  status line.
- Front matter is optional. It is read the way
  [BonBon](https://github.com/scripting/bonBon) reads it: YAML between a
  first line of `---` and the next line of `---` or `...`. A block without
  a closing line is not front matter. A block whose YAML does not load is
  removed and gives no fields.
- A `title` names the tab, and is shown as the heading when the document has
  no `# H1`. `urlPrev` and `urlNext`, BonBon's names, appear as Previous and
  Next links on the right of the status bar. `previous`, `next` and `home`
  work too; `urlPrev` and `urlNext` win over `previous` and `next`. Without a
  `home`, Home links to `/` on the document's site. An
  `updated`, `last_modified` or `modified` date is shown in the status line
  in the reader's locale. A bare date such as `2026-11-01` is that calendar
  day wherever the reader is.
- A document lists its feeds in a `feeds` list in its front matter, the
  equivalent of HTML's `<link rel="alternate" type="application/rss+xml">`.
  Each entry has a `url`, relative to the document or absolute, and an
  optional `title` and `type`. When a document lists feeds, an RSS button
  appears next to Home; it opens a menu of the feeds, each labelled with its
  `title` or its URL. Only feeds mdbrowse can show are listed: those whose
  `type` is RSS (or a generic XML type) or that have no `type`. Atom and
  JSON feeds are left out:

  ```yaml
  feeds:
    - url: /feed/
      title: Andrew Shell's Weblog
      type: application/rss+xml
    - url: /comments/feed/
      title: Comments
  ```
- A `{{ page.key }}` macro in the body, as Jekyll writes them, is replaced by
  that front matter value, as text. A nested field is reached with a dotted
  path, such as `{{ page.source.title }}`. A macro is left as written when its
  field is missing or is a list, a map or a date, and when it is in code.
  Macros in link addresses are filled too. Two follow BonBon: `pubDate` is
  shown as a date and time in the reader's locale, such as "October 23, 2026
  at 11:19 AM", and `title` is a link to `link` when the front matter has one.
- A document whose front matter names neither a previous nor a next page gets
  them from its site's table of contents, as in BonBon. That is an OPML
  outline at `/.well-known/toc.opml`. Its lines are read top to bottom, each
  line's children after it, and the links go to the lines before and after
  the document. The tour is a loop, so the first line's Previous is the last
  line. A line with `type="include"` brings in another outline, so a folder
  can have its own; a document in that folder steps through the folder's
  outline only. When a server answers a folder's address with a file and
  says so in a `Content-Location` header, the document is found under either
  address. Unlike BonBon, mdbrowse does not check that a neighbor exists or
  is Markdown before linking to it. mdbrowse keeps a site's outline for five
  minutes.
- When a document's site has a table of contents with lines in it, a Contents
  button appears next to the RSS button. It opens the outline as a tree, with
  the current document's line marked when it is listed. Branches start closed,
  except a lone line and those leading to the current document.
- When a document's or feed's site has a profile at `/.well-known/about.md`,
  as [AboutSpec](https://aboutspec.org) describes, an About link to it appears
  on the right of the status bar, after Next when there is one. The file has
  to be Markdown by the same rules as any document. Each subdomain is its own
  site. mdbrowse remembers whether a site has a profile for five minutes.
- Raw HTML in a document is sanitized to an allowlist modeled on GitHub's.
- The start page, at `/`, is [`homepage.md`](homepage.md).

## Run it locally

You need Node.js 24. pnpm comes from Corepack, at the version pinned in
`package.json`:

```sh
corepack enable
pnpm install
pnpm start
```

Then open <http://localhost:3000>. `pnpm start` restarts the server when
`server.js` or a module it imports changes. Files under `public/` and
`homepage.md` are read on every request, so a browser refresh picks them up.
This holds for `homepage.md` unless `MDBROWSE_HOMEPAGE_URL` is set (see
[Configuration](#configuration)).

`pnpm install` also installs the Git hook
that checks commit messages (see [Releasing](#releasing)).

Node.js 25 and later no longer include Corepack. On those versions, install it
first with `npm install --global corepack`.

Run the tests with:

```sh
pnpm test
```

### Configuration

| Variable | Default | Effect |
|---|---|---|
| `PORT` | `3000` | The port the server listens on. |
| `MDBROWSE_ALLOW_PRIVATE` | unset | Set to `true` to let mdbrowse fetch loopback, private and link-local addresses. |
| `MDBROWSE_HOMEPAGE_URL` | unset | A URL to fetch the start page from instead of the bundled `homepage.md`. |

When `MDBROWSE_HOMEPAGE_URL` is set, the server fetches the start page from it
and keeps each copy for five minutes. It then asks again with the copy's `ETag`,
if it came with one, so an unchanged page is not downloaded again. If a fetch
fails, it serves the last copy that loaded, or the bundled `homepage.md` if none
has. It tries again after five minutes, or after the time a `Retry-After` header
asks for if that is longer, up to an hour. To see the live start page while
developing, start the server with:

```sh
MDBROWSE_HOMEPAGE_URL=https://raw.githubusercontent.com/geekitycom/mdbrowse/refs/heads/main/homepage.md pnpm start
```

By default mdbrowse refuses to fetch any address that is not on the public
internet. It checks each redirect too. This stops a deployed instance from
being used to reach the server's own network. To browse Markdown served from
your own machine during development, start it with:

```sh
MDBROWSE_ALLOW_PRIVATE=true pnpm start
```

Do not set `MDBROWSE_ALLOW_PRIVATE` on a deployed instance.

## Releasing

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org).
A Husky `commit-msg` hook runs commitlint and rejects any other format.

[release-please](https://github.com/googleapis/release-please) runs on every
push to `main`. It keeps a release pull request open that bumps the version in
`package.json` and updates `CHANGELOG.md`:

- `fix:` makes a patch release.
- `feat:` makes a minor release.
- `feat!:`, or a `BREAKING CHANGE:` footer, makes a major release.
- Other types, such as `build:`, `ci:` and `docs:`, do not make a release on
  their own.

Merging the release pull request tags the version, creates the GitHub release
and publishes the Docker image. See the next section.

## Publishing the Docker image

When release-please creates a release, the `publish-image` job in
[`.github/workflows/release-please.yml`](.github/workflows/release-please.yml)
builds the image for `linux/amd64` and `linux/arm64` from the release tag and
pushes `ghcr.io/geekitycom/mdbrowse:<version>` and
`ghcr.io/geekitycom/mdbrowse:latest`. It logs in with the workflow's
`GITHUB_TOKEN`, so the package must grant this repository write access: in the
package's settings on GitHub, under "Manage Actions access", add
`geekitycom/mdbrowse` with the Write role.

To build and push by hand instead, for example to push an extra tag:

1. Update your local `main`:

   ```sh
   git pull
   ```

2. Build and push:

   ```sh
   pnpm docker:build-push
   ```

This pushes `ghcr.io/geekitycom/mdbrowse:<version>` and
`ghcr.io/geekitycom/mdbrowse:latest`, where `<version>` comes from
`package.json`. Docker must be running. If you are not logged in to ghcr.io,
the script runs `docker login ghcr.io`. Use your GitHub username and a personal
access token with the `write:packages` scope as the password.

Other forms:

```sh
pnpm docker:dry-run                        # print the tags; build nothing
pnpm docker:build-push beta                # also push the tag "beta"
./scripts/docker-build-push.sh --check-only   # check Docker and the login only
```

To confirm the image has both platforms:

```sh
docker buildx imagetools inspect ghcr.io/geekitycom/mdbrowse:<version>
```

A package on ghcr.io is private when it is first pushed. Either make it public
in the package's settings on GitHub, or run `docker login ghcr.io` on the
server with a token that has the `read:packages` scope.

## Deploying with dockge

[`deploy/compose.yaml`](deploy/compose.yaml) runs the published image as a
[dockge](https://github.com/louislam/dockge) stack. Plain `docker compose`
reads it the same way. Nothing else from this repository is needed on the
server, and the app keeps no state, so there are no volumes to set up.

1. In dockge, create a stack called `mdbrowse` and paste in the contents of
   `deploy/compose.yaml`.
2. In the stack's `.env`, set the version to run:

   ```sh
   MDBROWSE_TAG=1.1.0
   ```

   The stack does not start without it. You can use `latest`, but a pinned
   version lets you roll back by setting the previous one.
3. Optional: to publish on a host port other than 3000, add
   `MDBROWSE_HOST_PORT=8080` to the `.env`.
4. Start the stack.
5. Point your reverse proxy at `http://127.0.0.1:3000`, or at the port you set.
   The proxy terminates TLS. mdbrowse needs no forwarded headers.

The container publishes on `127.0.0.1` only, so it can be reached through the
reverse proxy and not directly from the internet. It runs as an unprivileged
user on a read-only filesystem, with no Linux capabilities and a 256 MB memory
limit. Docker checks `/healthz` every minute and marks the container unhealthy
if it stops answering.

To upgrade, publish the new image, change `MDBROWSE_TAG` in the `.env`, and
update the stack. To roll back, set the previous version and update again.

The stack sets `MDBROWSE_HOMEPAGE_URL` to `homepage.md` on the `main` branch,
so a change to the start page goes live within about ten minutes of reaching
`main`, with no new image: GitHub caches the file for five minutes, and
mdbrowse keeps its copy for five more. The copy of `homepage.md` in the image is
served only when GitHub cannot be reached.
