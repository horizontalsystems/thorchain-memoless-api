export const isPlainDecimal = (value: string): boolean => value.length <= 60 && /^\d+(\.\d+)?$/.test(value);

/**
 * The amounts nearest to `amount` whose last digits, at `decimals` places, are `reference`: the
 * smallest one above it, and the largest one at or below it. Such amounts are 10^(reference length)
 * base units apart, so both follow from integer arithmetic. When nothing at or below `amount` carries
 * the reference, `atOrBelow` is the smallest amount that does (the reference alone), which is larger
 * than `amount`.
 */
export function referenceAmountsAround(
  amount: string,
  reference: string,
  decimals: number
): { above: string; atOrBelow: string } {
  if (!isPlainDecimal(amount)) throw new Error('Amount must be a plain decimal number');
  if (!/^\d+$/.test(reference) || reference.length > decimals) {
    throw new Error(`Reference does not fit in an amount with ${decimals} decimals`);
  }

  const [integerPart, decimalPart = ''] = amount.split('.');
  const requested = BigInt(integerPart + decimalPart.substring(0, decimals).padEnd(decimals, '0'));
  const step = 10n ** BigInt(reference.length);
  const sameStep = requested - (requested % step) + BigInt(reference);

  const above = sameStep > requested ? sameStep : sameStep + step;
  const below = sameStep <= requested ? sameStep : sameStep - step;

  const format = (units: bigint): string => {
    const digits = units.toString().padStart(decimals + 1, '0');
    return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
  };
  return { above: format(above), atOrBelow: format(below >= 0n ? below : BigInt(reference)) };
}
