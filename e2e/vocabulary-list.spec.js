import { test, expect } from '@playwright/test';

const KEY='reading-rating-state-v1';
const w=(word,generalMeaning,exampleSentence)=>({word,generalMeaning,exampleSentence,contextMeaning:'',partOfSpeech:'',pending:false,meaningFormat:'short-ja-v2'});

test('未知語リスト: Long/Quick の未知語を重複なく表示し、横スクロールしない',async({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/**',route=>route.fulfill({status:503,body:'{}'}));
  await page.addInitScript(({key,state})=>{if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(state));},{key:KEY,state:{
    internalRating:40,quickRating:40,passageHistory:[],
    longHistory:[{id:'l1',ratingRuleVersion:'long-cap-2.0-v1',date:'2026-03-01T10:00:00.000Z',unknownWords:[w('Allocate','配分する','They allocate funds.'),w('rare','まれな','A rare bird.')]}],
    quickHistory:[{id:'q1',date:'2026-03-05T10:00:00.000Z',unknownWords:[w('allocate','配分する','Allocate time.'),w('swift','素早い','A swift reply.')]}]}});
  await page.goto('/');
  await page.locator('.profile-button').click();
  await page.locator('[data-vocab-list]').click();
  await expect(page.getByRole('heading',{name:'未知語リスト'})).toBeVisible();
  const items=page.locator('.vocab-compact li');
  await expect(items).toHaveCount(3);
  await expect(items.first()).toContainText('allocate');
  await expect(items.first()).toContainText('配分する');
  await expect(page.locator('.vocab-compact')).toContainText('swift');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
  // 履歴を消しても単語は残る
  await page.evaluate(key=>{const s=JSON.parse(localStorage.getItem(key));s.longHistory=[];s.quickHistory=[];localStorage.setItem(key,JSON.stringify(s));},KEY);
  await page.reload();
  await page.locator('.profile-button').click();await page.locator('[data-vocab-list]').click();
  await expect(page.locator('.vocab-compact li')).toHaveCount(3);
  await page.locator('[data-profile]').click();
  await expect(page.locator('[data-vocab-list]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('未知語リスト: 空のとき案内を表示',async({page})=>{
  await page.route('**/api/**',route=>route.fulfill({status:503,body:'{}'}));
  await page.addInitScript(({key})=>{if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({internalRating:40,quickRating:40}));},{key:KEY});
  await page.goto('/');await page.locator('.profile-button').click();await page.locator('[data-vocab-list]').click();
  await expect(page.locator('.empty-row')).toHaveText('まだ記録した単語はありません。');
});
