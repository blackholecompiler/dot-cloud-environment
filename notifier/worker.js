// Private service binding only. No public routes, D1, editor access or publisher.
const messages = new Map([
  ['editor','No approved editor remains. Check /browsers and pair the intended browser.'],
  ['reviews','No review saved in 2½ hours. Check the scheduled editor and its sign-in.'],
  ['delivery','Delivery needs attention. Compare /outbox with the channel before retrying.'],
  ['sources','Multiple sources are overdue. Check /sources for coverage.']
]);
const reply = status => new Response(null,{status});

export async function notify(request,env,transport=fetch) {
  if (request.method!=='POST' || request.url!=='https://alerts.internal/notify') return reply(404);
  const owner=env.TG_OWNER_ID;
  const token=env.MANAGEMENT_BOT_TOKEN;
  if (!/^[1-9]\d{0,15}$/.test(owner || '') || !Number.isSafeInteger(Number(owner)) ||
      typeof token!=='string' || !/^[1-9]\d{0,15}:[A-Za-z0-9_-]{30,100}$/.test(token) ||
      token.split(':')[0]!==env.MANAGEMENT_BOT_ID) return reply(503);
  const keys=(await request.text()).split(',');
  if (keys.length>messages.size || new Set(keys).size!==keys.length ||
      keys.some(k=>!messages.has(k))) return reply(400);
  const text=['Curio · Check /health',...keys.map(k=>messages.get(k))].join('\n\n');
  try {
    const response=await transport('https://api.telegram.org/bot'+token+'/sendMessage',{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({chat_id:Number(owner),text,protect_content:true,
        disable_notification:true,link_preview_options:{is_disabled:true}})
    });
    if (!response.ok) return reply(502);
    const data=await response.json();
    return reply(data?.ok===true && data.result?.chat?.type==='private' &&
      data.result.chat.id===Number(owner) && data.result.message_id>0 ? 204 : 502);
  } catch { return reply(502); }
}

export default { fetch(request,env) { return notify(request,env); } };
