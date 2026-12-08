// The default library's layout adapters: Col, Row, Box, Grid, Card, Carousel,
// Popover, Divider, Spacer, and the added Tabs/TabItem and Accordion/AccordionItem.
// Views: components/layout/Default<Type>.contract.
import type { DefaultProps } from '../generated/default.ts';
import type { AdapterMap } from '../types.ts';
import { placeholderContainer as container, placeholderLeaf as leaf } from './placeholder.ts';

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

export const layoutAdapters: Pick<AdapterMap<DefaultProps>, LayoutComponent> = {
  Col: container(['children']),
  Row: container(['children'], { direction: 'row' }),
  Box: container(['children']),
  Grid: container(['children']),
  Card: container(['children'], { surface: 'card' }),
  Carousel: container(['children']),
  Popover: leaf('content'),
  Divider: leaf(),
  Spacer: leaf(),
  Tabs: container(['tabs']),
  TabItem: container(['children'], { label: 'label' }),
  Accordion: container(['items']),
  AccordionItem: container(['children'], { label: 'title' }),
};
