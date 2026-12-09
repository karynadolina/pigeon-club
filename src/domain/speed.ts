/**
 * Speed = distance / flight time, in metres per minute, rounded to two decimals.
 *
 * Rounding is done on exact integers (BigInt), half up. Floating point would make a value
 * like 1234.565 land on .56 or .57 depending on its binary representation, and the place
 * in the results table must not depend on that.
 */
export function speedMPerMin(distanceM: number, flightMs: number): number {
  if (!isValidDistance(distanceM) || !Number.isSafeInteger(flightMs) || flightMs <= 0) {
    throw new RangeError(`cannot compute speed for distance=${distanceM} m, flight=${flightMs} ms`);
  }
  const { digits, scale } = toScaledInteger(distanceM);
  // speed × 100 = distance × 60 000 ms/min × 100 / flightMs
  const numerator = digits * 6_000_000n;
  const denominator = BigInt(flightMs) * scale;
  const hundredths = (2n * numerator + denominator) / (2n * denominator);
  return Number(hundredths) / 100;
}

/** Sort helper: faster first, compared exactly (not on rounded values). */
export function compareFasterFirst(
  a: { distanceM: number; flightMs: number },
  b: { distanceM: number; flightMs: number },
): number {
  const left = toScaledInteger(a.distanceM);
  const right = toScaledInteger(b.distanceM);
  // a.d / a.t > b.d / b.t  ⇔  a.d × b.t > b.d × a.t
  const lhs = left.digits * right.scale * BigInt(b.flightMs);
  const rhs = right.digits * left.scale * BigInt(a.flightMs);
  return lhs === rhs ? 0 : lhs > rhs ? -1 : 1;
}

export function isValidDistance(distanceM: unknown): distanceM is number {
  return typeof distanceM === 'number' && Number.isFinite(distanceM) && distanceM > 0 && distanceM < 1e12;
}

/** 12345.67 → { digits: 1234567n, scale: 100n } */
function toScaledInteger(value: number): { digits: bigint; scale: bigint } {
  const text = String(value);
  if (text.includes('e')) {
    // Only for absurdly small fractions; micrometre precision is more than enough.
    return { digits: BigInt(Math.round(value * 1e6)), scale: 1_000_000n };
  }
  const [whole, fraction = ''] = text.split('.');
  return { digits: BigInt(whole + fraction), scale: 10n ** BigInt(fraction.length) };
}
