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

/** Mọi câu "Hỏi PM:" chưa có "Trả lời PM:" sau nó trên cùng Issue/PR, cũ trước. `comments`: bình luận toàn repo, bất kỳ thứ tự. */
export function unansweredQuestions(comments) {
  const list = [...(comments ?? [])].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const out = [];
  for (const q of list) {
    if (!ASK.test(start(q))) continue;
    const issue = issueOf(q);
    const t = new Date(q.created_at).getTime();
    if (list.some((a) => issueOf(a) === issue && new Date(a.created_at).getTime() > t && ANSWER.test(start(a)))) continue;
    const firstLine = start(q).split('\n')[0];
    const text = firstLine.length > MAX_TEXT ? `${firstLine.slice(0, MAX_TEXT)}…` : firstLine;
    out.push({ issue, author: q.user?.login ?? '?', at: q.created_at, url: q.html_url, text });
  }
  return out;
}

/** Câu hỏi cần báo ở nhịp này: như trên, chỉ giữ câu đang ở đúng một mốc báo. */
export function pendingQuestions(comments, now = new Date()) {
  const stageOf = (q) => {
    const ageMin = (now.getTime() - new Date(q.at).getTime()) / 60000;
    return STAGES.find(([, lo, hi]) => ageMin >= lo && ageMin < hi)?.[0];
  };
  return unansweredQuestions(comments).map((q) => ({ ...q, stage: stageOf(q) })).filter((q) => q.stage);
}
