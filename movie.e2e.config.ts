import { web } from '@e2e-dev/web';
import type { E2EConfig } from 'e2e';

export default {
  tests: 'apps/movie-night/*.e2e.ts',
  targets: [
    {
      name: 'movie',
      engine: web(),
      app: {
        url: 'http://127.0.0.1:0',
        command: {
          executable: 'bun',
          args: ['tools/movie.ts'],
          env: { MOVIE_PORT: '{port}', OPENUI_TELEMETRY_DISABLED: '1' },
          inheritEnv: ['PATH', 'HOME', 'EXACT', 'CHROME'],
          startupTimeout: 900_000,
          log: '.e2e/logs/movie.log',
        },
      },
    },
  ],
} satisfies E2EConfig;
