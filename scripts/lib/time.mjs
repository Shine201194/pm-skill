// Giờ Việt Nam (UTC+7, không có giờ mùa hè). Mọi mốc trong #47 và báo cáo dùng giờ VN.
import { PmError } from './errors.mjs';

const VN_MS = 7 * 3600 * 1000;
const pad = (n, w = 2) => String(n).padStart(w, '0');

/** Chấp nhận `2026-12-02T18:05+07:00`, có/không giây, `Z`, hoặc không offset (coi là giờ VN). */
export function parseVnTime(s) {
  const m = typeof s === 'string' ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$/.exec(s.trim()) : null;
  if (!m) throw new PmError(`Giờ không hợp lệ: ${JSON.stringify(s)} (cần dạng 2026-12-02T18:05+07:00)`);
  const [, y, mo, d, h, mi, se = '00', off = '+07:00'] = m;
  const date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${se}${off}`);
  // Date có thể chuẩn hóa ngày sai (31/02 → 03/03) nên kiểm lịch riêng: ngày phải tồn tại trong tháng đó.
  const cal = new Date(Date.UTC(+y, +mo - 1, +d));
  const calendarOk = cal.getUTCMonth() === +mo - 1 && cal.getUTCDate() === +d;
  if (Number.isNaN(date.getTime()) || !calendarOk || +h > 23 || +mi > 59 || +se > 59) throw new PmError(`Giờ không hợp lệ: ${JSON.stringify(s)}`);
  return date;
}

function parts(date) {
  const t = new Date(date.getTime() + VN_MS);
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds() };
}

export function formatVnIso(date) {
  const p = parts(date);
  return `${pad(p.y, 4)}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}+07:00`;
}

/** `DD/MM HH:mm` như cột "Mở lúc" / "Archive lúc" trong #47. */
export function formatVnShort(date) {
  const p = parts(date);
  return `${pad(p.d)}/${pad(p.mo)} ${pad(p.h)}:${pad(p.mi)}`;
}

export function vnDayKey(date) {
  const p = parts(date);
  return `${pad(p.y, 4)}-${pad(p.mo)}-${pad(p.d)}`;
}

/** [00:00 ngày đó, 00:00 ngày sau) theo giờ VN. */
export function vnDayRange(dayKey) {
  const start = parseVnTime(`${dayKey}T00:00:00+07:00`);
  return [start, new Date(start.getTime() + 24 * 3600 * 1000)];
}

export function vnYear(date) {
  return parts(date).y;
}

export function vnHour(date) {
  return parts(date).h;
}
