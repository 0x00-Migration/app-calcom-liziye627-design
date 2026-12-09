const { Client } = require('/data/runtime/calcom/node_modules/pg');
const email = process.env.E2E_EMAIL || 'ci-admin@example.com';
const client = new Client({ host: '127.0.0.1', port: 55433, user: 'postgres', database: 'postgres' });
(async () => {
  await client.connect();
  let updated = 0;
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await client.query('UPDATE users SET "emailVerified" = NOW() WHERE email = $1', [email]);
    updated = result.rowCount;
    if (updated) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  await client.end();
  if (!updated) throw new Error('CI user was not created');
  console.log('CI email verification passed');
})().catch((error) => { console.error(error); process.exit(1); });
