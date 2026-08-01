#!/usr/bin/env node
'use strict';
// Create (or top up) a casting board and its roles, without going through the UI.
//
//   node scripts/create-board.js <tenant> <job> "Role One" "Role Two" ...
//   node scripts/create-board.js upshot DEARTAHITI Guide "Guesthouse Owner" Fisher
//
// Idempotent: an existing project is reused and roles already present are left
// alone, so re-running to add a role later is safe. The job suffix is shared with
// HoldCrew — <job> here becomes the Job_<job> tab that booked talent syncs into.
const db = require('../src/db');
const { projectId, roleId } = require('../src/ids');

const [, , tenant, job, ...roles] = process.argv;
if (!tenant || !job || !roles.length) {
  console.error('usage: create-board.js <tenant> <job> "Role" ["Role" ...]');
  process.exit(1);
}

const t = db.prepare('SELECT slug FROM tenants WHERE slug = ?').get(tenant);
if (!t) {
  console.error(`No such tenant: ${tenant}`);
  process.exit(1);
}

let p = db.prepare('SELECT * FROM casting_projects WHERE tenant = ? AND job = ?').get(tenant, job);
if (!p) {
  const id = projectId();
  db.prepare('INSERT INTO casting_projects (id, tenant, job, title) VALUES (?, ?, ?, ?)')
    .run(id, tenant, job, job);
  p = db.prepare('SELECT * FROM casting_projects WHERE id = ?').get(id);
  console.log(`Created board ${job} (${p.id}) for ${tenant}`);
} else {
  console.log(`Board ${job} already exists (${p.id})`);
}

for (const name of roles) {
  const existing = db.prepare(
    'SELECT id FROM casting_roles WHERE project_id = ? AND lower(name) = lower(?)').get(p.id, name);
  if (existing) {
    console.log(`  role "${name}" already there`);
    continue;
  }
  const ord = db.prepare(
    'SELECT COALESCE(MAX(ord), -1) + 1 AS n FROM casting_roles WHERE project_id = ?').get(p.id).n;
  db.prepare(`INSERT INTO casting_roles (id, project_id, tenant, name, character, ord)
              VALUES (?, ?, ?, ?, '', ?)`).run(roleId(), p.id, tenant, name, ord);
  console.log(`  + role "${name}"`);
}

console.log(`\nBoard: https://${tenant}.casting.holdcrew.com/casting.html?job=${job}`);
