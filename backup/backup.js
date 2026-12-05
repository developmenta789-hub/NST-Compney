import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { runBackup, checkBackup, backupFileName } from './backupLogic.js';

const args = process.argv.slice(2);
const checkIdx = args.indexOf('--check');

function checkFile(path) {
  let b;
  try {
    b = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    console.error('File padh nahi paaye ya JSON galat hai:', err.message);
    process.exit(1);
  }
  const errors = checkBackup(b);
  if (errors.length) {
    console.error('Backup me dikkat:');
    errors.forEach((e) => console.error('- ' + e));
    process.exit(1);
  }
  console.log('Backup theek hai. Bana:', b.createdAt);
  Object.keys(b.counts).forEach((k) => console.log(' ' + k + ': ' + b.counts[k]));
}

async function makeStore() {
  const keyPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!keyPath || !projectId) {
    console.error('FIREBASE_SERVICE_ACCOUNT_PATH aur FIREBASE_PROJECT_ID set karo (docs/BACKUP_ROLLBACK_STEPS.md dekho).');
    process.exit(1);
  }
  let key;
  try {
    key = JSON.parse(readFileSync(keyPath, 'utf8'));
  } catch (err) {
    console.error('Service account file nahi padh paaye. Path check karo.');
    process.exit(1);
  }
  const { initializeApp, cert } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  initializeApp({ credential: cert(key), projectId });
  const db = getFirestore();
  const mapDocs = (snap) => snap.docs.map((d) => ({ id: d.id, data: d.data() }));
  return {
    async list(col) { return mapDocs(await db.collection(col).get()); },
    async listSub(col, id, sub) { return mapDocs(await db.collection(col).doc(id).collection(sub).get()); }
  };
}

async function main() {
  if (checkIdx !== -1) {
    if (!args[checkIdx + 1]) { console.error('Aise chalao: node backup/backup.js --check <file.json>'); process.exit(1); }
    return checkFile(args[checkIdx + 1]);
  }
  const store = await makeStore();
  const now = new Date();
  const result = await runBackup({ store, now });
  const errors = checkBackup(result);
  if (errors.length) {
    console.error('Backup adhura lag raha hai, file nahi likhi:');
    errors.forEach((e) => console.error('- ' + e));
    process.exit(1);
  }
  const dir = process.env.BACKUP_DIR || join(homedir(), 'backups');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, backupFileName(now));
  writeFileSync(file, JSON.stringify(result, null, 2), { mode: 0o600, flag: 'wx' });
  console.log('Backup ban gaya:', file);
  Object.keys(result.counts).forEach((k) => console.log(' ' + k + ': ' + result.counts[k]));
  console.log('Ye file private hai (chat/GitHub par mat daalna). Kuch likha/badla nahi gaya, sirf padha.');
}

main().catch((err) => {
  console.error('Error:', err && err.message ? err.message : err);
  process.exit(1);
});
