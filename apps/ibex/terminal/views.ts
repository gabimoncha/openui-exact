// The terminal views of OpenUI for Exact 3, made from the package's own
// Exact 2 terminal views (components/terminal/, terminal-levels.contract and
// OpenUITerminalRenderer in terminal.contract) with the GUI's Slate v1
// rewrite in packages/openui-exact-ibex/views. An app appends the text below
// its root component and draws
//
//   OpenUITerminalRenderer(ui=ui, press=press, edit=edit)
import { readFileSync } from 'node:fs';
import { slate } from '../../../packages/openui-exact-ibex/views/index.ts';
import { resolve } from 'node:path';

const PACKAGE = resolve(import.meta.dir, '../../../packages/openui-exact');

// Each file once, declarations before their users.
const FILES = [
  'components/generated/views.contract',
  'shapes.contract',
  'components/core/helpers.contract',
  'components/terminal/Parts.contract',
  'components/terminal/Unknown.contract',
  'components/terminal/Box.contract',
  'components/terminal/Data.contract',
  'components/terminal/Drawing.contract',
  'components/terminal/Forms.contract',
  'components/terminal/Map.contract',
  'components/terminal/Text.contract',
  'terminal-levels.contract',
  'terminal.contract',
];

/** The Exact 3 Contract text of OpenUIView, its nested types, and OpenUITerminalRenderer. */
export function terminalViews(): string {
  const imports = new Set<string>();
  const declared = new Map<string, string>();
  const body = FILES.map((file) => {
    // One flat file has no import aliases: Parts imports `cell as termCell`.
    let text = readFileSync(resolve(PACKAGE, file), 'utf8').replace(/\btermCell\b/g, 'cell');
    if (file === 'terminal.contract') {
      // Exact 3 runs no timer of a component drawn in an optional `match`
      // arm, where an app shows a reply: the app root runs these instead.
      const tasks = /\n {2}\/\/ The clock of a running Timer[\s\S]*?every\(100, advance\)\n/;
      if (!tasks.test(text)) throw new Error('terminal.contract no longer matches the renderer tasks');
      text = text.replace(tasks, '\n');
    }
    return `// ${file}\n${slate(text, 'terminal', imports, declared).trim()}\n`;
  });
  return ['// OpenUI views for the Exact 3 terminal, made by apps/ibex/terminal/views.ts.', ...imports, '', ...body]
    .join('\n')
    .concat('\n');
}

if (import.meta.main) process.stdout.write(terminalViews());
