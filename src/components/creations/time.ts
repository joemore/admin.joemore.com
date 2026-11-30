// datetime-local has no offset. Reject dates that normalize into a different wall time
// (including the spring DST gap), and offer both instants during a repeated hour.
export function localInputValue(instant: Date): string {
  const pad = (number: number) => String(number).padStart(2, "0");
  return `${String(instant.getFullYear()).padStart(4, "0")}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())}T${pad(instant.getHours())}:${pad(instant.getMinutes())}:${pad(instant.getSeconds())}`;
}

export function localInstants(input: string): string[] {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(input)) return [];
  const wall = input.length === 16 ? `${input}:00` : input;
  const first = new Date(wall);
  if (!Number.isFinite(first.getTime()) || localInputValue(first) !== wall) return [];

  const tomorrow = new Date(first);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const offsetChange = tomorrow.getTimezoneOffset() - first.getTimezoneOffset();
  const second = new Date(first.getTime() + offsetChange * 60_000);
  if (offsetChange > 0 && localInputValue(second) === wall) {
    return [first.toISOString(), second.toISOString()];
  }
  return [first.toISOString()];
}

export function timeRemaining(expiresAt: string, now: number): string {
  const seconds = Math.ceil((Date.parse(expiresAt) - now) / 1000);
  if (seconds <= 0) return "Expired";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function sceneName(id: string): string {
  return id.split("-").map((word, index) =>
    index > 0 && ["of", "the", "and"].includes(word)
      ? word
      : word.charAt(0).toUpperCase() + word.slice(1),
  ).join(" ");
}

export const dateOptions: Intl.DateTimeFormatOptions = {
  year: "numeric", month: "short", day: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
  hourCycle: "h23", timeZoneName: "shortOffset",
};
