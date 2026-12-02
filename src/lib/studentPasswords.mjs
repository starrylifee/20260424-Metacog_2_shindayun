import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const format = 'scrypt-v1';
const parameters = { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 };
const trim = (value) => String(value ?? '').trim();
const digest = (value) => createHash('sha256').update(value).digest();

export function studentIdentity(teacherId, student) {
  const legacyId = () => 'legacy-' + digest(JSON.stringify([teacherId, String(student.code), trim(student.name)])).toString('hex');
  return {
    accountId: student.accountId || legacyId(),
    credentialVersion: student.credentialVersion || 'legacy-v1',
  };
}

export function publicStudent(teacherId, student) {
  return { accountId: studentIdentity(teacherId, student).accountId, code: student.code, name: student.name };
}

export async function hashStudentPassword(password) {
  const value = trim(password);
  if (!value) throw new Error('빈 비밀번호는 저장할 수 없습니다.');
  const salt = randomBytes(16);
  const key = await derive(value, salt, 32, parameters);
  return [format, salt.toString('hex'), key.toString('hex')].join('$');
}

export async function verifyStudentPassword(student, password) {
  const value = trim(password);
  if (!value) return false;
  if (!student.passwordHash) {
    return typeof student.password === 'string' && timingSafeEqual(digest(trim(student.password)), digest(value));
  }
  const [version, salt, key, extra] = String(student.passwordHash).split('$');
  if (version !== format || extra !== undefined || !/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{64}$/.test(key)) return false;
  const candidate = await derive(value, Buffer.from(salt, 'hex'), 32, parameters);
  return timingSafeEqual(candidate, Buffer.from(key, 'hex'));
}

// This random label only connects legacy duplicate accounts whose matching passwords
// were actually verified. It cannot verify a password or be used to recreate one.
async function matchingGroup(row, password, peers) {
  for (const peer of peers) {
    if (peer.name === row.name && peer.passwordGroup && await verifyStudentPassword(peer, password)) {
      return peer.passwordGroup;
    }
  }
  return randomUUID();
}

export async function migrateRoster(teacherId, roster, otherStudents = []) {
  const result = [];
  for (const row of roster) {
    if (!row || typeof row !== 'object') throw new Error('명단 형식을 확인해 주세요.');
    const { password, ...rest } = row;
    const secured = { ...rest, ...studentIdentity(teacherId, row) };
    if (!secured.passwordHash && trim(password)) {
      secured.passwordHash = await hashStudentPassword(password);
      secured.passwordGroup = await matchingGroup(row, password, [...otherStudents, ...result]);
    }
    result.push(secured);
  }
  return result;
}

export function needsMigration(student) {
  return Object.hasOwn(student, 'password') || !student.accountId || !student.credentialVersion;
}

export class RosterError extends Error {
  constructor(message, conflicts = []) { super(message); this.conflicts = conflicts; }
}

export function conflictMessage(conflict) {
  const labels = {
    global: '다른 학급에서 쓰는 닉네임과 비밀번호예요.',
    class: '같은 닉네임과 비밀번호가 우리 반에 또 있어요.',
    code: '다른 학생과 번호가 겹쳐요.',
    rename: '같은 닉네임이 있어요. 사용할 비밀번호를 입력해 확인해 주세요.',
    empty: '새 비밀번호를 입력해 주세요.',
  };
  return conflict.name + ': ' + labels[conflict.scope];
}

function draftEntries(teacherId, original, input) {
  if (!Array.isArray(input)) throw new RosterError('학생 목록을 다시 불러와 주세요.');
  const byId = new Map(original.map((s) => [studentIdentity(teacherId, s).accountId, s]));
  const seen = new Set();
  return input.map((row) => {
    if (!row || typeof row.name !== 'string' || !trim(row.name) || !Number.isSafeInteger(Number(row.code)) || Number(row.code) < 1) {
      throw new RosterError('학생의 닉네임과 번호를 확인해 주세요.');
    }
    const prior = row.accountId ? byId.get(row.accountId) : null;
    if (row.accountId && (!prior || seen.has(row.accountId))) throw new RosterError('명단이 변경됐습니다. 새로고침해 주세요.');
    if (prior) seen.add(row.accountId);
    const password = trim(row.password);
    return { name: trim(row.name), code: Number(row.code), password, prior };
  });
}

function effectiveCredential(draft) {
  return draft.password ? { password: draft.password } : draft.prior || {};
}

async function sameCredential(a, b) {
  if (a.password && !a.passwordHash) return verifyStudentPassword(b, a.password);
  if (b.password && !b.passwordHash) return verifyStudentPassword(a, b.password);
  return Boolean(a.passwordGroup && a.passwordGroup === b.passwordGroup);
}

export async function inspectRoster(teacherId, original, input, otherStudents) {
  const drafts = draftEntries(teacherId, original, input);
  const codes = new Map();
  const conflicts = [];
  for (const [index, row] of drafts.entries()) {
    const issue = (scope, extra = {}) => conflicts.push({ index, name: row.name, scope, ...extra });
    if (codes.has(row.code)) issue('code', { with: codes.get(row.code) });
    else codes.set(row.code, index);
    const credential = effectiveCredential(row);
    if (!credential.passwordHash && !trim(credential.password)) { issue('empty'); continue; }
    const outside = otherStudents.filter((s) => trim(s.name) === row.name);
    const classmates = drafts.filter((s, i) => i !== index && s.name === row.name);
    // A salted hash cannot be compared to another unknown password after a rename.
    // A teacher may keep the current password by typing it once for this check.
    if (row.prior && !row.password && trim(row.prior.name) !== row.name && (outside.length || classmates.length)) {
      issue('rename'); continue;
    }
    for (const peer of outside) {
      if (await sameCredential(credential, peer)) { issue('global'); break; }
    }
    for (let i = 0; i < index; i++) {
      if (drafts[i].name === row.name && await sameCredential(credential, effectiveCredential(drafts[i]))) {
        issue('class', { with: i }); break;
      }
    }
  }
  return { drafts, conflicts };
}

export async function saveRoster(teacherId, original, input, otherStudents) {
  const { drafts, conflicts } = await inspectRoster(teacherId, original, input, otherStudents);
  if (conflicts.length) throw new RosterError(conflicts.map(conflictMessage).join(' '), conflicts);
  const result = [];
  for (const row of drafts) {
    let secured;
    if (row.prior) {
      [secured] = await migrateRoster(teacherId, [row.prior], [...otherStudents, ...result]);
    } else {
      secured = { accountId: randomUUID(), credentialVersion: randomUUID() };
    }
    if (row.password) {
      secured.passwordHash = await hashStudentPassword(row.password);
      secured.passwordGroup = randomUUID();
    }
    if (row.prior && (row.password || row.name !== trim(row.prior.name) || row.code !== Number(row.prior.code))) {
      secured.credentialVersion = randomUUID();
    }
    result.push({ ...secured, name: row.name, code: row.code });
  }
  return result;
}

export async function proposedPasswordAvailable(name, password, drafts, otherStudents) {
  for (const student of otherStudents) {
    if (trim(student.name) === name && await verifyStudentPassword(student, password)) return false;
  }
  for (const row of drafts) {
    if (row.name === name && await verifyStudentPassword(effectiveCredential(row), password)) return false;
  }
  return true;
}
