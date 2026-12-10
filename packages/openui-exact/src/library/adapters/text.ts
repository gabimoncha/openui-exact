// The default library's text, list and media adapters: Title, Text, Caption,
// Label, Badge, Link, List, ListItem, Markdown, Quote, Code, Image, Icon.
// Views: components/text/Default<Type>.contract; List and ListItem are drawn
// by the level's generic container.
import { isElementNode, type ElementNode } from '@openuidev/lang-core';
import { safeUrl } from '../../runtime/forms.ts';
import type { TextRun, TextRunKind } from '../../schema.ts';
import {
  DefaultBadgeColorValues,
  DefaultIconSizeValues,
  DefaultImageFitValues,
  DefaultListMarkerValues,
  DefaultRadiusTokenValues,
  DefaultTextSizeValues,
  DefaultTextWeightValues,
  DefaultTitleSizeValues,
  type DefaultProps,
} from '../generated/default.ts';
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

function stripInlineMarks(segment: string): string {
  return segment
    .replace(/!?\[([^\]]+)\]\([^)\s]*\)/g, '$1')
    .replace(/(?<!\\)\*\*\*([^\s*](?:[^*]*[^\s*])?)\*\*\*/g, '$1')
    .replace(/(?<!\\)\*\*([^\s*](?:[^*]*[^\s*])?)\*\*/g, '$1')
    .replace(/(^|[\s(["'])__([^\s_](?:[^_]*[^\s_])?)__(?=$|[\s)\]"']|[.,;:!?](?=$|\s))/g, '$1$2')
    .replace(/(^|[\s(["'])\*([^\s*./](?:[^*]*[^\s*/])?)\*(?=$|[\s)\]"']|[.,;:!?](?=$|\s))/g, '$1$2')
    .replace(/(^|[\s(["'])_([^\s_](?:[^_]*[^\s_])?)_(?=$|[\s)\]"']|[.,;:!?](?=$|\s))/g, '$1$2')
    .replace(/(?<!\\)~~([^\s~](?:[^~]*[^\s~])?)~~/g, '$1')
    .replace(/\\([\\*_~`])/g, '$1');
}

/** Strips Markdown inline marks while keeping code spans, arithmetic, globs and hashtags intact. */
export function plainInline(source: string): string {
  if (!/[*_~`[\]\\]/.test(source)) return source;
  let out = '';
  let i = 0;
  while (i < source.length) {
    const tick = source.indexOf('`', i);
    if (tick < 0) {
      out += stripInlineMarks(source.slice(i));
      break;
    }
    let endTick = tick;
    while (endTick < source.length && source[endTick] === '`') endTick++;
    const fence = source.slice(tick, endTick);
    const close = source.indexOf(fence, endTick);
    if (close < 0) {
      out += stripInlineMarks(source.slice(i));
      break;
    }
    out += stripInlineMarks(source.slice(i, tick));
    out += source.slice(endTick, close);
    i = close + fence.length;
  }
  return out;
}

/** Strips inline marks line by line while normalizing ATX headings, bullets and quotes for plain hosts. */
export function plainMarkdown(source: string): string {
  return source
    .split('\n')
    .map((line) => {
      const heading = /^#{1,6}[ \t]+(.*)$/.exec(line);
      if (heading) return `# ${plainInline(heading[1]!.trim())}`;
      const bullet = /^[-*+][ \t]+(.*)$/.exec(line);
      if (bullet) return `- ${plainInline(bullet[1]!)}`;
      const quote = /^>[ \t]?(.*)$/.exec(line);
      if (quote) return `> ${plainInline(quote[1]!)}`;
      return plainInline(line);
    })
    .join('\n');
}

const run = (kind: TextRunKind, value: string, icon = '', tone = '', url = '', plain = value): TextRun => ({
  kind,
  text: value,
  icon,
  tone,
  url,
  plain,
});

/** A pipe table's rule row: `| --- | :---: |`, checked in linear time with no backtracking. */
const RULE_CELL = /^:?-{3,}:?$/;
function isTableRule(line: string): boolean {
  if (line.length > 4096) return false;
  let trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  const parts = trimmed.split('|');
  return parts.length > 0 && parts.every((cell) => RULE_CELL.test(cell.trim()));
}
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
    if (md) runs.push(run('markdown', md, '', '', '', plainMarkdown(md)));
    prose = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const header = lines[i]!;
    if (header.includes('|') && isTableRule(lines[i + 1] ?? '')) {
      flush();
      const rows = [cells(header)];
      for (i += 2; i < lines.length && lines[i]!.includes('|'); i++) rows.push(cells(lines[i]!));
      i -= 1;
      const raw = rows.map((r) => r.join('\t')).join('\n');
      const stripped = rows.map((r) => r.map(plainInline).join('\t')).join('\n');
      runs.push(run('table', raw, '', '', '', stripped));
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
      return run('link', text(p.text), '', '', safeUrl(text(p.url), { allowMailTel: true }));
    default:
      return run('text', typeof p.text === 'string' ? p.text : '');
  }
}

export const textAdapters: Pick<AdapterMap<DefaultProps>, TextComponent> = {
  Title: {
    adapt: ({ props }) => ({
      node: {
        label: text(props.text),
        size: oneOf(props.size, DefaultTitleSizeValues, 'lg'),
        tone: role(props.color),
      },
    }),
  },
  Text: {
    adapt: ({ props }) => {
      const mixed = Array.isArray(props.text);
      const label = mixed
        ? runsOf(props.text)
            .map((r) => r.text)
            .join('')
        : text(props.text);
      return {
        node: {
          label,
          size: oneOf(props.size, DefaultTextSizeValues, 'md'),
          tone: role(props.color),
          variant: oneOf(props.weight, DefaultTextWeightValues, 'normal'),
        },
        family: textRow({
          text: plainInline(label),
          runs: mixed ? runsOf(props.text) : [],
          lines:
            typeof props.maxLines === 'number' && Number.isFinite(props.maxLines) && props.maxLines > 0
              ? Math.floor(props.maxLines)
              : 0,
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
        tone: oneOf(props.color, DefaultBadgeColorValues, 'neutral'),
        icon: symbol(text(props.icon)),
      },
    }),
  },
  Link: {
    adapt: ({ props }) => ({
      node: { label: text(props.text) },
      family: textRow({ url: safeUrl(text(props.url), { allowMailTel: true }) }),
    }),
  },
  List: {
    container: true,
    // A plain string item becomes a ListItem of its own, so every item is a
    // child in its written order; each draws its marker from the list's.
    adapt: ({ el, props }) => ({
      node: { direction: 'column', gap: 's', surface: 'list' },
      family: layoutRow({
        marker: oneOf(props.marker, DefaultListMarkerValues, 'bullet'),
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
        variant: oneOf(props.fit, DefaultImageFitValues, 'cover'),
        size:
          typeof props.radius === 'number' && Number.isFinite(props.radius)
            ? String(props.radius)
            : oneOf<string>(props.radius, DefaultRadiusTokenValues, ''),
      },
      family: textRow({
        url: safeUrl(text(props.src), { allowRelativeAsset: true }),
        ratio:
          typeof props.aspectRatio === 'number' && Number.isFinite(props.aspectRatio) && props.aspectRatio > 0
            ? props.aspectRatio
            : 0,
      }),
    }),
  },
  Icon: {
    adapt: ({ props }) => ({
      node: {
        label: text(props.name),
        icon: symbol(text(props.name)),
        size: oneOf(props.size, DefaultIconSizeValues, 'md'),
        tone: role(props.color),
      },
    }),
  },
};
