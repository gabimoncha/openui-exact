// The demo's user journeys in a real browser, through e2e's web engine.
//
//   bun run test:e2e
//
// Each run serves a fresh web build and the recorded streams on loopback.
// No live model or key is needed. The developer's dev loop can stay open.
import { web } from '@e2e-dev/web';
import type { E2EConfig } from 'e2e';

export default {
  tests: 'apps/demo/e2e/**/*.e2e.ts',
  targets: [
    {
      name: 'web',
      engine: web(),
      app: {
        url: 'http://127.0.0.1:0',
        command: {
          executable: 'bun',
          args: ['tools/e2e.ts'],
          env: { EXACT_PORT: '{port}', OPENUI_TELEMETRY_DISABLED: '1' },
          inheritEnv: ['PATH', 'HOME', 'EXACT', 'CHROME'],
          // A cold checkout builds Exact's Rust tools under the heavy lock.
          startupTimeout: 900_000,
          log: '.e2e/logs/dev.log',
        },
      },
    },
  ],
} satisfies E2EConfig;
