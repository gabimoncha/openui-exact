// A placeholder adapter for the default library's leaves whose views have not
// landed: the leaf shows its main text through the `Unknown` view. Each
// group's file replaces it with a typed adapter.
import { text } from '../props.ts';
import type { Adapter } from '../types.ts';

type Keys<P> = Extract<keyof P, string>;

/** A leaf that shows its `label` prop; a control is disabled while its message streams. */
export function placeholderLeaf<P>(label?: Keys<P>, { control = false } = {}): Adapter<P> {
  return { control, adapt: ({ props }) => ({ node: { label: label ? text(props[label]) : '' } }) };
}
