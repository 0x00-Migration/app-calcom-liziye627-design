import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;
if (!email || !password) throw new Error('E2E_EMAIL and E2E_PASSWORD are required');
const cookies = new Map();
let passed = 0;

function absorb(response) {
  for (const value of response.headers.getSetCookie?.() || []) {
    const [pair] = value.split(';');
    const index = pair.indexOf('=');
    cookies.set(pair.slice(0, index), pair.slice(index + 1));
  }
}

async function request(pathname, options = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    ...options,
    headers: {
      host: 'acde.local',
      cookie: [...cookies.entries()].map(([key, value]) => `${key}=${value}`).join('; '),
      ...(options.headers || {}),
    },
    redirect: 'manual',
  });
  absorb(response);
  const text = await response.text();
  const contentType = response.headers.get('content-type') || '';
  return { status: response.status, text, json: contentType.includes('application/json') && text ? JSON.parse(text) : null };
}

async function trpc(path, method = 'GET', input) {
  const pathname = `/api/trpc/${path}` + (method === 'GET' && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify({ json: input }))}` : '');
  const response = await request(pathname, {
    method,
    headers: { 'content-type': 'application/json' },
    body: method === 'POST' ? JSON.stringify({ json: input }) : undefined,
  });
  assert.equal(response.status, 200, `${path} HTTP ${response.status}`);
  return response.json.result.data.json;
}

function pass(label) {
  passed++;
  console.log(`PASS ${label}`);
}

const health = await request('/api/dopame/health');
assert.equal(health.status, 200);
assert.equal(health.json.ready, true);
pass('runtime ready');

const startup = await request('/api/dopame/status');
assert.equal(startup.json.ready, true);
assert.ok(startup.json.phases.some((phase) => phase.name === 'nextjs'));
pass('startup phases');

assert.equal((await request('/__acceptance')).status, 200);
assert.equal((await request('/__status')).status, 200);
pass('built-in acceptance and status pages');

const csrf = (await request('/api/auth/csrf')).json.csrfToken;
const login = await request('/api/auth/callback/credentials', {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ email, password, csrfToken: csrf, callbackUrl: 'http://acde.local/' }),
});
assert.equal(login.status, 302);
const session = await request('/api/auth/session');
assert.equal(session.json.user.email, email);
pass('authentication');

const suffix = crypto.randomUUID().slice(0, 8);
const before = await trpc('eventTypes/list');
const created = await trpc('eventTypesHeavy/create', 'POST', {
  title: `E2E Event ${suffix}`,
  slug: `e2e-event-${suffix}`,
  length: 30,
  hidden: false,
  locations: [],
});
assert.ok(created.eventType.id);
const after = await trpc('eventTypes/list');
assert.ok(after.some((item) => item.id === created.eventType.id));
pass('event type creation and listing');

const schedule = await trpc('availability/schedule.create', 'POST', { name: `E2E Availability ${suffix}` });
assert.ok(schedule.schedule.id);
pass('availability schedule creation');

const bookings = await trpc('bookings/get', 'GET', { filters: { status: 'upcoming' }, limit: 20 });
assert.ok(Array.isArray(bookings.bookings));
pass('booking listing');

console.log(`E2E passed: ${passed} checks`);
