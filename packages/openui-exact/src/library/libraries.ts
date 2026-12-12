// The libraries this package ships, by the name `bun run prompt`, `bun run
// oui:lint --library` and tools/gen-library.ts use.
import { defaultLibrary } from './default.ts';
import { fixturesLibrary } from './fixtures.ts';
import type { OpenUILibrary } from './types.ts';

export const libraries = { fixtures: fixturesLibrary, default: defaultLibrary } satisfies Record<string, OpenUILibrary>;
export type LibraryName = keyof typeof libraries;

/**
 * A library by its name here, its spec id, or `<id>@<version>`, as a
 * recording's header names it (`fixtures@1.0.0`, `openui-exact@0.1.0`).
 */
export function findLibrary(wanted: string): OpenUILibrary | null {
  // The pre-0.2 recordings still use the same components except for Map.
  if (wanted === 'openui-exact@0.1.0') return defaultLibrary;
  const [id, version] = wanted.split('@');
  for (const [name, library] of Object.entries(libraries as Record<string, OpenUILibrary>)) {
    const ids = [name, library.spec.id].filter(Boolean);
    if (ids.includes(id) && (version === undefined || version === library.spec.version)) return library;
  }
  return null;
}
