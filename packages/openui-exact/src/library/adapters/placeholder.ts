// Placeholder adapters for the default library's components whose views have
// not landed: a container lays out its child slots in a column (a row for
// `Row`), and a leaf shows its main text through the `Unknown` view. Each
// group's file replaces them with typed adapters.
import { list, text } from '../props.ts';
import type { Adapter, NodeFields } from '../types.ts';

type Keys<P> = Extract<keyof P, string>;

/** A container that draws the elements of its `slots`, labelled by the `label` prop. */
export function placeholderContainer<P>(
  slots: Keys<P>[],
  { label, direction = 'column', surface = '' }: { label?: Keys<P> } & Pick<NodeFields, 'direction' | 'surface'> = {},
): Adapter<P> {
  return {
    container: true,
    adapt: ({ props }) => {
      const value = label ? props[label] : undefined;
      return {
        node: {
          // A container's memo compares its child elements by id only, so it reads plain text alone.
          label: typeof value === 'string' || typeof value === 'number' ? text(value) : '',
          direction,
          gap: 'm',
          surface,
        },
        children: slots.flatMap((slot) => list(props[slot])),
      };
    },
  };
}

/** A leaf that shows its `label` prop; a control is disabled while its message streams. */
export function placeholderLeaf<P>(label?: Keys<P>, { control = false } = {}): Adapter<P> {
  return { control, adapt: ({ props }) => ({ node: { label: label ? text(props[label]) : '' } }) };
}
