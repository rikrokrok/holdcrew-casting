#!/usr/bin/env node
'use strict';
// Face crops for the NESQUIK session, from the scanned Mann actor-info-sheet PDFs.
//
//   node scripts/import-nesquik-headshots.js [--tenant=test] [--job=NESQUIK] [--dry]
//
// Every page is one Mann info sheet with the slate number hand-circled top-left and
// the headshot photo stapled top-right. 1-30.pdf is page k = slate k. 31-71.pdf is in
// perfect logical order too — the page→slate map below was read off the circled
// numbers (verified against runsheet names); pairs (53A/B … 71B) each have their own
// sheet EXCEPT Marc Gammal, whose single sheet is circled "70A 71A" (he read twice),
// which is why the file is 54 pages for 55 slots. We crop the photo box (not the whole
// form) so cards/lightbox show a face — replaces any existing headshot, resetting the
// per-candidate reframe. Crop box tolerates the scan skew on every page (verified).
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const os = require('os');
const db = require('./../src/db');
const media = require('./../src/media');
const { mediaKey } = require('./../src/tenant');
const { rand } = require('./../src/ids');
const { optimizeImage } = require('./../src/imaging');

const argOf = (name, dflt) => {
  const a = process.argv.slice(2).find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const TENANT = argOf('tenant', 'test');
const JOB = argOf('job', 'NESQUIK');
const DRY = process.argv.includes('--dry');
const DIR = '/uploads/casting-upload/RUNSHEET & HEADSHEETS';

// page → slate number(s) — an array means one sheet covers several slate numbers.
const MAP_1_30 = {}; for (let k = 1; k <= 30; k++) MAP_1_30[k] = [String(k)];
const MAP_31_71 = {};
for (let p = 1; p <= 22; p++) MAP_31_71[p] = [String(30 + p)]; // pages 1-22 = 31-52
Object.assign(MAP_31_71, {
  23: ['53A'], 24: ['53B'], 25: ['54'], 26: ['55'], 27: ['56'], 28: ['57'],
  29: ['58A'], 30: ['58B'], 31: ['59A'], 32: ['59B'], 33: ['60'],
  34: ['61A'], 35: ['61B'], 36: ['62A'], 37: ['62B'], 38: ['63A'], 39: ['63B'],
  40: ['64A'], 41: ['64B'], 42: ['65A'], 43: ['65B'], 44: ['66A'], 45: ['66B'],
  46: ['67A'], 47: ['67B'], 48: ['68A'], 49: ['68B'], 50: ['69A'], 51: ['69B'],
  52: ['70A', '71A'], // Marc Gammal — one sheet, both reads
  53: ['70B'], 54: ['71B'],
});

// photo box at 150dpi on the 612x792pt page (px, verified incl. skewed scans)
const CROP = { r: 150, x: 660, y: 0, W: 615, H: 540 };

(async () => {
  const proj = db.prepare('SELECT id FROM casting_projects WHERE tenant = ? AND job = ?').get(TENANT, JOB);
  if (!proj) { console.error(`No ${TENANT}/${JOB} project.`); process.exit(1); }
  const candRows = db.prepare('SELECT id, number, name FROM casting_candidates WHERE tenant = ? AND project_id = ?').all(TENANT, proj.id);
  const byNumber = new Map(candRows.map((c) => [c.number, c]));
  const upd = db.prepare('UPDATE casting_candidates SET headshot_key = ?, headshot_pos = NULL, headshot_scale = NULL WHERE id = ? AND tenant = ?');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nesquik-hs-'));
  let done = 0, missing = [];
  for (const [pdf, map] of [['1-30.pdf', MAP_1_30], ['31-71.pdf', MAP_31_71]]) {
    const file = path.join(DIR, pdf);
    for (const [page, numbers] of Object.entries(map)) {
      const out = path.join(tmp, `${pdf}-${page}`);
      cp.execSync(`pdftoppm -jpeg -r ${CROP.r} -f ${page} -l ${page} -x ${CROP.x} -y ${CROP.y} -W ${CROP.W} -H ${CROP.H} ${JSON.stringify(file)} ${JSON.stringify(out)}`);
      const rendered = fs.readdirSync(tmp).find((f) => f.startsWith(path.basename(out)));
      if (!rendered) { missing.push(`${pdf} p${page} (render failed)`); continue; }
      const raw = fs.readFileSync(path.join(tmp, rendered));
      const buf = await optimizeImage(raw);
      for (const num of numbers) {
        const c = byNumber.get(num);
        if (!c) { missing.push(`#${num} (${pdf} p${page}) — no candidate`); continue; }
        if (DRY) { console.log(`[dry] #${num} ${c.name} ← ${pdf} p${page}`); done++; continue; }
        const key = mediaKey(TENANT, JOB, c.id, `headshot-${rand(6)}.jpg`);
        media.writeBuffer(key, buf);
        upd.run(key, c.id, TENANT);
        done++;
      }
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${DRY ? '[dry] ' : ''}headshots set: ${done}/${candRows.length} candidates (${TENANT}/${JOB})`);
  if (missing.length) console.log('unmatched:', missing.join('; '));
})();
