// Đọc/sửa body Issue #47 "Sổ phiên PM" theo cấu trúc cố định. Thuần (chuỗi vào, chuỗi ra), không gọi mạng.
// Quy tắc an toàn: mỗi hàm sửa đều đọc lại kết quả bằng parseRegistry; nếu không đọc được thì ném lỗi
// và KHÔNG trả body hỏng (để pm-registry không bao giờ ghi đè #47 bằng nội dung sai).
import { PmError } from './errors.mjs';
import { parseVnTime } from './time.mjs';

export const HISTORY_MAX = 20;

const ROLE_LABEL = { 'pm-truc': 'PM trực', 'pm-chat': 'PM chat', 'khoi-tao': 'Khởi tạo' };
// Vai tùy chọn: sổ cũ chưa có dòng thì coi là chưa có phiên (set-fixed lần đầu chèn dòng ngay sau PM chat).
const OPTIONAL_ROLES = { 'khoi-tao': 'Sonnet' };
const SESSION_RE = /^session_[A-Za-z0-9]+$/;
const SECTIONS = ['Phiên cố định', 'Phiên việc đang mở', 'Lịch sử'];

const splitLines = (body) => body.split(/\r?\n/);
const eolOf = (body) => (body.includes('\r\n') ? '\r\n' : '\n');
const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const row = (values) => `| ${values.join(' | ')} |`;
const isSep = (line) => /^\|[\s:|-]+\|?$/.test(line.trim()) && line.includes('-');

/** Tìm [start, end) (chỉ số dòng, không gồm dòng tiêu đề) của từng mục `## ...`. */
function locate(lines) {
  const heads = lines.map((l, i) => ({ l, i })).filter((x) => /^##\s/.test(x.l));
  const out = {};
  for (const name of SECTIONS) {
    const k = heads.findIndex((h) => h.l.replace(/^##\s+/, '').startsWith(name));
    if (k < 0) throw new PmError(`Không đọc được sổ phiên #47: thiếu mục "## ${name}"`);
    const end = k + 1 < heads.length ? heads[k + 1].i : lines.length;
    out[name] = { start: heads[k].i + 1, end };
  }
  return out;
}

/** Vị trí bảng trong mục: header, separator, các dòng dữ liệu (chỉ số tuyệt đối). */
function tableIn(lines, sec, name) {
  const idx = [];
  for (let i = sec.start; i < sec.end; i++) if (lines[i].trim().startsWith('|')) idx.push(i);
  if (idx.length < 2 || !isSep(lines[idx[1]])) throw new PmError(`Không đọc được sổ phiên #47: mục "${name}" không có bảng đúng dạng`);
  return { header: idx[0], sep: idx[1], rows: idx.slice(2) };
}

function findFixedLine(lines, sec, label) {
  for (let i = sec.start; i < sec.end; i++) {
    const m = new RegExp(`^-\\s*${label}:\\s*\`?(session_[A-Za-z0-9]+)\`?\\s*(?:\\(([^)]*)\\))?`).exec(lines[i].trim());
    if (m) return { i, session: m[1], model: m[2] ?? '' };
  }
  return null;
}

function parseFixedLine(lines, sec, label) {
  const f = findFixedLine(lines, sec, label);
  if (f) return f;
  throw new PmError(`Không đọc được sổ phiên #47: thiếu dòng phiên cố định "${label}"`);
}

// Dòng tùy chọn trong mục "Phiên cố định": phiên PM chat cũ đã được thay, chờ PM trực archive (phiên con bị chặn
// archive phiên cha, nên phiên PM chat cũ ghi sổ cho phiên mới và PM trực archive phiên cũ ở nhịp sau).
const PENDING_LABEL = 'Chờ archive';
const PENDING_RE = new RegExp(`^-\\s*${PENDING_LABEL}:`);

function pendingLine(lines, sec) {
  for (let i = sec.start; i < sec.end; i++) {
    if (PENDING_RE.test(lines[i].trim())) return { i, sessions: lines[i].match(/session_[A-Za-z0-9]+/g) ?? [] };
  }
  return null;
}
const pendingText = (sessions) => `- ${PENDING_LABEL}: ${sessions.map((x) => `\`${x}\``).join(', ')}`;

/** Ghi lại danh sách chờ archive (rỗng thì xóa dòng); thiếu dòng thì chèn ngay sau dòng PM chat. */
function writePending(lines, sec, sessions) {
  const cur = pendingLine(lines, sec);
  if (cur && !sessions.length) lines.splice(cur.i, 1);
  else if (cur) lines[cur.i] = pendingText(sessions);
  else if (sessions.length) lines.splice(parseFixedLine(lines, sec, ROLE_LABEL['pm-chat']).i + 1, 0, pendingText(sessions));
}

const PO_HEAD = 'Đã báo PO';

/** Mục tùy chọn "## Đã báo PO ...": chưa có thì coi là rỗng. */
function poSection(lines) {
  const k = lines.findIndex((l) => /^##\s/.test(l) && l.replace(/^##\s+/, '').startsWith(PO_HEAD));
  if (k < 0) return null;
  let end = lines.findIndex((l, i) => i > k && /^##\s/.test(l));
  if (end < 0) end = lines.length;
  return { start: k + 1, end, head: k };
}

const issueNum = (c) => Number(/#?(\d+)/.exec(c)?.[1]);

export function parseRegistry(body) {
  if (typeof body !== 'string' || !body.trim()) throw new PmError('Không đọc được sổ phiên #47: body rỗng');
  const lines = splitLines(body);
  const s = locate(lines);
  const fixedSec = s['Phiên cố định'];
  const fx = (role) => {
    const f = parseFixedLine(lines, fixedSec, ROLE_LABEL[role]);
    return { session: f.session, model: f.model };
  };
  const open = tableIn(lines, s['Phiên việc đang mở'], 'Phiên việc đang mở');
  const hist = tableIn(lines, s['Lịch sử'], 'Lịch sử');
  return {
    fixed: {
      pmTruc: fx('pm-truc'),
      pmChat: fx('pm-chat'),
      khoiTao: (() => {
        const f = findFixedLine(lines, fixedSec, ROLE_LABEL['khoi-tao']);
        return f ? { session: f.session, model: f.model } : null;
      })(),
      pendingArchive: pendingLine(lines, fixedSec)?.sessions ?? [] },
    rows: open.rows.map((i) => {
      const c = cells(lines[i]);
      return { issue: issueNum(c[0]), session: c[1] ?? '', model: c[2] ?? '', openedAt: c[3] ?? '', pr: c[4] ?? '', status: c[5] ?? '' };
    }),
    poNotified: (() => {
      const sec = poSection(lines);
      if (!sec) return [];
      const rows = [];
      for (let i = sec.start; i < sec.end; i++) {
        if (!lines[i].trim().startsWith('|') || isSep(lines[i])) continue;
        const c = cells(lines[i]);
        if (/^#\d+$/.test(c[0] ?? '')) rows.push({ number: issueNum(c[0]), at: c[1] ?? '' });
      }
      return rows;
    })(),
    history: hist.rows.map((i) => {
      const c = cells(lines[i]);
      return { issue: issueNum(c[0]), session: c[1] ?? '', pr: c[2] ?? '', archivedAt: c[3] ?? '' };
    }),
  };
}

/** Áp `edit(lines, sections)` lên body, giữ kiểu xuống dòng, rồi kiểm tra lại kết quả đọc được. */
function mutate(body, edit) {
  parseRegistry(body);
  const eol = eolOf(body);
  const lines = splitLines(body);
  const result = edit(lines, locate(lines));
  const out = lines.join(eol);
  parseRegistry(out);
  return result === undefined ? out : { ...result, body: out };
}

function findRow(lines, sec, name, issue) {
  const t = tableIn(lines, sec, name);
  const at = t.rows.find((i) => issueNum(cells(lines[i])[0]) === issue);
  if (at === undefined) throw new PmError(`Issue #${issue} không có trong bảng "${name}"`);
  return { ...t, at };
}

