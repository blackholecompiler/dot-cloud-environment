// The owner preview and publisher share the same validated media and credit.
// The editor checks the file and terms. The Worker never opens the URL.
const types = {
  image: { method:'sendPhoto', field:'photo', max:5000000, mime:['image/jpeg','image/png'] },
  video: { method:'sendVideo', field:'video', max:20000000, mime:['video/mp4'] },
  audio: { method:'sendAudio', field:'audio', max:20000000, mime:['audio/mpeg','audio/mp4'] }
};

function publicFile(value) {
  if (typeof value !== 'string' || /[?#]/.test(value)) return false;
  const url = new URL(value);
  // Accept canonical HTTPS names only. Reject address literals, local names,
  // userinfo, explicit ports and signed query strings.
  return url.protocol === 'https:' && url.href === value &&
    !url.username && !url.password && !url.port &&
    /^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,63}$/.test(url.hostname) &&
    !/\.(?:local|localhost|internal|lan|home|invalid|onion|test)$/.test(url.hostname);
}

export function previewInfo(rank, media, input) {
  const format = Object.hasOwn(types,rank.asset) && types[rank.asset];
  const upload = rank.capture && rank.asset==='image' && !media &&
    rank.need==='text' && input?.mime==='image/png' && /^[a-f0-9]{64}$/.test(rank.capture);
  if (!format || !rank.rights || !(upload || publicFile(media)) || !input ||
      !format.mime.includes(input.mime) || !Number.isSafeInteger(input.bytes) ||
      input.bytes < 1 || input.bytes > format.max ||
      typeof input.credit !== 'string' || !input.credit.trim() || input.credit.length > 120 ||
      /[\x00-\x1f\u202a-\u202e\u2066-\u2069]|https?:\/\//i.test(input.credit))
    throw Error('media preview');
  return { mime:input.mime, bytes:input.bytes, credit:input.credit.trim() };
}

export function mediaCommand(row,rank) {
  if (!rank?.preview || !rank.verified || rank.capture) return '';
  try { previewInfo(rank,row.media,rank.preview); } catch { return ''; }
  return '/media_' + row.id + '_' + row.version;
}

// Telegram offsets use UTF-16 code units, as does JS String.length. Only
// Curio's own commands and headline are formatted. Source text stays literal.
export function storyText(body,prefix='',suffix='') {
  const opening = body.indexOf('**');
  const end = body.indexOf('**',opening+2);
  const title = body.slice(opening+2,end);
  const text = prefix + body.slice(0,opening) + title + body.slice(end+2) + suffix;
  const entities = [{type:'bold',offset:prefix.length+opening,length:title.length}];
  for (const match of prefix.matchAll(/\/(?:media_\d+_\d+|draft_\d+)\b/g))
    entities.push({type:'bot_command',offset:match.index,length:match[0].length});
  entities.sort((a,b)=>a.offset-b.offset);
  return {text,entities};
}

// Older drafts sometimes include a full attribution as the last line.
// Keep it verbatim, including change notices. Never drop the structured
// credit on partial name matches, different licenses or incidental mentions.
function creditSuffix(body, credit, label) {
  const last = body.trimEnd().split('\n').pop().trim();
  const match = /^(?:видео|фото|изображение|материал|аудио|credit|video|image|photo|audio)\s*[:·—]\s*(.+)$/iu.exec(last);
  const normalize = s => s.normalize('NFC').replace(/[(),.\s]+/gu,' ').trim();
  if (match) {
    const actual = normalize(match[1]);
    const required = normalize(credit);
    if (required && (actual === required || actual === required+' без изменений' ||
        actual === required+' unchanged')) return '';
  }
  return '\n\n'+label+' · '+credit;
}

export function mediaReply(row,rank,keyboard) {
  const format = types[rank.asset];
  const prefix = 'Private preview · /draft_' + row.id + ' · v' + row.version + '\n\n';
  const suffix = '\n\nCredit · ' + rank.preview.credit;
  let content = storyText(row.body,prefix,creditSuffix(row.body,rank.preview.credit,'Credit'));
  if (content.text.length > 1024) {
    // Omit the entire explanation instead of truncating claims or caveats.
    const headline = row.body.slice(0,row.body.indexOf('**',row.body.indexOf('**')+2)+2);
    content = storyText(headline,prefix,suffix);
    if (content.text.length > 1024) content = storyText('**Open the full draft above**',prefix,suffix);
  }
  return {method:format.method,...(rank.capture ? {} : {[format.field]:row.media}),caption:content.text,
    caption_entities:content.entities,reply_markup:keyboard};
}


// Public copy has no private header, commands, ratings or feedback controls.
// Keep the full explanation and credit together or decline the preview.
export function channelPost(row,rank) {
  const buttons = [{text:'Источник',url:row.evidence}];
  const content = storyText(row.body,'',rank.preview ? creditSuffix(row.body,rank.preview.credit,'Материал') : '');
  const reply_markup = {inline_keyboard:[buttons]};
  if (!rank.preview) {
    if (row.media) buttons.push({text:'Демо',url:row.media});
    return {method:'sendMessage',...content,link_preview_options:{is_disabled:true},reply_markup};
  }
  previewInfo(rank,row.media,rank.preview);
  if (content.text.length > 1024) return null;
  buttons.push({text:'Лицензия',url:rank.rights});
  const format = types[rank.asset];
  return {method:format.method,[format.field]:row.media,caption:content.text,
    caption_entities:content.entities,reply_markup};
}
