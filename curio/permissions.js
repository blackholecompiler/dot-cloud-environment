const forbidden = [
  'can_delete_messages', 'can_manage_video_chats', 'can_restrict_members',
  'can_promote_members', 'can_change_info', 'can_invite_users', 'can_post_stories',
  'can_edit_stories', 'can_delete_stories', 'can_send_welcome_messages'
];

const optional = ['can_edit_messages','can_manage_direct_messages','can_pin_messages',
  'can_manage_topics','can_manage_tags'];

// Only fixed labels may leave setup. Never emit API-provided values or keys.
function permissionIssues(member) {
  if (member.status !== 'administrator') return ['not-administrator'];
  const issues=[];
  if (member.can_post_messages!==true) issues.push('posting-not-granted');
  if (member.can_manage_chat!==true) issues.push('management-not-confirmed');
  if (member.is_anonymous!==false) issues.push('visibility-not-confirmed');
  for (const key of forbidden.concat(optional)) {
    if (member[key]===true) issues.push('extra-'+key);
    else if (member[key]!==false && (forbidden.includes(key) || Object.hasOwn(member,key)))
      issues.push('unconfirmed-'+key);
  }
  // can_be_edited describes the requesting bot's relationship to this member.
  const known = new Set([...forbidden,...optional,'can_manage_chat','can_post_messages','can_be_edited']);
  if (Object.keys(member).some(key=>key.startsWith('can_') && !known.has(key) && member[key]!==false))
    issues.push('unrecognized-right');
  return issues;
}

export async function inspectChannel(env, transport = fetch, diagnostics = false) {
  const { PUBLISHER_TOKEN: token, PUBLISHER_BOT_ID: bot, PUBLISHER_CHANNEL_ID: channel,
          PUBLISHER_CHANNEL_TITLE: title } = env;
  if (typeof bot !== 'string' || !/^[1-9]\d{0,15}$/.test(bot) || !Number.isSafeInteger(Number(bot)) ||
      typeof token !== 'string' || !/^[1-9]\d{0,15}:[A-Za-z0-9_-]+$/.test(token) ||
      !token.startsWith(bot + ':') ||
      typeof channel !== 'string' || !/^-[1-9]\d{0,15}$/.test(channel) ||
      !Number.isSafeInteger(Number(channel)) || typeof title !== 'string' || !title.trim()) {
    return 'invalid-configuration';
  }

  async function read(method, body) {
    const response = await transport('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw Error();
    const data = await response.json();
    if (data?.ok !== true || !data.result) throw Error();
    return data.result;
  }

  const matches = user => user?.is_bot === true && user.id === Number(bot);
  // Never include errors, request paths, identifiers or API responses in output.
  try {
    const me=await read('getMe', {});
    if (!matches(me) || (env.PUBLISHER_BOT_USERNAME &&
        me.username?.toLowerCase()!==env.PUBLISHER_BOT_USERNAME.toLowerCase())) return 'bot-mismatch';
    // The publisher must never simultaneously serve an incoming bot integration.
    if ((await read('getWebhookInfo', {})).url !== '') return 'webhook-attached';
    const chat = await read('getChat', { chat_id: channel });
    if (env.REQUIRE_PRIVATE_CHANNEL === true && (chat.username || chat.active_usernames?.length))
      return 'expected-private-channel';
    if (chat.type !== 'channel' || chat.id !== Number(channel) || chat.title !== title)
      return 'channel-mismatch';
    const member = await read('getChatMember', { chat_id: channel, user_id: Number(bot) });
    if (!matches(member.user)) return 'bot-mismatch';
    const issues=permissionIssues(member);
    if (issues.length) return diagnostics ? 'check-permissions '+issues.join(' ') : 'check-permissions';
    return 'permissions-match';
  } catch {
    return 'verification-unavailable';
  }
}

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

// Production is staged as preview only. The owner checks the pinned channel
// before separately supplying a start time and enabling automatic delivery.
function productionSettings(input) {
  // Trim before detecting the separator. Pasted single lines can end with CRLF.
  const value=typeof input==='string' ? input.trim() : '';
  const lines=value.split(value.includes('\n') ? /\r?\n/ : '|').map(x=>x.trim());
  if (lines.length!==4) return {issue:'Expected four lines or four fields separated by |.'};
  const [name,title,channel,token]=lines;
  if (!/^@[a-z0-9_]{2,29}bot$/i.test(name))
    return {issue:'Field 1 needs the publishing bot @username.'};
  if (!title || title.length>60 || /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(title))
    return {issue:'Field 2 needs the exact channel title (1–60 characters).'};
  if (!/^-100\d{1,12}$/.test(channel) || !Number.isSafeInteger(Number(channel)))
    return {issue:'Field 3 needs the numeric ID from /channelid starting with -100.'};
  if (!/^[1-9]\d{0,15}:[A-Za-z0-9_-]{30,100}$/.test(token))
    return {issue:'Field 4 needs the publishing bot token. Enter it only in Cloudflare.'};
  return { PUBLISHER_BOT_USERNAME:name.slice(1), PUBLISHER_BOT_ID:token.split(':')[0],
    PUBLISHER_CHANNEL_ID:channel, PUBLISHER_CHANNEL_TITLE:title, PUBLISHER_TOKEN:token };
}

// The private secret alone can only enable manual delivery.
// Mixed settings fail closed, including for scheduled and browser requests.
export function publisherBindings(env) {
  if (env.CURIO_CHANNEL !== undefined) {
    const settings=productionSettings(env.CURIO_CHANNEL);
    // Only fixed messages may reach the owner. Never include binding values.
    const issue=env.CURIO_MANUAL_SANDBOX!==undefined ? 'Remove the private rehearsal setting.' :
      env.CURIO_TRIAL_UTC ? 'The collection trial is still configured.' :
      Object.keys(env).some(k=>k.startsWith('PUBLISHER_')) ? 'Remove separate PUBLISHER_ settings.' :
      ![undefined,'off','preview','automatic'].includes(env.PUBLISH_MODE) ? 'Invalid PUBLISH_MODE.' :
      settings.issue;
    if (issue) return {...env,PUBLISH_MODE:'off',configurationConflict:true,configurationIssue:issue};
    return {...env,...settings,PUBLISH_MODE:env.PUBLISH_MODE ?? 'preview'};
  }
  if (env.CURIO_MANUAL_SANDBOX === undefined) return env;
  const raw=env.CURIO_MANUAL_SANDBOX;
  const settings=typeof raw==='string' && sandboxSettings(raw.includes('\n') ? raw : raw.replaceAll('|','\n'));
  if (!settings || env.PUBLISH_MODE !== undefined || env.PUBLISH_FROM_UTC !== undefined ||
      env.CURIO_TRIAL_UTC || Object.keys(env).some(k=>k.startsWith('PUBLISHER_')))
    return {...env,PUBLISH_MODE:'off'};
  return {...env,...settings,PUBLISH_MODE:'manual'};
}
