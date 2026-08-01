'use strict';
// SQLite store for HoldCrew Casting. Mirrors the reels db.js idiom: base schema
// via CREATE TABLE IF NOT EXISTS, later changes gated by PRAGMA user_version.
// WAL keeps the nightly file-copy backup safe.
//
// Data model (see PLAN.md): a casting_project per (tenant, job); a role registry;
// a flat candidate pool (Cattle Call); (candidate x role) assignments carrying the
// selection status (Selects board); tokenized client-presentation sends.
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const cfg = require('./config');

fs.mkdirSync(cfg.DATA_DIR, { recursive: true });

const db = new Database(path.join(cfg.DATA_DIR, 'casting.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  -- Tenants = HoldCrew production companies (one per subdomain,
  -- <company>.casting.holdcrew.com). Real seeding comes from the HoldCrew company
  -- registry (task 2); a dev tenant is seeded below so local dev is testable.
  -- password NULL = LOCKED (unprovisioned); status active|disabled gates resolve.
  CREATE TABLE IF NOT EXISTS tenants (
    slug        TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    password    TEXT,
    status      TEXT NOT NULL DEFAULT 'active',
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- One casting board per (tenant, job). job = HoldCrew job suffix (loose link).
  CREATE TABLE IF NOT EXISTS casting_projects (
    id          TEXT PRIMARY KEY,
    tenant      TEXT NOT NULL,
    job         TEXT NOT NULL,
    title       TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (tenant, job)
  );
  CREATE INDEX IF NOT EXISTS idx_projects_tenant ON casting_projects(tenant);

  -- Role registry, typed up front. name = "LEAD", character = "The Writer".
  CREATE TABLE IF NOT EXISTS casting_roles (
    id          TEXT PRIMARY KEY,
    project_id  TEXT NOT NULL REFERENCES casting_projects(id) ON DELETE CASCADE,
    tenant      TEXT NOT NULL,
    name        TEXT NOT NULL,
    character   TEXT NOT NULL DEFAULT '',
    ord         INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_roles_project ON casting_roles(project_id);

  -- Cattle Call pool. One row per person; details stored ONCE (assignments
  -- reference the candidate, so no per-role duplication). union_status avoids the
  -- reserved word 'union'. *_key columns are Wasabi keys in the holdcrew-casting
  -- bucket (<tenant>/<job>/<candidate>/{headshot.jpg,tape.mp4}); NULL = none yet.
  CREATE TABLE IF NOT EXISTS casting_candidates (
    id            TEXT PRIMARY KEY,
    project_id    TEXT NOT NULL REFERENCES casting_projects(id) ON DELETE CASCADE,
    tenant        TEXT NOT NULL,
    name          TEXT NOT NULL,
    pronouns      TEXT,
    email         TEXT,
    phone         TEXT,
    agency        TEXT,
    agent         TEXT,
    agent_email   TEXT,
    agent_phone   TEXT,
    height        TEXT,
    weight        TEXT,
    hair          TEXT,
    eyes          TEXT,
    union_status  TEXT,
    avail_travel  TEXT,
    avail_fitting TEXT,
    avail_shoot   TEXT,
    note          TEXT,
    headshot_key  TEXT,
    tape_key      TEXT,
    source        TEXT,                          -- e.g. 'fillout-import'
    ext_ref       TEXT,                          -- importer dedupe key (name-normalised)
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_candidates_project ON casting_candidates(project_id);
  CREATE INDEX IF NOT EXISTS idx_candidates_extref  ON casting_candidates(project_id, ext_ref);

  -- Selects board: the (candidate x role) rows carrying selection status. A person
  -- can be Select for LEAD and Pass for FRIEND at once. ord = manual order in a role.
  CREATE TABLE IF NOT EXISTS casting_assignments (
    id            TEXT PRIMARY KEY,
    project_id    TEXT NOT NULL REFERENCES casting_projects(id) ON DELETE CASCADE,
    tenant        TEXT NOT NULL,
    candidate_id  TEXT NOT NULL REFERENCES casting_candidates(id) ON DELETE CASCADE,
    role_id       TEXT NOT NULL REFERENCES casting_roles(id) ON DELETE CASCADE,
    status        TEXT NOT NULL DEFAULT 'shortlist', -- shortlist|callback|recommend|backup|select|booked|pass
    ord           INTEGER NOT NULL DEFAULT 0,
    updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (candidate_id, role_id)
  );
  CREATE INDEX IF NOT EXISTS idx_assignments_project ON casting_assignments(project_id);
  CREATE INDEX IF NOT EXISTS idx_assignments_role    ON casting_assignments(role_id);

  -- Tokenized client-presentation link (mirrors reels 'sends'). min_tier = the
  -- lowest status shown to the client (default 'select'); role_id NULL = whole board.
  CREATE TABLE IF NOT EXISTS casting_sends (
    token       TEXT PRIMARY KEY,
    project_id  TEXT NOT NULL REFERENCES casting_projects(id) ON DELETE CASCADE,
    role_id     TEXT,
    min_tier    TEXT NOT NULL DEFAULT 'select',
    expiry      TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_sends_project ON casting_sends(project_id);
`);

// Casting/slate number (freeform: "12" or "a01"). Added after first ship, so
// migrate the live table. Idempotent.
if (!db.prepare('PRAGMA table_info(casting_candidates)').all().some((c) => c.name === 'number')) {
  db.exec('ALTER TABLE casting_candidates ADD COLUMN number TEXT');
}

// Headshot framing — CSS object-position ("X% Y%") so a badly center-cropped
// photo (object-fit:cover against a fixed 3:4 frame) can be reframed without
// re-uploading. NULL = default center. Cleared whenever a new headshot is
// uploaded (old framing doesn't apply to a new picture). Idempotent.
if (!db.prepare('PRAGMA table_info(casting_candidates)').all().some((c) => c.name === 'headshot_pos')) {
  db.exec('ALTER TABLE casting_candidates ADD COLUMN headshot_pos TEXT');
}
// Zoom, alongside the pan above (object-position handles pan, this drives a
// CSS transform:scale on top). NULL/1 = no zoom. Same reset-on-new-upload rule.
if (!db.prepare('PRAGMA table_info(casting_candidates)').all().some((c) => c.name === 'headshot_scale')) {
  db.exec('ALTER TABLE casting_candidates ADD COLUMN headshot_scale REAL');
}

// General-Call shortlist — a role-independent flag so a candidate can be
// shortlisted before (or without) a role assignment existing; the per-role
// pipeline (casting_assignments) still owns shortlist-status once a role is
// picked. TEXT timestamp, NULL = not shortlisted. Idempotent.
if (!db.prepare('PRAGMA table_info(casting_candidates)').all().some((c) => c.name === 'general_shortlist_at')) {
  db.exec('ALTER TABLE casting_candidates ADD COLUMN general_shortlist_at TEXT');
}

// Person-level pass — "we saw them, they're out". The pipeline's `disposition`
// pass lives on a (candidate x role) assignment, which can't reach anyone who has
// no role yet (a General Call submission, or a whole board before roles are
// picked). TEXT timestamp, NULL = still in. Reversible on purpose: a passed
// candidate keeps their tapes and headshot, they just stop cluttering the board.
// Idempotent.
if (!db.prepare('PRAGMA table_info(casting_candidates)').all().some((c) => c.name === 'passed_at')) {
  db.exec('ALTER TABLE casting_candidates ADD COLUMN passed_at TEXT');
}

// Usage / buyout / fees — captured at booking, feed HoldCrew Talent (session &
// usage costs). Placeholder for now (editable + persisted; ride along at Book via
// v3-talent-save's sessionCost/usageCost columns). Idempotent.
for (const col of ['session_fee', 'usage_fee', 'usage_terms']) {
  if (!db.prepare('PRAGMA table_info(casting_candidates)').all().some((c) => c.name === col)) {
    db.exec(`ALTER TABLE casting_candidates ADD COLUMN ${col} TEXT`);
  }
}

// Minor / age (finding: commercial sessions routinely include children — "Minor
// Division" agency talent — which is legally load-bearing: permits, guardian,
// chaperone). dob = free-text date; minor = '1' flag (NULL/'' = adult/unknown);
// guardian = free-text guardian name/contact. Idempotent.
// Plus `requested` — talent specifically requested by client/agency (the runsheet's
// "REQUEST" marker); distinct from `source` (which is DB-row provenance).
for (const col of ['dob', 'minor', 'guardian', 'requested']) {
  if (!db.prepare('PRAGMA table_info(casting_candidates)').all().some((c) => c.name === col)) {
    db.exec(`ALTER TABLE casting_candidates ADD COLUMN ${col} TEXT`);
  }
}

// Job / session metadata (finding: the runsheet header carries real production
// facts the model had no home for — casting house / CD, casting-session date,
// shoot date(s) [often MULTIPLE days], fitting date, session location). All
// free-text; shoot_dates holds a CSV of dates (HoldCrew multi-date idiom). Idempotent.
for (const col of ['casting_house', 'casting_date', 'shoot_dates', 'fitting_date', 'session_location']) {
  if (!db.prepare('PRAGMA table_info(casting_projects)').all().some((c) => c.name === col)) {
    db.exec(`ALTER TABLE casting_projects ADD COLUMN ${col} TEXT`);
  }
}

// HoldCrew linkage: a Held/Booked candidate is promoted into that company's
// HoldCrew Job Log via the v3-talent-save webhook, which authenticates with the
// company's registry slug + token. ONE slug — the casting tenant slug IS the
// HoldCrew company slug (Eric, 2026-07-08). Store just the token; set by
// scripts/link-holdcrew.js. hc_token NULL = not linked → Hold/Book still record
// locally but can't write the Job Log (surfaced honestly to the user).
if (!db.prepare('PRAGMA table_info(tenants)').all().some((c) => c.name === 'hc_token')) {
  db.exec('ALTER TABLE tenants ADD COLUMN hc_token TEXT');
}
// Drop the short-lived hc_slug bridge if a prior build added it (one-slug now).
try {
  if (db.prepare('PRAGMA table_info(tenants)').all().some((c) => c.name === 'hc_slug')) {
    db.exec('ALTER TABLE tenants DROP COLUMN hc_slug');
  }
} catch (e) { /* older sqlite w/o DROP COLUMN — harmless to leave the unused column */ }

// Pipeline axes (spec §"Pipeline, Combos & Client Presentation"): the (candidate
// × role) assignment carries three orthogonal axes instead of a single status —
// five timestamped progress milestones, a rank (primary|backup), and a disposition
// (''|pass|unavailable). `status` stays as a derived "furthest stage" so the current
// board/combos keep rendering (see src/pipeline.js). Columns added idempotently;
// the reconstruction of the axes from the pre-pipeline status is a one-time backfill
// gated on user_version so it can never double-run.
{
  const pipeline = require('./pipeline');
  const acols = db.prepare('PRAGMA table_info(casting_assignments)').all().map((c) => c.name);
  const add = (name, decl) => { if (!acols.includes(name)) db.exec(`ALTER TABLE casting_assignments ADD COLUMN ${name} ${decl}`); };
  add('ms_shortlist', 'TEXT');
  add('ms_recco', 'TEXT');
  add('ms_approved', 'TEXT');
  add('ms_booked', 'TEXT');
  add('ms_confirmed', 'TEXT');
  add('rank', "TEXT NOT NULL DEFAULT 'primary'");
  add('disposition', "TEXT NOT NULL DEFAULT ''");
  if (db.pragma('user_version', { simple: true }) < 1) {
    const rows = db.prepare('SELECT id, status FROM casting_assignments').all();
    db.transaction(() => { for (const r of rows) pipeline.backfillFromStatus(db, r.id, r.status); })();
    db.pragma('user_version = 1');
    if (rows.length) console.log(`[migrate] pipeline axes backfilled for ${rows.length} assignment(s)`);
  }
}

// Media files (casting tapes / headshots). A candidate has MANY takes, not one,
// so tapes live here (one row per file) rather than a single tape_key column.
db.exec(`
  CREATE TABLE IF NOT EXISTS casting_media (
    id           TEXT PRIMARY KEY,
    candidate_id TEXT NOT NULL REFERENCES casting_candidates(id) ON DELETE CASCADE,
    tenant       TEXT NOT NULL,
    project_id   TEXT NOT NULL,
    kind         TEXT NOT NULL DEFAULT 'tape',   -- tape | headshot
    key          TEXT NOT NULL,                  -- Wasabi object key
    label        TEXT,                           -- e.g. "Slate", "Scene 1", "Take 2"
    ord          INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_media_candidate ON casting_media(candidate_id);
  CREATE INDEX IF NOT EXISTS idx_media_project ON casting_media(project_id);
`);

// Which role a tape was the read FOR (finding: a candidate who reads for two roles
// has two tapes, but nothing recorded which read was which). NULL = unspecified.
// candidate_id stays the tape's OWNER (uploader / primary subject). Idempotent.
if (!db.prepare('PRAGMA table_info(casting_media)').all().some((c) => c.name === 'role_id')) {
  db.exec('ALTER TABLE casting_media ADD COLUMN role_id TEXT');
}

// Multi-actor tapes (finding: a tape can feature MORE THAN ONE candidate — the
// paired / "sandwich" chemistry reads, e.g. Roommate Sandwich's X.A + X.B on one
// tape — but casting_media.candidate_id is a single FK). This join table lists
// every candidate featured on a tape; the owner (casting_media.candidate_id) is
// always ord 0. A candidate's tapes = every media row they're a subject of.
db.exec(`
  CREATE TABLE IF NOT EXISTS casting_media_subjects (
    id           TEXT PRIMARY KEY,
    media_id     TEXT NOT NULL REFERENCES casting_media(id) ON DELETE CASCADE,
    candidate_id TEXT NOT NULL REFERENCES casting_candidates(id) ON DELETE CASCADE,
    tenant       TEXT NOT NULL,
    ord          INTEGER NOT NULL DEFAULT 0,
    UNIQUE (media_id, candidate_id)
  );
  CREATE INDEX IF NOT EXISTS idx_media_subjects_media ON casting_media_subjects(media_id);
  CREATE INDEX IF NOT EXISTS idx_media_subjects_cand  ON casting_media_subjects(candidate_id);
`);
// One-time backfill: seed a subject row (the owner) for every existing tape/headshot
// so subject-based tape listing sees all pre-existing media. Gated on user_version.
if (db.pragma('user_version', { simple: true }) < 2) {
  const { mediaSubjectId } = require('./ids');
  const rows = db.prepare('SELECT id, candidate_id, tenant FROM casting_media').all();
  const ins = db.prepare('INSERT OR IGNORE INTO casting_media_subjects (id, media_id, candidate_id, tenant, ord) VALUES (?, ?, ?, ?, 0)');
  db.transaction(() => { for (const r of rows) ins.run(mediaSubjectId(), r.id, r.candidate_id, r.tenant); })();
  db.pragma('user_version = 2');
  if (rows.length) console.log(`[migrate] media_subjects owner-backfilled for ${rows.length} media row(s)`);
}

// Combinations ("combos" / groups): named, freely-labelled assembled options for
// presenting the client alternative casts (e.g. an "Older Family" vs a "Younger
// Family"). grp = an optional free-text cluster label ('' = ungrouped). No
// structural anchor: each combo is an independent cast; overlap between combos
// (a reused actor) is incidental, not enforced.
db.exec(`
  CREATE TABLE IF NOT EXISTS casting_combos (
    id          TEXT PRIMARY KEY,
    project_id  TEXT NOT NULL REFERENCES casting_projects(id) ON DELETE CASCADE,
    tenant      TEXT NOT NULL,
    grp         TEXT NOT NULL DEFAULT '',
    name        TEXT NOT NULL,
    note        TEXT,
    ord         INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_combos_project ON casting_combos(project_id);

  -- A combo is a FREE assembly: an ordered list of members, each a candidate
  -- with an OPTIONAL role tag. Several members may share a role (a roommate
  -- pair), a role may be absent entirely, one actor may appear under two roles
  -- (Eric 2026-07-21: "you need to be able to do anything you want in a combo").
  -- Replaced the old casting_combo_slots (one pick per role) at user_version 3.
  CREATE TABLE IF NOT EXISTS casting_combo_members (
    id           TEXT PRIMARY KEY,
    combo_id     TEXT NOT NULL REFERENCES casting_combos(id) ON DELETE CASCADE,
    tenant       TEXT NOT NULL,
    candidate_id TEXT NOT NULL REFERENCES casting_candidates(id) ON DELETE CASCADE,
    role_id      TEXT REFERENCES casting_roles(id) ON DELETE SET NULL,
    ord          INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_combomembers_combo ON casting_combo_members(combo_id);
`);

// One-time: carry the old one-per-role slots over as members, then drop the table.
if (db.pragma('user_version', { simple: true }) < 3) {
  const hadSlots = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='casting_combo_slots'").get();
  if (hadSlots) {
    db.exec(`INSERT INTO casting_combo_members (id, combo_id, tenant, candidate_id, role_id, ord)
             SELECT id, combo_id, tenant, candidate_id, role_id, ord FROM casting_combo_slots`);
    db.exec('DROP TABLE casting_combo_slots');
  }
  db.pragma('user_version = 3');
}

// Client presentation pages (spec §"Client presentation = curated pages"). A page
// is a first-class, named, multi-instance object (create → name → assign): the PM
// curates which reccos/combos the client sees, which take plays, and whether each
// role's backups are shown. Each page has its own unguessable token = a passive,
// tokenized lookbook (reels 'sends' lineage, promoted to a named object). The client
// only reviews; approvals come back off-platform and the PM records them on the pipeline.
db.exec(`
  CREATE TABLE IF NOT EXISTS casting_pages (
    id          TEXT PRIMARY KEY,
    project_id  TEXT NOT NULL REFERENCES casting_projects(id) ON DELETE CASCADE,
    tenant      TEXT NOT NULL,
    name        TEXT NOT NULL,
    token       TEXT NOT NULL UNIQUE,           -- public /present/<token> link
    intro       TEXT,                            -- optional note shown atop the lookbook
    ord         INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_pages_project ON casting_pages(project_id);
  CREATE INDEX IF NOT EXISTS idx_pages_token   ON casting_pages(token);

  -- Items on a page, in order. kind='individual' → ref_id = candidate_id shown for
  -- role_id (the client's options for one role); kind='combo' → ref_id = combo_id
  -- (an assembled cast presented as one block). take_id = which tape plays (NULL =
  -- latest); show_backup = also include that role's backups.
  CREATE TABLE IF NOT EXISTS casting_page_items (
    id          TEXT PRIMARY KEY,
    page_id     TEXT NOT NULL REFERENCES casting_pages(id) ON DELETE CASCADE,
    tenant      TEXT NOT NULL,
    kind        TEXT NOT NULL DEFAULT 'individual',   -- individual | combo
    ref_id      TEXT NOT NULL,                        -- candidate_id | combo_id
    role_id     TEXT,                                 -- individual: which role
    take_id     TEXT,                                 -- chosen casting_media tape (NULL = latest)
    show_backup INTEGER NOT NULL DEFAULT 0,
    ord         INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_pageitems_page ON casting_page_items(page_id);
`);

// Per-member take picks for a COMBO page-item (individuals use take_id). JSON map
// { candidateId: takeId } — which tape each combo member plays on the client page.
// Added after ship; idempotent. (Superseded by shown_takes below, kept for the seed.)
if (!db.prepare('PRAGMA table_info(casting_page_items)').all().some((c) => c.name === 'take_overrides')) {
  db.exec('ALTER TABLE casting_page_items ADD COLUMN take_overrides TEXT');
}

// The EXACT set of takes each actor shows on a page — the client watches precisely
// these (a per-take toggle in the editor). JSON map { candidateId: [takeId, ...] },
// covering both individuals (ref_id) and combo members. Missing entry = default (lead
// take only); [] = headshot only. Supersedes the single take_id / take_overrides pick;
// one-time seed converts those into single-element sets. Idempotent.
if (!db.prepare('PRAGMA table_info(casting_page_items)').all().some((c) => c.name === 'shown_takes')) {
  db.exec('ALTER TABLE casting_page_items ADD COLUMN shown_takes TEXT');
  const rows = db.prepare('SELECT id, kind, ref_id, take_id, take_overrides FROM casting_page_items WHERE shown_takes IS NULL').all();
  const upd = db.prepare('UPDATE casting_page_items SET shown_takes = ? WHERE id = ?');
  for (const r of rows) {
    let map = null;
    if (r.kind === 'combo' && r.take_overrides) {
      try { const ov = JSON.parse(r.take_overrides); map = {}; for (const [c, t] of Object.entries(ov)) if (t) map[c] = [t]; } catch (e) { /* skip */ }
    } else if (r.kind !== 'combo' && r.take_id) {
      map = { [r.ref_id]: [r.take_id] };
    }
    if (map && Object.keys(map).length) upd.run(JSON.stringify(map), r.id);
  }
}

// Migrate the legacy single tape_key -> a casting_media 'Take 1' row. Idempotent
// (skips a candidate whose tape_key is already represented).
{
  const legacy = db.prepare("SELECT id, tenant, project_id, tape_key FROM casting_candidates WHERE tape_key IS NOT NULL AND tape_key <> ''").all();
  const has = db.prepare('SELECT 1 FROM casting_media WHERE candidate_id = ? AND key = ?');
  const ins = db.prepare("INSERT INTO casting_media (id, candidate_id, tenant, project_id, kind, key, label, ord) VALUES (?, ?, ?, ?, 'tape', ?, 'Take 1', 0)");
  const crypto = require('crypto');
  let n = 0;
  for (const r of legacy) {
    if (!has.get(r.id, r.tape_key)) { ins.run('m_' + crypto.randomBytes(8).toString('hex').slice(0, 10), r.id, r.tenant, r.project_id, r.tape_key); n++; }
  }
  if (n) console.log(`[migrate] moved ${n} legacy tape_key -> casting_media`);
}

// Dev tenant so local dev / boot check is testable before the real HoldCrew-
// company seeding (task 2). Password stays NULL (locked) unless CASTING_PASSWORD
// seeds it, mirroring reels' one-time password seed.
if (cfg.defaultTenant) {
  db.prepare('INSERT OR IGNORE INTO tenants (slug, name) VALUES (?, ?)')
    .run(cfg.defaultTenant, cfg.defaultTenant);
  if (cfg.password) {
    const t = db.prepare('SELECT password FROM tenants WHERE slug = ?').get(cfg.defaultTenant);
    if (t && !t.password) {
      db.prepare('UPDATE tenants SET password = ? WHERE slug = ?').run(cfg.password, cfg.defaultTenant);
    }
  }
}

module.exports = db;
