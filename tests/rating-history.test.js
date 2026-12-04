import test from 'node:test';
import assert from 'node:assert/strict';
import { recalculateLongHistory, LONG_RATING_VERSION } from '../lib/rating-history.js';
import { expectedAccuracy, updateRating, displayRating } from '../lib/rating.js';
import { mergeSessionHistory, persistLongRatingMigration } from '../lib/history-db.js';

const record=(id,date,before,level,score,max=30)=>({id,date,internalRatingBefore:before,internalRatingAfter:before+2.5,displayRatingBefore:displayRating(before),displayRatingAfter:displayRating(before+2.5),passageDifficulty:level,totalScore:score,scoreMax:max,summary:'元の要約',passage:{title:'元の本文'},unknownWords:[{word:'test',generalMeaning:'試験'}],expectedAccuracy:.5,ratingMultiplier:5});

test('Long cap leaves the raw formula and all sub-cap changes unchanged',()=>{
  assert.equal(updateRating(30,1,0).delta,1.5);assert.equal(updateRating(30,0,1).delta,-1.5);
  assert.equal(updateRating(30,.9,expectedAccuracy(30,2)).delta,7.5*(.9-expectedAccuracy(30,2)));
});

test('chronological replay recomputes expectations and carries unrounded Ratings forward',()=>{
  const oldest=record('a','2026-01-01',40,17,30),newest=record('b','2026-01-02',42.5,0,0);
  const quick=[{id:'quick',ratingDelta:2}];
  const state={internalRating:45,quickRating:70,longHistory:[newest,oldest],quickHistory:quick,pendingLong:{phase:'grading-pending'}};
  const next=recalculateLongHistory(state);
  assert.equal(next.longHistory[1].internalRatingAfter,41.5);
  assert.equal(next.longHistory[0].internalRatingBefore,41.5);
  assert.equal(next.longHistory[0].expectedAccuracy,expectedAccuracy(41.5,0));
  assert.equal(next.internalRating,40);assert.equal(next.quickRating,70);assert.strictEqual(next.quickHistory,quick);assert.strictEqual(next.pendingLong,state.pendingLong);
  for(const r of next.longHistory){assert.equal(r.ratingRuleVersion,LONG_RATING_VERSION);assert.ok(Math.abs(r.internalRatingAfter-r.internalRatingBefore)<=1.5);assert.equal(r.ratingMultiplier,1);assert.strictEqual(r.passage,state.longHistory.find(x=>x.id===r.id).passage);assert.equal(r.summary,'元の要約');assert.ok(r.ratingMigrationOriginal);}
  assert.equal(oldest.internalRatingAfter,42.5);assert.equal(state.internalRating,45);
  assert.equal(next.longRatingMigration.originalInternalRating,45);
});

test('replay is idempotent across reloads and does not rebase again after history deletion',()=>{
  const next=recalculateLongHistory({internalRating:50,longHistory:[record('a','2026-01-01',40,17,30)]});
  assert.strictEqual(recalculateLongHistory(next),next);
  const loaded=JSON.parse(JSON.stringify(next));assert.strictEqual(recalculateLongHistory(loaded),loaded);
  const deleted={...loaded,longHistory:[]};assert.strictEqual(recalculateLongHistory(deleted),deleted);
});

test('old 25-point scores and saved accuracy ratios are not silently rescored',()=>{
  const r=record('old','2026-01-01',30,4,20,25);delete r.scoreMax;
  const next=recalculateLongHistory({internalRating:35,longHistory:[r]});
  assert.equal(next.longHistory[0].totalScore,20);assert.equal(next.longHistory[0].scoreMax,undefined);
  assert.equal(next.internalRating,updateRating(30,.8,expectedAccuracy(30,4)).newRating);
  const saved={...r,actualAccuracy:.9};
  assert.equal(recalculateLongHistory({longHistory:[saved]}).internalRating,updateRating(30,.9,expectedAccuracy(30,4)).newRating);
});

