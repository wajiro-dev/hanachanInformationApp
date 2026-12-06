const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

const pad = (value: number): string => String(value).padStart(2, '0');

function jstParts(instant: Date): string {
  const shifted = new Date(instant.getTime() + JST_OFFSET_MS);
  return `${String(shifted.getUTCFullYear()).padStart(4, '0')}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

export function todayJst(now: Date): string {
  return jstParts(now);
}

export function formatJstDateTime(iso: string): string {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return iso;
  const shifted = new Date(instant.getTime() + JST_OFFSET_MS);
  return `${jstParts(instant)} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}
