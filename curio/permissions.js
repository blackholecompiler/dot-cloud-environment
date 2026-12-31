const forbidden = [
  'can_delete_messages', 'can_manage_video_chats', 'can_restrict_members',
  'can_promote_members', 'can_change_info', 'can_invite_users', 'can_post_stories',
  'can_edit_stories', 'can_delete_stories', 'can_send_welcome_messages'
];

function postingOnly(member) {
  if (member.status !== 'administrator' || member.can_post_messages !== true ||
      member.can_manage_chat !== true || member.is_anonymous !== false ||
      !forbidden.every(key => member[key] === false)) return false;
  // Telegram implies manage_chat. can_be_edited describes the requesting
  // bot's relation to this member, not an extra permission of the member.
  return Object.entries(member).every(([key, value]) =>
    !key.startsWith('can_') || key === 'can_manage_chat' || key === 'can_post_messages' ||
    key === 'can_be_edited' || value === false);
}

export async function inspectChannel(env, transport = fetch) {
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
    if (!postingOnly(member)) return 'check-permissions';
    return 'permissions-match';
  } catch {
    return 'verification-unavailable';
  }
}
