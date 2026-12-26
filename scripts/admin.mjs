// What only someone with access to the database may do. See the admin:* scripts in package.json.
import pg from 'pg';

const USAGE = {
  'set-plan': 'npm run admin:set-plan -- <email> <plan>',
  grant: 'npm run admin:grant -- <email>',
  revoke: 'npm run admin:revoke -- <email>',
};

const [command, email, planId] = process.argv.slice(2);
if (!(command in USAGE) || !email || (command === 'set-plan' && !planId) || !process.env.DATABASE_URL) {
  console.error(`Usage: ${USAGE[command] ?? Object.values(USAGE).join('\n       ')}   (DATABASE_URL must be set)`);
  process.exit(2);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const { rows } = await client.query('SELECT id FROM app.users WHERE lower(email) = lower($1)', [email]);
  if (rows.length !== 1) {
    console.error(rows.length === 0 ? 'No user has that email. They must sign in once first.' : 'Several users have that email.');
    process.exitCode = 1;
  } else if (command === 'set-plan') {
    const result = await client.query("SELECT app.set_plan($1, $2, 'admin') AS outcome", [rows[0].id, planId]);
    const { outcome } = result.rows[0];
    console.log(outcome === 'ok' ? `Plan set to ${planId}.` : `Not changed: ${outcome}`);
    if (outcome !== 'ok') process.exitCode = 1;
  } else {
    await client.query('UPDATE app.users SET is_admin = $2 WHERE id = $1', [rows[0].id, command === 'grant']);
    console.log(command === 'grant' ? 'This user is now an administrator.' : 'This user is no longer an administrator.');
  }
} finally {
  await client.end();
}
