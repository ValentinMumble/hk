const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A day, a month or a year at the start: "12 Mar 2020", "Mar 2020", "2020". */
const WRITTEN = /^(?:(?:(\d{1,2})\s+)?([A-Za-z]{3})[a-z]*\.?\s+)?(\d{4})(?!\d)/;
/** "12/03/2020", as typed in France. */
const SLASHED = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?!\d)/;

type When = {year: number; month: number; day: number; length: number};

/** The date a text starts with, its month and day 0 when they are not told, or null. */
const readWhen = (text: string): When | null => {
  const slashed = SLASHED.exec(text);
  const written = slashed ? null : WRITTEN.exec(text);
  if (!slashed && !written) return null;

  const day = Number((slashed ?? written)?.[1] ?? 0);
  const month = slashed
    ? Number(slashed[2])
    : written?.[2]
      ? MONTHS.findIndex(name => name.toLowerCase() === written[2].toLowerCase()) + 1
      : 0;
  const isMonthTold = Boolean(slashed || written?.[2]);
  if ((isMonthTold && (month < 1 || month > 12)) || day > 31) return null;

  return {year: Number((slashed ?? written)?.[3]), month, day, length: (slashed ?? written)?.[0].length ?? 0};
};

const writeWhen = ({year, month, day}: Omit<When, 'length'>) =>
  [day || null, month ? MONTHS[month - 1] : null, year].filter(Boolean).join(' ');

/** "12 Mar 2020, a shop" as its date and the rest. */
export const splitBought = (bought = '') => {
  const when = readWhen(bought.trim());

  return when
    ? {
        when: writeWhen(when),
        where: bought
          .trim()
          .slice(when.length)
          .replace(/^[,:\s]+/, ''),
      }
    : {when: '', where: bought.trim()};
};

/** The two fields as one line, or null when the date cannot be read. An empty date is fine. */
export const joinBought = (when: string, where: string) => {
  const read = readWhen(when.trim());
  if (when.trim() && (!read || read.length !== when.trim().length)) return null;

  return [read && writeWhen(read), where.trim()].filter(Boolean).join(', ');
};

/** A number to sort on. A piece with only its month comes before the month's days, one with only its year before both. */
export const boughtWhen = (bought = '') => {
  const when = readWhen(bought.trim());

  return when && when.year * 10000 + when.month * 100 + when.day;
};

/** An amount alone, "12,34" or "€12.34", is written "€12.34"; anything with words ("about €10") is kept as it is. */
export const writePrice = (typed: string) => {
  const price = typed.trim();
  const amount = /^(?:€\s*)?(\d[\d\s]*)(?:[.,](\d{1,2}))?\s*€?$/.exec(price);
  if (!amount) return price;

  const cents = (amount[2] ?? '').padEnd(2, '0');

  return `€${amount[1].replace(/\s/g, '')}${'00' === cents ? '' : `.${cents}`}`;
};

export const today = (now = new Date()) =>
  writeWhen({year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate()});
