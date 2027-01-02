import { readFile } from 'node:fs/promises';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

export const host = 'https://desk.example';
const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

export async function fixture(collect = 'off', outboundService = () => new Response(null, { status: 500 }), bindings = {}, fixedTime = null) {
  const mf = new Miniflare(convertV4MiniflareOptions({
    cf: false, host: '127.0.0.1', https: true,
    compatibilityDate: '2026-01-15', modules: [
      // Test-only entrypoint. No public request or binding can change the live clock.
      ...(fixedTime===null ? [] : [{type:'ESModule',path:'test/fixed-clock.js',
        contents:"import worker from '../curio/worker.js'; Date.now=()=>"+Number(fixedTime)*1000+"; export default worker;"}]),
      ...['worker','captures','view','sources','telegram','assistant','trial','selection','media','publisher','permissions','health'].map(name => ({type:'ESModule',path:'curio/' + name + '.js'})),
      { type:'Text', path:'editorial/handbook.md' }
    ],
    bindings: { COLLECT: collect, ...bindings }, d1Databases: ['DB'], outboundService
  }));
  const db = await mf.getD1Database('DB');
  const sql = await read('curio/migrations/0001_desk.sql') + '\n' +
    await read('curio/migrations/0002_private.sql') + '\n' +
    await read('curio/migrations/0003_decisions.sql') + '\n' +
    await read('curio/migrations/0004_trial.sql') + '\n' +
    await read('curio/migrations/0005_selection.sql') + '\n' +
    await read('curio/migrations/0006_collectors.sql') + '\n' +
    await read('curio/migrations/0007_publications.sql') + '\n' +
    await read('curio/migrations/0008_rehearsal.sql') + '\n' +
    await read('curio/migrations/0009_health.sql') + '\n' +
    await read('curio/migrations/0010_captures.sql');
  await db.batch(sql.split(';').map(s => s.trim()).filter(Boolean).map(s => db.prepare(s)));
  const approve = async id => db.prepare('INSERT INTO editors VALUES(?,unixepoch()+3600)').bind(id).run();
  const revoke = async () => db.prepare('UPDATE editors SET expires=unixepoch()-1').run();
  const request = (path, init = {}) => mf.dispatchFetch(host + path, {redirect:'manual', ...init});
  const tick = async (time,cron) => (await mf.getWorker()).scheduled({scheduledTime:time,cron});
  return { origin: (await mf.ready).origin, db, request, tick, approve, revoke, close: () => mf.dispose() };
}
