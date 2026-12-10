// The default library's `Color` (a token or a CSS colour) as a value the
// Contract views can paint: a token becomes the host's colour role, so it
// follows light, dark and Increased Contrast; a CSS colour passes through.

/** chart1 to chart6, in order: the platform's hues, ordered so neighbours stay apart under colour blindness. */
export const CHART_COLORS = [
  '-exact-system-blue',
  '-exact-system-orange',
  '-exact-system-indigo',
  '-exact-system-teal',
  '-exact-system-pink',
  '-exact-system-purple',
] as const;

const TOKENS: Record<string, string> = {
  ink: '-exact-label',
  muted: '-exact-secondary-label',
  faint: '-exact-tertiary-label',
  surface: '-exact-secondary-background',
  info: '-exact-system-blue',
  success: '-exact-system-green',
  warning: '-exact-system-orange',
  danger: '-exact-system-red',
  purple: '-exact-system-purple',
  pink: '-exact-system-pink',
  neutral: '-exact-secondary-label',
  none: 'none',
  transparent: 'none',
  ...Object.fromEntries(CHART_COLORS.map((role, i) => [`chart${i + 1}`, role])),
};

/** A hex colour, or a CSS colour function over numbers, percentages and units. */
const CSS_COLOR = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\([\d\s.,%/+a-z-]*\)|[a-z]{3,24})$/i;

/** The paint for a `Color` prop, or `fallback` when it is absent or not a colour. */
export function paint(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const word = value.trim();
  const key = word.toLowerCase();
  if (Object.hasOwn(TOKENS, key)) return TOKENS[key]!;
  return CSS_COLOR.test(word) ? word : fallback;
}

/** The categorical colour of the series at `index`; past the sixth, the hues repeat. */
export const chartColor = (index: number): string => CHART_COLORS[index % CHART_COLORS.length]!;
