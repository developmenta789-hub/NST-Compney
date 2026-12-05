# server
Render par chalne wala server (AI proxy). Details: docs/SERVER_STEPS.md
API key sirf environment variable me, kabhi code me nahi.

## Files
- src/index.js: start (firebase-admin, port)
- src/app.js: /health aur /chat (login, owner, pause, agent, rate limit)
- src/providers/: gemini.js, openrouter.js, index.js (adapter)
- src/room.js, roomStore.js: Team Room (`POST /room/turn`, T13). Contract: ../docs/ROOM_API.md
- src/config.js, errors.js, validate.js, ratelimit.js
- tools/room-check.mjs: Termux se asli Room check (NTS_EMAIL, NTS_PASSWORD env chahiye)
- seed/: 7 agents Firestore me daalne ki script (docs/SEED_STEPS.md)
- test/ aur seed/seed.test.mjs: tests. Chalane ke liye: npm test

## Commands
- npm install
- npm test
- npm start (env variables chahiye, Render par chalega)
