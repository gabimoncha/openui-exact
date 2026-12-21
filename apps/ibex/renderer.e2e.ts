import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

// Only browser.evaluate sees a DOM. The app code targets a worker.
declare const document: { querySelector(selector: 'input'): { value: string } | null };

test('a late reply cannot move the caret backwards between keystrokes', async ({ app, screen, browser }) => {
  await app.open('/');
  await screen.getByTestId('demo-rename').tap();
  const field = screen.getByTestId('rename:nameField');
  await expect(field).toBeEnabled();
  await field.focus();
  for (const key of 'motion') await browser.keyboard.press(key);
  await browser.keyboard.press('Tab');
  const value = () => browser.evaluate(() => document.querySelector('input')?.value ?? null);
  await expect.poll(value).toBe('motion');
  await screen.getByTestId('rename:useDefault').tap();
  await expect.poll(value).toBe('Atlas');
});

test('the marker and the chart update the reply at phone width', async ({ app, screen, browser }) => {
  await browser.setViewport({ width: 390, height: 844 });
  const id = (key: string) => screen.getByTestId(key);
  await app.open('/');
  await id('demo-airport').tap();
  await expect(id('airport:route/Train')).toBeEnabled();
  await id('airport:route/Train').tap();
  await expect(id('airport:arrival')).toContainText('5:50 pm');
  await id('airport:trip/viewport').getByRole('button', 'Jamaica').tap();
  await expect(id('airport:note')).toContainText('Change for the AirTrain');
  await id('airport:trip/fit').tap();
  await expect(id('airport:trip/marker-1')).toHaveAttribute('aria-pressed', 'true');
  await id('back').tap();
  await id('demo-charts').tap();
  await expect(id('charts:visitsChart/next')).toBeVisible();
  await expect(id('streaming')).not.toBeVisible();
  await id('charts:visitsChart/next').tap();
  await expect(id('charts:visitsChart/readout')).toContainText('Jan: Visits 8200');
  await app.screenshot('charts');
});
