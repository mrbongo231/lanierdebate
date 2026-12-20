import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

const WOODLANDS = '/results/2025-woodlands-middle-school-classic/';
const KLEIN = '/results/2015-klein-oak-tournament/';
const ARCHIVE = '/results/';
const archiveSize = readFileSync('migration/approved/results.ndjson', 'utf8').trim().split('\n').length;

function visibleResults(page: Page) {
  return page.locator('[data-result-item]:visible');
}

test('homepage features the sourced Woodlands report and real recent tournaments', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Speech\s*&\s*Debate/);
  const featured = page.getByRole('link', { name: /2nd Overall Woodlands Middle School Classic/ });
  await expect(featured).toHaveAttribute('href', WOODLANDS);
  await expect(page.getByRole('link', { name: /Browse results/ })).toHaveAttribute('href', ARCHIVE);
  await expect(page.getByRole('link', { name: 'How to join' })).toHaveAttribute('href', '/join/');
  const logo = page.locator('header img.brand-mark');
  await expect(logo).toHaveAttribute('src', '/lanier-logo.png');
  await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(442);
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/lanier-logo.png');
  await expect(visibleResults(page)).toHaveCount(3);
  await expect(visibleResults(page).first()).toContainText('Klein Oak Tournament');
  await expect(page.locator('body')).not.toContainText(/synthetic|fixture|sample middle|preview data/i);
});

test('results can be searched, cleared and browsed by year', async ({ page }) => {
  await page.goto(ARCHIVE);
  const search = page.getByRole('searchbox', { name: 'Search tournaments' });
  await expect(visibleResults(page)).toHaveCount(archiveSize);
  await search.fill('2015 klein oak');
  await expect(visibleResults(page)).toHaveCount(1);
  await expect(visibleResults(page).first()).toHaveAttribute('href', KLEIN);
  await expect(page.getByRole('status')).toContainText(`1 of ${archiveSize}`);
  await search.fill('not-a-real-tournament');
  await expect(visibleResults(page)).toHaveCount(0);
  await expect(page.getByText('No results match your search.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(visibleResults(page)).toHaveCount(archiveSize);
  await page.getByRole('navigation', { name: 'Results by year' }).getByRole('link', { name: /^2015/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('2015 results');
  await expect(visibleResults(page)).toHaveCount(4);
});

test('real details keep event dates, award scopes, and group labels', async ({ page }) => {
  await page.goto(KLEIN);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Klein Oak Tournament');
  await expect(page.locator('.detail-date')).toHaveText('October 24, 2015');
  await expect(page.locator('.award-list')).toContainText('1st Sweepstakes');
  await expect(page.getByRole('heading', { name: 'Public Forum Debate' })).toBeVisible();
  await page.goto(WOODLANDS);
  await expect(page.locator('.detail-date')).toHaveText('November 15, 2025');
  await expect(page.locator('.award-list')).toContainText('2nd Overall');
  await expect(page.locator('.event-block')).toHaveCount(20);
  await expect(page.getByRole('heading', { name: 'Readers Theatre' })).toBeVisible();
  await expect(page.getByText('2 entries').first()).toBeVisible();
});

test('restored Bellaire placements display the entrants and keep debate pairs together', async ({ page }) => {
  await page.goto('/results/2022-67th-bellaire-forensic-tournament/');
  const congress = page.locator('.event-block').filter({ has: page.getByText('Jigyasa Prabhakar', { exact: true }) }).first();
  await expect(congress.getByRole('heading')).toHaveText('Congressional Debate');
  await expect(congress.locator('li').filter({ hasText: 'Jigyasa Prabhakar' })).toContainText('3rd');
  const pair = page.locator('li').filter({ hasText: 'Nathan Hadi & Charles Tang' });
  await expect(pair).toContainText('Quarterfinalists');
});

test('join and missing pages have working destinations', async ({ page }) => {
  await page.goto('/join/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join the team');
  await expect(page.getByRole('link', { name: /Joining information from Lanier/ })).toHaveAttribute('href', /lanier\.houstonisd\.org/);
  for (const id of ['grade-6', 'grade-7', 'grade-8']) await expect(page.locator(`#${id}`)).toBeAttached();
  const response = await page.goto('/results/unknown-result/');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('link', { name: 'Find a result' })).toHaveAttribute('href', ARCHIVE);
});

test('archive works without JavaScript', async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto(ARCHIVE);
  await expect(visibleResults(page)).toHaveCount(archiveSize);
  await page.getByRole('navigation', { name: 'Results by year' }).getByRole('link', { name: /^2015/ }).click();
  await expect(visibleResults(page)).toHaveCount(4);
  await page.close();
});

test('admin page asks for the coach password and is hidden from search', async ({ page }) => {
  await page.goto('/admin/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Coach sign-in|Post a result/);
  await expect(page.getByLabel('Admin password')).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(page.getByRole('link', { name: 'Coach sign-in' })).toHaveAttribute('href', '/admin/');
});

test('key pages fit a 320px screen and pass automated accessibility checks', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  for (const route of ['/', ARCHIVE, WOODLANDS, '/join/']) {
    await page.goto(route);
    expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(320);
    const report = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(report.violations).toEqual([]);
  }
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
});
