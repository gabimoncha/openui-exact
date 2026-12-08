// The default library's drawing adapters: Svg, G, Circle, Ellipse, Rect,
// Line, Path, Polyline, Polygon, SvgText.
// Views: components/drawing/Default<Type>.contract.
import type { DefaultProps } from '../generated/default.ts';
import type { AdapterMap } from '../types.ts';
import { placeholderContainer as container, placeholderLeaf as leaf } from './placeholder.ts';

export type DrawingComponent =
  | 'Svg'
  | 'G'
  | 'Circle'
  | 'Ellipse'
  | 'Rect'
  | 'Line'
  | 'Path'
  | 'Polyline'
  | 'Polygon'
  | 'SvgText';

export const drawingAdapters: Pick<AdapterMap<DefaultProps>, DrawingComponent> = {
  Svg: container(['children'], { label: 'label' }),
  G: container(['children']),
  Circle: leaf(),
  Ellipse: leaf(),
  Rect: leaf(),
  Line: leaf(),
  Path: leaf(),
  Polyline: leaf(),
  Polygon: leaf(),
  SvgText: leaf('text'),
};
