export function durationEntry(seconds?: number | null) {
  if (seconds == null) return "";
  const minutes = Math.floor(seconds / 60);
  return seconds % 60 ? minutes + ":" + String(seconds % 60).padStart(2, "0") : String(minutes);
}
export function durationSeconds(entry: string) {
  const value = entry.trim();
  if (!value) return null;
  if (!/^\d+(?::[0-5]\d)?$/.test(value)) return NaN;
  const [minutes, seconds = "0"] = value.split(":");
  const total = Number(minutes) * 60 + Number(seconds);
  return Number.isSafeInteger(total) ? total : NaN;
}
