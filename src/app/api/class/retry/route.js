import { readStudentSession, loginRequired, studentJson } from '@/lib/studentSession';
import { findStudentConversation } from '@/lib/studentConversations';
import { NextResponse } from 'next/server';

import { FieldValue, adminDb } from '@/lib/serverDb';

// 학생이 같은 과제에 다시 도전. 최고 기록과 누적 지급 포인트(paidPoints)는 보존하고
// 현재 시도만 초기화 → 점수가 오르면 그 차액만 추가로 지급된다.
export async function POST(request) {
  try {
    const session = await readStudentSession(request);
    if (!session) return loginRequired();
    const { assignmentId } = await request.json();

    if (typeof assignmentId !== 'string' || !assignmentId) {
      return NextResponse.json(
        { success: false, error: '과제 정보가 필요합니다.' },
        { status: 400 }
      );
    }

    return await adminDb.runTransaction(async (transaction) => {
      const assignmentSnap = await transaction.get(adminDb.collection('assignments').doc(assignmentId));
      if (!assignmentSnap.exists || !assignmentSnap.data()?.isActive) {
        return NextResponse.json(
          { success: false, error: '참여할 수 없는 과제입니다.' },
          { status: 404 }
        );
      }

      const assignment = assignmentSnap.data();

      if (assignment.teacherId !== session.teacherId) {
        return studentJson({ success: false, error: '우리 반 과제에만 참여할 수 있습니다.' }, 403);
      }
      const existingDoc = await findStudentConversation(session, assignmentId, transaction);
      if (!existingDoc || existingDoc.data().status === 'in_progress') {
        // 새 참여와 이어하기, 중복 재도전 요청에서는 진행 중인 답변을 보존합니다.
        return NextResponse.json({ success: true, entryCode: assignment.entryCode });
      }

      const existing = existingDoc.data();

      // 최고 기록 보존 (옛 데이터 호환: best* 없으면 현재 기록을 최고로 간주)
      const bestScore = Number.isFinite(existing.bestScore)
        ? existing.bestScore
        : (Number.isFinite(existing.score) ? existing.score : null);
      const bestMessages = Array.isArray(existing.bestMessages)
        ? existing.bestMessages
        : (Array.isArray(existing.messages) ? existing.messages : []);
      const paidPoints =
        existing.paidPoints ?? (existing.approved ? (existing.score ?? 0) : 0);

      transaction.update(existingDoc.ref, {
        studentAccountId: session.accountId,
        status: 'in_progress',
        messages: [],
        score: null,
        originalScore: null,
        scoreAdjustmentReason: '',
        feedback: null,
        higherScoreTip: null,
        nextStepTip: null,
        studentMessageCount: 0,
        completedAt: null,
        submissionId: null,
        sessionTokenHash: null,
        approvalStatus: null,
        bestScore,
        bestMessages,
        bestFeedback: existing.bestFeedback ?? existing.feedback ?? '',
        bestHigherScoreTip: existing.bestHigherScoreTip ?? existing.higherScoreTip ?? '',
        bestNextStepTip: existing.bestNextStepTip ?? existing.nextStepTip ?? '',
        paidPoints,
        retriedAt: FieldValue.serverTimestamp(),
      });

      return NextResponse.json({ success: true, entryCode: assignment.entryCode });
    });
  } catch (error) {
    console.error('Class retry error:', error?.message || error);
    return NextResponse.json({ success: false, error: '서버 오류' }, { status: 500 });
  }
}
