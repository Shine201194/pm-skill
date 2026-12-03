// Vị trí hai repo (D-032): mã PM nằm ở repo pm-skill; dữ liệu dự án (docs/SPRINTS.md, docs/reviews/, mã game để test PR)
// nằm ở bản clone repo game. Mặc định repo game là thư mục `happy-farm` cạnh `pm-skill`; đổi bằng biến PM_GAME_DIR.
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Thư mục gốc repo pm-skill (có dấu `/` cuối). */
export const PM_ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** Thư mục gốc bản clone repo game (có dấu `/` cuối). */
export const GAME_DIR = `${resolve(process.env.PM_GAME_DIR || join(PM_ROOT, '..', 'happy-farm'))}/`;
