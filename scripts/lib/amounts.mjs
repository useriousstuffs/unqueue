/**
 * Parse a non-negative decimal amount into integer base units.
 *
 * This intentionally rejects exponent notation and silently-truncated
 * fractions: contract arguments must be exact integers.
 */
export function parseUnits(value, decimals) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new RangeError('decimals must be an integer from 0 through 18');
  }
  const text = String(value).trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) {
    throw new TypeError(`invalid non-negative decimal amount: ${value}`);
  }
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > decimals) {
    throw new RangeError(`${value} has more than ${decimals} decimals`);
  }
  const padded = fraction.padEnd(decimals, '0');
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(padded || '0');
}

/** Format integer base units as a trimmed decimal string. */
export function formatUnits(value, decimals) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new RangeError('decimals must be an integer from 0 through 18');
  }
  const units = BigInt(value);
  if (units < 0n) throw new RangeError('value must be non-negative');
  if (decimals === 0) return units.toString();
  const scale = 10n ** BigInt(decimals);
  const whole = units / scale;
  const fraction = (units % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

/** Compute the book quote using one integer floor operation. */
export function quoteUnits(receiptAmount, priceBps, receiptDecimals, usdcDecimals) {
  const amount = BigInt(receiptAmount);
  if (amount <= 0n || !Number.isInteger(priceBps) || priceBps < 1 || priceBps > 10_000) {
    return null;
  }
  const price = BigInt(priceBps);
  if (usdcDecimals >= receiptDecimals) {
    return amount * price * 10n ** BigInt(usdcDecimals - receiptDecimals) / 10_000n;
  }
  return amount * price / (10_000n * 10n ** BigInt(receiptDecimals - usdcDecimals));
}
