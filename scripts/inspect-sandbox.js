// Read-only setup job. The temporary input belongs only in Actions secrets.
// Never fetch the link, print the input, alter a webhook or send a message.
import { inspectChannel } from '../curio/permissions.js';

export function sandboxSettings(input) {
  if (typeof input!=='string') return null;
  const lines=input.trim().split(/\r?\n/).map(s=>s.trim());
  if (lines.length!==4) return null;
  const [name,title,link,token]=lines;
  const match=link.match(/^https:\/\/t\.me\/c\/([1-9]\d{0,11})\/[1-9]\d{0,10}$/);
  if (!match || !/^@[a-z0-9_]{2,29}bot$/i.test(name) ||
      !title || title.length>60 || /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(title) ||
      !/^[1-9]\d{0,15}:[A-Za-z0-9_-]{30,100}$/.test(token)) return null;
  // Telegram's private post links contain the MTProto channel ID.
  return {
    REQUIRE_PRIVATE_CHANNEL:true, PUBLISHER_BOT_USERNAME:name.slice(1), PUBLISHER_BOT_ID:token.split(':')[0],
    PUBLISHER_CHANNEL_ID:String(-1000000000000-Number(match[1])),
    PUBLISHER_CHANNEL_TITLE:title, PUBLISHER_TOKEN:token
  };
}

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
