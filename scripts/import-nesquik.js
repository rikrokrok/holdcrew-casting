#!/usr/bin/env node
'use strict';
// One-shot importer for a PRE-DIGITAL, hand-run casting session (Steven Mann CDC,
// NESQUIK "Chocolate Milk", Mar 2019). The materials are messy on purpose — a typed
// runsheet .docx + a director "OK" .docx + number-named video folders + scanned
// headshot PDFs. This is the template for "numbered / hand-run session" imports.
//
//   node scripts/import-nesquik.js [--tenant=test] [--job=NESQUIK] [--dry] [--no-video] [--no-headshots]
//
// Identity comes from the RUNSHEET (name/agency/email/phone/REQUEST/MINOR, keyed by
// slate number). Role + tapes come from the VIDEO FOLDERS (folder = role, file number
// = candidate; pairs like 53.A/53.B share one tape as co-subjects). Director selects
// come from the OK doc (by number). Idempotent: rebuilds the NESQUIK project each run.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const zlib = require('zlib');
const db = require('./../src/db');
const media = require('./../src/media');
const { mediaKey } = require('./../src/tenant');
const { candidateId, roleId, assignmentId, mediaId, mediaSubjectId, rand } = require('./../src/ids');
let optimizeImage; try { ({ optimizeImage } = require('./../src/imaging')); } catch (e) { optimizeImage = null; }

const flags = new Set(process.argv.slice(2).filter((a) => a.startsWith('--')));
const DRY = flags.has('--dry');
const NO_VIDEO = flags.has('--no-video');
const NO_HEADSHOTS = flags.has('--no-headshots');

const argOf = (name, dflt) => {
  const a = process.argv.slice(2).find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const TENANT = argOf('tenant', 'test');
const JOB = argOf('job', 'NESQUIK');
const SRC = '/uploads/casting-upload';
const RUNSHEET = path.join(SRC, 'RUNSHEET & HEADSHEETS', 'RUNSHEET.docx');
const OKDOC = path.join(SRC, 'NESQUIK Casting.docx');

// Session facts off the runsheet header.
const SESSION = {
  casting_house: 'Steven Mann CDC', casting_date: '2019-03-20',
  shoot_dates: '2019-03-28, 2019-03-29', fitting_date: '2019-03-27',
  session_location: '26 Logan Ave, Toronto, ON M4M 2M8',
};

// The four roles, and the video folder that carries each.
const ROLE_FOLDERS = [
  ['NOT TASTY-ROOMMATE', '1. NOT TASTY-ROOMMATE'],
  ['ROCK CLIMBING', '2. ROCK CLIMBING'],
  ['ROOMMATE SANDWICH', '3. ROOMMATE SANDWICH'],
  ['FURNITURE', '4. FURNITURE'],
];

// ── docx text extraction (paragraph per line) ────────────────────────────────
function docxText(file) {
  // .docx = zip; the reliable path is the unzip binary (handles streamed entries).
  let out = cp.execSync(`unzip -p ${JSON.stringify(file)} word/document.xml`, { maxBuffer: 64 * 1024 * 1024 }).toString('utf8');
  out = out.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '');
  return out.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

// ── parse the runsheet into identities keyed by slate number ─────────────────
const isNum = (l) => /^(\d+)\.\s*([AB])?\.?$/.exec(l.trim());
const isQuoted = (l) => /^[“"].*[”"]$/.test(l.trim());
const isEmail = (l) => l.includes('@');
const isPhone = (l) => /\d[\d().\-\s]{6,}\d/.test(l) && !/[a-z]{3}/i.test(l.replace(/e-?mail/i, ''));
function parseRunsheet() {
  const lines = docxText(RUNSHEET).split('\n').map((l) => l.trim());
  const people = [];
  let cur = null;
  for (const l of lines) {
    if (!l) continue;
    const m = isNum(l);
    if (m) {
      cur = { base: Number(m[1]), letter: m[2] || '', number: m[1] + (m[2] || ''), name: '', agency: '', email: '', phone: '', requested: false, minor: false };
      people.push(cur);
      continue;
    }
    if (!cur) continue;
    if (isQuoted(l)) continue;                       // role headers/cross-tags: not identity
    if (!cur.name) { cur.name = titleCase(l); continue; }
    if (/^REQUEST$/i.test(l)) { cur.requested = true; continue; }
    if (isEmail(l)) { cur.email = l.toLowerCase(); continue; }
    if (isPhone(l)) { cur.phone = l; continue; }
    if (/^MINOR\s*D$/i.test(l)) { cur.minor = true; cur.agency = cur.agency || 'Minor Division'; continue; }
    if (!cur.agency) cur.agency = titleCaseAgency(l);
  }
  return people;
}
const titleCase = (s) => s.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\bHp\b/, 'HP').replace(/\bMc([a-z])/g, (_, c) => 'Mc' + c.toUpperCase());
// Agencies are the CD's own shorthand (BRB, MMA, BEAN & CO, L.BURKE) — keep verbatim.
const titleCaseAgency = (s) => s.trim();

