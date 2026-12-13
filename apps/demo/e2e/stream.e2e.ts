// The demo plays fixtures/streams/order.jsonl from the replay server (about
// 4 s, a chunk each 40 ms), renders it as it arrives, and its buttons act
// once the stream ends. Locators use test ids and roles only, so the journey
// can run on a device later.
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { StreamList } from '../../../packages/openui-exact/src/wire/index.ts';

test('every scenario offered by the demo has a recording on its replay server', async ({ app, screen, browser }) => {
  const [request] = await Promise.all([browser.waitForRequest('**/live'), app.open('/')]);
  const response = await fetch(new URL('/streams', request.url));
  const recordings = StreamList.parse(await response.json());
  const picker = screen.getByRole('radiogroup', 'Scenario');
  await expect(picker).toBeVisible();
  const choices = await picker.getByRole('radio').all();
  expect(choices.length).toBeGreaterThan(0);
  for (const choice of choices) {
    const id = await choice.getAttribute('data-testid');
    const name =
      id === 'demo-library-fixtures'
        ? 'order'
        : id === 'demo-library-default'
          ? 'gallery'
          : id?.replace(/^demo-scenario-/, '');
    expect(recordings).toContain(name);
  }
});

test('a streamed reply renders as it arrives, then its buttons act', async ({ app, screen }) => {
  await app.open('/');
  await screen.getByTestId('demo-stream').tap();

  // The header lands about 1.3 s before the Save button: the page shows part of the reply.
  await expect(screen.getByTestId('demo-1:header')).toHaveText('Order 1042');
  await expect(screen.getByTestId('demo-1:save')).toHaveCount(0);
  await expect(screen.getByTestId('demo-status')).not.toContainText('done');
  await expect(screen.getByTestId('demo-1:order.0')).toHaveText('a');

  await expect(screen.getByTestId('demo-status')).toContainText('done', { timeout: 15_000 });
  await screen.getByTestId('demo-1:pick').tap();
  await expect(screen.getByTestId('demo-1:order.0')).toHaveText('b');
  await screen.getByTestId('demo-1:save').tap();
  await expect(screen.getByTestId('demo-event-1')).toHaveText('Sent: Save order');
});
