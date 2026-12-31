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
