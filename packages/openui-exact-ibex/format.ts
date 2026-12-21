// The vendored functions use en-US throughout. Native Exact has no Intl.
// Keep date-only inputs in UTC and timestamps in the host's local zone.
const months = 'January February March April May June July August September October November December'.split(' ');
const days = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');

export function calendar(at: Date, options: Intl.DateTimeFormatOptions): string {
  const utc = options.timeZone === 'UTC';
  const year = utc ? at.getUTCFullYear() : at.getFullYear();
  const day = utc ? at.getUTCDate() : at.getDate();
  const month = months.at(utc ? at.getUTCMonth() : at.getMonth())!;
  const weekday = days.at(utc ? at.getUTCDay() : at.getDay())!;
  const hour = utc ? at.getUTCHours() : at.getHours();
  const minute = utc ? at.getUTCMinutes() : at.getMinutes();
  const time = `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
  if (options.hour) return options.month ? month.slice(0, 3) + ' ' + day + ', ' + time : time;
  if (options.weekday) return options.month ? `${weekday}, ${month} ${day}, ${year}` : weekday.slice(0, 3);
  const label = month.slice(0, 3);
  if (!options.day) return label + ' ' + year;
  return label + ' ' + day + (options.year ? ', ' + year : '');
}

const symbols = new Map(
  Object.entries({
    USD: '$',
    EUR: '€',
    GBP: '£',
    JPY: '¥',
    CAD: 'CA$',
    AUD: 'A$',
    CNY: 'CN¥',
    INR: '₹',
    KRW: '₩',
    NZD: 'NZ$',
    MXN: 'MX$',
    BRL: 'R$',
    ILS: '₪',
    VND: '₫',
    TWD: 'NT$',
    HKD: 'HK$',
  }),
);

export function decimal(value: number, options: Intl.NumberFormatOptions): string {
  let n = Math.abs(value);
  let scale = 0;
  if (options.notation === 'compact')
    while (n >= 1000 && scale < 4) {
      n /= 1000;
      scale++;
    }
  const max = options.maximumFractionDigits ?? 2;
  const min = options.minimumFractionDigits ?? 0;
  const rounded = Number(Math.round(Number(n + 'e' + max)) + 'e-' + max);
  const [whole = '', fraction = ''] = (Number.isFinite(rounded) ? rounded : n).toFixed(max).split('.');
  const tail = fraction.replace(/0+$/, '').padEnd(min, '0');
  const money = options.currency;
  const prefix = money ? (symbols.get(money) ?? money + '\u00a0') : '';
  return (
    (value < 0 || Object.is(value, -0) ? '-' : '') +
    prefix +
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
    (tail ? '.' + tail : '') +
    ['', 'K', 'M', 'B', 'T'].at(scale)
  );
}