// ── parse the director OK doc → { role: Set(baseNumbers) } ───────────────────
function parseOk() {
  const lines = docxText(OKDOC).split('\n').map((l) => l.trim()).filter(Boolean);
  const roleOf = { 'not tasty': 'NOT TASTY-ROOMMATE', 'rock climbing': 'ROCK CLIMBING', 'roommate sandwich': 'ROOMMATE SANDWICH', 'furniture': 'FURNITURE' };
  const ok = {};
  let role = null;
  for (const l of lines) {
    const key = Object.keys(roleOf).find((k) => l.toLowerCase().startsWith(k));
    if (key) { role = roleOf[key]; ok[role] = ok[role] || new Set(); continue; }
    const n = /^(\d+)/.exec(l);
    if (role && n) ok[role].add(Number(n[1]));
  }
  return ok;
}

// ── scan video folders → base number → { role, files:[{path,label}] } ────────
function scanVideos() {
  const map = new Map(); // base -> { role, files:[{file,label,secondary}] }
  for (const [role, folder] of ROLE_FOLDERS) {
    const dir = path.join(SRC, folder);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!/\.(mp4|mov|m4v|webm)$/i.test(f)) continue;
      const base = Number((/^0*(\d+)/.exec(f) || [])[1]);
      if (!base) continue;
      const stem = f.replace(/\.[^.]+$/, '');
      const secondary = /furniture/i.test(stem.replace(/^\d+/, '')) ? 'FURNITURE'
        : /roommate/i.test(stem.replace(/^\d+/, '')) ? 'NOT TASTY-ROOMMATE' : '';
      // human label from the trailing annotation (drinker/non-drinker/both/ok)
      const ann = stem.replace(/^\d+/, '').replace(/furniture|roommate/gi, '').replace(/[-_]+/g, ' ').replace(/\bok\b/gi, '').trim();
      const e = map.get(base) || { role, files: [] };
      e.files.push({ file: path.join(dir, f), label: ann ? cap(ann) : '', secondary });
      map.set(base, e);
    }
  }
  return map;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ── main ─────────────────────────────────────────────────────────────────────
const people = parseRunsheet();
const ok = parseOk();
const videos = scanVideos();
const byBase = new Map();
for (const p of people) { (byBase.get(p.base) || byBase.set(p.base, []).get(p.base)).push(p); }

// primary role per person = the folder their base number's tape sits in.
for (const p of people) p.role = (videos.get(p.base) || {}).role || null;

console.log(`\nParsed: ${people.length} people · ${videos.size} numbered tapes · OK picks: ${Object.entries(ok).map(([r, s]) => r + '=' + s.size).join(', ')}`);
const noRole = people.filter((p) => !p.role);
if (noRole.length) console.log(`No tape/role for: ${noRole.map((p) => p.number + ' ' + p.name).join(', ')}`);

