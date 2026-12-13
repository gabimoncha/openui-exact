import { type Browser, test } from '@e2e-dev/web';
import { expect, type Locator } from 'e2e';
import { readFile } from 'node:fs/promises';

// Measure the painted columns in e2e's PNG. A DOM node can exist with no
// visible route, and a label can change while the power meter stays put.
async function paintedWidth(browser: Browser, view: Locator, color: number) {
  const png = await readFile(await view.screenshot(), 'base64');
  return browser.evaluate(
    async ({ encoded, target }) => {
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes]));
      const { width, height } = image;
      const context = new OffscreenCanvas(width, height).getContext('2d')!;
      context.drawImage(image, 0, 0);
      image.close();
      const { data } = context.getImageData(0, 0, width, height);
      const columns = new Set<number>();
      for (let i = 0; i < data.length; i += 4) {
        const rgb = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
        if (rgb === target) columns.add((i / 4) % width);
      }
      return columns.size / width;
    },
    { encoded: png, target: color },
  );
}

test('Orbit moves power to the selected part and reflows the meter on a phone', async ({ app, screen, browser }) => {
  await app.open('/');
  await screen.getByTestId('demo-scenario-orbit').tap();
  await expect(screen.getByTestId('demo-status')).toContainText('done', { timeout: 15_000 });

  const meter = screen.getByTestId('default-1:meter');
  const controls = screen.getByTestId('default-1:controls');
  const radioWidth = () => paintedWidth(browser, meter, 0xe69c35);
  await screen.getByTestId('default-1:panel/shape-3').tap();
  await expect(screen.getByTestId('default-1:summary')).toContainText('Deep space link · 25 W');
  await expect.poll(radioWidth).toBeCloseTo(0.25, 2);
  expect((await meter.boundingBox())!.x).toBeGreaterThan((await controls.boundingBox())!.x);

  await browser.setViewport({ width: 390, height: 844 });
  await controls.getByRole('button', '+5 W').tap();
  await expect(screen.getByTestId('default-1:summary')).toContainText('Deep space link · 30 W');
  await expect(screen.getByTestId('default-1:summary')).toContainText('15 W spare');
  await expect(meter).toBeInViewport({ ratio: 1 });
  expect((await meter.boundingBox())!.y).toBeGreaterThan((await controls.boundingBox())!.y);
  await expect.poll(radioWidth).toBeCloseTo(0.3, 2);
});

test('Festival resolves a clash by keyboard and keeps the remaining sets selected', async ({
  app,
  screen,
  browser,
}) => {
  await app.open('/');
  await screen.getByTestId('demo-scenario-festival').tap();
  await expect(screen.getByTestId('demo-status')).toContainText('done', { timeout: 15_000 });
  const aster = screen.getByRole('button', 'Aster');
  const ember = screen.getByRole('button', 'Ember');
  const conflict = screen.getByTestId('default-1:conflict');
  const lineup = screen.getByTestId('default-1:lineup');
  await aster.focus();
  await browser.keyboard.press('Tab');
  await expect(ember).toBeFocused();
  await browser.keyboard.press('Enter');
  await expect(conflict).toContainText('Aster and Ember overlap by 30 min');
  await browser.keyboard.press('Shift+Tab');
  await expect(aster).toBeFocused();
  await browser.keyboard.press('Space');
  await expect(conflict).toContainText('No clashes');
  await expect(aster).toHaveAttribute('aria-pressed', 'false');
  await expect(ember).toHaveAttribute('aria-pressed', 'true');
  await expect(lineup).not.toContainText('Aster');
  await expect(lineup).toContainText(/Ember\s*19:30.*Mica\s*20:30/s);
});

test('Airport draws both routes and preserves the selected stop through zoom and Fit', async ({
  app,
  screen,
  browser,
}) => {
  // Keep the shipped MapLibre renderer and worker. Only the external street
  // style is replaced, so every pixel of the route comes from the recording.
  await browser.route('https://tiles.openfreemap.org/styles/positron', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] }, headers: { 'access-control-allow-origin': '*' } }),
  );
  await browser.setViewport({ width: 390, height: 844 });
  await app.open('/');
  await screen.getByTestId('demo-scenario-airport').tap();
  const map = screen.getByTestId('default-1:trip/viewport');
  const jamaica = map.getByRole('button', 'Jamaica');
  const penn = map.getByRole('button', 'Penn');
  await expect(jamaica).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => paintedWidth(browser, map, 0xcc4705)).toBeGreaterThan(0.5);
  await screen.getByTestId('default-1:route/Train').tap();
  await jamaica.tap();
  await expect(screen.getByTestId('default-1:arrival')).toContainText('5:50 pm');
  await expect(screen.getByTestId('default-1:note')).toContainText('Change for the AirTrain');
  await expect.poll(() => paintedWidth(browser, map, 0x1257d6)).toBeGreaterThan(0.5);

  await screen.getByTestId('default-1:trip/in').tap();
  await expect(penn).not.toBeInViewport();
  await expect(jamaica).toBeInViewport({ ratio: 1 });
  await screen.getByTestId('default-1:trip/fit').tap();
  await expect(penn).toBeInViewport({ ratio: 1 });
  await expect(map.getByRole('button', 'JFK')).toBeInViewport({ ratio: 1 });
  await expect(jamaica).toHaveAttribute('aria-pressed', 'true');
});

test('Race pauses both cars, keeps their positions through a pit stop and resumes', async ({
  app,
  screen,
  browser,
}) => {
  await browser.setViewport({ width: 1280, height: 980 });
  await app.open('/');
  await screen.getByTestId('demo-scenario-race').tap();
  await expect(screen.getByTestId('demo-status')).toContainText('done', { timeout: 15_000 });
  const play = screen.getByTestId('default-1:play');
  const cars = [1, 2].map((n) => screen.getByTestId(`default-1:race/track-${n}`));
  // Sample the rendered cars. A changed label or a playing flag alone cannot
  // distinguish an animation from a stationary picture.
  const positions = () =>
    Promise.all(
      cars.map(async (car) => {
        const box = await car.boundingBox();
        if (!box) throw new Error('Missing race car');
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }),
    );
  const travel = async (before: Awaited<ReturnType<typeof positions>>) =>
    (await positions()).map(({ x, y }, i) => Math.hypot(x - before[i]!.x, y - before[i]!.y));

  const start = await positions();
  await expect.poll(async () => Math.min(...(await travel(start)))).toBeGreaterThan(10);
  await play.tap();
  await expect(play).toHaveText('Resume');
  // The label may update before the compositor has presented the stopped cars.
  await expect
    .poll(async () => {
      const before = await positions();
      await browser.evaluate(
        () => new Promise<number>((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      return Math.max(...(await travel(before)));
    })
    .toBeLessThan(0.5);
  const paused = await positions();
  await screen.getByTestId('default-1:strategy/Pit now').tap();
  await expect(screen.getByTestId('default-1:outcome')).toHaveText('Projected to win by 0.4 s');
  await expect(screen.getByTestId('default-1:standings')).toContainText(/Orange\s*Leader.*Blue\s*\+0\.4 s/s);
  expect(Math.max(...(await travel(paused)))).toBeLessThan(3);
  await play.tap();
  await expect(play).toHaveText('Pause');
  const resumed = await positions();
  await expect.poll(async () => Math.min(...(await travel(resumed)))).toBeGreaterThan(10);
});
