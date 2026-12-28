# Magpie

A Meta Ads operating system. It watches competitor ads and reels, finds the ideas rivals keep paying for, tells you which of your own ads to scale or cut, and writes new ones from facts you can prove.

**[Try it live](https://magpie-ads.vercel.app)**: open the demo workspace, no password. Each visitor gets a private copy, deleted after a day.

![Dashboard: cost per purchase, budget split, decisions and every ad on one map](docs/dashboard.png)

The demo workspace is a made-up brand, Garam, with made-up competitors and results.

## What it does

| Screen | Question it answers |
| --- | --- |
| Dashboard | How much is going to ads that miss the target, which ads need a decision, and what did rivals change this week? |
| Competitors | Which rival ads have lasted, and why might they work? |
| Reels | Which competitor reels reached far beyond what that brand usually gets, and what do they say? |
| Research | Which hook and angle pairs do rivals keep running that we have not tried? |
| Performance | Is this ad good, bad, or too early to call? Is it wearing out? |
| Studio | Write, check, edit, approve and export new ads in three sizes. |

## Run it

Needs Node 22.13 or later.

```bash
npm install
cp .env.example .env   # paste your Neon connection string into DATABASE_URL
npm run dev            # http://localhost:5173
```

No API keys are needed. Tables are created on the first start. With `DATABASE_URL` empty, development runs on a local Postgres kept in `data/pg`, with nothing to install.

For production, set `DATABASE_URL`, then `npm run build && npm start` serves the app and API on port 8787, or use the Dockerfile. With `NODE_ENV=production` the session cookie is HTTPS only.

Magpie writes and explains ads with its own rules. To hand that job to Claude, set `ANTHROPIC_API_KEY`.

## How it decides

**Scale or cut.** Ten purchases at a good price can be luck. Each ad gets a 90% interval on its cost per purchase, from a Poisson interval on its purchase count. It is called only when the whole interval is on one side of the target, and never before it has spent twice the target.

**Wearing out.** The last 7 days' click rate is compared with the ad's first 7. A drop is reported at 20% or more, and only if a two-proportion test rules out chance.

**Competitor strength.** Meta does not publish competitors' results. The score reads what they keep paying for: 70 points for time in market, 30 for versions running. It is a hint, and the app says so.

**Reels.** Each reel's views are compared with the median of the same brand's other reels, once there are four to compare with. Three times the median or more is a breakout. This finds good ideas from small accounts, not just big audiences.

**Gaps.** Ads are sorted by hook and angle using readable rules, and the phrases that decided each label are shown. A gap is a pair where a rival has kept strong ads for 30 days and you have run none.

**Invented claims.** Any number in generated copy that is not in the brand's own facts blocks approval, whoever wrote it.

## How it is built

```
src/core     Analysis, classifier, copy checks, ad drawing. Pure functions, no I/O.
src/api      Hono API, Postgres schema, sessions, job queue, Meta client.
src/demo     Seed data, loaded through the same import path as real data.
server       Node host: Postgres driver, optional Claude client, scheduler.
web          React app.
preview      The same API and app running in the browser, on Postgres compiled to WebAssembly.
```

- Accounts use PBKDF2 passwords and hashed session tokens. Every query is scoped to a workspace, and a test checks one account cannot reach another's data.
- The server never polls the database, so Neon can go to sleep when nobody is using it.
- Syncs run from a database-backed queue, with growing delays on Meta throttling, and pick up again after a restart.
- Meta access is read only. Nothing here can change or spend on an ad account.
- One function draws every ad as SVG, so the app, the API and the PNG export match.

## The public demo on Vercel

1. Import this repository at [vercel.com/new](https://vercel.com/new). `vercel.json` sets the build, so leave the settings as they are.
2. In the project, open Storage and create a new Neon database in Singapore. That adds `DATABASE_URL`.
3. Redeploy.

Each visitor gets a workspace of their own, deleted after a day, and there are no accounts. Use a database made for this and nothing else.

`npm run build:vercel` makes the build and [`server/vercel.ts`](server/vercel.ts) is the function. The normal server doesn't use either.

## Limits

- Meta's Ad Library API returns ordinary commercial ads only if they reached the EU or UK. For other markets, add ads by hand.
- Instagram shares competitors' reel captions and counts, for business and creator accounts only, and only when `META_IG_USER_ID` is set. It does not share transcripts: paste them or import a CSV.
- Competitor artwork is redrawn from the ad's words. The real artwork is one link away in Ad Library.
- Sign-in rate limits are counted per server process. Running several would need a shared limiter.
- Approved ads leave as PNGs and a CSV. Publishing to Meta is not built.

## Tests

`npm test` covers the statistics, classifier, CSV import, copy checks, Meta client and job retries against a fake Graph API, and the HTTP API end to end. It runs on Postgres in WebAssembly. To run it on a real server, set `TEST_DATABASE_URL`. **The tests empty that database**, so never point them at one you use.
