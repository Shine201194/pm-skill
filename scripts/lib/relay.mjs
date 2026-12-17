// Chuyển verdict FAIL và pm-test FAIL (17/12) vào phiên đang làm PR (PO 04/12). Đăng ký theo dõi PR (subscribe_pr_activity) KHÔNG đánh thức phiên
// khi verdict là bình luận thường do chính tài khoản PM đăng (mọi phiên PM dùng chung tài khoản PO): phiên việc nằm chờ
// 40–60 phút (#110, #131, #139). Nên pm-tick tìm verdict FAIL trên head hiện tại, khớp với phiên trong sổ #47, và PM trực
// send_message vào phiên đó; dấu `pm-fail-relayed` trên PR để mỗi head chỉ nhắn một lần. Thuần, không gọi mạng.
import { isTrusted, parseMarkers } from './gate.mjs';
import { PmError } from './errors.mjs';

const SESSION = /^session_[A-Za-z0-9]+$/;
const SHA = /^[0-9a-f]{7,40}$/i;
const ts = (c) => new Date(c.created_at ?? 0).getTime();
const linked = (body) => new Set([...String(body ?? '').matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?) #(\d+)/gi)].map((m) => Number(m[1])));

export function relayedMarker({ head, session }) {
  if (!SHA.test(String(head)) || !SESSION.test(String(session))) throw new PmError(`Giá trị không hợp lệ: --head ${head} --session ${session}`);
  return `<!-- pm-fail-relayed sha=${head} session=${session} -->`;
}

/**
 * prs: [{number, headSha, body, comments}] (PR mở), rows: dòng "Phiên việc đang mở" của #47 ({issue, session}).
 * → [{pr, head, session, url, kind}]: verdict hoặc pm-test mới nhất trên head là FAIL (kind 'verdict' | 'test'; 17/12), phiên khớp (dòng ghi số PR khi PM nhận lại PR,
 * hoặc số Issue mà PR đóng), chưa có dấu đã nhắn cho head này.
 */
export function failRelays(prs, rows) {
  const out = [];
  for (const p of prs ?? []) {
    const head = p.headSha;
    if (!head) continue;
    // Mới nhất theo từng loại (verdict, pm-test) trên head; loại nào đang FAIL thì cần nhắn, lấy lần FAIL mới nhất.
    const latest = (kind) => (p.comments ?? [])
      .flatMap((c) => parseMarkers([c])[kind === 'verdict' ? 'verdicts' : 'tests'].filter((v) => v.sha === head).map((v) => ({ ...v, c, kind })))
      .reduce((a, b) => (!a || b.at >= a.at ? b : a), null);
    const last = [latest('verdict'), latest('test')].filter((x) => x?.result === 'FAIL').reduce((a, b) => (!a || b.at >= a.at ? b : a), null);
    if (!last) continue;
    const issues = linked(p.body);
    const row = (rows ?? []).find((r) => SESSION.test(String(r.session)) && (r.issue === p.number || issues.has(r.issue)));
    if (!row) continue;
    const done = (p.comments ?? []).some((c) => isTrusted(c) && ts(c) >= last.at && String(c.body ?? '').includes(`<!-- pm-fail-relayed sha=${head} `));
    if (done) continue;
    out.push({ pr: p.number, head, session: row.session, url: last.c.html_url ?? '', kind: last.kind });
  }
  return out;
}
