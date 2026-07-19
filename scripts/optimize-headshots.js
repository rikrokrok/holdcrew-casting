#!/usr/bin/env node
'use strict';
// One-off (rerunnable) pass over EXISTING headshots, re-encoding each through
// the same src/imaging.js optimizer the live upload route now uses. Needed
// because photos already on disk (uploaded before this change, or dropped in
// via scripts/import-media.js) predate the compression — some were 2MB raw
// PNGs at full camera resolution.
//
//   node scripts/optimize-headshots.js [tenant] [job] [--dry]
//
// tenant/job optionally scope the pass; omit both to run across every tenant.
// Mints a fresh key (always .jpg — matches every other write path) and
// deletes the old file once the new one is written; skips a candidate if the
// re-encode wouldn't actually be smaller (never makes a file bigger). Resize
// is proportional (fit:'inside'), so an existing headshot_pos framing is
// still valid afterward and is deliberately left alone. --dry previews only.
const db = require('../src/db');
const { localPath } = require('../src/media');
const { optimizeImage } = require('../src/imaging');
const { mediaKey } = require('../src/tenant');
const { rand } = require('../src/ids');
const fs = require('fs');

const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const [tenant, job] = args.filter((a) => !a.startsWith('--'));

let projects = db.prepare('SELECT id, tenant, job FROM casting_projects').all();
if (tenant) projects = projects.filter((p) => p.tenant === tenant);
if (job) projects = projects.filter((p) => p.job === job);
if (!projects.length) { console.error('no matching project(s)'); process.exit(1); }

const projectIds = new Set(projects.map((p) => p.id));
const byProject = new Map(projects.map((p) => [p.id, p]));

const cands = db.prepare('SELECT id, project_id, name, headshot_key FROM casting_candidates WHERE headshot_key IS NOT NULL')
  .all().filter((c) => projectIds.has(c.project_id));

let optimized = 0, skipped = 0, missing = 0, failed = 0, savedBytes = 0;

(async () => {
  for (const c of cands) {
    const p = byProject.get(c.project_id);
    const lp = localPath(c.headshot_key);
    if (!lp || !fs.existsSync(lp)) { console.log(`  [missing] ${p.tenant}/${p.job} ${c.name} — ${c.headshot_key}`); missing++; continue; }
    const before = fs.statSync(lp).size;
    let outBuf;
    try {
      outBuf = await optimizeImage(fs.readFileSync(lp));
    } catch (e) {
      console.log(`  [failed] ${p.tenant}/${p.job} ${c.name} — ${e.message}`);
      failed++; continue;
    }
    if (outBuf.length >= before) {
      console.log(`  [skip]   ${p.tenant}/${p.job} ${c.name} — already optimal (${before}B)`);
      skipped++; continue;
    }
    const pct = Math.round((1 - outBuf.length / before) * 100);
    console.log(`  ${DRY ? '[dry]    ' : '[opt]    '}${p.tenant}/${p.job} ${c.name} — ${before}B -> ${outBuf.length}B (-${pct}%)`);
    savedBytes += before - outBuf.length;
    optimized++;
    if (DRY) continue;
    const newKey = mediaKey(p.tenant, p.job, c.id, `headshot-${rand(6)}.jpg`);
    const newPath = localPath(newKey);
    fs.mkdirSync(require('path').dirname(newPath), { recursive: true });
    fs.writeFileSync(newPath, outBuf);
    db.prepare("UPDATE casting_candidates SET headshot_key = ?, updated_at = datetime('now') WHERE id = ?").run(newKey, c.id);
    try { fs.unlinkSync(lp); } catch (e) { /* orphan, non-fatal */ }
  }
  console.log(`\n${DRY ? '[dry] ' : ''}${optimized} optimized, ${skipped} already optimal, ${missing} missing file(s), ${failed} failed. ${(savedBytes / 1024 / 1024).toFixed(1)}MB saved.`);
})();
