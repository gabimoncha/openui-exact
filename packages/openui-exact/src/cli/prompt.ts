// Prints a library's system prompt, as lang-core's generateSystemPrompt writes it.
//
//   bun run prompt [fixtures|default] [--edit] [--inline] [--tools tools.json]
//
// `--tools` reads a JSON list of tool names or ToolSpecs; tools turn on Query,
// Mutation and the bindings section.
import type { SystemPromptOptions, ToolSpec } from '@openuidev/lang-core';
import { libraries as registered } from '../library/libraries.ts';
import { generatePrompt } from '../library/library.ts';
import type { OpenUILibrary } from '../library/types.ts';

const libraries: Record<string, OpenUILibrary> = registered;

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const toolsAt = args.indexOf('--tools');
// The argument after --tools is its file, never the library's name.
const name = args.find((arg, i) => !arg.startsWith('--') && (toolsAt < 0 || i !== toolsAt + 1)) ?? 'fixtures';
const library = libraries[name];
if (!library) {
  console.error(`unknown library ${name}; one of: ${Object.keys(libraries).join(', ')}`);
  process.exit(2);
}
const options: SystemPromptOptions = {};
if (flag('edit')) options.editMode = true;
if (flag('inline')) options.inlineMode = true;
if (toolsAt >= 0) {
  const file = args[toolsAt + 1];
  if (!file) {
    console.error('--tools needs a JSON file');
    process.exit(2);
  }
  options.tools = (await Bun.file(file).json()) as (string | ToolSpec)[];
}
process.stdout.write(generatePrompt(library, options));
