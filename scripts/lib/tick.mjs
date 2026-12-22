// Một nhịp của PM trực (Issue #82, D-031): quét → test (≤ 4 PR) → merge → nhắc hạn (mỗi giờ) → tổng kết (một lần/ngày)
// → báo cáo cho PO + danh sách phiên cần mở. Phần điều phối thuần: mọi tác động ra ngoài đi qua `deps` (để test thứ tự,
// giới hạn, chống mở trùng). Các script con (pm-scan, pm-gate, pm-deadlines, pm-daily) giữ làm thư viện.
import { vnDayKey } from './time.mjs';
import { RULE_REPORT_ISSUE } from './gh.mjs';
import { MAX_BATCH } from './gate-batch.mjs';

export const MAX_TESTS_PER_TICK = 4; // PO 10/12: test nhiều PR hơn mỗi nhịp; TICK_TEST_BUDGET_MS vẫn chặn tổng
/** Số lần tối đa nhắn "làm tiếp" vào một phiên kẹt trước khi báo PO (PO 09/12). */
export const MAX_WAKES = 2;
// Ngân sách test cả nhịp (05/12: bộ e2e 324 test mất 10–13 phút ở phiên PM trực, ngân sách 800 giây/PR bị cắt).
// Nhịp 1 giờ (phút 15; PO 10/12), chạy nền với timeout 55 phút (Bash nền mặc định dừng ở 30 phút): tổng thời gian test ≤ 2700 giây (45 phút, chừa ~10 phút cho quét, merge, nhắc hạn); mỗi PR ≤ 1800 giây; còn < 1500 giây thì để nhịp sau (17/12: 431 test mất 16–20 phút; 18/12: ~490 test ~20 phút, PR thứ hai nhận 1282 giây cho Playwright thì bị cắt giữa chừng, phí cả lượt).
export const TICK_TEST_BUDGET_MS = 2_700_000;
export const MAX_TEST_MS = 1_800_000; // 17/12: bộ e2e ~18–20 phút trong sandbox (431 test), 20 phút làm PR #303 hết giờ
export const MIN_TEST_MS = 1_500_000;
/** Lý do `wait` của cổng (gate.mjs) mà không script nào xử lý tiếp: PM chat phải làm tay. */
const NEEDS_PM_CHAT = /PM (xem|kiểm) tay|PM xử lý trong phiên PM/;
const MODEL_NAME = { opus: 'Opus', sonnet: 'Sonnet' };
const errText = (e) => String(e?.message ?? e);

/**
 * @returns {Promise<{ok:true, report:string, po_lines:string[], session_messages:object[], sessions_to_open:object[], archive:object[], merged:number[], tested:number[], steps:object}>}
 * `report` = nội dung PM trực in nguyên văn cho PO (rỗng thì không in gì). Mỗi mục `sessions_to_open` / `archive` có `confirm`:
 * lệnh PM trực chạy SAU khi create_session / archive_session thành công.
 */
