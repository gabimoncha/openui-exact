import { web } from '@e2e-dev/web';
import type { E2EConfig } from 'e2e';

// Point the same journeys at the published site after a deployment.
const origin = process.env.PAGES_ORIGIN;
export default {
  tests: 'docs/*.e2e.ts',
  targets: [
    {
      name: 'pages',
      engine: web(),
      app: origin
        ? { url: origin }
        : {
            url: 'http://127.0.0.1:0',
            command: { executable: 'bun', args: ['tools/serve-pages.ts', '{port}'] },
          },
    },
  ],
} satisfies E2EConfig;
