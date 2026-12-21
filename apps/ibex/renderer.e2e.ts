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

type StreamProbe = {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  finishReply(): boolean;
  requests: number;
  stops: number;
};

test('one live response renders before end, rejects early EOF and recovers on Replay', async ({
  app,
  screen,
  browser,
}) => {
  await app.open('/');
  // Control the response boundary, not the clock. The browser's real reader
  // must deliver a split UTF-8 character and a split CRLF before end.
  await browser.evaluate(() => {
    const probe = globalThis as unknown as StreamProbe;
    const original = globalThis.fetch;
    probe.requests = 0;
    probe.stops = 0;
    probe.fetch = async (input, init) => {
      if (!String(input).includes('/reply/order')) return original(input, init);
      const run = ++probe.requests;
      init?.signal?.addEventListener('abort', () => {
        probe.stops++;
      });
      const encoder = new TextEncoder();
      const chunk = { t: 'root = Stack([pick])\npick = Button("Café", @ToAssistant("Save"))\n' };
      const data = encoder.encode('data: ' + JSON.stringify(chunk) + '\r\n\r\n');
      return new Response(
        new ReadableStream({
          start(controller) {
            const split = data.indexOf(195) + 1;
            controller.enqueue(data.slice(0, split));
            controller.enqueue(data.slice(split, -1));
            controller.enqueue(data.slice(-1));
            probe.finishReply = () => {
              if (run !== 1) controller.enqueue(encoder.encode('event: end\ndata:\n\n'));
              controller.close();
              return true;
            };
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    };
    return true;
  });
  const button = screen.getByTestId('order:pick');
  await screen.getByTestId('demo-order').tap();
  await expect(button).toContainText('Café');
  await expect(button).toBeDisabled();
  await expect(screen.getByTestId('streaming')).toBeVisible();
  await browser.evaluate(() => (globalThis as unknown as StreamProbe).finishReply());
  await expect(screen.getByTestId('failure')).toBeVisible();
  await expect(button).toBeDisabled();
  await screen.getByTestId('replay').tap();
  await expect.poll(() => browser.evaluate(() => (globalThis as unknown as StreamProbe).requests)).toBe(2);
  await expect(button).toBeDisabled();
  await browser.evaluate(() => (globalThis as unknown as StreamProbe).finishReply());
  await expect(button).toBeEnabled();
  await expect(screen.getByTestId('failure')).not.toBeVisible();
  await screen.getByTestId('replay').tap();
  await expect(button).toBeDisabled();
  await screen.getByTestId('back').tap();
  await expect.poll(() => browser.evaluate(() => (globalThis as unknown as StreamProbe).stops)).toBe(3);
  await expect.poll(() => browser.evaluate(() => (globalThis as unknown as StreamProbe).requests)).toBe(3);
});