test('zero floor and hidden Ratings above100 retain their existing semantics',()=>{
  const loss=recalculateLongHistory({longHistory:[record('low','2026-01-01',.2,0,0)]});
  assert.equal(loss.internalRating,0);assert.equal(loss.longHistory[0].ratingDelta,-.2);
  const gain=recalculateLongHistory({longHistory:[record('high','2026-01-01',100,17,30)]});
  assert.ok(gain.internalRating>100);assert.equal(gain.longHistory[0].displayRatingAfter,100);
});

test('missing start precision, invalid dates, Level or scores abort without mutating inputs',()=>{
  const good=record('a','2026-01-01',30,2,27);
  for(const change of [{internalRatingBefore:undefined},{date:'invalid'},{passageDifficulty:undefined},{totalScore:100}]){
    const state={internalRating:30,longHistory:[{...good,...change}]};const copy=JSON.stringify(state);
    assert.throws(()=>recalculateLongHistory(state));assert.equal(JSON.stringify(state),copy);
  }
});

test('current-version local records cannot be overwritten by stale IndexedDB Rating fields',()=>{
  const old=record('a','2026-01-01',30,2,27),current=recalculateLongHistory({longHistory:[old]}).longHistory[0];
  assert.strictEqual(mergeSessionHistory('long',[current],[old])[0],current);
  assert.strictEqual(mergeSessionHistory('long',[old],[current])[0],current);
});

test('newly discovered old records trigger full replay while keeping the original backup',()=>{
  const original=record('late','2026-01-02',40,17,30);
  const first=recalculateLongHistory({internalRating:42.5,longHistory:[original]});
  const replayed=recalculateLongHistory({...first,longHistory:[first.longHistory[0],record('early','2026-01-01',35,17,30)]});
  assert.equal(replayed.longHistory[0].internalRatingBefore,36.5);
  assert.equal(replayed.longHistory[0].ratingMigrationOriginal.internalRatingBefore,40);
  assert.equal(replayed.longRatingMigration.originalInternalRating,42.5);
});

test('a localStorage quota failure leaves old state intact and never commits migration',async()=>{
  const oldStorage=globalThis.localStorage;let attempts=0;
  const previous={internalRating:42.5,longHistory:[record('a','2026-01-01',40,17,30)]};
  const next=recalculateLongHistory(previous);
  globalThis.localStorage={setItem(){attempts++;throw new Error('quota');}};
  try{await assert.rejects(persistLongRatingMigration(previous,next),/保存容量/);assert.equal(attempts,1);assert.equal(previous.internalRating,42.5);}finally{if(oldStorage===undefined)delete globalThis.localStorage;else globalThis.localStorage=oldStorage;}
});

test('Long Rating resets: none keeps replay identical, later records start from the reset value',()=>{
  const a=record('a','2026-01-01T00:00:00Z',40,9,30),b=record('b','2026-01-03T00:00:00Z',42.5,9,30);
  const base=recalculateLongHistory({internalRating:45,longHistory:[b,a]});
  assert.deepEqual(recalculateLongHistory({internalRating:45,longHistory:[b,a],longRatingResets:[]}).longHistory,base.longHistory);
  const next=recalculateLongHistory({internalRating:70,longHistory:[b,a],longRatingResets:[{date:'2026-01-02T00:00:00Z',rating:70}]});
  assert.equal(next.longHistory[1].internalRatingBefore,40);
  assert.equal(next.longHistory[0].internalRatingBefore,70);
  assert.equal(next.longHistory[0].internalRatingAfter,updateRating(70,1,expectedAccuracy(70,9)).newRating);
  assert.equal(next.internalRating,next.longHistory[0].internalRatingAfter);
  assert.equal(next.longRatingResets.length,1);
});

test('Long Rating reset after every record decides the final Rating',()=>{
  const a=record('a','2026-01-01T00:00:00Z',40,9,30);
  const next=recalculateLongHistory({internalRating:41.5,longHistory:[a],longRatingResets:[{date:'2026-02-01T00:00:00Z',rating:55}]});
  assert.equal(next.internalRating,55);assert.equal(next.longHistory[0].internalRatingBefore,40);
});
