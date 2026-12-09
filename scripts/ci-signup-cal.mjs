const baseUrl = process.env.BASE_URL;
const email = process.env.E2E_EMAIL || 'ci-admin@example.com';
const password = process.env.E2E_PASSWORD || 'CiAdmin123!';
const username = process.env.E2E_USERNAME || 'ciadmin';
if (!baseUrl) throw new Error('BASE_URL is required');
const response = await fetch(`${baseUrl}/api/auth/signup`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username, email, password, language: 'en' }),
});
const text = await response.text();
if (!response.ok) throw new Error(`signup HTTP ${response.status}: ${text}`);
console.log('CI signup passed');
