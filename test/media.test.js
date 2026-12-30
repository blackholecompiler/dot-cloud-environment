import test from 'node:test';
import assert from 'node:assert/strict';
import { readRank } from '../curio/selection.js';
import { mediaCommand, mediaReply } from '../curio/media.js';

const row = {id:1,version:1,media:'https://demo.example/frame.png',body:'🎬 **Demo**\nSample'};
const preview = {mime:'image/png',bytes:5000000,credit:'Example Lab'};
const rank = {verified:true,wow:5,usefulness:4,novelty:4,presentation:5,relevance:5,
  asset:'image',need:'image',occurred:'2026-01-03T00:00:00Z',rights:'https://demo.example/rights',preview};

test('preview requires an eligible direct reference and bounded metadata',()=>{
  assert.equal(mediaCommand(row,readRank(rank,row)),'/media_1_1');
  for (const media of ['https://127.0.0.1/image','https://[::1]/image','https://dev.local/pic',
    'https://demo.example/file?sig=x','https://user@demo.example/file','http://demo.example/file']) {
    assert.throws(()=>readRank(rank,{...row,media}));
    assert.equal(mediaCommand({...row,media},rank),'');
  }
  for (const invalid of [{bytes:5000001},{bytes:0},{bytes:1.5},{mime:'video/mp4'},
    {credit:''},{credit:'x\nlink'},{credit:'a'.repeat(121)}]) {
    assert.throws(()=>readRank({...rank,preview:{...preview,...invalid}},row));
  }
  assert.throws(()=>readRank({...rank,asset:'link',rights:null},row));
  assert.equal(mediaCommand(row,null),'');
  const audio = {...rank,asset:'audio',preview:{...preview,mime:'audio/mp4',bytes:20000000}};
  assert.equal(mediaCommand(row,readRank(audio,row)),'/media_1_1');
  assert.throws(()=>readRank({...audio,preview:{...audio.preview,bytes:20000001}},row));
});

test('oversized headlines fall back to a complete private reference with credit',()=>{
  const result = mediaReply({...row,body:'🎬 **' + '🎥'.repeat(610) + '**\nExample'},rank,{});
  assert.ok(result.caption.length<=1024);
  assert.match(result.caption,/\/draft_1/);
  assert.match(result.caption,/Credit · Example Lab/);
  assert.doesNotMatch(result.caption,/🎥/);
});
