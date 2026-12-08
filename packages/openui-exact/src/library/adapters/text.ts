// The default library's text, list and media adapters: Title, Text, Caption,
// Label, Badge, Link, List, ListItem, Markdown, Quote, Code, Image, Icon.
// Views: components/text/Default<Type>.contract; List and ListItem are drawn
// by the level's generic container.
import { isElementNode, type ElementNode } from '@openuidev/lang-core';
import type { TextRun } from '../../schema.ts';
import type { DefaultProps } from '../generated/default.ts';
import { list, oneOf, text } from '../props.ts';
import type { AdapterMap } from '../types.ts';
import { layoutRow, role, symbol, textRow } from './common.ts';

export type TextComponent =
  | 'Title'
  | 'Text'
  | 'Caption'
  | 'Label'
  | 'Badge'
  | 'Link'
  | 'List'
  | 'ListItem'
  | 'Markdown'
  | 'Quote'
  | 'Code'
  | 'Image'
  | 'Icon';

const run = (kind: string, value: string, icon = '', tone = '', url = ''): TextRun => ({
  kind,
  text: value,
  icon,
  tone,
  url,
});

/** A pipe table's rule row: `| --- | :---: |`. */
const RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());

/**
 * Markdown split into its prose and its pipe tables, which the platform's
 * Markdown text does not draw: a table run holds its rows by "\n" and its
 * cells by "\t", the header first.
 */
export function markdownRuns(source: string): TextRun[] {
  const lines = source.split('\n');
  const runs: TextRun[] = [];
  let prose: string[] = [];
  const flush = () => {
    const md = prose.join('\n').trim();
    if (md) runs.push(run('markdown', md));
    prose = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const header = lines[i]!;
    if (header.includes('|') && RULE.test(lines[i + 1] ?? '')) {
      flush();
      const rows = [cells(header)];
      for (i += 2; i < lines.length && lines[i]!.includes('|'); i++) rows.push(cells(lines[i]!));
      i -= 1;
      runs.push(run('table', rows.map((r) => r.join('\t')).join('\n')));
    } else prose.push(header);
  }
  flush();
  return runs;
}

/**
 * The pieces of a value that mixes strings and inline components, as
 * Text(["…", Icon(…), Badge(…)]) and a Popover's panel write them. A component
 * without a text of its own draws nothing, never its JSON.
 */
export function runsOf(value: unknown): TextRun[] {
  const runs: TextRun[] = [];
  for (const item of list(value)) {
    if (typeof item === 'string' || typeof item === 'number') runs.push(run('text', String(item)));
    else if (isElementNode(item)) {
      const p = item.props as Record<string, unknown>;
      runs.push(inline(item, p));
    }
  }
  return runs.filter((r) => r.text !== '' || r.icon !== '');
}

function inline(el: ElementNode, p: Record<string, unknown>): TextRun {
  switch (el.typeName) {
    case 'Icon':
      return run('icon', '', symbol(text(p.name)), role(p.color));
    case 'Badge':
      return run('badge', text(p.text), symbol(text(p.icon)), text(p.color));
    case 'Title':
      return run('heading', text(p.text));
    case 'Caption':
    case 'Label':
      return run('caption', text(p.text));
    case 'Link':
      return run('link', text(p.text), '', '', text(p.url));
    default:
      return run('text', typeof p.text === 'string' ? p.text : '');
  }
}

export const textAdapters: Pick<AdapterMap<DefaultProps>, TextComponent> = {
  Title: {
    adapt: ({ props }) => ({
      node: {
        label: text(props.text),
        size: oneOf(props.size, ['sm', 'md', 'lg', 'xl', '2xl', '3xl'], 'lg'),
        tone: role(props.color),
      },
    }),
  },
  Text: {
    adapt: ({ props }) => {
      const mixed = Array.isArray(props.text);
      return {
        node: {
          label: mixed
            ? runsOf(props.text)
                .map((r) => r.text)
                .join('')
            : text(props.text),
          size: oneOf(props.size, ['xs', 'sm', 'md', 'lg'], 'md'),
          tone: role(props.color),
          variant: oneOf(props.weight, ['normal', 'medium', 'semibold'], 'normal'),
        },
        family: textRow({
          runs: mixed ? runsOf(props.text) : [],
          lines: typeof props.maxLines === 'number' && props.maxLines > 0 ? Math.floor(props.maxLines) : 0,
          italic: props.italic === true,
          strike: props.lineThrough === true,
          tabular: props.tabularNums === true,
        }),
      };
    },
  },
  Caption: { adapt: ({ props }) => ({ node: { label: text(props.text), tone: role(props.color) } }) },
  Label: { adapt: ({ props }) => ({ node: { label: text(props.text) } }) },
  Badge: {
    adapt: ({ props }) => ({
      node: {
        label: text(props.text),
        tone: oneOf(props.color, ['neutral', 'info', 'success', 'warning', 'danger', 'purple', 'pink'], 'neutral'),
        icon: symbol(text(props.icon)),
      },
    }),
  },
  Link: {
    adapt: ({ props }) => ({ node: { label: text(props.text) }, family: textRow({ url: text(props.url) }) }),
  },
  List: {
    container: true,
    // A plain string item becomes a ListItem of its own, so every item is a
    // child in its written order; each draws its marker from the list's.
    adapt: ({ el, props }) => ({
      node: { direction: 'column', gap: 's', surface: 'list' },
      family: layoutRow({
        marker: oneOf(props.marker, ['bullet', 'number', 'none'], 'bullet'),
        timeline: props.timeline === true,
      }),
      children: list(props.items).map((item, i): unknown =>
        typeof item === 'string' || typeof item === 'number'
          ? ({
              type: 'element',
              typeName: 'ListItem',
              componentId: `${el.componentId ?? 'list'}.item${i}`,
              props: { title: String(item) },
              // A string is whole once it is in the list; a reused list keeps
              // this element, so it cannot follow the list's own flag.
              partial: false,
            } satisfies ElementNode)
          : item,
      ),
    }),
  },
  ListItem: {
    container: true,
    adapt: ({ props }) => ({
      node: {
        label: text(props.title),
        secondary: text(props.description),
        direction: 'column',
        gap: 's',
        surface: 'listItem',
      },
      family: layoutRow({ marker: text(props.marker) }),
      children: list(props.children),
    }),
  },
  Markdown: {
    adapt: ({ props }) => ({
      node: { label: text(props.text) },
      family: textRow({ runs: markdownRuns(text(props.text)) }),
    }),
  },
  Quote: { adapt: ({ props }) => ({ node: { label: text(props.text), secondary: text(props.cite) } }) },
  Code: { adapt: ({ props }) => ({ node: { label: text(props.code), secondary: text(props.language) } }) },
  Image: {
    adapt: ({ props }) => ({
      node: {
        label: text(props.alt),
        variant: oneOf(props.fit, ['cover', 'contain'], 'cover'),
        size:
          typeof props.radius === 'number'
            ? String(props.radius)
            : oneOf(props.radius, ['sm', 'md', 'lg', 'xl', 'full'], ''),
      },
      family: textRow({
        url: text(props.src),
        ratio: typeof props.aspectRatio === 'number' && props.aspectRatio > 0 ? props.aspectRatio : 0,
      }),
    }),
  },
  Icon: {
    adapt: ({ props }) => ({
      node: {
        label: text(props.name),
        icon: symbol(text(props.name)),
        size: oneOf(props.size, ['sm', 'md', 'lg', 'xl'], 'md'),
        tone: role(props.color),
      },
    }),
  },
};
