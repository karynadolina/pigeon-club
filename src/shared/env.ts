/**
 * Numbers from the environment. A typo (PORT=80a, SETTLE_AFTER_HOURS=one) stops the start with
 * a clear message instead of turning into NaN and a setting that silently does nothing.
 */
export function numberFromEnv(name: string, fallback: number, { min = 0 }: { min?: number } = {}): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min) {
    throw new Error(`${name}=${JSON.stringify(raw)} is not a number of at least ${min}`);
  }
  return value;
}
