export type Param = string | number | null

/** The few calls the app needs from SQLite, so node:sqlite (server) and sql.js (browser preview) both fit. */
export interface Db {
  all<T>(sql: string, ...params: Param[]): T[]
  get<T>(sql: string, ...params: Param[]): T | undefined
  run(sql: string, ...params: Param[]): number
  exec(sql: string): void
}

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

const MIGRATIONS = [`
CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL);
CREATE TABLE workspaces (id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, brand TEXT NOT NULL, demo INTEGER NOT NULL DEFAULT 0);

CREATE TABLE competitors (
  id TEXT PRIMARY KEY, ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL, page_id TEXT, country TEXT NOT NULL DEFAULT 'IE', palette TEXT NOT NULL, synced_at TEXT);
CREATE INDEX competitors_ws ON competitors(ws);

CREATE TABLE library_ads (
  id TEXT PRIMARY KEY, ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  competitor_id TEXT NOT NULL REFERENCES competitors(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL, headline TEXT NOT NULL, body TEXT NOT NULL, cta TEXT NOT NULL,
  hook TEXT NOT NULL, angle TEXT NOT NULL, format TEXT NOT NULL, evidence TEXT NOT NULL,
  started_on TEXT NOT NULL, ended_on TEXT, variants INTEGER NOT NULL DEFAULT 1, snapshot_url TEXT,
  saved INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', teardown TEXT,
  UNIQUE (competitor_id, external_id));
CREATE INDEX library_ws ON library_ads(ws);

CREATE TABLE own_ads (
  id TEXT PRIMARY KEY, ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL, name TEXT NOT NULL, campaign TEXT NOT NULL, headline TEXT NOT NULL, body TEXT NOT NULL,
  hook TEXT NOT NULL, angle TEXT NOT NULL, format TEXT NOT NULL, dna_locked INTEGER NOT NULL DEFAULT 0,
  UNIQUE (ws, external_id));
CREATE TABLE metrics (
  ad_id TEXT NOT NULL REFERENCES own_ads(id) ON DELETE CASCADE, date TEXT NOT NULL,
  spend REAL NOT NULL, impressions INTEGER NOT NULL, reach INTEGER NOT NULL, clicks INTEGER NOT NULL,
  purchases REAL NOT NULL, revenue REAL NOT NULL, plays3s INTEGER NOT NULL, thruplays INTEGER NOT NULL,
  PRIMARY KEY (ad_id, date)) WITHOUT ROWID;

CREATE TABLE generations (
  id TEXT PRIMARY KEY, ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  hook TEXT NOT NULL, angle TEXT NOT NULL, audience TEXT NOT NULL, engine TEXT NOT NULL, evidence TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE variants (
  id TEXT PRIMARY KEY, generation_id TEXT NOT NULL REFERENCES generations(id) ON DELETE CASCADE, position INTEGER NOT NULL,
  headline TEXT NOT NULL, body TEXT NOT NULL, cta TEXT NOT NULL, template TEXT NOT NULL, points TEXT NOT NULL,
  rationale TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft');
CREATE INDEX variants_generation ON variants(generation_id);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY, ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, run_at TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, finished_at TEXT);
CREATE INDEX jobs_due ON jobs(status, run_at);
CREATE TABLE dismissals (ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, key TEXT NOT NULL, until TEXT NOT NULL, PRIMARY KEY (ws, key));
`]

export function migrate(db: Db): void {
  db.exec('PRAGMA foreign_keys = ON')
  const version = db.get<{ user_version: number }>('PRAGMA user_version')!.user_version
  for (let i = version; i < MIGRATIONS.length; i++)
    tx(db, () => {
      db.exec(MIGRATIONS[i])
      db.exec(`PRAGMA user_version = ${i + 1}`)
    })
}
