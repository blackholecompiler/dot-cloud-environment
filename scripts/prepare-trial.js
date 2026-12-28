// Run on a disposable build runner. Keep account-specific IDs out of Git.
import { readFile, writeFile } from 'node:fs/promises';

const id = process.env.TRIAL_D1_ID;
const placeholder = '00000000-0000-0000-0000-000000000000';
if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) || id === placeholder) {
  throw new Error('Provide the existing trial database UUID in TRIAL_D1_ID.');
}
const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
const [db] = config.d1_databases;
if (config.name !== 'dot-session-trial' || config.main !== 'src/page.js' ||
    config.d1_databases.length !== 1 || db.binding !== 'DB' ||
    db.database_name !== config.name || db.database_id !== placeholder) {
  throw new Error('Unexpected trial configuration. Check the Worker and DB binding.');
}
db.database_id = id;
await writeFile('wrangler.trial.jsonc', JSON.stringify(config, null, 2) + '\n');
