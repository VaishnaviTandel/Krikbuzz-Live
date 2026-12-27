const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-contract-'));
process.env.DATA_PATH = path.join(dataDir, 'data.json');
process.env.ADMIN_EMAIL = 'admin@krikbuzz.test';
delete process.env.RESEND_API_KEY;
delete process.env.EMAIL_FROM;
delete process.env.RESEND_API_URL;
const { server } = require('../server');
let emailServer;
let resetLink;
let base;

test.before(async () => {
  emailServer = http.createServer((request, response) => {
    let payload = '';
    request.on('data', chunk => { payload += chunk; });
    request.on('end', () => {
      const email = JSON.parse(payload);
      resetLink = email.html.match(/href="([^"]+)"/)?.[1];
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"id":"test-email"}');
    });
  });
  await new Promise(resolve => emailServer.listen(0, '127.0.0.1', resolve));
  process.env.RESEND_API_URL = `http://127.0.0.1:${emailServer.address().port}/emails`;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => emailServer.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function request(route, { token, ...options } = {}) {
  const headers = { ...(options.headers || {}) };
  if (token) headers.authorization = `Bearer ${token}`;
  if (options.body && !headers['content-type']) headers['content-type'] = 'application/json';
  const response = await fetch(`${base}${route}`, { ...options, headers });
  const data = await response.json();
  return { response, data };
}

async function signup(email, name) {
  const { response, data } = await request('/api/auth/signup', {
    method: 'POST', body: JSON.stringify({ email, password: 'a-secure-test-password', name })
  });
  assert.equal(response.status, 200);
  return data;
}

