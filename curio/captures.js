// Browser uploads are only for clean, permission-checked public announcement crops.
// Keep the bytes out of the brief, Telegram webhook JSON and delivery receipts.
export const maxPng=768*1024;
const signature=[137,80,78,71,13,10,26,10];
const fail=()=>{throw Error('capture');};

// Restrict to static noninterlaced RGB(A). Drop text, EXIF, profiles and
// other ancillary chunks. Reject unknown critical chunks and appended data.
export function cleanPng(raw) {
  const view=new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
  if (raw.length>maxPng || signature.some((n,i)=>n!==raw[i])) fail();
  let src=8, dst=8, total=0, chunks=0;
  while (src+12<=raw.length && ++chunks<1024) {
    const n=view.getUint32(src);
    const type=String.fromCharCode(...raw.subarray(src+4,src+8));
    const end=src+n+12;
    if (end>raw.length || !/^[a-zA-Z]{4}$/.test(type)) fail();
    if (src===8) {
      if (type!=='IHDR' || n!==13) fail();
      const w=view.getUint32(16), h=view.getUint32(20);
      if (!w || !h || w*h>8000000 || w+h>10000 || w>20*h || h>20*w ||
          raw[24]!==8 || ![2,6].includes(raw[25]) || raw[26] || raw[27] || raw[28]) fail();
    } else if (type==='IDAT') total+=n;
    else if (type==='IEND') {
      if (n || end!==raw.length || !total) fail();
    } else if (/^[A-Z]/.test(type) || ['acTL','fcTL','fdAT'].includes(type)) fail();
    else { src=end; continue; }
    raw.copyWithin(dst,src,end);
    dst+=end-src;
    src=end;
    if (type==='IEND') return raw.slice(0,dst);
  }
  fail();
}

async function hash(raw) {
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',raw));
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}

export async function upload(file) {
  if (!file || file.type!=='image/png' || !file.size || file.size>maxPng) fail();
  const raw=cleanPng(new Uint8Array(await file.arrayBuffer()));
  let binary='';
  for (let i=0;i<raw.length;i+=8192) binary+=String.fromCharCode(...raw.subarray(i,i+8192));
  return {digest:await hash(raw),png:btoa(binary),bytes:raw.length};
}

export async function readCapture(db,id,version,digest) {
  const row=await db.prepare(`SELECT c.png,c.digest FROM captures c JOIN leads l
    ON l.id=c.lead_id AND l.version=c.version AND l.state='draft'
    WHERE c.lead_id=? AND c.version=? AND c.created>unixepoch()-172800`).bind(id,version).first();
  if (!row || (digest && row.digest!==digest)) return null;
  const raw=Uint8Array.from(atob(row.png),c=>c.charCodeAt(0));
  return (await hash(raw))===row.digest ? raw : null;
}

// Serialize Telegram JSON fields explicitly when uploading the photo itself.
export function photoForm(post,channel,raw) {
  const form=new FormData();
  form.set('chat_id',channel);
  form.set('photo',new Blob([raw],{type:'image/png'}),'announcement.png');
  form.set('caption',post.caption);
  form.set('caption_entities',JSON.stringify(post.caption_entities));
  form.set('reply_markup',JSON.stringify(post.reply_markup));
  return form;
}
