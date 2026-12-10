// The conformance library: the twelve components of spec/fixtures/1.0
// (root `Stack`), its function `@Upper` and its action `@CopyToClipboard`.
// The spec is the vendored library.json, unchanged; each adapter reads its
// component's props as the generated `FixturesProps` types them.
import spec from './generated/fixtures.spec.json';
import { isRequired, validate } from '../runtime/forms.ts';
import { blankRow } from './adapters/forms.ts';
import {
  FixturesButtonVariantValues,
  FixturesStackDirectionValues,
  FixturesTagColorValues,
  FixturesTextVariantValues,
  type FixturesProps,
} from './generated/fixtures.ts';
import { defineLibrary } from './library.ts';
import { elements, isNumeric, list, oneOf, text } from './props.ts';
import type { Adapter, AdapterMap, OpenUISpec } from './types.ts';

const container = <P>(adapt: Adapter<P>['adapt']): Adapter<P> => ({ container: true, adapt });
const leaf = <P>(adapt: Adapter<P>['adapt']): Adapter<P> => ({ adapt });
const control = <P>(adapt: Adapter<P>['adapt']): Adapter<P> => ({ control: true, adapt });

export const fixturesAdapters: AdapterMap<FixturesProps> = {
  // A row wraps, so its children stay inside it at a large text size.
  Stack: container(({ props }) => ({
    node: {
      direction: oneOf(props.direction, FixturesStackDirectionValues, 'column'),
      gap: 'm',
      wrap: props.direction === 'row',
    },
    children: list(props.children),
  })),
  Card: container(({ props }) => ({
    node: { label: text(props.title), direction: 'column', gap: 'm', surface: 'card' },
    children: list(props.children),
  })),
  Form: container(({ props }) => ({
    node: { label: text(props.name), direction: 'column', gap: 'm', surface: 'form' },
    children: list(props.children),
    form: text(props.name),
  })),
  Text: leaf(({ props }) => ({
    node: { label: text(props.text), variant: oneOf(props.variant, FixturesTextVariantValues, 'body') },
  })),
  Tag: leaf(({ props }) => ({
    node: { label: text(props.text), tone: oneOf(props.color, FixturesTagColorValues, 'gray') },
  })),
  Metric: leaf(({ props }) => ({
    node: { label: text(props.label), secondary: text(props.value) },
  })),
  Button: control(({ props }) => ({
    node: { label: text(props.label), variant: oneOf(props.variant, FixturesButtonVariantValues, 'secondary') },
  })),
  Input: control(({ props, form, field, submitted }) => {
    const name = text(props.name);
    const value = field(name) ?? text(props.value);
    return {
      node: { label: name },
      family: {
        name: 'form',
        row: {
          ...blankRow(form, name, 'text'),
          value,
          placeholder: text(props.placeholder),
          required: isRequired(props.rules),
          error: validate(value, props.rules),
          submitted: submitted === true,
        },
      },
    };
  }),
  Select: control(({ props, form, field, submitted }) => {
    const name = text(props.name);
    return {
      node: { label: name },
      family: {
        name: 'form',
        row: {
          ...blankRow(form, name, 'select'),
          value: field(name) ?? text(props.value),
          options: elements(props.items, 'SelectItem').map((item) => ({
            value: text(item.props.value),
            label: text(item.props.label),
          })),
          submitted: submitted === true,
        },
      },
    };
  }),
  // A SelectItem draws inside its Select; on its own it is an option with no list.
  SelectItem: leaf(({ props }) => ({ node: { label: text(props.label), secondary: text(props.value) } })),
  Table: leaf(({ props }) => {
    const keys = new Set<string>();
    const columns = elements(props.columns, 'Col').map((col, i) => {
      const data = list(col.props.data);
      let key = col.componentId ?? `col-${i}`;
      if (keys.has(key)) key = `${key}#${i}`;
      keys.add(key);
      const cells = data.map(text);
      return {
        key,
        label: text(col.props.label),
        numeric: isNumeric(data),
        cells,
        kinds: cells.map(() => ''),
        tones: cells.map(() => ''),
      };
    });
    return {
      family: { name: 'table', row: { columns, rows: Math.max(0, ...columns.map((c) => c.cells.length)) } },
    };
  }),
  // A Col draws inside its Table; on its own it shows its header.
  Col: leaf(({ props }) => ({ node: { label: text(props.label) } })),
};

export const fixturesLibrary = defineLibrary<FixturesProps>(
  spec as unknown as OpenUISpec,
  fixturesAdapters,
  { Upper: ({ text: value }) => (typeof value === 'string' ? value.toUpperCase() : null) },
  { views: 'Fixtures' },
);
