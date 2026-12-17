#!/usr/bin/env node
'use strict';
/**
 * Backup the JSON database.
 *   npm run backup                 → backups/db-YYYYMMDD-HHmmss.json (keeps newest 30)
 *   VAT_DATA_DIR=/data npm run backup
 * On a server, schedule it with cron / Task Scheduler, e.g. daily:
 *   0 3 * * *  cd /srv/saudi-vat-advisor && npm run backup
 * The server writes atomically (tmp + rename), so copying the file at any time is safe.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.VAT_DATA_DIR ? path.resolve(process.env.VAT_DATA_DIR) : path.join(ROOT, 'server', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const OUT_DIR = process.env.VAT_BACKUP_DIR ? path.resolve(process.env.VAT_BACKUP_DIR) : path.join(ROOT, 'backups');
const KEEP = Math.max(1, parseInt(process.env.VAT_BACKUP_KEEP || '30', 10) || 30);

if (!fs.existsSync(DB_FILE)) {
  console.error('لا توجد قاعدة بيانات للنسخ الاحتياطي:', DB_FILE);
  process.exit(1);
}
fs.mkdirSync(OUT_DIR, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const dest = path.join(OUT_DIR, `db-${stamp}.json`);
fs.copyFileSync(DB_FILE, dest);

// keep only the newest KEEP files
const files = fs.readdirSync(OUT_DIR).filter(f => /^db-.*\.json$/.test(f)).sort();
while (files.length > KEEP) {
  const old = files.shift();
  try { fs.unlinkSync(path.join(OUT_DIR, old)); } catch (e) {}
}
const kb = (fs.statSync(dest).size / 1024).toFixed(1);
console.log(`✅ نسخة احتياطية: ${dest} (${kb} KB) — يحتفظ بأحدث ${KEEP} نسخة.`);
