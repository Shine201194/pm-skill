// Nối `runTick` với thế giới thật (GitHub, các script con). Dấu trên Issue #47 giữ trạng thái giữa các nhịp:
//   <!-- pm-daily date=YYYY-MM-DD -->            đã tổng kết ngày (một lần mỗi ngày)
//   <!-- pm-session-open sprint S1 session=… -->  đã MỞ ĐƯỢC phiên mốc sprint (PM trực đăng sau create_session, D-032;
//                                                hết hiệu lực sau SPRINT_DISPATCH_HOURS để thử lại nếu phiên chết giữa chừng)
//   <!-- pm-session-open review pr=N sha=… -->    đã mở phiên review; <!-- pm-archived session=… --> đã archive
//   <!-- pm-woke session=… -->                    đã nhắn "làm tiếp" vào phiên kẹt (PO 09/12)
import { existsSync } from 'node:fs';
import { archiveCandidates, countWoke, parseOpened } from './dispatch.mjs';
import { parseMarkers, PM_ACCOUNT } from './gate.mjs';
import { REPO } from './gh.mjs';
import { collectGateInput, postMarker, runGate, runMerge, runNotify, runTakeover } from './gate-run.mjs';
import { fetchRegistryIssue } from './github-data.mjs';
import { parseRegistry } from './registry-doc.mjs';
import { failRelays } from './relay.mjs';
import { pendingQuestions } from './questions.mjs';
import { runCombined, runTest } from './gate-test.mjs';
import { runBatch } from './gate-batch.mjs';

export const SPRINT_DISPATCH_HOURS = 6;
/** Chỉ đọc bình luận #47 trong ngần này ngày (API trả cũ → mới; không lọc thì quá 1000 bình luận sẽ mất dấu mới). */
export const REGISTRY_WINDOW_DAYS = 7;
const R = `repos/${REPO}`;
const REGISTRY = 47;

const pmMarker = (comments, marker) => (comments ?? []).filter((c) => c.user?.login === PM_ACCOUNT && String(c.body ?? '').includes(marker));

