// The libraries this package ships, by the name `bun run prompt`, `bun run
// oui:lint --library` and tools/gen-library.ts use.
import { defaultLibrary } from './default.ts';
import { fixturesLibrary } from './fixtures.ts';
import type { OpenUILibrary } from './types.ts';

export const libraries = { fixtures: fixturesLibrary, default: defaultLibrary } satisfies Record<string, OpenUILibrary>;
export type LibraryName = keyof typeof libraries;
