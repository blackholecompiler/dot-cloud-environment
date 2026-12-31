import { inspectChannel } from '../curio/permissions.js';
export { inspectChannel };

// Node 24. No command-line secrets, live sends, retries or activation flag.
if (import.meta.main) {
  const status = await inspectChannel(process.env);
  console.log(status);
  if (status !== 'permissions-match') process.exitCode = 1;
}