const badCell = (v) => /[|\r\n]/.test(String(v));

export function addSession(body, { issue, session, model, openedAt, pr = '—', status = 'đang làm' }) {
  if (!Number.isInteger(issue) || issue <= 0) throw new PmError(`Số Issue không hợp lệ: ${issue}`);
  if (!SESSION_RE.test(session ?? '')) throw new PmError(`ID phiên không hợp lệ: ${session}`);
  if (!['sonnet', 'opus'].includes(model)) throw new PmError(`model phải là sonnet hoặc opus, nhận: ${model}`);
  if ([openedAt, pr, status].some(badCell) || !openedAt) throw new PmError('Giá trị ô bảng không hợp lệ (rỗng hoặc có ký tự | / xuống dòng)');
  return mutate(body, (lines, s) => {
    const t = tableIn(lines, s['Phiên việc đang mở'], 'Phiên việc đang mở');
    if (t.rows.some((i) => issueNum(cells(lines[i])[0]) === issue)) throw new PmError(`Issue #${issue} đã có phiên đang mở (mỗi Issue chỉ một phiên)`);
    const after = t.rows.length ? t.rows.at(-1) : t.sep;
    lines.splice(after + 1, 0, row([`#${issue}`, session, model, openedAt, pr, status]));
  });
}

export function updateSession(body, issue, { pr, status }) {
  if ([pr, status].some((v) => v !== undefined && badCell(v))) throw new PmError('Giá trị ô bảng không hợp lệ');
  return mutate(body, (lines, s) => {
    const f = findRow(lines, s['Phiên việc đang mở'], 'Phiên việc đang mở', issue);
    const c = cells(lines[f.at]);
    if (pr !== undefined) c[4] = pr;
    if (status !== undefined) c[5] = status;
    lines[f.at] = row(c);
  });
}

