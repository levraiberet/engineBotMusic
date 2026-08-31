// Parse a duration like "10m", "2h", "1d30m" (s/m/h/d/w) into ms. Null on garbage input.

const UNITS = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
};

export function parseDuration(text) {
  if (!text) return null;

  // Find every number+unit pair, for example "1d" then "30m" in "1d30m".
  const matches = text.toLowerCase().matchAll(/(\d+)([smhdw])/g);

  let total = 0;
  let found = false;
  for (const [, amount, unit] of matches) {
    total += Number(amount) * UNITS[unit];
    found = true;
  }

  return found ? total : null;
}
