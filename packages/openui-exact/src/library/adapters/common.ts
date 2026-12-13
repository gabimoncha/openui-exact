// What the default library's adapters share: their companion rows, and their
// words for icons and colours as Exact's roles. A lucide icon name becomes a
// `symbol:<role>` image, which each host draws from its own symbol set, and a
// colour token a `-exact-` colour role (paint.ts). A literal CSS colour has no role and
// draws in the default colour.
import type { LayoutProps, TextProps } from '../../schema.ts';
import type { Adapted } from '../types.ts';
import { paint } from './paint.ts';

/** A `text` companion row, every field but the given ones at its empty value. */
export const textRow = (row: Partial<Omit<TextProps, 'node'>>): NonNullable<Adapted<'text'>['family']> => ({
  name: 'text',
  row: {
    text: '',
    format: '',
    runs: [],
    lines: 0,
    url: '',
    italic: false,
    strike: false,
    tabular: false,
    ratio: 0,
    ...row,
  },
});

/** A `layout` companion row, every field but the given ones at its empty value. */
export const layoutRow = (row: Partial<Omit<LayoutProps, 'node'>>): NonNullable<Adapted<'layout'>['family']> => ({
  name: 'layout',
  row: {
    padding: 0,
    radius: 0,
    border: false,
    background: '',
    width: '',
    height: '',
    flex: 0,
    columns: '',
    marker: '',
    timeline: false,
    open: false,
    space: -1,
    ...row,
  },
});

/** Lucide names the Intelligent UI examples and prompts use, by Exact symbol role. */
const ICONS: Record<string, string> = {
  'alert-circle': 'alert',
  'alert-triangle': 'alert',
  'arrow-left': 'back',
  'arrow-right': 'forward',
  'bar-chart': 'chart',
  'bar-chart-2': 'chart',
  bell: 'notifications',
  book: 'book',
  bookmark: 'bookmark',
  calendar: 'calendar',
  'calendar-days': 'calendar',
  camera: 'camera',
  check: 'checkmark',
  'check-circle': 'checkmark',
  'chevron-left': 'back',
  'chevron-right': 'forward-chevron',
  clock: 'timer',
  copy: 'copy',
  download: 'download',
  edit: 'pencil',
  'external-link': 'open-app',
  file: 'document',
  'file-text': 'document',
  filter: 'filter',
  globe: 'globe',
  heart: 'heart',
  history: 'history',
  home: 'home',
  image: 'photo',
  info: 'info',
  layers: 'layers',
  link: 'link',
  list: 'list',
  lock: 'lock',
  mail: 'mail',
  'map-pin': 'location',
  menu: 'menu',
  'message-circle': 'messages',
  minus: 'minus',
  moon: 'moon',
  'more-horizontal': 'ellipsis',
  navigation: 'location',
  package: 'package',
  pause: 'pause',
  pencil: 'pencil',
  phone: 'phone',
  play: 'play',
  plus: 'add',
  refresh: 'refresh',
  'refresh-cw': 'refresh',
  'rotate-ccw': 'refresh',
  search: 'search',
  send: 'send',
  settings: 'settings',
  share: 'share',
  'share-2': 'share',
  'shopping-bag': 'bag',
  'shopping-cart': 'cart',
  sparkles: 'sparkles',
  star: 'star',
  timer: 'timer',
  trash: 'delete',
  'trash-2': 'delete',
  'trending-up': 'chart',
  truck: 'package',
  user: 'person',
  users: 'people',
  x: 'close',
  'x-circle': 'close',
};

/**
 * The Exact symbol role for a lucide name; an unknown name draws a circle, as
 * upstream draws circle-dot. A native button's view writes the `symbol:`
 * prefix itself, since Exact must see it in the Contract.
 */
export const symbolRole = (name: string): string =>
  name ? (Object.hasOwn(ICONS, name) ? ICONS[name]! : 'circle') : '';

/** The `symbol:<role>` image for a lucide name. */
export const symbol = (name: string): string => (name ? `symbol:${symbolRole(name)}` : '');

/**
 * The colour role of a token, through the same table as charts (paint.ts), or
 * "" for none or a literal CSS colour: text and symbols keep the platform's
 * colour rather than a value that misses dark mode.
 */
export const role = (token: unknown): string => {
  const painted = paint(token, '');
  return painted.startsWith('-exact-') ? painted : '';
};

/** A background role: a status colour is a soft fill, since Exact names no tint of a hue. */
export const backgroundRole = (token: unknown): string => {
  if (token === 'surface') return '-exact-secondary-background';
  if (typeof token !== 'string' || !token) return '';
  return '-exact-tertiary-fill';
};
