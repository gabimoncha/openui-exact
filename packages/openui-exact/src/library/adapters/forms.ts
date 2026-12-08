// The default library's form and input adapters: Button, IconButton,
// Pressable, Input, TextArea, Select, SegmentedControl, Slider, Checkbox,
// RadioGroup, DatePicker, Timer, Form. Views: components/forms/Default<Type>.contract.
import type { DefaultProps } from '../generated/default.ts';
import type { AdapterMap } from '../types.ts';
import { placeholderContainer as container, placeholderLeaf as leaf } from './placeholder.ts';

export type FormsComponent =
  | 'Button'
  | 'IconButton'
  | 'Pressable'
  | 'Input'
  | 'TextArea'
  | 'Select'
  | 'SegmentedControl'
  | 'Slider'
  | 'Checkbox'
  | 'RadioGroup'
  | 'DatePicker'
  | 'Timer'
  | 'Form';

const control = { control: true };

export const formsAdapters: Pick<AdapterMap<DefaultProps>, FormsComponent> = {
  Button: leaf('label', control),
  IconButton: leaf('label', control),
  Pressable: container(['children']),
  Input: leaf('label', control),
  TextArea: leaf('label', control),
  Select: leaf('label', control),
  SegmentedControl: leaf('value', control),
  Slider: leaf('label', control),
  Checkbox: leaf('label', control),
  RadioGroup: leaf('label', control),
  DatePicker: leaf('label', control),
  Timer: leaf('label', control),
  Form: container(['children'], { surface: 'form' }),
};
