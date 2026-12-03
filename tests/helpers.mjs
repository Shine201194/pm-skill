import { readFileSync } from 'node:fs';
import { createClient } from '../scripts/lib/gh.mjs';

export const REG = readFileSync(new URL('./fixtures/registry-47.md', import.meta.url), 'utf8').replace(/\n$/, '');
export const SPRINTS = `| Sprint | Mốc | Thời gian (giờ VN) | Mục tiêu |
|---|---|---|---|
| S1 | M1 | 02/12 09:00 → 03/12 09:00 | Trồng |
| S2 | M2 | 03/12 09:00 → 03/12 21:00 | Đơn hàng |
`;
export const R = 'repos/Shine201194/happy-farm';

export const issue = (n, o = {}) => ({ number: n, title: `Issue ${n}`, state: 'open', labels: [], assignees: [], created_at: '2026-12-02T01:00:00Z', updated_at: '2026-12-02T01:00:00Z', closed_at: null, state_reason: null, ...o });
export const pr = (n, o = {}) => ({ number: n, title: `PR ${n}`, body: '', state: 'open', draft: false, merged_at: null, closed_at: null, updated_at: '2026-12-02T13:30:00Z', user: { login: 'luthecat0202' }, head: { ref: `luthecat0202/${n}-x`, sha: `sha${n}` }, ...o });

/** Dựng client giả: bản đồ đường dẫn (bỏ per_page/page) → dữ liệu; đường dẫn lạ thì ném lỗi để lộ cuộc gọi ngoài dự kiến. */
export function makeWorld(over = {}) {
  const d = {
    registry: REG, sprints: SPRINTS, files: new Set(),
    sinceIssues: [], openIssues: [], closedPrs: [], openPrs: [],
    rowIssues: { 59: issue(59), 60: issue(60) },
    ...over,
  };
  const calls = [];
  const client = createClient(async (method, rawPath) => {
    const path = rawPath.replace(/[?&]per_page=100(&page=\d+)?/, (m) => (m.startsWith('?') ? '?' : '')).replace(/\?$/, '').replace(/&page=\d+/, '');
    calls.push(path);
    if (d.fail && d.fail.test(path)) throw new Error(`GitHub API lỗi: ${method} ${path}: HTTP 500`);
    if (path === `${R}/issues/47`) return { number: 47, body: d.registry, labels: d.registryLabels ?? [{ name: 'documentation' }] };
    if (/^repos\/.*\/issues\/(\d+)$/.test(path)) return d.rowIssues[/(\d+)$/.exec(path)[1]];
    if (path.startsWith(`${R}/issues?state=all&since=`)) return d.sinceIssues;
    if (path === `${R}/issues?state=open`) return d.openIssues;
    if (path.startsWith(`${R}/pulls?state=closed`)) return d.closedPrs;
    if (path === `${R}/pulls?state=open`) return d.openPrs;
    throw new Error(`cuộc gọi không dự kiến: ${rawPath}`);
  });
  const readFile = async (p) => {
    if (p.endsWith('docs/SPRINTS.md')) { if (d.sprints === null) throw new Error('ENOENT'); return d.sprints; }
    throw new Error(`ENOENT ${p}`);
  };
  const fileExists = (p) => d.files.has(p.replace(/^.*docs\/reviews\//, ''));
  return { d, calls, client, readFile, fileExists };
}

