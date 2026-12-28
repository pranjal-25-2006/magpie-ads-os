# Magpie

A Meta Ads operating system. It watches competitor ads, finds the ideas rivals keep paying for, tells you which of your own ads to scale or cut, and writes new ones from facts you can prove.

![Research: hooks and angles competitors keep running](docs/research.png)

The demo workspace is a made-up brand, Garam, with made-up competitors and results.

## What it does

| Screen | Question it answers |
| --- | --- |
| Today | Which ads need a decision, and what did competitors change this week? |
| Competitors | Which rival ads have lasted, and why might they work? |
| Research | Which hook and angle pairs do rivals keep running that we have not tried? |
| Performance | Is this ad good, bad, or too early to call? Is it wearing out? |
| Studio | Write, check, edit, approve and export new ads in three sizes. |

## Run it

Needs Node 22.13 or later.

```bash
npm install
cp .env.example .env   # every key is optional
npm run dev            # http://localhost:5173
```

For production, `npm run build && npm start` serves the app and API on port 8787, or use the Dockerfile. With `NODE_ENV=production` the session cookie is HTTPS only.

To turn on Claude, set `ANTHROPIC_API_KEY` in `.env`.

## How it decides

**Scale or cut.** Ten purchases at a good price can be luck. Each ad gets a 90% interval on its cost per purchase, from a Poisson interval on its purchase count. It is called only when the whole interval is on one side of the target, and never before it has spent twice the target.

**Wearing out.** The last 7 days' click rate is compared with the ad's first 7. A drop is reported at 20% or more, and only if a two-proportion test rules out chance.

**Competitor strength.** Meta does not publish competitors' results. The score reads what they keep paying for: 70 points for time in market, 30 for versions running. It is a hint, and the app says so.

**Gaps.** Ads are sorted by hook and angle using readable rules, and the phrases that decided each label are shown. A gap is a pair where a rival has kept strong ads for 30 days and you have run none.

**Invented claims.** Any number in generated copy that is not in the brand's own facts blocks approval, whoever wrote it.

## How it is built

```
src/core     Analysis, classifier, copy checks, ad drawing. Pure functions, no I/O.
src/api      Hono API, SQLite schema, sessions, job queue, Meta client.
src/demo     Seed data, loaded through the same import path as real data.
server       Node host: SQLite driver, Claude client, scheduler.
web          React app.
preview      The same API and app running inside one HTML file.
```

- Accounts use PBKDF2 passwords and hashed session tokens. Every query is scoped to a workspace, and a test checks one account cannot reach another's data.
- Syncs run from a database-backed queue, with growing delays on Meta throttling, and pick up again after a restart.
- Meta access is read only. Nothing here can change or spend on an ad account.
- One function draws every ad as SVG, so the app, the API and the PNG export match.

## Limits

- Meta's Ad Library API returns ordinary commercial ads only if they reached the EU or UK. For other markets, add ads by hand.
- Competitor artwork is redrawn from the ad's words. The real artwork is one link away in Ad Library.
- One server process and one SQLite file. More than one process would need a shared database and rate limiter.
- Approved ads leave as PNGs and a CSV. Publishing to Meta is not built.

## Tests

`npm test` covers the statistics, classifier, CSV import, copy checks, Meta client and job retries against a fake Graph API, and the HTTP API end to end.
