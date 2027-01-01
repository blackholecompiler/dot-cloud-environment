import test from 'node:test';
import assert from 'node:assert/strict';
import { registry } from '../curio/sources.js';
import { fixture } from './desk-fixture.js';

const settings={NEWS_FEEDS:'openai, deepmind,huggingface'};
const news=registry(settings).slice(4);
const now=Date.parse('2026-04-04T06:00:00Z')/1000;
const rss=items=>'<?xml version="1.0"?><rss version="2.0"><channel>'+items+'</channel></rss>';
const item=(url,title='A useful release',at=now-1)=>
  '<item><title>'+title+'</title><link>'+url+'</link><pubDate>'+
  new Date(at*1000).toUTCString()+'</pubDate></item>';

test('private feed IDs only, no trial expansion or URL overrides',()=>{
  assert.equal(registry().length,4);
  assert.equal(registry({...settings,CURIO_TRIAL_UTC:'fixture'}).length,4);
  assert.equal(registry({NEWS_FEEDS:'openai,https://untrusted.example/,openai'}).length,5);
  assert.deepEqual(news.map(f=>f.url),['https://openai.com/news/rss.xml',
    'https://deepmind.google/blog/rss.xml','https://huggingface.co/blog/feed.xml']);
});

test('sampled RSS metadata supports CDATA, plain XML and publisher-specific paths',()=>{
  const example='https://openai.com/index/sample';
  const markup='<![CDATA[<item><title>untrusted</title></item>]]>';
  const content=item(example+'?utm_source=abc#top','<![CDATA[Tools & tests]]>')
    .replace('<link>','<description>'+markup+'</description><link>');
  assert.deepEqual(news[0].parse(rss(content),now),[['Tools & tests',example,now-1]]);
  const url='https://huggingface.co/blog/example';
  assert.deepEqual(news[2].parse(rss(item(url,'Here&apos;s A &amp; B &#x1F680;')),now),
    [["Here's A & B 🚀",url,now-1]]);
  const dm='https://deepmind.google/blog/demo/';
  assert.deepEqual(news[1].parse(rss(item(dm).replace('GMT','+0000')
    .replace('</item>','<media:thumbnail url="https://unused.example/"/></item>')),now),
    [['A useful release',dm,now-1]]);
});

test('skip old and off-site items, collapse tracking links and cap the sample',()=>{
  const base='https://openai.com/index/';
  const rows=Array.from({length:7},(_,i)=>item(base+i,'sample',now-i));
  const body=item('https://openai.com.evil.example/index/bad')+
    item(base+'old','old',now-172801)+item(base+'1?utm_campaign=x')+rows.reverse().join('');
  assert.deepEqual(news[0].parse(rss(body),now).map(r=>r[1]),[0,1,2,3].map(i=>base+i));
  assert.deepEqual(news[0].parse(rss(item(base+'old','old',now-172801)),now),[]);
});

test('bad RSS and malformed dates cannot fabricate a successful check',()=>{
  const url='https://openai.com/index/item';
  for(const sample of ['<html>login</html>',rss(''),rss(item(url)).slice(0,-10),
    rss(item(url,'bad',now+1)),rss(item(url).replace('GMT','')),
    rss(item('https://openai.com/index/../outside')),rss(item('https://bad.example/')),
    '<!DOCTYPE rss SYSTEM "https://bad.example/">'+rss(item(url)),
    rss(item(url).replace('</link>','')),rss(item(url,'&unknown;'))])
    assert.throws(()=>news[0].parse(sample,now));
});

test('scheduled collection imports only allowed metadata and preserves the last good validator',async t=>{
  const calls=[];
  let phase=0;
  const app=await fixture('on',req=>{
    const url=new URL(req.url);
    if(url.hostname==='api.github.com') return Response.json([]);
    if(url.hostname==='export.arxiv.org') return new Response('<feed><opensearch:totalResults>0</opensearch:totalResults></feed>');
    calls.push([req.url,req.headers.get('if-none-match')]);
    if(url.hostname==='huggingface.co') return new Response('wait',{status:429});
    if(url.hostname==='deepmind.google') return new Response('broken');
    if(phase===1) return new Response('invalid',{headers:{etag:'"bad"'}});
    if(phase===2) return new Response(null,{status:304});
    const xml=rss(item('https://openai.com/index/test?ref=tracker','News',Math.floor(Date.now()/1000)-60));
    return new Response(xml,{headers:{etag:'"good"'}});
  },settings);
  t.after(()=>app.close());
  const {db,tick}=app;
  const poll=()=>tick(Date.now(),'0,30 * * * *');
  await poll();
  await poll();
  assert.deepEqual(calls.map(c=>c[0]),news.map(f=>f.url));
  assert.deepEqual((await db.prepare("SELECT source,url,title,state FROM leads").all()).results,
    [{source:'OpenAI News',url:'https://openai.com/index/test',title:'News',state:'new'}]);
  const check=async n=>{
    phase=n;
    await db.prepare("UPDATE sources SET attempted=0 WHERE name='OpenAI News'").run();
    await poll();
    return db.prepare("SELECT state,added FROM sources WHERE name='OpenAI News'").first();
  };
  assert.match((await check(1)).state,/invalid feed/);
  assert.deepEqual(await check(2),{state:'ok',added:0});
  assert.deepEqual(calls.slice(3).map(c=>c[1]),['"good"','"good"']);
  assert.equal((await db.prepare('SELECT count(*) n FROM leads').first()).n,1);
});
