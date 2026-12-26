import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { rejectUnknownArgs } from '../scripts/lib/cli.mjs';
import { PmError } from '../scripts/lib/errors.mjs';

describe('rejectUnknownArgs', () => {
  it('cho qua khi không có tham số', () => {
    expect(() => rejectUnknownArgs('pm-tick', [], [])).not.toThrow();
  });
  it('cho qua tham số được phép', () => {
    expect(() => rejectUnknownArgs('pm-deadlines', ['--dry-run'], ['--dry-run'])).not.toThrow();
  });
  it('chặn tham số lạ (vd --help) bằng PmError nêu tên tham số', () => {
    expect(() => rejectUnknownArgs('pm-tick', ['--help'], [])).toThrow(PmError);
    expect(() => rejectUnknownArgs('pm-tick', ['--help'], [])).toThrow(/--help/);
  });
});

describe('CLI thật không chạy khi có tham số lạ', () => {
  for (const [script, arg] of [['pm-tick', '--help'], ['pm-deadlines', '-h'], ['pm-run', '--help'], ['pm-handover', '--help']]) {
    it(`${script} ${arg} thoát mã 1, không gọi GitHub`, () => {
      let code = 0; let out = '';
      try {
        execFileSync('node', [`scripts/${script}.mjs`, arg], { env: { PATH: process.env.PATH, GH_TOKEN: '' }, encoding: 'utf8', stdio: 'pipe' });
      } catch (e) { code = e.status; out = e.stdout; }
      expect(code).toBe(1);
      expect(JSON.parse(out)).toMatchObject({ ok: false });
      expect(JSON.parse(out).error).toMatch(arg);
    });
  }
});
