# server
Render par chalne wala server (AI proxy). Details: docs/SERVER_STEPS.md
API key sirf environment variable me, kabhi code me nahi.

## Files
- src/index.js: start (firebase-admin, port)
- src/app.js: /health aur /chat (login, owner, pause, agent, rate limit)
- src/providers/: gemini.js, openrouter.js, index.js (adapter)
- src/config.js, errors.js, validate.js, ratelimit.js
- seed/: 7 agents Firestore me daalne ki script (docs/SEED_STEPS.md)
- test/ aur seed/seed.test.mjs: tests. Chalane ke liye: npm test

## Commands
- npm install
- npm test
- npm start (env variables chahiye, Render par chalega)
