// Read-only setup job. The temporary input belongs only in Actions secrets.
// Never fetch the link, print the input, alter a webhook or send a message.
import { inspectChannel, sandboxSettings } from '../curio/permissions.js';

export { sandboxSettings };

export async function inspectSandbox(input,transport=fetch) {
  const settings=sandboxSettings(input);
  if (!settings) return 'invalid-configuration';
  return inspectChannel(settings,transport,true);
}

if (import.meta.main) {
  const result=await inspectSandbox(process.env.CURIO_SANDBOX_CHECK);
  console.log(result);
  if (result!=='permissions-match') process.exitCode=1;
}
