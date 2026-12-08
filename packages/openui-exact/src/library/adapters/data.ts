// The default library's data adapters: Table, Chart.
// Views: components/data/Default<Type>.contract.
import type { DefaultProps } from '../generated/default.ts';
import type { AdapterMap } from '../types.ts';
import { placeholderLeaf as leaf } from './placeholder.ts';

export type DataComponent = 'Table' | 'Chart';

export const dataAdapters: Pick<AdapterMap<DefaultProps>, DataComponent> = {
  Table: leaf(),
  Chart: leaf(),
};
