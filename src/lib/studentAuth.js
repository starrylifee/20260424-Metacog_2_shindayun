import { randomInt } from 'node:crypto';
import { adminDb } from './serverDb';
import { proposedPasswordAvailable, publicStudent, studentIdentity, verifyStudentPassword } from './studentPasswords.mjs';

export const DUPLICATE_LOGIN_ERROR = '같은 닉네임·비밀번호를 쓰는 학생이 있어요. 선생님께 새 비밀번호를 받아주세요.';

export async function findStudentMatches(name, password) {
  const query = adminDb.collection('teachers').select('students', 'className', 'classCode');
  const snapshot = await query.get();
  const matches = [];
  for (const doc of snapshot.docs) {
    const { students = [], ...teacherData } = doc.data();
    for (const student of students) {
      if (String(student.name || '').trim() !== name.trim() || !await verifyStudentPassword(student, password)) continue;
      matches.push({
        teacherId: doc.id, teacherData,
        student: { ...publicStudent(doc.id, student), ...studentIdentity(doc.id, student) },
      });
      if (matches.length === 2) return matches;
    }
  }
  return matches;
}

export async function suggestPassword(name, drafts, others, suggested) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const value = String(randomInt(1000, 10000));
    const key = JSON.stringify([name, value]);
    if (!suggested.has(key) && await proposedPasswordAvailable(name, value, drafts, others)) {
      suggested.add(key);
      return value;
    }
  }
  return null;
}
