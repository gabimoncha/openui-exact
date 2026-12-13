import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { paintedWidth } from '../apps/demo/e2e/paint.ts';

const home = '/openui-exact/';
const movie = home + 'movie-night/';

test('playground to a ticket and matching Watch preview in one tab', async ({ app, screen, browser }) => {
  const id = (name: string) => screen.getByTestId(name);
  await browser.setViewport({ width: 1280, height: 800 });
  await app.open(home);
  const link = screen.getByRole('link', /Try Movie Night/);
  await expect(link).toBeInViewport({ ratio: 1 });
  await app.screenshot('playground');
  await link.tap();
  await expect(browser).toHaveURL(movie);
  await expect(id('ask-space')).toBeVisible();
  await app.screenshot('cinema');
  await id('ask-space').tap();
  await expect(id('show-1:film')).toContainText('Echo Nine');
  await expect(id('hint')).toContainText('Choose two seats');
  await id('show-1:plan/shape-1').tap();
  await expect(id('hint')).toContainText('B4 selected');
  await screen.getByRole('button', 'B5').focus();
  await browser.keyboard.press('Enter');
  await expect(id('reserve')).toContainText('B4 B5');
  for (const layer of [1, 2]) {
    await expect.poll(() => paintedWidth(browser, id(`show-1:plan/shape-${layer}`), 0xffcc66)).toBeGreaterThan(0.6);
  }
  await app.screenshot('selected');
  await id('reserve').tap();
  await expect(id('stub')).toContainText('$48');
  await expect(id('watch')).not.toBeVisible();
  await app.screenshot('review');
  await id('confirm').tap();
  await expect(id('watch')).toContainText('Echo Nine');
  const pass = (await id('stub').textContent())!;
  expect(pass).toMatch(/PASS\s+[A-F0-9]{6}/);
  await expect(id('watch')).toContainText(pass);
  await app.screenshot('confirmed');
  await browser.reload();
  await expect(id('film')).toContainText('Echo Nine');
  await expect(id('watch')).toContainText('B4 B5');
  await expect(id('stub')).toContainText(pass);
  await id('again').tap();
  await expect(id('ask-space')).toBeVisible();
  await browser.reload();
  await expect(id('ask-space')).toBeVisible();
  const published = 'https://gabimoncha.github.io/openui-exact/';
  await expect(id('playground')).toHaveAttribute('href', published);
  if ((await browser.url()).startsWith(published)) {
    // Exact opens absolute links in a new tab, even on the same origin.
    const playground = await browser.waitForPopup(() => id('playground').tap());
    await expect(browser).toHaveURL(home);
    await expect(link).toBeVisible();
    await playground.close();
    await expect(browser).toHaveURL(movie);
  }
});

test('phone layout keeps seat edits and resets them when switching films', async ({ app, screen, browser }) => {
  const id = (name: string) => screen.getByTestId(name);
  const seat = (name: string) => screen.getByRole('button', name);
  await browser.setViewport({ width: 390, height: 844 });
  await app.open(home);
  const link = screen.getByRole('link', /Try Movie Night/);
  await expect(link).toBeInViewport({ ratio: 1 });
  await app.screenshot('phone-home');
  await link.tap();
  await expect(id('ask-comedy')).toBeVisible();
  await app.screenshot('phone-cinema');
  await id('ask-comedy').tap();
  await expect(id('hint')).toContainText('Choose two seats');
  await seat('D7').tap();
  await seat('A2').tap();
  await expect(id('hint')).toContainText('Different rows');
  await expect(id('reserve')).not.toBeVisible();
  await seat('A2').tap();
  await seat('D6').tap();
  await expect(id('reserve')).toBeInViewport({ ratio: 1 });
  await app.screenshot('phone-seats');
  await id('reserve').tap();
  await expect(id('film')).toContainText('Plus Two');
  await expect(id('seats')).toContainText('D6 D7');
  await expect(id('stub')).toContainText('$36');
  await app.screenshot('phone-review');
  await id('edit').tap();
  await expect(id('reserve')).toContainText('D6 D7');
  await id('change').tap();
  await id('ask-mystery').tap();
  await expect(id('hint')).toContainText('Choose two seats');
  await seat('A2').tap();
  await seat('A3').tap();
  await id('reserve').tap();
  await expect(id('stub')).toContainText('$40');
  await id('confirm').tap();
  await expect(id('watch')).toContainText('Low Water');
  await expect(id('watch')).toContainText('A2 A3');
  await expect(id('watch')).toContainText('Screen 3');
  await expect(id('again')).toBeInViewport({ ratio: 1 });
  await app.screenshot('phone-watch');
  await browser.reload();
  await expect(id('watch')).toContainText('Low Water');
  await expect(id('seats')).toContainText('A2 A3');
  await browser.setViewport({ width: 320, height: 650 });
  await expect(id('ticket')).toBeInViewport({ ratio: 1 });
  await id('again').tap();
  await expect(id('ask-mystery')).toBeInViewport({ ratio: 1 });
});