/** `mods`: hàm của các script con, truyền vào để tránh vòng import và để test thay thế. */
export function realDeps({ client, now = new Date(), repoDir, mods, fileExists = existsSync }) {
  const since = encodeURIComponent(new Date(now.getTime() - REGISTRY_WINDOW_DAYS * 86400000).toISOString());
  const registryComments = () => client.getAll(`${R}/issues/${REGISTRY}/comments?since=${since}`, { maxPages: 10 });
  const post = (marker, text) => client.post(`${R}/issues/${REGISTRY}/comments`, `${text}\n\n${marker}\n— PM (Claude)`);
  return {
    scan: () => mods.runScan({ client, now }),
    applyScan: (scan) => mods.runRegistry(['apply-scan', '--file', '-'], { client, now, readInput: async () => JSON.stringify(scan) }),
    gate: () => runGate({ client, now }),
    notify: (number) => runNotify({ client, number, now }),
    takeover: (number) => runTakeover({ client, number, now }),
    test: (number, budgetMs) => runTest({ client, number, repoDir, ...(budgetMs ? { budgetMs } : {}) }),
    batch: (numbers, budgetMs) => runBatch({ client, numbers, repoDir, budgetMs }),
    merge: (number) => runMerge({ client, number, now, check: (n) => runCombined({ client, numbers: [n], checkOnly: true, repoDir }) }),
    marker: (number, marker) => postMarker({ client, number, marker, text: 'Cần PO quyết (PM trực đã báo trong phiên PM trực).' }),
    deadlines: () => mods.runDeadlines({ client, now }),
    dailyDone: async (key) => pmMarker(await registryComments(), `<!-- pm-daily date=${key} -->`).length > 0,
    daily: () => mods.runDaily({ client, now }),
    markDaily: (key) => post(`<!-- pm-daily date=${key} -->`, `Đã tổng kết ngày (PM trực, ${key}).`),
    sprintDispatched: async (name) => pmMarker(await registryComments(), `<!-- pm-session-open sprint ${name} `)
      .some((c) => now.getTime() - new Date(c.created_at).getTime() < SPRINT_DISPATCH_HOURS * 3600000),
    // "Hỏi PM:" (PO 18/12): bình luận Issue/PR toàn repo trong 6 giờ (đủ cho mốc báo PO 240–300 phút).
    questions: async () => {
      const qSince = encodeURIComponent(new Date(now.getTime() - 6 * 3600000).toISOString());
      return pendingQuestions(await client.getAll(`${R}/issues/comments?since=${qSince}&sort=created&direction=asc`, { maxPages: 5, softCap: true }), now);
    },
    failRelays: async () => {
      const rows = parseRegistry((await fetchRegistryIssue(client))?.body).rows;
      if (!rows.length) return [];
      return failRelays((await collectGateInput(client)).prs, rows);
    },
    // Phiên đang mở có thể kẹt: phiên việc trong sổ #47 + phiên mốc sprint/gỡ conflict chưa archive (review tự mở lại sau 90 phút).
    wakeCandidates: async () => {
      const comments = await registryComments();
      const woke = countWoke(comments);
      const rows = parseRegistry((await fetchRegistryIssue(client))?.body).rows;
      const list = [
        ...rows.map((r) => ({ session: r.session, label: `PM #${r.issue}` })),
        ...parseOpened(comments).filter((o) => o.type === 'sprint' || o.type === 'conflict')
          .map((o) => ({ session: o.session, label: o.type === 'sprint' ? `Mốc sprint ${o.sprint}` : `Gỡ conflict PR #${o.pr}` })),
      ];
      const seen = new Set();
      return list.filter((x) => x.session && !seen.has(x.session) && seen.add(x.session)).map((x) => ({ ...x, woken: woke.get(x.session) ?? 0 }));
    },
    finishedSessions: async () => {
      const opened = parseOpened(await registryComments());
      const done = new Map();
      for (const o of opened.filter((x) => x.type === 'review')) {
        const pr = await client.get(`${R}/pulls/${o.pr}`);
        const closed = pr?.state === 'closed';
        // Có verdict cho đúng head, hoặc verdict bất kỳ sau lúc mở phiên (dev push head mới trước khi phiên kịp checkout).
        const verdict = !closed && parseMarkers(await client.getAll(`${R}/issues/${o.pr}/comments`, { maxPages: 3, softCap: true })).verdicts.some((v) => v.sha === o.head || v.at > o.at);
        done.set(`${o.pr}:${o.head}`, closed || verdict);
      }
      const seen = new Map();
      for (const o of opened.filter((x) => x.type === 'precheck')) {
        const pr = await client.get(`${R}/pulls/${o.pr}`);
        const over = pr?.state === 'closed' || Boolean(pr?.head?.sha && pr.head.sha !== o.head);
        const said = !over && pmMarker(await client.getAll(`${R}/issues/${o.pr}/comments`, { maxPages: 3, softCap: true }), `<!-- pm-precheck-done sha=${o.head} -->`).length > 0;
        seen.set(`${o.pr}:${o.head}`, over || said);
      }
      const moved = new Map();
      for (const o of opened.filter((x) => x.type === 'conflict')) {
        const pr = await client.get(`${R}/pulls/${o.pr}`);
        // Phiên gỡ xong khi đã push (head đổi) hoặc PR đã đóng.
        moved.set(`${o.pr}:${o.head}`, pr?.state === 'closed' || (pr?.head?.sha && pr.head.sha !== o.head));
      }
      return archiveCandidates(opened, { now, precheckDone: (pr, head) => seen.get(`${pr}:${head}`) === true, conflictDone: (pr, head) => moved.get(`${pr}:${head}`) === true, prDone: (pr, head) => done.get(`${pr}:${head}`) === true, reviewFileExists: (v) => fileExists(`${repoDir}docs/reviews/${v}.md`) });
    },
  };
}
