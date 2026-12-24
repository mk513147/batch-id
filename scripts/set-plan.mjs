// Assigns a plan to a user: npm run admin:set-plan -- <email> <plan>
import pg from 'pg';

const [email, planId] = process.argv.slice(2);
if (!email || !planId || !process.env.DATABASE_URL) {
  console.error('Usage: npm run admin:set-plan -- <email> <plan>   (DATABASE_URL must be set)');
  process.exit(2);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const { rows } = await client.query('SELECT id FROM app.users WHERE lower(email) = lower($1)', [email]);
  if (rows.length !== 1) {
    console.error(rows.length === 0 ? 'No user has that email. They must sign in once first.' : 'Several users have that email.');
    process.exitCode = 1;
  } else {
    const result = await client.query("SELECT app.set_plan($1, $2, 'admin') AS outcome", [rows[0].id, planId]);
    const { outcome } = result.rows[0];
    console.log(outcome === 'ok' ? `Plan set to ${planId}.` : `Not changed: ${outcome}`);
    if (outcome !== 'ok') process.exitCode = 1;
  }
} finally {
  await client.end();
}
