import test from 'node:test';
import assert from 'node:assert/strict';
import { readRank, score, simulate, deadline } from '../curio/selection.js';

const start = Date.parse('2026-02-01T21:00:00Z')/1000; // 00:00 MSK
const at = (hours,minutes=0) => start + hours*3600 + minutes*60;
const stamp = t => new Date(t*1000).toISOString().replace('.000Z','Z');
const rank = { verified:true, wow:4, usefulness:5, relevance:5, novelty:5, presentation:5,
  need:'text', asset:'none', occurred:stamp(start) };
const row = (id,hour,changes={}) => ({id,event:'event-'+id,reviewed:at(hour),
  details:JSON.stringify({...rank,...changes})});

test('scoring distinguishes text, direct samples with terms, stills, links and missing media',()=>{
  const text = {body:'⚡ **Headline**'};
  const demo = {body:'🎬 **Headline**',media:'https://demo.example/watch'};
  const video = {...rank,need:'video'};
  assert.equal(score(readRank(rank,text)).points,94);
  for (const [asset,expected] of [['video',100],['image',74],['link',89],['none',74]]) {
    const rights = ['video','image'].includes(asset) ? 'https://demo.example/terms' : null;
    const preview = rights ? {mime:asset === 'video' ? 'video/mp4' : 'image/png',bytes:12345,credit:'Example'} : null;
    const item = readRank({...video,asset,rights,preview},asset==='none'?{...demo,media:null}:demo);
    assert.equal(score(item).points,expected);
  }
  const reference = readRank({...video,asset:'video',rights:'https://demo.example/terms'},demo);
  assert.equal(score(reference).points,89);
  assert.throws(()=>readRank(rank,{...demo,media:null}));
  assert.throws(()=>readRank({...video,asset:'video'},demo));
  assert.throws(()=>readRank({...video,asset:'video',rights:'javascript:fail'},demo));
  assert.throws(()=>readRank({...video,asset:'link'},text));
  assert.throws(()=>readRank(video,demo));
  assert.throws(()=>readRank(rank,{body:'👀 **Rumor**'}));
  for (const invalid of [{wow:6},{wow:-1},{wow:2.5},{novelty:'4'},{verified:false},
    {expires:rank.occurred},{occurred:'2026-02-30T12:00:00Z'}]) {
    assert.throws(()=>readRank({...rank,...invalid},text));
  }
});

test('overnight review competes at 09:00, with no minimum and no expired offers',()=>{
  const rows = [row(1,1),row(2,2,{wow:5}),row(3,3,{expires:stamp(at(9))}),row(4,4,{wow:1})];
  assert.deepEqual(simulate(rows,at(5)).selected.map(r=>[r.id,r.time]),[[2,'09:00'],[1,'09:45']]);
  assert.equal(simulate(rows,at(0)).selected.length,0);
  assert.equal(simulate(rows,at(24)).selected.length,0);
  assert.equal(simulate([row(1,8,{expires:stamp(at(10))})],at(10)).excluded,1);
});

test('six strongest eligible stories, current versions, exact events, feedback and coverage',()=>{
  const rows = Array.from({length:8},(_,i)=>row(i+1,1,{wow:i===0?5:3}));
  rows.push({...row(9,1),event:'event-1'}, {...row(10,1),blocked:1},
    {...row(11,1),details:null},row(12,1,{occurred:stamp(at(-24))}),row(13,1,{occurred:stamp(at(14))}));
  const result = simulate(rows,at(13));
  assert.deepEqual(result.selected.map(r=>r.id),[1,8,7,6,5,4]);
  assert.equal(result.reserve,3);
  assert.equal(result.excluded,3);
  assert.equal(result.unranked,1);
  assert.equal(result.selected.at(-1).time,'12:45');
});

test('late hours require 90, times round up, never spill into tomorrow',()=>{
  const rows = [row(1,22,{wow:3}),row(2,22),row(3,23),row(4,23),
    {...row(5,23,{wow:5}),reviewed:at(24)-1},row(6,10,{wow:3})];
  assert.deepEqual(simulate(rows,at(24)-1).selected.map(r=>r.time),['23:00','23:45','22:00','10:00']);
  assert.equal(simulate([row(1,21,{wow:3})],at(21)).selected.length,1);
  assert.equal(simulate([row(1,22,{wow:3})],at(22)).selected.length,0);
});

test('scoring rewards supporting images and keeps legacy reserve versions unchanged',()=>{
  const remote={body:'⚡ **Quota**',media:'https://demo.example/proof.png'};
  const photo=readRank({...rank,category:'reset',asset:'image',rights:'https://demo.example/terms',
    preview:{mime:'image/png',bytes:12000,credit:'Example'}},remote);
  assert.deepEqual(score(photo),{points:99,penalty:0,bonus:5});
  const old={...rank,need:'video',asset:'link'};
  assert.equal(score(old).points,71);
  assert.equal(score(readRank(old,remote)).points,89);
  assert.throws(()=>readRank({...rank,category:'demo'},{body:'⚡ **No demo**'}));
  assert.throws(()=>readRank({...rank,category:'unknown'},remote));
  assert.throws(()=>readRank({...rank,category:'reset',ownerPick:true},remote));
});

test('windows use event time, respect deadlines and trust only stored Telegram provenance',()=>{
  const window=(category,hour=0,extra={})=>readRank({...rank,category,occurred:stamp(at(hour)),
    need:category==='demo'?'video':'text',...extra},{body:'⚡ **Event**'});
  for(const [category,hours] of [['news',24],['tool',48],['demo',72],['research',72]])
    assert.equal(deadline(window(category)),at(hours));
  assert.equal(deadline(window('reset',1)),at(10));
  assert.equal(deadline(window('reset',8)),at(14));
  assert.equal(deadline(window('reset',10)),at(16));
  assert.equal(deadline(window('reset',1,{expires:stamp(at(7))})),at(7));
  const owner=window('demo',0,{ownerPick:true});
  assert.equal(deadline(owner,'Telegram'),at(168));
  assert.equal(deadline(owner,'Manual'),at(72));
  assert.equal(deadline({...owner,expires:stamp(at(12))},'Telegram'),at(12));
  assert.equal(simulate([row(1,10,window('reset',10))],at(16)).excluded,1);
});
