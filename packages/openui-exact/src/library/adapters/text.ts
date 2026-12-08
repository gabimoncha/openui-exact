// The default library's text, list and media adapters: Title, Text, Caption,
// Label, Badge, Link, List, ListItem, Markdown, Quote, Code, Image, Icon.
// Views: components/text/Default<Type>.contract.
import type { DefaultProps } from '../generated/default.ts';
import type { AdapterMap } from '../types.ts';
import { placeholderContainer as container, placeholderLeaf as leaf } from './placeholder.ts';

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

export const textAdapters: Pick<AdapterMap<DefaultProps>, TextComponent> = {
  Title: leaf('text'),
  Text: leaf('text'),
  Caption: leaf('text'),
  Label: leaf('text'),
  Badge: leaf('text'),
  Link: leaf('text'),
  List: container(['items']),
  ListItem: container(['children'], { label: 'title' }),
  Markdown: leaf('text'),
  Quote: leaf('text'),
  Code: leaf(),
  Image: leaf(),
  Icon: leaf('name'),
};
