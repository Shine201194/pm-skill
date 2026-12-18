// "Hỏi PM:" (PO 18/12): dev / Claude Duet hỏi PM bằng bình luận trên Issue/PR bắt đầu bằng "Hỏi PM:"; PM chat trả lời bằng
// bình luận bắt đầu bằng "Trả lời PM:" trên cùng Issue/PR. PM trực (nhịp mỗi giờ, phút 15) chuyển câu hỏi chưa trả lời cho
// PM chat khi mới có (< 60 phút), nhắc lại ở 120–180 phút, báo PO ở 240–300 phút. Cửa sổ 60 phút khớp nhịp 1 giờ nên mỗi
// mốc báo đúng một lần mà không cần lưu trạng thái.
const ASK = /^hỏi pm:/i;
const ANSWER = /^trả lời pm:/i;
const MAX_TEXT = 240;
const STAGES = [['new', 0, 60], ['remind', 120, 180], ['po', 240, 300]];

const issueOf = (c) => Number(String(c.issue_url ?? '').split('/').pop());
const start = (c) => String(c.body ?? '').trim();

/** `comments`: bình luận Issue/PR toàn repo (bất kỳ thứ tự). Trả câu hỏi cần báo ở nhịp này, cũ trước. */
export function pendingQuestions(comments, now = new Date()) {
  const list = [...(comments ?? [])].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const out = [];
  for (const q of list) {
    if (!ASK.test(start(q))) continue;
    const issue = issueOf(q);
    const t = new Date(q.created_at).getTime();
    const answered = list.some((a) => issueOf(a) === issue && new Date(a.created_at).getTime() > t && ANSWER.test(start(a)));
    if (answered) continue;
    const ageMin = (now.getTime() - t) / 60000;
    const stage = STAGES.find(([, lo, hi]) => ageMin >= lo && ageMin < hi)?.[0];
    if (!stage) continue;
    const firstLine = start(q).split('\n')[0];
    const text = firstLine.length > MAX_TEXT ? `${firstLine.slice(0, MAX_TEXT)}…` : firstLine;
    out.push({ issue, stage, author: q.user?.login ?? '?', at: q.created_at, url: q.html_url, text });
  }
  return out;
}
