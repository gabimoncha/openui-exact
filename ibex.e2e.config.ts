import { web } from '@e2e-dev/web';
import type { E2EConfig } from 'e2e';

// Build with bun run ibex web first. The app grants exactly this origin.
export default {
  tests: 'apps/ibex/*.e2e.ts',
  targets: [
    {
      name: 'ibex',
      engine: web(),
      app: {
        url: 'http://127.0.0.1:4362',
        command: { executable: 'bun', args: ['apps/ibex/server.ts'] },
      },
    },
  ],
} satisfies E2EConfig;
