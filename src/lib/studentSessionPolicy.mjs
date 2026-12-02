import { createHash } from 'node:crypto';
import { studentIdentity } from './studentPasswords.mjs';

export const SESSION_SECONDS = 8 * 60 * 60;

export function studentTokenId(token) {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return null;
  return createHash('sha256').update(token).digest('hex');
}

export function currentStudent(record, teacherData, now = Date.now()) {
  if (!record || !(record.expiresAt?.toMillis?.() > now) || !Array.isArray(teacherData?.students)) {
    return null;
  }
  for (const student of teacherData.students) {
    const identity = studentIdentity(record.teacherId, student);
    if (identity.accountId === record.accountId && identity.credentialVersion === record.credentialVersion) {
      return {
        teacherId: record.teacherId,
        teacherData: { classCode: teacherData.classCode, className: teacherData.className },
        student: { code: student.code, name: student.name },
        accountId: identity.accountId,
      };
    }
  }
  return null;
}

// Old records predate account IDs. Only the original roster identity may claim them.
export function ownsConversation(session, conversation) {
  if (conversation.studentAccountId) return conversation.studentAccountId === session.accountId;
  const original = { code: conversation.studentCode, name: conversation.studentName || session.student.name };
  return studentIdentity(session.teacherId, original).accountId === session.accountId;
}

// Renumbered or renamed legacy accounts retain their original identity.
export function needsLegacyRosterLookup(session) {
  return session.accountId.startsWith('legacy-') &&
    studentIdentity(session.teacherId, session.student).accountId !== session.accountId;
}
