import type { Browser } from '@e2e-dev/web';
import type { Locator } from 'e2e';
import { readFile } from 'node:fs/promises';

// Measure the painted columns in e2e's PNG. A DOM node can exist with no
// visible route, and a label can change while the power meter stays put.
export async function paintedWidth(browser: Browser, view: Locator, color: number) {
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
