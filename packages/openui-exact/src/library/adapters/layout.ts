// The default library's layout adapters: Col, Row, Box, Grid, Card, Carousel,
// Popover, Divider, Spacer, and the added Tabs/TabItem and Accordion/AccordionItem.
// Containers are drawn by the level's generic container through `surface` and
// their `layout` row; Popover, Divider and Spacer through
// components/layout/Default<Type>.contract.
import { isElementNode } from '@openuidev/lang-core';
import type { Gap } from '../../schema.ts';
import {
  DefaultBoxAlignValues,
  DefaultBoxJustifyValues,
  DefaultColAlignValues,
  DefaultRowAlignValues,
  DefaultRowJustifyValues,
  type DefaultProps,
} from '../generated/default.ts';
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
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  if (value <= 0) return 'none';
  if (value <= 1) return 's';
  if (value <= 2) return 'm';
  return 'l';
}

/** A gap in points (4 a step: 3 is 12), or -1 for none given, which draws the node's `gap`. */
export const spaceOf = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return -1;
  const px = Math.max(0, value) * 4;
  return Number.isFinite(px) ? px : -1;
};

const step = (value: unknown, fallback = 0): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  const px = value * 4;
  return Number.isFinite(px) ? px : fallback;
};

const RADII: Record<string, number> = { sm: 4, md: 8, lg: 12, xl: 16, full: 9999 };
const radius = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : (RADII[text(value)] ?? 0);

/** A Length (a px number or a CSS length) as a CSS length, or "". */
const length = (value: unknown): string =>
  typeof value === 'number' && Number.isFinite(value) ? `${value}px` : typeof value === 'string' ? value : '';

export const layoutAdapters: Pick<AdapterMap<DefaultProps>, LayoutComponent> = {
  Col: {
    container: true,
    adapt: ({ props }) => ({
      node: { direction: 'column', gap: gapOf(props.gap), align: oneOf(props.align, DefaultColAlignValues, 'stretch') },
      family: layoutRow({ space: spaceOf(props.gap) }),
      children: list(props.children),
    }),
  },
  Row: {
    container: true,
    adapt: ({ props }) => ({
      node: {
        direction: 'row',
        gap: gapOf(props.gap),
        align: oneOf(props.align, DefaultRowAlignValues, 'center'),
        justify: oneOf(props.justify, DefaultRowJustifyValues, 'start'),
        wrap: props.wrap === true,
      },
      family: layoutRow({ space: spaceOf(props.gap) }),
      children: list(props.children),
    }),
  },
  Box: {
    container: true,
    adapt: ({ props }) => ({
      node: {
        direction: props.direction === 'row' ? 'row' : 'column',
        gap: gapOf(props.gap),
        align: oneOf(props.align, DefaultBoxAlignValues, props.direction === 'row' ? 'center' : 'stretch'),
        justify: oneOf(props.justify, DefaultBoxJustifyValues, 'start'),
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
        flex: typeof props.flex === 'number' && Number.isFinite(props.flex) && props.flex > 0 ? props.flex : 0,
        space: spaceOf(props.gap),
      }),
      children: list(props.children),
    }),
  },
  Grid: {
    container: true,
    adapt: ({ props }) => {
      const columns =
        typeof props.columns === 'number' && Number.isFinite(props.columns) && props.columns >= 1
          ? Math.floor(props.columns)
          : 0;
      const min =
        typeof props.minChildWidth === 'number' && Number.isFinite(props.minChildWidth) && props.minChildWidth > 0
          ? props.minChildWidth
          : 0;
      const space = spaceOf(props.gap);
      const gap = space < 0 ? 8 : space;
      const gapTotal = (columns - 1) * gap;
      // A minimum child width drops columns on a narrow window; a column count
      // caps them, as a track never narrower than its share of the row.
      const share = columns && Number.isFinite(gapTotal) ? `calc((100% - ${gapTotal}px) / ${columns})` : '';
      const tracks = min
        ? `repeat(auto-fill, minmax(${share ? `max(min(100%, ${min / 16}rem), ${share})` : `min(100%, ${min / 16}rem)`}, 1fr))`
        : `repeat(${columns || 2}, minmax(0, 1fr))`;
      return {
        // Cells stretch to the tallest in their row, so side-by-side cards match.
        node: { direction: 'row', gap: gapOf(props.gap), surface: 'grid', align: 'stretch' },
        family: layoutRow({ columns: tracks, space }),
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
      family: layoutRow({
        padding: step(props.padding, 12),
        radius: 12,
        border: props.variant !== 'soft',
        background: props.variant === 'soft' ? '-exact-secondary-background' : '',
        space: spaceOf(props.gap),
      }),
      children: list(props.children),
    }),
  },
  Carousel: {
    container: true,
    adapt: ({ props }) => {
      const width =
        typeof props.itemWidth === 'number' && Number.isFinite(props.itemWidth) && props.itemWidth > 0
          ? props.itemWidth
          : 240;
      const children = list(props.children).filter(isElementNode);
      // One fixed-width track per item; the row scrolls sideways and snaps.
      return {
        node: { direction: 'row', gap: gapOf(props.gap), surface: 'carousel', align: 'stretch' },
        family: layoutRow({
          columns: `repeat(${Math.max(1, children.length)}, ${width / 16}rem)`,
          space: spaceOf(props.gap),
        }),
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
