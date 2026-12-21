import test from 'node:test';
import assert from 'node:assert/strict';
import { submissionOf, forSubmission, sameStudent, commentId, publicComments, deleteWithComments } from '../src/lib/galleryReplies.mjs';

const stamp = n => ({ toMillis: () => n });
const answer = data => ({ id: 'answer', createTime: stamp(1), data: () => data });
const one = { teacherId: 'room', student: { code: 1, name: '하늘' }, accountId: 'first' };
const two = { teacherId: 'room', student: { code: 2, name: '하람' }, accountId: 'second' };
const target = (id = 'a') => ({
  conversationId: 'answer', assignmentId: 'lesson', teacherId: 'room',
  submission: submissionOf(answer({ submissionId: id })),
});
const comment = { conversationId: 'answer', submissionId: 'a', assignmentId: 'lesson',
  commenterAccountId: one.accountId, commenterCode: 1, commenterName: '하*', comment: '좋아!', createdAt: stamp(7) };
const docs = rows => rows.map((data, i) => ({ id: String(i), data: () => data }));

test('a retry uses a new answer even for the same student, course and conversation', () => {
  assert(forSubmission(comment, target()));
  assert(!forSubmission(comment, target('b')));
  assert(!forSubmission({ ...comment, conversationId: 'other' }, target()));
  assert(!forSubmission({ ...comment, assignmentId: 'other' }, target()));
  assert.notEqual(commentId(target('a'), one), commentId(target('b'), one));
  assert.equal(commentId(target(), one), commentId(target(), { ...one, student: { code: 9 } }));
  assert.notEqual(commentId(target(), one), commentId(target(), two));
});

test('identical masked names still get separate participation flags and no account details', () => {
  const rows = docs([comment]);
  const mine = publicComments(rows, target(), one);
  assert(mine.alreadyCommented);
  for (const other of [two, null, { ...one, teacherId: 'another' }]) {
    const reply = publicComments(rows, target(), other);
    assert.equal(reply.alreadyCommented, false);
    assert.deepEqual(reply.comments, mine.comments);
  }
  assert.deepEqual(mine.comments, [{ id: '0', commenterName: '하*', comment: '좋아!' }]);
});

test('a legacy reply requires evidence that it arrived after the visible answer', () => {
  const legacy = { ...comment, submissionId: undefined };
  const old = { ...target(), submission: submissionOf(answer({ completedAt: stamp(5) })) };
  assert(forSubmission(legacy, old));
  for (const completedAt of [undefined, stamp(9)]) {
    assert(!forSubmission(legacy, { ...old, submission: submissionOf(answer({ completedAt })) }));
  }
  assert(!forSubmission({ ...legacy, createdAt: null }, old));
  assert(!forSubmission(legacy, target()));
  assert(!forSubmission(legacy, { ...old, submission: submissionOf(answer({ completedAt: stamp(5), retriedAt: stamp(6) })) }));
  assert.notEqual(old.submission.id, submissionOf(answer({ completedAt: stamp(10) })).id);
  assert.equal(old.submission.id, submissionOf(answer({ completedAt: stamp(5), score: 100 })).id);
});

test('a new account reusing a legacy roster number does not inherit old comments', () => {
  const old = { ...comment, commenterAccountId: undefined };
  assert.equal(sameStudent(old, one), false);
  assert.equal(sameStudent(old, { ...one, accountId: 'legacy-first' }), true);
  assert.equal(sameStudent(old, { ...two, accountId: 'legacy-second' }), false);
});

test('a late response or another reply cannot consume a place on the new answer', () => {
  const current = { ...comment, submissionId: 'b', commenterAccountId: two.accountId };
  const rows = docs([current, { ...comment, createdAt: stamp(20) }]);
  assert.deepEqual(publicComments(rows, target('b'), one), {
    alreadyCommented: false, comments: [{ id: '0', commenterName: '하*', comment: '좋아!' }],
  });
  assert(publicComments(rows, target('b'), two).alreadyCommented);
});

test('deletion stops when a new answer replaces the one a teacher selected', async () => {
  const snapshot = { id: 'answer', ref: {}, updateTime: { ms: 1 } };
  const db = {
    collection() { return this; }, where() { return this; }, select() { return this; }, limit() { return this; },
    runTransaction: fn => fn({
      get: async ref => { assert.equal(ref, snapshot.ref); return { exists: true, updateTime: { isEqual: () => false } }; },
      delete: () => assert.fail('must not delete a replacement'),
    }),
  };
  assert.equal(await deleteWithComments(db, snapshot, 'conversationId'), false);
});
