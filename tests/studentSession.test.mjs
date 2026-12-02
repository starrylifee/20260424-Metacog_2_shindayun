import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { studentIdentity } from '../src/lib/studentPasswords.mjs';
import { currentStudent, needsLegacyRosterLookup, ownsConversation, studentTokenId } from '../src/lib/studentSessionPolicy.mjs';

const teacherId = 'synthetic-class';
const original = { name: '미미', code: 8 };
const originalId = studentIdentity(teacherId, original);
const record = { ...originalId, teacherId, expiresAt: { toMillis: () => 1000 } };
const current = (students) => currentStudent(record, { students, className: '합성 학급' }, 100);

test('Opaque tokens use a fixed format, and Firestore keys do not reveal cookie values', () => {
  const token = 'e1'.repeat(32);
  assert.match(studentTokenId(token), /^[a-f0-9]{64}$/);
  assert.notEqual(studentTokenId(token), token);
  for (const invalid of [null, '', 'invalid', token + 'a']) assert.equal(studentTokenId(invalid), null);
});

test('Server-side expiry, reset, removal, and re-enrolment terminate old sessions', () => {
  const migrated = { ...original, ...originalId, passwordHash: 'synthetic' };
  assert.equal(currentStudent(record, { students: [migrated] }, 1000), null);
  assert.equal(currentStudent({ ...record, expiresAt: {} }, { students: [migrated] }, 0), null);
  assert.equal(current([{ ...migrated, credentialVersion: 'new-version' }]), null);
  assert.equal(current([]), null);
  assert.equal(current([{ ...migrated, accountId: randomUUID() }]), null);
  assert.equal(current([migrated]).accountId, originalId.accountId);
  assert.deepEqual(current([migrated]).student, original);
  assert.equal(current([migrated]).teacherData.students, undefined);
});

test('Original students retain old conversations, while a new account with the same roster details cannot read them', () => {
  const session = current([original]);
  const legacy = { studentName: original.name, studentCode: original.code };
  assert.equal(ownsConversation(session, legacy), true);
  assert.equal(ownsConversation(session, { studentCode: original.code }), true);
  assert.equal(ownsConversation(session, { ...legacy, studentName: '누리' }), false);
  assert.equal(ownsConversation({ ...session, teacherId: 'another', accountId: studentIdentity('another', original).accountId },
    { ...legacy, studentAccountId: session.accountId }), false);
  const replacement = { ...session, accountId: randomUUID() };
  assert.equal(ownsConversation(replacement, legacy), false);
  assert.equal(ownsConversation(replacement, { ...legacy, studentAccountId: session.accountId }), false);
  const renumbered = { ...session, student: { code: 14, name: '새별' } };
  assert.equal(needsLegacyRosterLookup(renumbered), true);
  assert.equal(ownsConversation(renumbered, legacy), true);
});