export async function runTick({ now = new Date(), deps }) {
  const poLines = [];
  const pmChatLines = []; // PM trực gửi từng dòng vào phiên PM chat (send_message)
  const steps = {};
  const guard = async (what, fn) => {
    try { return await fn(); } catch (e) { poLines.push(`Lỗi hệ thống: ${what}: ${errText(e)}`); return undefined; }
  };

  // 1. Quét (lỗi quét/gate là lỗi cả nhịp: ném lên cliMain, PM trực in "Lỗi hệ thống").
  const scan = await deps.scan();
  await guard('ghi sổ #47', () => deps.applyScan(scan));
  poLines.push(...(scan.needs_po ?? []).filter((n) => n.notify).map((n) => n.line));
  let gate = await deps.gate();

  // 2. Việc nhắc/giao lại không tốn test: conflict, sửa .github/, PR dev CẦN SỬA 3 lần, PR PM CẦN SỬA 3 lần.
  const sessions = [];
  for (const a of gate.actions) {
    if (a.action === 'conflict' || a.action === 'notify') await guard(`nhắc PR #${a.pr}`, () => deps.notify(a.pr));
    // Nhận lại: chỉ gắn nhãn pm-viec; phiên việc cho PR do pm-scan đưa vào needs_session (ghi sổ #47 sau khi mở được).
    else if (a.action === 'takeover') await guard(`PM nhận lại PR #${a.pr}`, () => deps.takeover(a.pr));
    else if (a.action === 'ask_po') {
      const ok = await guard(`hỏi PO về PR #${a.pr}`, async () => { await deps.marker(a.pr, `<!-- pm-ask-po sha=${a.head} -->`); return true; });
      if (ok) poLines.push(`Cần anh quyết: ${a.reason} (PM trực dừng duyệt PR này tới khi PO trả lời bằng /review)`);
    }
  }

  // 3–4. Merge và test xen kẽ (04/12: PR đã ĐẠT chờ 2 nhịp vì mỗi merge làm PR kia phải test lại).
  //   - Merge ngay PR đã sẵn sàng (runMerge tự kiểm lại điều kiện); main đổi thì đọc lại cổng trước khi chọn PR test.
  //   - Tối đa 4 PR test mỗi nhịp; ưu tiên PR đã review ĐẠT, chỉ cần test lại vì main đổi; sau đó cũ nhất trước.
  //   - Test xong PR nào thì đọc lại cổng và merge ngay, để PR kế tiếp được test trên main mới.
  //   - Đọc lại cổng sau khi đã merge có guard: lỗi thì báo "Lỗi hệ thống", dừng test nhưng vẫn giữ kết quả merge (review PR #22).
  const merged = [];
  const attempted = new Set(); // mỗi PR thử merge một lần mỗi nhịp
  const mergeReady = async () => {
    for (const a of gate.actions.filter((x) => x.action === 'merge' && !attempted.has(x.pr))) {
      attempted.add(a.pr);
      const r = await guard(`merge PR #${a.pr}`, () => deps.merge(a.pr));
      if (r?.merged) merged.push(a.pr);
      if (r?.merged && r.ruleChange) poLines.push(`Luật đã đổi: PR #${a.pr} ${r.ruleChange.title} (Opus duyệt) — xem #${RULE_REPORT_ISSUE}`);
      if (r?.merged && r.reportError) poLines.push(`Lỗi hệ thống: không đăng được PR #${a.pr} lên #${RULE_REPORT_ISSUE} (${r.reportError}) — PM chat đăng tay`);
    }
  };
  const regate = async () => {
    const next = await guard('đọc lại cổng', () => deps.gate());
    if (next) gate = next;
    return Boolean(next);
  };
  const actionOf = (n) => gate.actions.find((a) => a.pr === n)?.action;

  await mergeReady();
  let gateOk = true;
  if (merged.length && gate.actions.some((a) => a.action === 'test')) gateOk = await regate();

  const tested = [];
  const clock = deps.clock ?? (() => Date.now());
  const testStart = clock();
  // Test gộp (PO 22/12): ≥ 2 PR đã đủ duyệt, chỉ thiếu test → một lượt chung, xanh thì merge cả nhóm. Đỏ thì cổng loại các head đó
  // khỏi nhóm (dấu pm-batch-failed) và vòng test riêng bên dưới, hoặc nhịp sau, tìm ra PR gây lỗi.
  const group = gateOk ? (gate.batch ?? []).slice(0, MAX_BATCH) : [];
  if (group.length >= 2) {
    const names = group.map((n) => `#${n}`).join(', ');
    const r = await guard(`test gộp ${names}`, () => deps.batch(group, MAX_TEST_MS));
    if (r?.result === 'PASS') tested.push(...group);
    merged.push(...(r?.merged ?? []));
    if (r?.alert) poLines.push(`Lỗi hệ thống: test gộp: ${r.alert}`);
    if (r?.result === 'PASS' && r.reason) poLines.push(`Lỗi hệ thống: test gộp ${names} xanh nhưng không merge được: ${r.reason} (nhịp sau test lại)`);
    for (const x of r?.reportErrors ?? []) poLines.push(`Lỗi hệ thống: không đăng được PR #${x.pr} lên #${RULE_REPORT_ISSUE} (${x.error}) — PM chat đăng tay`);
    for (const c of r?.ruleChanges ?? []) poLines.push(`Luật đã đổi: PR #${c.pr} ${c.title} (Opus duyệt) — xem #${RULE_REPORT_ISSUE}`);
    gateOk = await regate();
    if (gateOk) await mergeReady();
  }

  const isReady = (a) => /^main đã đổi/.test(a.reason ?? '');
  const queue = gateOk ? gate.actions.filter((a) => a.action === 'test') : [];
  const toTest = [...queue.filter(isReady), ...queue.filter((a) => !isReady(a))].slice(0, MAX_TESTS_PER_TICK).map((a) => a.pr);
  for (const n of toTest) {
    if (actionOf(n) !== 'test') continue; // main vừa đổi: PR có thể đã conflict/chờ
    const left = TICK_TEST_BUDGET_MS - (clock() - testStart);
    if (left < MIN_TEST_MS) break; // không đủ giờ: nhịp sau test
    await guard(`test PR #${n}`, async () => { await deps.test(n, Math.min(MAX_TEST_MS, left)); tested.push(n); });
    if (!(await regate())) break;
    await mergeReady();
  }

  // 5. Phiên cần mở. Dấu "đã mở" do PM trực đăng SAU khi create_session thành công (lệnh `confirm`, thay <SESSION_ID>);
  //    mở hỏng thì không có dấu và nhịp sau tự đưa lại (D-032).
  const SID = '<SESSION_ID>';
  // PO 22/12: Opus xem hình trước cho PR hình của dev, dev kia vẫn chốt (D-040). Cổng tự tính từ dấu trên PR nên mở hỏng thì nhịp sau đưa lại.
  for (const a of (gate.prechecks ?? []).filter((x) => !merged.includes(x.pr))) {
    sessions.push({
      type: 'precheck', pr: a.pr, head: a.head, model: 'claude-opus-5-6', effort: 'low', title: `PM xem hình trước: PR #${a.pr}`, prompt: 'visual-precheck',
      confirm: `node scripts/pm-opened.mjs precheck --pr ${a.pr} --head ${a.head} --session ${SID}`,
    });
  }
  for (const a of gate.actions.filter((x) => x.action === 'review' && !merged.includes(x.pr))) {
    sessions.push({
      type: 'review', pr: a.pr, head: a.head, model: a.reviewer, effort: a.effort, title: `PM review ${MODEL_NAME[a.reviewer]}${a.visual ? ' (hình ảnh)' : ''}: PR #${a.pr}`, prompt: a.visual ? 'review-visual' : 'review',
      confirm: `node scripts/pm-opened.mjs review --pr ${a.pr} --head ${a.head} --reviewer ${a.reviewer} --session ${SID}`,
    });
  }
  for (const a of gate.actions.filter((x) => x.action === 'resolve_conflict')) {
    sessions.push({
      type: 'conflict', pr: a.pr, head: a.head, model: 'sonnet', title: `PM PR #${a.pr}: gỡ conflict`, prompt: 'conflict',
      confirm: `node scripts/pm-opened.mjs conflict --pr ${a.pr} --head ${a.head} --session ${SID}`,
    });
  }
  for (const i of (scan.needs_session ?? []).filter((x) => x.can_start)) {
    const pr = i.kind === 'pr';
    sessions.push({
      type: 'work', [pr ? 'pr' : 'issue']: i.number, model: 'sonnet', title: pr ? `PM PR #${i.number}: nhận lại` : `PM #${i.number}: ${i.title}`, prompt: pr ? 'takeover' : 'work',
      confirm: `node scripts/pm-registry.mjs add-session --issue ${i.number} --session ${SID} --model sonnet`,
    });
  }
  // Mỗi lần chỉ một phiên mốc sprint, theo thứ tự (09/12: sau đợt tạm dừng pm-tick mở S3, S4, S5 cùng lúc, review trùng nhau).
  for (const s of scan.sprint_review_due ?? []) {
    if (s.has_pr) break;
    const done = await guard(`đọc dấu mốc sprint ${s.sprint}`, () => deps.sprintDispatched(s.sprint));
    if (done !== false) break;
    sessions.push({
      type: 'sprint', sprint: s.sprint, version: s.version, model: 'sonnet', effort: 'high', title: `Mốc sprint ${s.sprint}`, prompt: 'sprint',
      confirm: `node scripts/pm-opened.mjs sprint --sprint ${s.sprint} --session ${SID}`,
    });
    break;
  }

  // Phiên review/mốc sprint đã xong việc → archive (PM trực kiểm get_session không còn chạy rồi mới archive, rồi chạy confirm).
  const doneSessions = (await guard('tìm phiên review/mốc sprint đã xong', () => deps.finishedSessions())) ?? [];

  // 6. Mỗi giờ (nhịp phút < 30, tức :15): nhắc hạn, và báo PO khi dev hết Issue chưa nhận trong sprint.
  if (now.getUTCMinutes() < 30) {
    steps.deadlines = await guard('nhắc hạn', () => deps.deadlines());
    poLines.push(...(steps.deadlines?.po_lines ?? []), ...(steps.deadlines?.errors ?? []).map((e) => `Lỗi hệ thống: nhắc hạn ${e}`));
    if (steps.deadlines?.nudge && !steps.deadlines.nudge.ok) poLines.push(`Lỗi hệ thống: nhắc dev (nudge.sh): ${(steps.deadlines.nudge.tail ?? []).slice(-1)[0] ?? 'lỗi'}`);
    if (scan.assign_work) poLines.push('Cần anh: hết việc trong sprint');
    // PR của PM conflict mà phiên gỡ (Sonnet) không xong sau 2 giờ → PM trực nhắn PM chat (send_message) mỗi giờ, không cần PO.
    for (const w of gate.waiting ?? []) {
      if (String(w.reason).startsWith('conflict với main: PR của PM, phiên gỡ chưa xong')) pmChatLines.push(`PR #${w.pr} của PM vẫn conflict với main sau 2 giờ (phiên gỡ Sonnet không xong): gỡ conflict theo docs/PM.md mục Sự cố và thay phiên`);
      // #374 (21/12) nằm im 10 giờ: PR cổng không tự xử lý thì phải có người nhận, nhắn PM chat mỗi giờ tới khi xong.
      else if (NEEDS_PM_CHAT.test(String(w.reason))) pmChatLines.push(`PR #${w.pr} cần PM chat xử lý tay, cổng tự động không chạy: ${w.reason}`);
    }
  }

  // 7. Tổng kết ngày: tick đầu tiên của ngày mới theo giờ VN, đúng một lần mỗi ngày (dấu trên #47).
  const dayKey = vnDayKey(now);
  const doneToday = await guard('đọc dấu tổng kết ngày', () => deps.dailyDone(dayKey));
  if (doneToday === false) {
    const r = await guard('tổng kết ngày', () => deps.daily());
    if (r?.lines?.length) {
      poLines.push(...r.lines);
      await guard('đăng dấu tổng kết ngày', () => deps.markDaily(dayKey));
    }
  }

  // 8. Verdict FAIL hoặc pm-test FAIL (17/12) trên head hiện tại của PR do phiên PM đang làm → PM trực send_message vào phiên đó (đăng ký theo dõi PR
  //    không đánh thức phiên với bình luận của chính tài khoản PM, PO 04/12). Gửi xong mới chạy `confirm` (dấu trên PR).
  const relays = (await guard('tìm verdict FAIL cần chuyển vào phiên', () => deps.failRelays())) ?? [];
  const sessionMessages = relays.map((r) => ({
    session: r.session, pr: r.pr,
    message: `PM trực: PR #${r.pr} có ${r.kind === 'test' ? 'pm-test FAIL (test cổng merge đỏ)' : 'verdict FAIL'} trên head ${String(r.head).slice(0, 7)}: ${r.url}. Đăng ký theo dõi PR không báo kết quả này cho bạn. Đọc kết quả, ${r.kind === 'test' ? 'tái hiện test đỏ trên bản gộp main, tìm nguyên nhân gốc (không skip, không chờ cố định), sửa' : 'sửa đúng các lỗi chặn merge'} (TDD), npm run check + npm run test:e2e xanh, push lên chính nhánh của PR (không force-push), bình luận tóm tắt.`,
    confirm: `node scripts/pm-opened.mjs relayed --pr ${r.pr} --head ${r.head} --session ${r.session}`,
  }));

  // 8b. "Hỏi PM:" (PO 18/12): câu hỏi của dev / Claude Duet trên Issue/PR chưa có "Trả lời PM:" → PM chat (mới, nhắc lại sau 2 giờ);
  //     sau 4 giờ báo PO. Mỗi giờ (:15); cửa sổ tuổi câu hỏi trong scripts/lib/questions.mjs bảo đảm mỗi mốc báo một lần.
  if (now.getUTCMinutes() < 30) {
    const asks = (await guard('đọc câu hỏi "Hỏi PM:"', () => deps.questions())) ?? [];
    const hint = 'Trả lời bằng bình luận bắt đầu "Trả lời PM:" trên cùng Issue/PR.';
    for (const q of asks) {
      if (q.stage === 'po') poLines.push(`Cần anh quyết: câu hỏi trên #${q.issue} (${q.author}) chưa được PM trả lời sau 4 giờ: ${q.url}`);
      else pmChatLines.push(`PM trực chuyển: ${q.stage === 'remind' ? '(nhắc lại, chưa trả lời sau 2 giờ) ' : ''}Hỏi PM trên #${q.issue} (${q.author}): ${q.text} — ${q.url}. ${hint}`);
    }
  }

  // 9. PO có thể vắng (PO 04/12): mỗi giờ (mỗi nhịp, phút 15) chuyển dòng "Lỗi hệ thống" / "Cần anh quyết" sang PM chat để PM chat
  //    tự kiểm và sửa; vẫn giữ trong báo cáo PO. Lỗi kéo dài lặp lại ở nhịp giờ sau, lỗi thoáng qua thì bỏ.
  if (now.getUTCMinutes() < 30) {
    pmChatLines.push(...poLines.filter((l) => /^(Lỗi hệ thống|Cần anh quyết):/.test(l)).map((l) => `PM trực chuyển: ${l}`));
  }

  // 10. Phiên kẹt (PO 09/12): hết hạn mức giữa lượt thì phiên việc/mốc sprint không tự chạy lại. Mỗi giờ (:15) đưa danh sách
  //     phiên đang mở; PM trực get_session từng phiên, chỉ phiên có lượt cuối lỗi (status_bucket failed) mới nhắn `message`
  //     rồi chạy `confirm`; `exhausted` (đã nhắn MAX_WAKES lần) thì báo PO thay vì nhắn.
  const wakeCheck = [];
  if (now.getUTCMinutes() < 30) {
    const list = (await guard('đọc phiên cần kiểm kẹt', () => deps.wakeCandidates())) ?? [];
    for (const w of list) {
      wakeCheck.push({
        session: w.session, label: w.label, exhausted: (w.woken ?? 0) >= MAX_WAKES,
        message: 'PM trực: lượt trước của phiên này dừng giữa chừng (thường do hết hạn mức). Hạn mức đã mở lại: commit + push phần đang làm, rồi làm tiếp đúng việc đang dở theo prompt ban đầu.',
        confirm: `node scripts/pm-opened.mjs woke --session ${w.session}`,
      });
    }
  }

  const archive = [
    ...(scan.archive ?? []).map((a) => ({ ...a, confirm: `node scripts/pm-registry.mjs archive --issue ${a.issue} --pr ${JSON.stringify(a.pr)}` })),
    ...doneSessions,
    // Phiên PM chat / PM trực cũ trong "Chờ archive" (PM trực archive khi phiên cũ không còn chạy).
    ...(scan.fixed_archive ?? []).map((a) => ({ type: 'fixed', role: a.role, session: a.session, confirm: `node scripts/pm-registry.mjs archived-fixed --session ${a.session}` })),
  ];
  return { ok: true, report: poLines.join('\n'), po_lines: poLines, pm_chat_lines: pmChatLines, session_messages: sessionMessages, sessions_to_open: sessions, archive, wake_check: wakeCheck, merged, tested, steps };
}
