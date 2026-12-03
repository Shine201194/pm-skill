/** Lỗi đã biết của script PM: message luôn là tiếng Việt, đủ rõ để dán vào báo cáo. */
export class PmError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PmError';
  }
}
