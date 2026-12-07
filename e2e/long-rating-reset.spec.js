import { test, expect } from '@playwright/test';

const KEY='reading-rating-state-v1';
const long=['a','b'].map((id,i)=>({id,date:`2026-01-0${i+1}T00:00:00Z`,title:`Case ${id}`,
  internalRatingBefore:40+i*2,internalRatingAfter:42+i*2,displayRatingBefore:40+i*2,displayRatingAfter:42+i*2,
  passageDifficulty:9,totalScore:30,scoreMax:30,summary:'要約',summaryScore:10,unknownWords:[],expectedAccuracy:.5,ratingMultiplier:1,ratingDelta:2,ratingRuleVersion:'long-cap-2.0-v1'}));

test('Long Rating reset keeps history and Quick Rating, and survives reload',async({page})=>{
  await page.route('**/api/**',route=>route.fulfill({status:503,body:'{}'}));
  await page.addInitScript(({key,long})=>{
    if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({internalRating:44,quickRating:62,longHistory:[...long].reverse(),quickHistory:[],passageHistory:[]}));
  },{key:KEY,long});
  await page.goto('/');await expect(page.locator('.compact-home')).toBeVisible();
  await page.locator('.profile-button').click();
  await expect(page.locator('[data-rating-mode="long"] strong')).toHaveText('44');
  await page.locator('.settings-panel > summary').click();
  await page.locator('[data-reset-long]').click();
  await expect(page.locator('.rating-setup h1')).toHaveText('Long Ratingを選び直す');
  await page.locator('[data-cancel-rating]').click();
  await expect(page.locator('[data-rating-mode="long"]')).toBeVisible();
  await page.locator('.settings-panel > summary').click();
  await page.locator('[data-reset-long]').click();
  await page.locator('[data-initial-rating]').fill('70');
  await page.locator('[data-confirm-rating]').click();
  await expect(page.locator('.compact-home')).toBeVisible();
  const check=async()=>{
    await page.locator('.profile-button').click();
    await expect(page.locator('[data-rating-mode="long"] strong')).toHaveText('70');
    await expect(page.locator('[data-rating-mode="quick"] strong')).toHaveText('62');
    const state=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),KEY);
    expect(state.internalRating).toBe(70);expect(state.quickRating).toBe(62);
    expect(state.longHistory).toHaveLength(2);expect(state.longRatingResets).toHaveLength(1);expect(state.longRatingResets[0].rating).toBe(70);
  };
  await check();
  await page.reload();await expect(page.locator('.compact-home')).toBeVisible();
  await check();
});
