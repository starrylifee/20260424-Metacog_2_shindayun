import { adminDb } from './serverDb';
import { submissionOf } from './galleryReplies.mjs';

export function anonymizeName(name) {
  if (!name || typeof name !== 'string' || name.length < 2) return '학생';
  if (name.length === 2) return name[0] + '*';
  return name[0] + '*'.repeat(name.length - 2) + name[name.length - 1];
}

export async function galleryEntries(assignmentId, scoreOptions = [], tx = null) {
  const maxScore = Array.isArray(scoreOptions) && scoreOptions.length > 0 ? Math.max(...scoreOptions) : null;

  // assignmentId 단일 조건만 Firestore에 걸고 나머지는 JS 필터 (복합 인덱스 불필요)
  const answers = adminDb
    .collection('conversations')
    .where('assignmentId', '==', assignmentId)
    .limit(200);
  const allSnap = await (tx ? tx.get(answers) : answers.get());

  const completedDocs = allSnap.docs.filter((doc) => doc.data().status === 'completed');

  // 교사가 직접 선정한 항목 우선, 없으면 점수 상위 자동 선택
  const curatedDocs = completedDocs.filter((doc) => doc.data().showInGallery === true);
  const isCurated = curatedDocs.length > 0;
  const sourceDocs = isCurated ? curatedDocs : completedDocs;

  return sourceDocs
    .map((doc) => {
      const data = doc.data();
      const messages = Array.isArray(data.messages) ? data.messages : [];
      const studentMessages = messages.filter((m) => m.role === 'student');
      const fullAnswer = studentMessages.map((m) => m.content).join('\n\n').trim();
      const attempts = Array.isArray(data.attempts) ? data.attempts : [];
      return {
        conversationId: doc.id,
        submissionId: submissionOf(doc).id,
        score: data.score,
        maxScore,
        studentName: anonymizeName(data.studentName),
        lastMessage: fullAnswer,
        feedback: data.feedback || '',
        // 재도전 노력 배지: 재도전 횟수 + 점수 추이
        retryCount: Number.isFinite(data.retryCount)
          ? data.retryCount
          : Math.max(0, attempts.length - 1),
        scoreHistory: attempts.map((a) => a.score),
      };
    })
    .filter((item) => {
      if (!item.lastMessage.trim()) return false;
      // 교사 직접 선정이면 점수 없어도 표시, 자동 선택이면 점수 있는 것만
      return isCurated ? true : (Number.isFinite(item.score) && item.score > 0);
    })
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    .slice(0, 8);
}

// Verify the answer is still visible inside the same transaction as the write.
export async function commentTarget(tx, conversationId, submissionId) {
  if (typeof conversationId !== 'string' || !conversationId || conversationId.includes('/') || !submissionId) return null;
  const conversation = await tx.get(adminDb.collection('conversations').doc(conversationId));
  const data = conversation.data();
  if (!data?.assignmentId || data.status !== 'completed') return null;
  const submission = submissionOf(conversation);
  if (submission.id !== submissionId) return null;
  const assignmentId = data.assignmentId;
  const assignment = (await tx.get(adminDb.collection('assignments').doc(assignmentId))).data();
  if (!assignment?.isActive || !assignment.galleryCommentsEnabled) return null;
  const entries = await galleryEntries(assignmentId, assignment.scoreOptions, tx);
  if (!entries.some(entry => entry.conversationId === conversationId && entry.submissionId === submissionId)) return null;
  return { conversationId, submission, assignmentId, teacherId: assignment.teacherId };
}
