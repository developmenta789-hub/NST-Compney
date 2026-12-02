function clean(v) {
  if (typeof v !== 'string') return '';
  const t = v.trim();
  if (t === '' || /^(your_|put_|path_to_)/i.test(t)) return '';
  return t;
}

export function loadConfig(env) {
  const port = Number.parseInt(env.PORT, 10);
  return {
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 10000,
    aiProvider: clean(env.AI_PROVIDER).toLowerCase(),
    aiModel: clean(env.AI_MODEL),
    aiApiKey: clean(env.AI_API_KEY),
    ownerUid: clean(env.OWNER_UID),
    firebaseProjectId: clean(env.FIREBASE_PROJECT_ID),
    serviceAccountPath: clean(env.FIREBASE_SERVICE_ACCOUNT_PATH),
    serviceAccountJson: clean(env.FIREBASE_SERVICE_ACCOUNT_JSON),
    allowedOrigin: clean(env.ALLOWED_ORIGIN)
  };
}

export function bootProblems(config) {
  const p = [];
  if (!config.ownerUid) p.push('OWNER_UID set nahi hai (Firebase Console > Authentication > Users se UID)');
  if (!config.firebaseProjectId) p.push('FIREBASE_PROJECT_ID set nahi hai');
  if (!config.serviceAccountJson && !config.serviceAccountPath) {
    p.push('FIREBASE_SERVICE_ACCOUNT_JSON ya FIREBASE_SERVICE_ACCOUNT_PATH set karo');
  }
  return p;
}
