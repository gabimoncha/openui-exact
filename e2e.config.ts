// The demo's user journeys in a real browser, through e2e's web engine.
//
//   bun run test:e2e
//
// e2e starts `bun run dev` on a free port and stops it when the run ends. The
// tests use locators only (`screen` and `expect`), so they call no model and
// need no key. Exact's own `bun run test` stays the deterministic per-host
// suite. E2E_TELEMETRY_DISABLED, set by `test:e2e` and mise, keeps e2e's
// telemetry off.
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
          args: ['tools/dev.ts'],
          env: { EXACT_PORT: '{port}', OPENUI_TELEMETRY_DISABLED: '1' },
          inheritEnv: ['PATH', 'HOME', 'EXACT', 'CHROME'],
          // A cold checkout builds Exact's Rust tools first, and dev waits for the heavy lock.
          startupTimeout: 900_000,
          log: '.e2e/logs/dev.log',
        },
      },
    },
  ],
} satisfies E2EConfig;
