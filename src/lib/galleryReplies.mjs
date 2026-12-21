import { createHash } from 'node:crypto';

const digest = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const millis = value => value?.toMillis?.() ?? 0;

// The conversation survives a retry. Its displayed, completed answer does not.
export function submissionOf(doc) {
  const data = doc.data();
  if (data.submissionId) return { id: data.submissionId };
  const completed = millis(data.completedAt);
  const started = Math.max(millis(doc.createTime), millis(data.startedAt), millis(data.retriedAt));
  return {
    id: 'legacy-' + digest(doc.id, started, completed),
    legacySince: completed > 0 && completed >= started ? completed : null,
  };
}

export function forSubmission(comment, target) {
  if (comment.conversationId !== target.conversationId) return false;
  if (comment.assignmentId && comment.assignmentId !== target.assignmentId) return false;
  if (comment.submissionId) return comment.submissionId === target.submission.id;
  // Unversioned comments can only belong to an unversioned, verifiably older answer.
  return !!target.submission.legacySince && millis(comment.createdAt) >= target.submission.legacySince;
}

export function sameStudent(comment, session) {
  if (!session?.accountId) return false;
  if (comment.commenterAccountId) return comment.commenterAccountId === session.accountId;
  return session.accountId.startsWith('legacy-') && comment.commenterCode != null
    && comment.commenterCode === session.student.code;
}

export const commentId = (target, session) =>
  digest(target.conversationId, target.submission.id, session.accountId);

export function publicComments(docs, target, session) {
  let alreadyCommented = false;
  const comments = [];
  for (const doc of docs) {
    const row = doc.data();
    if (!forSubmission(row, target)) continue;
    if (session?.teacherId === target.teacherId && sameStudent(row, session)) alreadyCommented = true;
    comments.push({ id: doc.id, commenterName: row.commenterName, comment: row.comment, at: millis(row.createdAt) });
  }
  comments.sort((a, b) => a.at - b.at);
  return {
    alreadyCommented,
    comments: comments.slice(0, 100).map(({ id, commenterName, comment }) => ({ id, commenterName, comment })),
  };
}

// A single class normally fits in one transaction. For larger histories, drain
// only this parent's children. Each pass checks the originally authorized version
// so a replacement that now uses the same document path is never deleted.
export async function deleteWithComments(db, snapshot, field) {
  const replies = db.collection('gallery_comments').where(field, '==', snapshot.id).select().limit(250);
  const answers = field === 'assignmentId'
    ? db.collection('conversations').where('assignmentId', '==', snapshot.id).select().limit(150)
    : null;
  for (;;) {
    const result = await db.runTransaction(async tx => {
      const parent = await tx.get(snapshot.ref);
      if (!parent.exists) return 'done';
      if (!parent.updateTime.isEqual(snapshot.updateTime)) return 'changed';
      const comments = await tx.get(replies);
      const children = answers && comments.size < 250 ? await tx.get(answers) : null;
      comments.docs.forEach(d => tx.delete(d.ref));
      children?.docs.forEach(d => tx.delete(d.ref));
      if (comments.size === 250 || children?.size === 150) return 'more';
      tx.delete(parent.ref);
      return 'done';
    });
    if (result !== 'more') return result === 'done';
  }
}
