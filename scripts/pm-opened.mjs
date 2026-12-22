#!/usr/bin/env node
// PM trực chạy lệnh này NGAY SAU khi create_session / archive_session thành công (D-032). Chưa có dấu thì nhịp sau
// pm-tick tự đưa lại phiên vào sessions_to_open, nên mở hỏng không bị khóa.
//   node scripts/pm-opened.mjs review   --pr N --head SHA --reviewer opus|sonnet --session session_X
//   node scripts/pm-opened.mjs precheck --pr N --head SHA --session session_X
//   node scripts/pm-opened.mjs conflict --pr N --head SHA --session session_X
//   node scripts/pm-opened.mjs sprint   --sprint S1 --session session_X
//   node scripts/pm-opened.mjs archived --session session_X
//   node scripts/pm-opened.mjs woke     --session session_X   (đã nhắn "làm tiếp" vào phiên kẹt)
//   node scripts/pm-opened.mjs relayed  --pr N --head SHA --session session_X   (đã send_message verdict hoặc pm-test FAIL vào phiên)
import { parseArgs } from 'node:util';
import { cliMain, isMain } from './lib/cli.mjs';
import { precheckOpenedMarkers, archivedMarker, conflictOpenedMarkers, reviewOpenedMarkers, sprintOpenedMarker, wokeMarker } from './lib/dispatch.mjs';
import { createClient, PmError, REPO } from './lib/gh.mjs';
import { relayedMarker } from './lib/relay.mjs';

const R = `repos/${REPO}`;
const REGISTRY = 47;
const OPTIONS = { pr: { type: 'string' }, head: { type: 'string' }, reviewer: { type: 'string' }, sprint: { type: 'string' }, session: { type: 'string' } };
const comment = (client, n, text, marker) => client.post(`${R}/issues/${n}/comments`, `${text}\n\n${marker}\n— PM (Claude)`);

export async function runOpened(argv, { client = createClient() } = {}) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (e) {
    throw new PmError(`Tham số không hợp lệ: ${e.message}`);
  }
  const [cmd] = parsed.positionals;
  const v = parsed.values;
  if (cmd === 'review') {
    const m = reviewOpenedMarkers({ pr: v.pr, head: v.head, reviewer: v.reviewer, session: v.session });
    // #47 trước: lỗi giữa hai bước thì phiên vẫn nằm trong danh sách archive (review pm-skill#1).
    await comment(client, REGISTRY, `Đã mở phiên review PR #${Number(v.pr)}.`, m.registry);
    await comment(client, Number(v.pr), `PM trực đã mở phiên review ${v.reviewer === 'opus' ? 'Opus' : 'Sonnet'} cho commit này.`, m.pr);
  } else if (cmd === 'precheck') {
    const m = precheckOpenedMarkers({ pr: v.pr, head: v.head, session: v.session });
    await comment(client, REGISTRY, `Đã mở phiên xem hình trước PR #${Number(v.pr)}.`, m.registry);
    await comment(client, Number(v.pr), 'PM trực đã mở phiên xem hình trước cho commit này (chỉ góp ý, không thay dòng DUYỆT của dev).', m.pr);
  } else if (cmd === 'conflict') {
    const m = conflictOpenedMarkers({ pr: v.pr, head: v.head, session: v.session });
    await comment(client, REGISTRY, `Đã mở phiên gỡ conflict PR #${Number(v.pr)}.`, m.registry);
    await comment(client, Number(v.pr), 'PM trực đã mở phiên gỡ conflict với `main` cho commit này.', m.pr);
  } else if (cmd === 'sprint') {
    await comment(client, REGISTRY, `Đã mở phiên Opus cho mốc sprint ${v.sprint}.`, sprintOpenedMarker({ sprint: v.sprint, session: v.session }));
  } else if (cmd === 'archived') {
    await comment(client, REGISTRY, 'Đã archive phiên.', archivedMarker(v.session));
  } else if (cmd === 'woke') {
    await comment(client, REGISTRY, 'Đã nhắn phiên kẹt làm tiếp.', wokeMarker(v.session));
  } else if (cmd === 'relayed') {
    if (!/^[1-9]\d*$/.test(String(v.pr))) throw new PmError(`Giá trị không hợp lệ: --pr ${v.pr}`);
    await comment(client, Number(v.pr), 'PM trực đã chuyển kết quả FAIL của commit này vào phiên đang làm PR.', relayedMarker({ head: v.head, session: v.session }));
  } else {
    throw new PmError(`Lệnh không hợp lệ: ${cmd ?? '(trống)'}. Dùng review, precheck, conflict, sprint, archived, woke hoặc relayed`);
  }
  return { ok: true, action: cmd, session: v.session };
}

if (isMain(import.meta.url)) await cliMain('pm-opened', () => runOpened(process.argv.slice(2)));
