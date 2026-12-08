// Catches: a choice or date field that passes its rules with a value the
// control cannot show (a RadioGroup or Select value that is no option, a
// DatePicker day that is not on the calendar or lies outside min and max), so
// its Form sends it.
import { describe, expect, test } from 'bun:test';
import { createOpenUIBridge, defaultLibrary, type OpenUIView } from '../src/index.ts';

const program = (plan: string, drink: string, day: string) => `$plan = ${JSON.stringify(plan)}
$drink = ${JSON.stringify(drink)}
$day = ${JSON.stringify(day)}
root = Col([plan, drink, day])
plan = RadioGroup($plan, ["basic", "pro"], "Plan", "list", {required: true})
drink = Select($drink, ["Tea", "Coffee"], "Drink")
day = DatePicker($day, "Day", "2026-12-01", "2026-12-31", {required: true})
`;

let run = 0;
function errors(plan: string, drink: string, day: string): Record<string, string> {
  const view: OpenUIView = createOpenUIBridge({ library: defaultLibrary }).view(
    `m${(run += 1)}`,
    program(plan, drink, day),
    true,
  );
  return Object.fromEntries(view.form.map((row) => [row.name, row.error]));
}

describe('choice and date fields', () => {
  test('pass values the control can show', () => {
    expect(errors('pro', 'Tea', '2026-12-24')).toEqual({ Plan: '', Drink: '', Day: '' });
    expect(errors('pro', '', '2026-12-31')).toEqual({ Plan: '', Drink: '', Day: '' });
  });

  test('a RadioGroup or Select value that is no option fails', () => {
    expect(errors('gold', 'Juice', '2026-12-24')).toEqual({
      Plan: 'Choose one of the options',
      Drink: 'Choose one of the options',
      Day: '',
    });
  });

  test('a day that is not on the calendar, or outside min and max, fails', () => {
    expect(errors('pro', 'Tea', '2026-02-31').Day).toBe('Enter a real date');
    expect(errors('pro', 'Tea', '2026-13-01').Day).toBe('Enter a real date');
    expect(errors('pro', 'Tea', '2026-11-30').Day).toBe('Choose 2026-12-01 or later');
    expect(errors('pro', 'Tea', '2027-01-01').Day).toBe('Choose 2026-12-31 or earlier');
    expect(errors('pro', 'Tea', '').Day).toBe('This field is required');
  });
});