export function archiveSession(body, issue, { pr, at }) {
  if (!at || [pr, at].some((v) => v !== undefined && badCell(v))) throw new PmError('Giờ archive hoặc PR không hợp lệ');
  return mutate(body, (lines, s) => {
    const f = findRow(lines, s['Phiên việc đang mở'], 'Phiên việc đang mở', issue);
    const c = cells(lines[f.at]);
    lines.splice(f.at, 1);
    // Mục sau bị dịch 1 dòng: tính lại vị trí.
    const h = tableIn(lines, locate(lines)['Lịch sử'], 'Lịch sử');
    const last = h.rows.length ? h.rows.at(-1) : h.sep;
    lines.splice(last + 1, 0, row([`#${issue}`, c[1], pr ?? c[4], at]));
    const h2 = tableIn(lines, locate(lines)['Lịch sử'], 'Lịch sử');
    const extra = h2.rows.length - HISTORY_MAX;
    if (extra > 0) lines.splice(h2.rows[0], extra);
  });
}

export function setFixedSession(body, role, session) {
  if (!ROLE_LABEL[role]) throw new PmError(`vai trò phải là pm-truc, pm-chat hoặc khoi-tao, nhận: ${role}`);
  if (!SESSION_RE.test(session ?? '')) throw new PmError(`ID phiên không hợp lệ: ${session}`);
  return mutate(body, (lines, s) => {
    const sec = s['Phiên cố định'];
    const f = OPTIONAL_ROLES[role] ? findFixedLine(lines, sec, ROLE_LABEL[role]) : parseFixedLine(lines, sec, ROLE_LABEL[role]);
    if (!f) {
      lines.splice(parseFixedLine(lines, sec, ROLE_LABEL['pm-chat']).i + 1, 0, `- ${ROLE_LABEL[role]}: \`${session}\` (${OPTIONAL_ROLES[role]})`);
      return;
    }
    lines[f.i] = lines[f.i].replace(f.session, session);
    // PM chat / PM trực: phiên cũ vào "Chờ archive" (phiên mới do phiên Khởi tạo tạo, phiên cũ không phải tổ tiên của nó);
    // PM trực archive qua pm-tick khi phiên cũ không còn chạy. Khởi tạo cũ là tổ tiên của PM chat/PM trực (phiên con
    // không được archive tổ tiên), nên KHÔNG vào danh sách: phiên Khởi tạo mới (phiên gốc) tự archive nó ở lượt đầu.
    if (role === 'khoi-tao') return;
    const pending = (pendingLine(lines, sec)?.sessions ?? []).filter((x) => x !== session);
    if (f.session !== session && !pending.includes(f.session)) pending.push(f.session);
    writePending(lines, sec, pending);
  });
}

/** PM trực đã archive phiên PM chat cũ: bỏ nó khỏi danh sách chờ archive (không có thì giữ nguyên body). */
export function clearPendingArchive(body, session) {
  if (!SESSION_RE.test(session ?? '')) throw new PmError(`ID phiên không hợp lệ: ${session}`);
  if (!parseRegistry(body).fixed.pendingArchive.includes(session)) return body;
  return mutate(body, (lines, s) => {
    const sec = s['Phiên cố định'];
    writePending(lines, sec, pendingLine(lines, sec).sessions.filter((x) => x !== session));
  });
}

/** Ghi mốc đã báo PO cho Issue/PR needs-po: `set` thêm/cập nhật, `clear` xóa số đã hết needs-po. */
export function setPoNotified(body, { set = [], clear = [] }) {
  for (const x of set) parseVnTime(x.at);
  if (!set.length && !clear.length) return body;
  return mutate(body, (lines) => {
    const cur = new Map(parseRegistry(lines.join('\n')).poNotified.map((x) => [x.number, x.at]));
    for (const n of clear) cur.delete(n);
    for (const x of set) cur.set(x.number, x.at);
    const table = [`## ${PO_HEAD} (needs-po)`, '| Mục | Báo lúc |', '|---|---|', ...[...cur].sort((a, b) => a[0] - b[0]).map(([n, at]) => row([`#${n}`, at])), ''];
    const sec = poSection(lines);
    if (sec) { lines.splice(sec.head, sec.end - sec.head, ...table); return; }
    // Chưa có mục: chèn trước dòng "---" cuối (chân trang), nếu không có thì thêm vào cuối.
    const foot = lines.map((l, i) => (l.trim() === '---' ? i : -1)).filter((i) => i >= 0).at(-1);
    lines.splice(foot ?? lines.length, 0, ...table);
  });
}
