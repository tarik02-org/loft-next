/** How long ago something was, as short as it can be told: `now`, `5m`, `3h`, `2d`, `6w`. */
export const since = (at: number, now: number): string => {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) {
    return "now";
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  return days < 14 ? `${days}d` : `${Math.floor(days / 7)}w`;
};

/** The same within a sentence: `just now`, `5m ago`. */
export const ago = (at: number, now: number): string => {
  const time = since(at, now);
  return time === "now" ? "just now" : `${time} ago`;
};

/** `480ms`, `5.2s`, `42s`, `2m 14s`, `1h 5m`. */
export function exactly(milliseconds: number): string {
  if (milliseconds < 1000) {
    return `${Math.max(1, Math.round(milliseconds))}ms`;
  }
  if (milliseconds < 10_000) {
    return `${Math.round(milliseconds / 100) / 10}s`;
  }
  const total = Math.round(milliseconds / 1000);
  const [hours, minutes, seconds] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  return total < 60 ? `${total}s` : hours === 0 ? `${minutes}m ${seconds}s` : `${hours}h ${minutes}m`;
}

/** Of what goes on, by the second: `0s`, `42s`, `2m 14s`. */
export const bySecond = (milliseconds: number): string => {
  const seconds = Math.floor(milliseconds / 1000);
  return seconds < 60 ? `${seconds}s` : exactly(seconds * 1000);
};

/** Of a recording, in seconds: `0:07`, `12:40`. */
export const clock = (seconds: number): string => {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};