if (DRY) {
  console.log('\n#     NAME                     AGENCY          ROLE                 FLAGS');
  for (const p of people) {
    const flag = [p.requested ? 'REQ' : '', p.minor ? 'MINOR' : '', (ok[p.role] && ok[p.role].has(p.base)) ? 'OK' : ''].filter(Boolean).join(',');
    console.log(`${p.number.padEnd(5)} ${(p.name || '?').padEnd(24)} ${(p.agency || (p.email ? '(unrep)' : '')).padEnd(15)} ${(p.role || '—').padEnd(20)} ${flag}`);
  }
  const pairs = [...byBase.values()].filter((a) => a.length > 1);
  console.log(`\nPaired reads (shared tape): ${pairs.map((a) => a.map((x) => x.number).join('+')).join(', ')}`);
  console.log('[dry] no writes.');
  process.exit(0);
}

// ── write: rebuild the project from scratch (idempotent) ─────────────────────
const existing = db.prepare('SELECT id FROM casting_projects WHERE tenant = ? AND job = ?').get(TENANT, JOB);
if (existing) { db.prepare('DELETE FROM casting_projects WHERE id = ?').run(existing.id); } // cascades roles/cands/media
const pid = 'p_' + rand(10);
db.prepare(`INSERT INTO casting_projects (id, tenant, job, title, casting_house, casting_date, shoot_dates, fitting_date, session_location)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(pid, TENANT, JOB, 'NESQUIK "Chocolate Milk"', SESSION.casting_house, SESSION.casting_date, SESSION.shoot_dates, SESSION.fitting_date, SESSION.session_location);

const roleIds = {};
ROLE_FOLDERS.forEach(([name], i) => {
  const id = roleId(); roleIds[name] = id;
  db.prepare('INSERT INTO casting_roles (id, project_id, tenant, name, ord) VALUES (?, ?, ?, ?, ?)').run(id, pid, TENANT, name, i);
});

// candidates + primary (and secondary) assignments
const candByNumber = new Map();
const ensureAssign = (cid, role, status) => {
  if (!role || !roleIds[role]) return;
  const ex = db.prepare('SELECT id FROM casting_assignments WHERE candidate_id = ? AND role_id = ?').get(cid, roleIds[role]);
  if (ex) { if (status) db.prepare('UPDATE casting_assignments SET status = ? WHERE id = ?').run(status, ex.id); return; }
  const ord = db.prepare('SELECT COALESCE(MAX(ord),-1)+1 n FROM casting_assignments WHERE role_id = ?').get(roleIds[role]).n;
  db.prepare('INSERT INTO casting_assignments (id, project_id, tenant, candidate_id, role_id, status, ord) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(assignmentId(), pid, TENANT, cid, roleIds[role], status || 'submitted', ord);
};
for (const p of people) {
  const cid = candidateId();
  candByNumber.set(p.number, cid);
  db.prepare(`INSERT INTO casting_candidates (id, project_id, tenant, name, number, agency, email, phone, minor, requested, source, ext_ref)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'mann-runsheet', ?)`)
    .run(cid, pid, TENANT, p.name || ('#' + p.number), p.number, p.agency || null, p.email || null, p.phone || null,
      p.minor ? '1' : null, p.requested ? '1' : null, 'nesquik-' + p.number);
  ensureAssign(cid, p.role, 'submitted');
}

// director OK → shortlist + recco milestone on that role's assignment
let okApplied = 0;
for (const [role, set] of Object.entries(ok)) {
  for (const base of set) {
    for (const p of (byBase.get(base) || [])) {
      const cid = candByNumber.get(p.number); if (!cid || !roleIds[role]) continue;
      ensureAssign(cid, role, 'recommend');
      db.prepare(`UPDATE casting_assignments SET ms_shortlist = COALESCE(ms_shortlist, datetime('now')), ms_recco = COALESCE(ms_recco, datetime('now'))
        WHERE candidate_id = ? AND role_id = ?`).run(cid, roleIds[role]);
      db.prepare("UPDATE casting_candidates SET general_shortlist_at = COALESCE(general_shortlist_at, datetime('now')) WHERE id = ?").run(cid);
      okApplied++;
    }
  }
}

// videos → tapes (owner = first person at the base, others = co-subjects), role from folder
let tapeCount = 0, byteCount = 0, secondaryCount = 0;
if (!NO_VIDEO) {
  for (const [base, ent] of videos) {
    const roster = (byBase.get(base) || []).sort((a, b) => a.number.localeCompare(b.number));
    if (!roster.length) { console.log(`  ! tape base ${base}: no runsheet person`); continue; }
    const owner = candByNumber.get(roster[0].number);
    ent.files.sort((a, b) => a.file.localeCompare(b.file));
    ent.files.forEach((f, i) => {
      const ext = path.extname(f.file).slice(1).toLowerCase();
      const key = mediaKey(TENANT, JOB, owner, `take-${i + 1}-${rand(4)}.${ext}`);
      const mid = mediaId();
      media.writeFromFile(key, copyToTmp(f.file));  // writeFromFile moves the temp copy into the store
      db.prepare("INSERT INTO casting_media (id, candidate_id, tenant, project_id, kind, key, label, ord, role_id) VALUES (?, ?, ?, ?, 'tape', ?, ?, ?, ?)")
        .run(mid, owner, TENANT, pid, key, f.label || null, i, roleIds[ent.role] || null);
      // subjects: everyone sharing this base number (paired read)
      roster.forEach((pp, j) => db.prepare('INSERT OR IGNORE INTO casting_media_subjects (id, media_id, candidate_id, tenant, ord) VALUES (?, ?, ?, ?, ?)')
        .run(mediaSubjectId(), mid, candByNumber.get(pp.number), TENANT, j));
      byteCount += fs.statSync(f.file).size; tapeCount++;
      // secondary role from filename cross-tag → extra assignment for the owner
      if (f.secondary && f.secondary !== ent.role) { ensureAssign(owner, f.secondary, 'submitted'); secondaryCount++; }
    });
  }
}
function copyToTmp(src) { const t = path.join(require('os').tmpdir(), 'nq-' + rand(8) + path.extname(src)); fs.copyFileSync(src, t); return t; }

// headshots: the clean 1:1 PDF only (1-30.pdf → page k = number k). The 31-71 PDF is
// 54 pages for ~55 people (A/B pairs) — ordering unverified, left for manual matching.
(async () => {
  let headshots = 0;
  if (!NO_HEADSHOTS && optimizeImage) {
    const pdf = path.join(SRC, 'RUNSHEET & HEADSHEETS', '1-30.pdf');
    if (fs.existsSync(pdf)) {
      const outDir = path.join(require('os').tmpdir(), 'nq-heads-' + rand(6));
      fs.mkdirSync(outDir, { recursive: true });
      cp.execSync(`pdftoppm -jpeg -r 150 ${JSON.stringify(pdf)} ${JSON.stringify(path.join(outDir, 'p'))}`);
      const pages = fs.readdirSync(outDir).filter((f) => f.endsWith('.jpg')).sort(); // p-01.jpg..p-30.jpg
      for (let i = 0; i < pages.length; i++) {
        const number = String(i + 1);                 // page k → slate number k
        const cid = candByNumber.get(number); if (!cid) continue;
        let buf = fs.readFileSync(path.join(outDir, pages[i]));
        try { buf = await optimizeImage(buf); } catch (e) { /* keep raw */ }
        const key = mediaKey(TENANT, JOB, cid, `headshot-${rand(6)}.jpg`);
        media.writeBuffer(key, buf);
        db.prepare("UPDATE casting_candidates SET headshot_key = ?, updated_at = datetime('now') WHERE id = ?").run(key, cid);
        headshots++;
      }
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  }

  console.log(`\n✅ Imported NESQUIK into ${TENANT}/${JOB}`);
  console.log(`   ${people.length} candidates · ${Object.keys(roleIds).length} roles · ${tapeCount} tapes (${(byteCount / 1e6).toFixed(0)} MB) · ${okApplied} director-OK reccos · ${secondaryCount} secondary-role reads`);
  console.log(`   headshots: ${headshots} auto-mapped (1-30); 31-71.pdf (54 pp / ~55 people) left for manual matching`);
  console.log(`   Open: https://${TENANT}.casting.holdcrew.com/casting?job=${JOB}`);
  process.exit(0);
})();
