// Gom dữ liệu GitHub (REST) dùng chung cho pm-scan và pm-daily. Mọi lỗi API ném PmError, không nuốt.
import { REPO } from './gh.mjs';

const R = `repos/${REPO}`;

export const fetchRegistryIssue = (client) => client.get(`${R}/issues/47`);
export const fetchIssuesSince = (client, since) =>
  client.getAll(`${R}/issues?state=all&since=${encodeURIComponent(since.toISOString())}&sort=updated&direction=desc`);
export const fetchOpenIssues = (client) => client.getAll(`${R}/issues?state=open`);
// PR đã đóng gần nhất: tối đa 3 trang (300 PR) là đủ để nối Issue ↔ PR; quá thì bỏ phần cũ.
export const fetchClosedPrs = (client) => client.getAll(`${R}/pulls?state=closed&sort=updated&direction=desc`, { maxPages: 3, softCap: true });
export const fetchIssue = (client, n) => client.get(`${R}/issues/${n}`);
