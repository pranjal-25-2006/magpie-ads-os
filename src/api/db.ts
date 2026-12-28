export type Param = string | number | boolean | null | string[]

/** What the app needs from Postgres. node-postgres (Neon) and PGlite (tests, preview, local runs) both provide it. */
export interface Queries {
  all<T>(sql: string, ...params: Param[]): Promise<T[]>
  get<T>(sql: string, ...params: Param[]): Promise<T | undefined>
  /** returns the number of rows changed */
  run(sql: string, ...params: Param[]): Promise<number>
}
export interface Db extends Queries {
  /** runs several statements separated by semicolons, without parameters */
  tx<T>(fn: (q: Queries & { exec(sql: string): Promise<void> }) => Promise<T>): Promise<T>
}

const MIGRATIONS = [`
CREATE TABLE users (id uuid PRIMARY KEY, email text NOT NULL UNIQUE, password text NOT NULL, created_at timestamptz NOT NULL);
CREATE TABLE sessions (token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE, expires_at timestamptz NOT NULL);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE TABLE workspaces (id uuid PRIMARY KEY, user_id uuid NOT NULL UNIQUE REFERENCES users ON DELETE CASCADE, brand jsonb NOT NULL, demo boolean NOT NULL DEFAULT false);

CREATE TABLE competitors (
  id uuid PRIMARY KEY, ws uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  name text NOT NULL, page_id text, country text NOT NULL DEFAULT 'IE', palette jsonb NOT NULL, synced_at timestamptz);
CREATE INDEX competitors_ws ON competitors (ws);

CREATE TABLE library_ads (
  id uuid PRIMARY KEY, ws uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  competitor_id uuid NOT NULL REFERENCES competitors ON DELETE CASCADE,
  external_id text NOT NULL, headline text NOT NULL, body text NOT NULL, cta text NOT NULL,
  hook text NOT NULL, angle text NOT NULL, format text NOT NULL, evidence jsonb NOT NULL,
  started_on date NOT NULL, ended_on date, variants integer NOT NULL DEFAULT 1, snapshot_url text,
  saved boolean NOT NULL DEFAULT false, note text NOT NULL DEFAULT '', teardown jsonb,
  UNIQUE (competitor_id, external_id));
CREATE INDEX library_ws ON library_ads (ws);

CREATE TABLE own_ads (
  id uuid PRIMARY KEY, ws uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  external_id text NOT NULL, name text NOT NULL, campaign text NOT NULL, headline text NOT NULL, body text NOT NULL,
  hook text NOT NULL, angle text NOT NULL, format text NOT NULL, dna_locked boolean NOT NULL DEFAULT false,
  UNIQUE (ws, external_id));
CREATE TABLE metrics (
  ad_id uuid NOT NULL REFERENCES own_ads ON DELETE CASCADE, date date NOT NULL,
  spend double precision NOT NULL, impressions integer NOT NULL, reach integer NOT NULL, clicks integer NOT NULL,
  purchases double precision NOT NULL, revenue double precision NOT NULL, plays3s integer NOT NULL, thruplays integer NOT NULL,
  PRIMARY KEY (ad_id, date));

CREATE TABLE generations (
  id uuid PRIMARY KEY, ws uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  hook text NOT NULL, angle text NOT NULL, audience text NOT NULL, engine text NOT NULL, evidence jsonb NOT NULL, created_at timestamptz NOT NULL);
CREATE INDEX generations_ws ON generations (ws, created_at DESC);
CREATE TABLE variants (
  id uuid PRIMARY KEY, generation_id uuid NOT NULL REFERENCES generations ON DELETE CASCADE, position integer NOT NULL,
  headline text NOT NULL, body text NOT NULL, cta text NOT NULL, template text NOT NULL, points jsonb NOT NULL,
  rationale text NOT NULL, status text NOT NULL DEFAULT 'draft');
CREATE INDEX variants_generation ON variants (generation_id);

CREATE TABLE jobs (
  id uuid PRIMARY KEY, ws uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  kind text NOT NULL, status text NOT NULL, attempts integer NOT NULL DEFAULT 0, run_at timestamptz NOT NULL,
  message text NOT NULL DEFAULT '', created_at timestamptz NOT NULL, started_at timestamptz, finished_at timestamptz);
CREATE INDEX jobs_ws ON jobs (ws, created_at DESC);
-- At most one open job of a kind per workspace, enforced here so two requests cannot race past a check.
CREATE UNIQUE INDEX jobs_open ON jobs (ws, kind) WHERE status IN ('queued', 'running');
CREATE TABLE dismissals (ws uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE, key text NOT NULL, until date NOT NULL, PRIMARY KEY (ws, key));
`, `
ALTER TABLE competitors ADD COLUMN handle text;
CREATE TABLE reels (
  id uuid PRIMARY KEY, ws uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  competitor_id uuid NOT NULL REFERENCES competitors ON DELETE CASCADE,
  external_id text NOT NULL, permalink text, posted_on date NOT NULL, caption text NOT NULL, transcript text NOT NULL DEFAULT '',
  views integer, likes integer, comments integer, hook text NOT NULL, angle text NOT NULL,
  saved boolean NOT NULL DEFAULT false, note text NOT NULL DEFAULT '',
  UNIQUE (competitor_id, external_id));
CREATE INDEX reels_ws ON reels (ws, posted_on DESC);
`]

/** Brings the schema up to date. The lock keeps two servers starting together from both applying a step. */
export async function migrate(db: Db): Promise<void> {
  await db.tx(async (q) => {
    await q.run('SELECT pg_advisory_xact_lock(712044)')
    await q.exec('CREATE TABLE IF NOT EXISTS magpie_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
    const { v } = (await q.get<{ v: number }>('SELECT coalesce(max(version), 0)::int AS v FROM magpie_migrations'))!
    for (let i = v; i < MIGRATIONS.length; i++) {
      await q.exec(MIGRATIONS[i])
      await q.run('INSERT INTO magpie_migrations (version) VALUES ($1)', i + 1)
    }
  })
}