test('required API contract: health, auth, sequenced replay, predictions, chat, and Ask', async () => {
  const health = await request('/api/health');
  assert.equal(health.response.status, 200);
  assert.deepEqual(health.data, { status: 'ok' });

  const fan = await signup('fan@krikbuzz.test', 'Match Fan');
  assert.equal(fan.user.role, 'fan');
  const login = await request('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'fan@krikbuzz.test', password: 'a-secure-test-password' })
  });
  assert.equal(login.response.status, 200);
  assert.ok(login.data.token);
  const wrongCurrentPassword = await request('/api/auth/password/change', {
    method: 'POST', token: login.data.token,
    body: JSON.stringify({ currentPassword: 'wrong-password', newPassword: 'a-new-secure-password' })
  });
  assert.equal(wrongCurrentPassword.response.status, 401);
  const changedPassword = await request('/api/auth/password/change', {
    method: 'POST', token: login.data.token,
    body: JSON.stringify({ currentPassword: 'a-secure-test-password', newPassword: 'a-new-secure-password' })
  });
  assert.equal(changedPassword.response.status, 200);
  const oldLogin = await request('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'fan@krikbuzz.test', password: 'a-secure-test-password' })
  });
  assert.equal(oldLogin.response.status, 401);
  const newLogin = await request('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'fan@krikbuzz.test', password: 'a-new-secure-password' })
  });
  assert.equal(newLogin.response.status, 200);
  const forgot = await request('/api/auth/password/forgot', {
    method: 'POST', body: JSON.stringify({ email: 'fan@krikbuzz.test' })
  });
  assert.equal(forgot.response.status, 503);
  process.env.RESEND_API_KEY = 'contract-test-key';
  process.env.EMAIL_FROM = 'Krikbuzz <noreply@example.test>';
  const resetRequested = await request('/api/auth/password/forgot', {
    method: 'POST', body: JSON.stringify({ email: 'fan@krikbuzz.test' })
  });
  assert.equal(resetRequested.response.status, 200);
  assert.ok(resetLink);
  const resetToken = new URL(resetLink).searchParams.get('resetToken');
  const resetPassword = await request('/api/auth/password/reset', {
    method: 'POST', body: JSON.stringify({ token: resetToken, password: 'a-reset-secure-password' })
  });
  assert.equal(resetPassword.response.status, 200);
  const preResetLogin = await request('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'fan@krikbuzz.test', password: 'a-new-secure-password' })
  });
  assert.equal(preResetLogin.response.status, 401);
  const postResetLogin = await request('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'fan@krikbuzz.test', password: 'a-reset-secure-password' })
  });
  assert.equal(postResetLogin.response.status, 200);
  const invalidReset = await request('/api/auth/password/reset', {
    method: 'POST', body: JSON.stringify({ token: 'invalid-token', password: 'a-reset-secure-password' })
  });
  assert.equal(invalidReset.response.status, 400);

  const denied = await request('/api/matches/demo/simulate', { method: 'POST', token: fan.token });
  assert.equal(denied.response.status, 403);
  const admin = await signup('admin@krikbuzz.test', 'Admin');
  const made = await request('/api/matches/demo/simulate', { method: 'POST', token: admin.token });
  assert.equal(made.response.status, 201);
  assert.equal(made.data.ball.seq, 1);

  const first = await request('/api/matches/demo/balls?since=0');
  assert.deepEqual(first.data.balls.map(ball => ball.seq), [1]);
  const after = await request('/api/matches/demo/balls?since=1');
  assert.deepEqual(after.data.balls, []);
  const matches = await request('/api/matches');
  const isLegal = !['wide', 'no-ball'].includes(first.data.balls[0].extraType);
  assert.equal(matches.data.matches[0].score.overs, isLegal ? '0.1' : '0.0');

  const replay = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/ws?matchId=demo&since=0`);
    const timeout = setTimeout(() => { ws.close(); reject(new Error('WebSocket replay timed out')); }, 2000);
    ws.addEventListener('message', event => {
      clearTimeout(timeout);
      ws.close();
      resolve(JSON.parse(event.data));
    }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('WebSocket replay failed')); }, { once: true });
  });
  assert.equal(replay.type, 'ball');
  assert.equal(replay.seq, 1);

  const user = await signup('predictor@krikbuzz.test', 'Predictor');
  const lockedOver = await request('/api/matches/demo/predictions', {
    method: 'POST', token: user.token,
    body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' })
  });
  assert.equal(lockedOver.response.status, 409);
  const pick = await request('/api/matches/demo/predictions', {
    method: 'POST', token: user.token,
    body: JSON.stringify({ innings: 1, over: 2, bucket: '6-10' })
  });
  assert.equal(pick.response.status, 201);
  const duplicate = await request('/api/matches/demo/predictions', {
    method: 'POST', token: user.token,
    body: JSON.stringify({ innings: 1, over: 2, bucket: '0-5' })
  });
  assert.equal(duplicate.response.status, 409);

  const abuse = await request('/api/matches/demo/chat', {
    method: 'POST', token: user.token, body: JSON.stringify({ text: 'you are a fucking idiot' })
  });
  assert.equal(abuse.response.status, 422);
  for (let i = 0; i < 5; i++) {
    const message = await request('/api/matches/demo/chat', {
      method: 'POST', token: user.token, body: JSON.stringify({ text: `Fan message ${i}` })
    });
    assert.equal(message.response.status, 201);
  }
  const limited = await request('/api/matches/demo/chat', {
    method: 'POST', token: user.token, body: JSON.stringify({ text: 'Too many messages' })
  });
  assert.equal(limited.response.status, 429);

  const answer = await request('/api/matches/demo/ask', {
    method: 'POST', body: JSON.stringify({ question: 'What is the current score?' })
  });
  assert.equal(answer.response.status, 200);
  assert.ok(answer.data.answer.includes(`after ${matches.data.matches[0].score.overs} overs`));
  const unsupported = await request('/api/matches/demo/ask', {
    method: 'POST', body: JSON.stringify({ question: 'What is the weather?' })
  });
  assert.match(unsupported.data.answer, /not have enough match data/i);
});

test('PWA files are served with installable manifest metadata', async () => {
  const page = await fetch(`${base}/`);
  const markup = await page.text();
  assert.match(markup, /id="profileMenu"/);
  assert.match(markup, />Log out /);
  assert.match(markup, /id="changePasswordBtn"/);
  assert.match(markup, /id="forgotForm"/);
  assert.match(markup, /id="resetForm"/);
  const manifest = await fetch(`${base}/manifest.webmanifest`);
  assert.equal(manifest.status, 200);
  assert.match(manifest.headers.get('content-type'), /manifest\+json/);
  assert.equal((await manifest.json()).display, 'standalone');
  const worker = await fetch(`${base}/sw.js`);
  assert.equal(worker.status, 200);
  assert.match(await worker.text(), /showNotification/);
  const client = await (await fetch(`${base}/app.js`)).text();
  assert.match(client, /voiceAsk/);
  assert.match(client, /kb-offline-match/);
  const pushConfig = await request('/api/push/vapid-public-key');
  assert.equal(pushConfig.response.status, 503);
});
