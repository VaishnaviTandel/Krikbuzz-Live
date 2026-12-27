# Krikbuzz Live

A Node.js cricket match centre. Run `npm install` and `npm start`, then open http://localhost:3000. The demo match `demo` emits a ball every 2.7 seconds, saves the sequence and match data to `data.json`, and replays missed deliveries over WebSocket on reconnect.

## Deploying to Render

This repository includes `render.yaml`. Create a Render Web Service from the GitHub repository; Render reads the Blueprint and uses `npm install`, `npm start`, and `/api/health` for health checks. The free plan supports the live demo, but its service may sleep while idle and its filesystem is temporary. Account data, predictions, and chat stored in `data.json` can be lost after restarts or deploys. Set `DATA_PATH` to a directory on a paid persistent disk to retain the JSON store. For production, migrate the store to managed Postgres before scaling beyond one instance.

## Auth and admin

Fan accounts are created in the UI. Passwords use Node scrypt and API routes use bearer tokens. To designate an admin email, start with `ADMIN_EMAIL=admin@example.com` in the environment before signing up with that address. Only that role can call `POST /api/matches/demo/simulate`.

Signed-in users can change a password from the profile menu. Forgot-password links use one-time, 30-minute tokens and require `RESEND_API_KEY`, `EMAIL_FROM` (a sender verified with Resend), and `APP_URL`. Without those email settings, password reset requests return a setup error; authenticated password changes still work.

## Optional LLM commentary

Without an LLM endpoint, each ball receives a deterministic one-line template based only on its delivery data, asynchronously after the score event. To call a compatible endpoint, set `LLM_ENDPOINT` and `LLM_API_KEY`; the request supplies only batter, bowler, runs and wicket outcome. Q&A reads the stored scorecard and refuses unsupported questions. Chat moderation includes local blocked-term checks.

## Bonus features

- Installable PWA: the app shell and latest score snapshot are cached for offline scorecard viewing. Recent deliveries are saved in the browser.
- Voice Ask: use the microphone button for browser speech recognition; the answer is read aloud when speech synthesis is available. Browser support and microphone permission are required.
- Wicket push notifications: set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and optionally `VAPID_SUBJECT` in the server environment. Generate a key pair with `npx web-push generate-vapid-keys`. Fans sign in and press the bell to subscribe. Push requires HTTPS (localhost is also allowed for development).

## Contract tests

Run `npm test` for API contract coverage of health, signup/login, admin role enforcement, ball sequence and replay, prediction locking, chat moderation and rate limits, grounded Ask, and PWA assets.

## API

- `GET /api/health`
- `POST /api/auth/signup`, `POST /api/auth/login`
- `POST /api/auth/password/change`, `POST /api/auth/password/forgot`, `POST /api/auth/password/reset`
- `GET /api/matches`, `GET /api/matches/:id/balls?since=<seq>`
- WebSocket `/ws?matchId=demo&since=<seq>`
- `POST /api/matches/:id/predictions` with `{innings,over,bucket}`
- `GET /api/matches/:id/leaderboard`
- `GET/POST /api/matches/:id/chat`
- `POST /api/matches/:id/ask` with `{question}`
- `GET /api/push/vapid-public-key`, `POST/DELETE /api/push/subscribe`
- Admin only: `POST /api/matches/:id/simulate`

Prediction buckets are `0-5`, `6-10`, or `11+`. Prediction access requires a signed-in fan account.
