import test from 'node:test';
import assert from 'node:assert/strict';

test('first transfer, missing length and cached models', async t => {
  globalThis.location = {hostname:'localhost'};
  const {prepareModel} = await import('./src/audio.js');
  const cache = new Map();
  globalThis.caches = {open:async()=>({
    match:key=>cache.get(key),
    put:async(key, response)=>cache.set(key, await response.text()),
  })};
  const fetch = t.mock.method(globalThis,'fetch', async key =>
    new Response('bytes',{headers:key==='known'?{'content-length':'5'}:{}}));
  const updates = [];
  for(const key of ['known','unknown','known']) await prepareModel(key,p=>updates.push(p));
  assert.equal(fetch.mock.callCount(),2);
  assert.equal(updates[0].fraction,1);
  assert.equal(updates[1].fraction,undefined);
  assert.equal(cache.get('known'),'bytes');
});

test('invalid local health response does not block browser engine',async t=>{globalThis.location={hostname:'localhost'};const {localEngineAvailable}=await import('./src/audio.js');t.mock.method(globalThis,'fetch',async()=>new Response('not json'));assert.equal(await localEngineAvailable(),false);});

test('invalid trim ranges fail before network access',async()=>{globalThis.location={hostname:'localhost'};const {selectionUrl}=await import('./src/audio.js');await assert.rejects(selectionUrl('blob:x',NaN,4),/valid trim range/);await assert.rejects(selectionUrl('/track',5,4),/valid trim range/);});
