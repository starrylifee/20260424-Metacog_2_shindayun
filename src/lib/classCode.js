import { randomInt } from 'node:crypto';

const CLASS_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateUniqueClassCode(used) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = Array.from({ length: 6 }, () => CLASS_CODE_CHARS[randomInt(CLASS_CODE_CHARS.length)]).join('');
    if (!used.has(code)) return code;
  }
  throw new Error('학급 코드를 생성하지 못했습니다. 잠시 후 다시 시도해 주세요.');
}
