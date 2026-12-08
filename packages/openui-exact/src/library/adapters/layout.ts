// The default library's layout adapters: Col, Row, Box, Grid, Card, Carousel,
// Popover, Divider, Spacer, and the added Tabs/TabItem and Accordion/AccordionItem.
// Containers are drawn by the level's generic container through `surface` and
// their `layout` row; Popover, Divider and Spacer through
// components/layout/Default<Type>.contract.
import { isElementNode } from '@openuidev/lang-core';
import type { Gap } from '../../schema.ts';
import type { DefaultProps } from '../generated/default.ts';
import { list, oneOf, text } from '../props.ts';
import type { AdapterMap } from '../types.ts';
import { backgroundRole, layoutRow, role, symbol, textRow } from './common.ts';
import { runsOf } from './text.ts';

export type LayoutComponent =
  | 'Col'
  | 'Row'
  | 'Box'
  | 'Grid'
  | 'Card'
  | 'Carousel'
  | 'Popover'
  | 'Divider'
  | 'Spacer'
  | 'Tabs'
  | 'TabItem'
  | 'Accordion'
  | 'AccordionItem';

/** Intelligent UI spaces in steps of 4 points; the seam names four sizes. */
export function gapOf(value: unknown, fallback: Gap = 'm'): Gap {
  if (typeof value !== 'number') return fallback;
  if (value <= 0) return 'none';
  if (value <= 1) return 's';
  if (value <= 2) return 'm';
  return 'l';
}

const step = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value * 4 : fallback;

const RADII: Record<string, number> = { sm: 4, md: 8, lg: 12, xl: 16, full: 9999 };
const radius = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : (RADII[text(value)] ?? 0);

/** A Length (a px number or a CSS length) as a CSS length, or "". */
const length = (value: unknown): string =>
  typeof value === 'number' && Number.isFinite(value) ? `${value}px` : typeof value === 'string' ? value : '';

const ALIGN = ['start', 'center', 'end', 'stretch'] as const;
const JUSTIFY = ['start', 'center', 'end', 'between'] as const;

export const layoutAdapters: Pick<AdapterMap<DefaultProps>, LayoutComponent> = {
  Col: {
    container: true,
    adapt: ({ props }) => ({
      node: { direction: 'column', gap: gapOf(props.gap), align: oneOf(props.align, ALIGN, 'stretch') },
      children: list(props.children),
    }),
  },
  Row: {
    container: true,
    adapt: ({ props }) => ({
      node: {
        direction: 'row',
        gap: gapOf(props.gap),
        align: oneOf(props.align, ALIGN, 'center'),
        justify: oneOf(props.justify, JUSTIFY, 'start'),
        wrap: props.wrap === true,
      },
      children: list(props.children),
    }),
  },
  Box: {
    container: true,
    adapt: ({ props }) => ({
      node: {
        direction: props.direction === 'row' ? 'row' : 'column',
        gap: gapOf(props.gap),
        align: oneOf(props.align, ALIGN, props.direction === 'row' ? 'center' : 'stretch'),
        justify: oneOf(props.justify, JUSTIFY, 'start'),
        wrap: props.wrap === true,
        surface: 'box',
        tone: props.background === 'surface' ? '' : role(props.background),
      },
      family: layoutRow({
        padding: step(props.padding),
        radius: radius(props.radius),
        border: props.border === true,
        background: backgroundRole(props.background),
        width: length(props.width),
        height: length(props.height),
        flex: typeof props.flex === 'number' && props.flex > 0 ? props.flex : 0,
      }),
      children: list(props.children),
    }),
  },
  Grid: {
    container: true,
    adapt: ({ props }) => {
      const columns = typeof props.columns === 'number' && props.columns >= 1 ? Math.floor(props.columns) : 0;
      const min = typeof props.minChildWidth === 'number' && props.minChildWidth > 0 ? props.minChildWidth : 0;
      // A minimum child width drops columns on a narrow window; a column count alone keeps them.
      const tracks = min
        ? `repeat(auto-fill, minmax(min(100%, ${min / 16}rem), 1fr))`
        : `repeat(${columns || 2}, minmax(0, 1fr))`;
      return {
        node: { direction: 'row', gap: gapOf(props.gap), surface: 'grid' },
        family: layoutRow({ columns: tracks }),
        children: list(props.children),
      };
    },
  },
  Card: {
    container: true,
    adapt: ({ props }) => ({
      node: {
        direction: 'column',
        gap: gapOf(props.gap),
        surface: props.variant === 'soft' ? 'soft' : 'card',
      },
      family: layoutRow({ padding: step(props.padding, 12), radius: 12, border: props.variant !== 'soft' }),
      children: list(props.children),
    }),
  },
  Carousel: {
    container: true,
    adapt: ({ props }) => {
      const width = typeof props.itemWidth === 'number' && props.itemWidth > 0 ? props.itemWidth : 240;
      const children = list(props.children).filter(isElementNode);
      // One fixed-width track per item; the row scrolls sideways and snaps.
      return {
        node: { direction: 'row', gap: gapOf(props.gap), surface: 'carousel' },
        family: layoutRow({ columns: `repeat(${Math.max(1, children.length)}, ${width / 16}rem)` }),
        children,
      };
    },
  },
  Popover: {
    adapt: ({ props }) => {
      const trigger = props.trigger;
      const icon = Array.isArray(trigger) ? runsOf(trigger).find((r) => r.icon)?.icon : undefined;
      const label =
        typeof trigger === 'string'
          ? trigger
          : Array.isArray(trigger)
            ? runsOf(trigger)
                .map((r) => r.text)
                .join('')
            : '';
      const content = props.content;
      return {
        node: { label, icon: icon ?? (label ? '' : symbol('info')) },
        family: textRow({
          text: typeof content === 'string' ? content : '',
          runs: Array.isArray(content) ? runsOf(content) : [],
        }),
      };
    },
  },
  Divider: { adapt: () => ({}) },
  Spacer: { adapt: () => ({}) },
  Tabs: {
    container: true,
    adapt: ({ props }) => ({
      node: { direction: 'column', gap: 'm', surface: 'tabs' },
      children: list(props.tabs),
    }),
  },
  TabItem: {
    container: true,
    adapt: ({ props }) => ({
      node: { label: text(props.label), direction: 'column', gap: 'm', surface: 'tab' },
      children: list(props.children),
    }),
  },
  Accordion: {
    container: true,
    adapt: ({ props }) => ({
      node: { direction: 'column', gap: 'none', surface: 'accordion' },
      children: list(props.items),
    }),
  },
  AccordionItem: {
    container: true,
    adapt: ({ props }) => ({
      node: { label: text(props.title), direction: 'column', gap: 's', surface: 'accordionItem' },
      family: layoutRow({ open: props.open === true }),
      children: list(props.children),
    }),
  },
};
