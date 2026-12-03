#!/usr/bin/env node
// Đọc/sửa Issue #47 "Sổ phiên PM" theo cấu trúc cố định. Claude KHÔNG sửa markdown #47 bằng tay nữa.
//
//   node scripts/pm-registry.mjs show
//   node scripts/pm-registry.mjs add-session --issue N --session session_X --model sonnet|opus [--opened "DD/MM HH:mm"]
//   node scripts/pm-registry.mjs update-session --issue N [--pr "#12"] [--status "chờ review"]
//   node scripts/pm-registry.mjs archive --issue N [--pr "#12 (merged)"] [--at "DD/MM HH:mm"]
//   node scripts/pm-registry.mjs set-fixed --role pm-truc|pm-chat --session session_X
//   node scripts/pm-registry.mjs po-notified --issues 44,46 [--clear 7,8] [--at ISO]   (ghi mốc đã báo PO; --clear xóa mục hết needs-po)
//   node scripts/pm-registry.mjs apply-scan --file scan.json|-      (ghi mốc đã báo PO từ scan, 1 lần ghi)
// Tuỳ chọn chung: --dry-run (không ghi, in body mới) · --body-file path (đọc/ghi file thay cho Issue #47)
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { cliMain, isMain, readStdin } from './lib/cli.mjs';
import { createClient, PmError, REPO } from './lib/gh.mjs';
import {
  addSession, archiveSession, parseRegistry, setFixedSession, setPoNotified, updateSession,
} from './lib/registry-doc.mjs';
import { formatVnIso, formatVnShort } from './lib/time.mjs';

const REGISTRY_ISSUE = 47;
const COMMANDS = ['show', 'add-session', 'update-session', 'archive', 'set-fixed', 'apply-scan', 'po-notified'];
const OPTIONS = {
  issue: { type: 'string' }, session: { type: 'string' }, model: { type: 'string' }, opened: { type: 'string' },
  pr: { type: 'string' }, status: { type: 'string' }, at: { type: 'string' }, role: { type: 'string' },
  file: { type: 'string' }, issues: { type: 'string' }, clear: { type: 'string' }, 'body-file': { type: 'string' }, 'dry-run': { type: 'boolean' }, force: { type: 'boolean' },
};

const norm = (s) => s.replace(/\r\n/g, '\n').trimEnd();

function needIssue(v) {
  const n = Number(v?.issue);
  if (!Number.isInteger(n) || n <= 0) throw new PmError('Thiếu hoặc sai --issue (cần số nguyên dương)');
  return n;
}

export async function runRegistry(argv, { client = createClient(), now = new Date(), fs, readInput = readStdin } = {}) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (e) {
    throw new PmError(`Tham số không hợp lệ: ${e.message}`);
  }
  const [cmd] = parsed.positionals;
  const v = parsed.values;
  if (!COMMANDS.includes(cmd)) throw new PmError(`Lệnh không hợp lệ: ${cmd ?? '(trống)'}. Dùng một trong: ${COMMANDS.join(', ')}`);

  const io = fs ?? { read: (p) => readFile(p, 'utf8'), write: (p, c) => writeFile(p, c, 'utf8') };
  const issuePath = `repos/${REPO}/issues/${REGISTRY_ISSUE}`;
  const body = v['body-file'] ? await io.read(v['body-file']) : (await client.get(issuePath))?.body;
  if (typeof body !== 'string') throw new PmError(`Issue #${REGISTRY_ISSUE} không có body`);

  if (cmd === 'show') return { ok: true, action: cmd, registry: parseRegistry(body) };

  const extra = {};
  let next;
  if (cmd === 'add-session') {
    const issue = needIssue(v);
    next = addSession(body, { issue, session: v.session, model: v.model, openedAt: v.opened ?? formatVnShort(now) });
  } else if (cmd === 'update-session') {
    next = updateSession(body, needIssue(v), { pr: v.pr, status: v.status });
  } else if (cmd === 'archive') {
    next = archiveSession(body, needIssue(v), { pr: v.pr, at: v.at ?? formatVnShort(now) });
  } else if (cmd === 'set-fixed') {
    next = setFixedSession(body, v.role, v.session);
  } else if (cmd === 'po-notified') {
    const nums = (t, opt) => {
      const a = String(t ?? '').split(',').map((x) => x.trim()).filter(Boolean).map(Number);
      if (a.some((n) => !Number.isInteger(n) || n <= 0)) throw new PmError(`--${opt} phải là danh sách số, ví dụ 44,46`);
      return a;
    };
    const set = nums(v.issues, 'issues');
    const clear = nums(v.clear, 'clear');
    if (!set.length && !clear.length) throw new PmError('po-notified cần --issues và/hoặc --clear (danh sách số, ví dụ 44,46)');
    const at = v.at ?? formatVnIso(now);
    next = setPoNotified(body, { set: set.map((number) => ({ number, at })), clear });
  } else {
    if (!v.file) throw new PmError('apply-scan cần --file scan.json (hoặc - để đọc từ stdin)');
    let scan;
    try {
      scan = JSON.parse(v.file === '-' ? await readInput() : await io.read(v.file));
    } catch (e) {
      throw new PmError(`apply-scan: không đọc được JSON của scan: ${e.message}`);
    }
    if (!scan || scan.ok === false) throw new PmError(`apply-scan: scan lỗi, không cập nhật #47${scan?.error ? ` (${scan.error})` : ''}`);
    if (!scan.scanned_at) throw new PmError('apply-scan: JSON scan thiếu scanned_at');
    // Không xóa dòng phiên việc ở đây: PM trực chạy `archive --issue N` SAU khi archive_session thành công (review pm-skill#1).
    next = setPoNotified(body, {
      set: (scan.needs_po ?? []).filter((n) => n.notify).map((n) => ({ number: n.number, at: scan.scanned_at })),
      clear: scan.po_clear ?? [],
    });
  }

  parseRegistry(next); // lớp kiểm tra cuối trước khi ghi
  if (v['dry-run']) return { ok: true, action: cmd, dryRun: true, body: next, ...extra };
  if (v['body-file']) {
    await io.write(v['body-file'], next);
  } else {
    const res = await client.patch(issuePath, next);
    if (typeof res?.body !== 'string' || norm(res.body) !== norm(next)) {
      // Phản hồi PATCH có thể lệch dù ghi đã thành công (gặp khi chạy thật 02/12): đọc lại #47 rồi so lần nữa.
      const reread = (await client.get(issuePath))?.body;
      if (typeof reread !== 'string' || norm(reread) !== norm(next)) {
        throw new PmError(`Ghi #${REGISTRY_ISSUE} xong nhưng nội dung GitHub lưu không khớp bản đã gửi; kiểm tra lại Issue bằng tay`);
      }
    }
  }
  return { ok: true, action: cmd, ...extra };
}

if (isMain(import.meta.url)) {
  await cliMain('pm-registry', () => runRegistry(process.argv.slice(2)));
}
