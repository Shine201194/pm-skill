#!/usr/bin/env bash
# Nhắc nhanh bằng script, không dùng Claude. Gọi từ scripts/pm-deadlines.mjs (pm-tick của phiên PM trực, mỗi giờ).
#   1. Dev hết Issue mở được giao  -> bình luận nhắc nhận Issue `task` chưa ai nhận (AGENTS.md, mục "Không chờ").
#      Không còn Issue nào chưa ai nhận -> gắn nhãn `can-giao-viec` lên #47; pm-tick in "Cần anh: hết việc" cho PO.
#   2. PR (của dev) bị conflict với main -> bình luận nhắc tác giả `git merge origin/main`.
# Cần: GH_TOKEN, R (owner/repo). Tùy chọn: DEVS, PM_ACCOUNT, LEDGER_ISSUE, NUDGE_GAP_MIN, DRY_RUN=1 (chỉ in, không ghi).
set -euo pipefail
export LC_ALL=C.UTF-8
: "${R:?}"
DEVS=${DEVS:-"luthecat0202 Lycat0202"}
PM_ACCOUNT=${PM_ACCOUNT:-Shine201194}
LEDGER_ISSUE=${LEDGER_ISSUE:-47}
NUDGE_GAP_MIN=${NUDGE_GAP_MIN:-180}
DRY_RUN=${DRY_RUN:-0}
now=$(date -u +%s)

api() { gh api "$@"; }
write() { if [ "$DRY_RUN" = 1 ]; then echo "[dry-run] gh api $*"; else gh api "$@" >/dev/null; fi; }

# Bình luận nhắc gần nhất (có dấu $2) trên Issue/PR $1 cách đây bao nhiêu phút; 99999 nếu chưa có.
last_nudge_age_min() {
  local ts
  ts=$(api --paginate "repos/$R/issues/$1/comments?per_page=100" --jq ".[] | select(.body | contains(\"$2\")) | .created_at" | tail -1)
  if [ -z "$ts" ]; then echo 99999; else echo $(( (now - $(date -u -d "$ts" +%s)) / 60 )); fi
}

# ---------- 1. Dev hết việc ----------
issues=$(api --paginate "repos/$R/issues?state=open&per_page=100" | jq -s -c 'add // [] | map(select(.pull_request | not))')
# Issue `task` chưa ai nhận, không bị chặn (cũ nhất trước).
free=$(jq -r '[.[] | select((.assignees | length) == 0 and ([.labels[].name] | index("task")) and (([.labels[].name] | index("blocked") or index("needs-po")) | not))] | sort_by(.number) | .[].number' <<<"$issues")
idle=""
for d in $DEVS; do
  n=$(jq -r --arg d "$d" '[.[] | select([.assignees[].login] | index($d))] | length' <<<"$issues")
  if [ "$n" = 0 ]; then idle="$idle $d"; fi
done
idle=${idle# }
echo "dev hết việc: ${idle:-không có}; Issue task chưa ai nhận: $(echo $free | tr '\n' ' ')"

has_label=0
# #75: list into a variable first (`api ... | grep -q` under pipefail can fail on SIGPIPE).
ledger_labels=$(api "repos/$R/issues/$LEDGER_ISSUE" --jq '.labels[].name' 2>/dev/null || true)
if grep -qx can-giao-viec <<<"$ledger_labels"; then has_label=1; fi

if [ -n "$idle" ] && [ -z "$free" ]; then
  # Không còn việc để nhận: báo PO (pm-scan đọc nhãn → pm-tick in "Cần anh: hết việc"). Chỉ bình luận lúc gắn nhãn lần đầu.
  if [ "$has_label" = 0 ]; then
    write "repos/$R/labels" -f name=can-giao-viec -f color=FBCA04 -f description="Dev hết việc, cần PM tạo Issue" || true
    write "repos/$R/issues/$LEDGER_ISSUE/labels" -f 'labels[]=can-giao-viec'
    write "repos/$R/issues/$LEDGER_ISSUE/comments" -f body="Hết việc để giao: dev không còn Issue được giao và không còn Issue \`task\` chưa ai nhận: **$idle**. PM trực báo PO \"Cần anh: hết việc\"; PM không tự nghĩ việc mới. Nhãn tự gỡ khi có Issue mới. (script \`nudge.sh\` của pm-skill)"
  fi
else
  # Còn việc để nhận, hoặc không ai hết việc: nhãn không còn đúng.
  if [ "$has_label" = 1 ]; then write -X DELETE "repos/$R/issues/$LEDGER_ISSUE/labels/can-giao-viec" || true; fi
  used=""
  for d in $idle; do
    for i in $free; do
      case " $used " in *" $i "*) continue ;; esac
      age=$(last_nudge_age_min "$i" "<!-- nudge-idle -->")
      if [ "$age" -lt "$NUDGE_GAP_MIN" ]; then echo "#$i: đã nhắc $age phút trước, bỏ qua"; continue; fi
      write "repos/$R/issues/$i/comments" -f body="<!-- nudge-idle -->
@$d bạn đang không có Issue mở nào được giao. Theo \`AGENTS.md\` (mục \"Không chờ\"), hãy **tự gán Issue này cho mình** nếu hợp vai, bình luận \"Bắt đầu\" rồi làm. Nếu không hợp, nhận Issue \`task\` chưa ai nhận khác; hết hẳn thì bình luận \"hết việc\" trên Issue vừa xong."
      used="$used $i"
      break
    done
  done
fi

# ---------- 2. PR conflict ----------
for pr in $(api --paginate "repos/$R/pulls?state=open&per_page=100" --jq '.[] | select(.draft | not) | .number'); do
  p=$(api "repos/$R/pulls/$pr")
  author=$(jq -r .user.login <<<"$p"); sha=$(jq -r .head.sha <<<"$p")
  # PR của PM: pm-tick báo PO, PM chat gỡ conflict.
  [ "$author" = "$PM_ACCOUNT" ] && continue
  # mergeable: null nghĩa là GitHub chưa tính xong; lần chạy sau sẽ thấy.
  [ "$(jq -r '.mergeable' <<<"$p")" = false ] || continue
  marker="<!-- nudge-conflict sha=$sha -->"
  if [ "$(last_nudge_age_min "$pr" "$marker")" != 99999 ]; then echo "PR #$pr: đã nhắc conflict cho commit này"; continue; fi
  # A failed comment must not stop the rest of the run (or the other PRs); it is retried next hour.
  write "repos/$R/issues/$pr/comments" -f body="$marker
@$author PR này đang **conflict với \`main\`**. Hãy chạy \`git fetch origin && git merge origin/main\` trên branch của bạn, giải conflict, chạy lại \`npm run check\`, rồi push (không force-push). Kẹt thì bình luận trên PR kèm file bị conflict (PM trực đọc ở nhịp kế tiếp)." || echo "PR #$pr: không bình luận được (thiếu quyền?), thử lại lần sau"
done
