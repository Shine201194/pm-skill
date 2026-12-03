import { describe, expect, it } from 'vitest';
import { formatVnIso, formatVnShort, parseVnTime, vnDayKey, vnDayRange } from '../scripts/lib/time.mjs';

describe('parseVnTime', () => {
  it('đọc giờ có offset, có hoặc không có giây', () => {
    expect(parseVnTime('2026-12-02T18:05+07:00').toISOString()).toBe('2026-12-02T11:05:00.000Z');
    expect(parseVnTime('2026-12-02T18:05:30+07:00').toISOString()).toBe('2026-12-02T11:05:30.000Z');
    expect(parseVnTime('2026-12-02T11:05:00Z').toISOString()).toBe('2026-12-02T11:05:00.000Z');
  });
  it('không có offset thì coi là giờ VN', () => {
    expect(parseVnTime('2026-12-02T18:05').toISOString()).toBe('2026-12-02T11:05:00.000Z');
  });
  it('báo lỗi rõ khi sai định dạng', () => {
    expect(() => parseVnTime('hôm qua')).toThrow(/Giờ không hợp lệ/);
    expect(() => parseVnTime('')).toThrow(/Giờ không hợp lệ/);
    expect(() => parseVnTime(undefined)).toThrow(/Giờ không hợp lệ/);
    expect(() => parseVnTime('2026-13-45T99:99')).toThrow(/Giờ không hợp lệ/);
    expect(() => parseVnTime('2026-02-31T10:00')).toThrow(/Giờ không hợp lệ/);
    expect(() => parseVnTime('2026-02-29T10:00')).toThrow(/Giờ không hợp lệ/); // 2026 không nhuận
    expect(() => parseVnTime('2026-04-31T10:00+07:00')).toThrow(/Giờ không hợp lệ/);
    expect(parseVnTime('2028-02-29T10:00').toISOString()).toBe('2028-02-29T03:00:00.000Z');
  });
});

describe('định dạng giờ VN', () => {
  const d = new Date('2026-12-02T17:30:15Z'); // 03/12 00:30 giờ VN
  it('formatVnIso', () => expect(formatVnIso(d)).toBe('2026-12-03T00:30:15+07:00'));
  it('formatVnShort', () => expect(formatVnShort(d)).toBe('03/12 00:30'));
  it('vnDayKey qua nửa đêm UTC', () => {
    expect(vnDayKey(d)).toBe('2026-12-03');
    expect(vnDayKey(new Date('2026-12-02T16:59:59Z'))).toBe('2026-12-02');
  });
  it('vnDayRange: 00:00→00:00 giờ VN', () => {
    const [a, b] = vnDayRange('2026-12-02');
    expect(a.toISOString()).toBe('2026-12-01T17:00:00.000Z');
    expect(b.toISOString()).toBe('2026-12-02T17:00:00.000Z');
  });
});
