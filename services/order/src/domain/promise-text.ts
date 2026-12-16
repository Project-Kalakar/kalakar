/**
 * The promise in the words the buyer reads, stored as shown (DM-12 §06; decision 0093). Days are IST
 * calendar days, written the way the buyer site writes dates.
 */
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function parts(day: string) {
  const at = new Date(`${day}T00:00:00Z`);
  return {
    weekday: WEEKDAYS[at.getUTCDay()] ?? '',
    date: at.getUTCDate(),
    month: MONTHS[at.getUTCMonth()] ?? '',
    year: at.getUTCFullYear(),
  };
}

export const longDay = (day: string): string => {
  const { weekday, date, month } = parts(day);
  return `${weekday} ${String(date)} ${month}`;
};

export function promiseText(given: {
  readonly dispatchBy: string;
  readonly deliveryEarliest: string;
  readonly deliveryLatest: string;
}): string {
  const dispatched = `Dispatched by ${longDay(given.dispatchBy)}.`;
  if (given.deliveryEarliest === given.deliveryLatest) {
    return `${dispatched} Delivered on ${longDay(given.deliveryLatest)}.`;
  }
  const from = parts(given.deliveryEarliest);
  const to = parts(given.deliveryLatest);
  const start =
    from.month === to.month && from.year === to.year
      ? `${from.weekday} ${String(from.date)}`
      : longDay(given.deliveryEarliest);
  return `${dispatched} Delivered between ${start} and ${longDay(given.deliveryLatest)}.`;
}
