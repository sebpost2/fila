/** Used until the day has its first finished ticket to measure. */
export const DEFAULT_SERVICE_SECONDS = 180;

/** `("C", 12)` → `"C-012"`: what the kiosk prints and the board shows. */
export function ticketCode(prefix: string, number: number): string {
  return `${prefix}-${String(number).padStart(3, '0')}`;
}

/**
 * Minutes until a ticket is called: the people ahead, at today's average time per person,
 * shared between the open counters. 0 means "you are next".
 */
export function etaMinutes(
  ahead: number,
  avgServiceSeconds: number | null,
  counters: number,
): number {
  const perPerson =
    avgServiceSeconds && avgServiceSeconds > 0
      ? avgServiceSeconds
      : DEFAULT_SERVICE_SECONDS;
  return Math.ceil(
    (Math.max(0, ahead) * perPerson) / Math.max(1, counters) / 60,
  );
}
