import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { runSeed, validateAgents } from './seedLogic.js';

const here = dirname(fileURLToPath(import.meta.url));
const dryRun = process.argv.includes('--dry-run');

function readAgents() {
  try {
    return JSON.parse(readFileSync(join(here, 'agents.json'), 'utf8'));
  } catch (err) {
    console.error('agents.json padh nahi paaye:', err.message);
    process.exit(1);
  }
}

async function makeStore() {
  const keyPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!keyPath || !projectId) {
    console.error('FIREBASE_SERVICE_ACCOUNT_PATH aur FIREBASE_PROJECT_ID environment me set karo (docs/SEED_STEPS.md dekho).');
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
  const { getFirestore, FieldValue } = await import('firebase-admin/firestore');
  initializeApp({ credential: cert(key), projectId });
  const db = getFirestore();
  return {
    serverTimestamp: FieldValue.serverTimestamp(),
    store: {
      async exists(col, id) {
        return (await db.collection(col).doc(id).get()).exists;
      },
      async create(col, id, data) {
        await db.collection(col).doc(id).create(data);
      },
      async add(col, data) {
        await db.collection(col).add(data);
      }
    }
  };
}

async function main() {
  const agents = readAgents();
  if (dryRun && !process.env.FIREBASE_SERVICE_ACCOUNT_PATH) {
    const errors = validateAgents(agents);
    if (errors.length) {
      console.error('Check FAIL:');
      errors.forEach((e) => console.error('- ' + e));
      process.exit(1);
    }
    console.log('Dry-run (Firebase se jude bina): agents.json theek hai, ' + agents.length + ' agents.');
    return;
  }
  const { store, serverTimestamp } = await makeStore();
  const res = await runSeed({ agents, store, serverTimestamp, dryRun });
  if (!res.ok) {
    console.error('Seed ruk gaya:');
    res.errors.forEach((e) => console.error('- ' + e));
    process.exit(1);
  }
  console.log(dryRun ? 'DRY-RUN (kuch likha nahi gaya)' : 'Seed ho gaya');
  console.log('Naye agents:', res.created.join(', ') || 'koi nahi');
  console.log('Pehle se the (chhua nahi):', res.skipped.join(', ') || 'koi nahi');
  console.log('settings/app', res.settingsCreated ? 'banega/bana' : 'pehle se hai');
}

main().catch((err) => {
  console.error('Error:', err && err.message ? err.message : err);
  process.exit(1);
});
