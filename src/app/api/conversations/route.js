import { deleteWithComments } from '@/lib/galleryReplies.mjs';
import { NextResponse } from 'next/server';

import { readStudentSession, loginRequired, studentJson } from '@/lib/studentSession';
import { findStudentConversation, conversationDocumentId } from '@/lib/studentConversations';
import { getStudentMessageCount } from '@/lib/conversationState';
import { authenticateFirebaseRequest, RequestError } from '@/lib/serverAuth';
import { FieldValue, adminDb } from '@/lib/serverDb';

function serializeConversation(id, data) {

  return {
    id,
    studentCode: data.studentCode,
    studentName: data.studentName ?? `학생 ${data.studentCode}`,
    messages: Array.isArray(data.messages) ? data.messages : [],
    studentMessageCount: getStudentMessageCount(data),
    score: data.score ?? null,
    feedback: data.feedback ?? '',
    higherScoreTip: data.higherScoreTip ?? '',
    nextStepTip: data.nextStepTip ?? '',
    status: data.status || 'in_progress',
    approved: Boolean(data.approved),
    approvalStatus: data.approvalStatus || null,
  };
}

export async function POST(request) {
  try {
    const session = await readStudentSession(request);
    if (!session) return loginRequired();
    const { assignmentId } = await request.json();
    if (typeof assignmentId !== 'string' || !assignmentId) {
      return studentJson({ success: false, error: '과제 정보가 없습니다.' }, 400);
    }
    const assignmentRef = adminDb.collection('assignments').doc(assignmentId);
    const result = await adminDb.runTransaction(async (transaction) => {
      const assignment = await transaction.get(assignmentRef);
      if (!assignment.exists || !assignment.data().isActive) {
        return studentJson({ success: false, error: '참여할 수 없는 과제입니다.' }, 404);
      }
      if (assignment.data().teacherId !== session.teacherId) {
        return studentJson({ success: false, error: '우리 반 과제에만 참여할 수 있습니다.' }, 403);
      }
      const existing = await findStudentConversation(session, assignmentId, transaction);
      if (existing) {
        if (existing.data().status !== 'in_progress') {
          return studentJson({ success: false, alreadyExists: true, error: '이미 완료된 제출입니다. 선생님께 문의해 주세요.' });
        }
        if (!existing.data().studentAccountId) transaction.update(existing.ref, { studentAccountId: session.accountId });
        return studentJson({ success: true, resumed: true, conversationId: existing.id, conversation: serializeConversation(existing.id, existing.data()) });
      }
      const ref = adminDb.collection('conversations').doc(conversationDocumentId(assignmentId, session.accountId));
      const data = {
        assignmentId, studentAccountId: session.accountId, studentCode: session.student.code,
        studentName: session.student.name, messages: [], studentMessageCount: 0,
        score: null, feedback: '', higherScoreTip: '', nextStepTip: '', status: 'in_progress',
        approved: false, approvalStatus: null, startedAt: FieldValue.serverTimestamp(), completedAt: null,
      };
      transaction.create(ref, data);
      return studentJson({ success: true, resumed: false, conversationId: ref.id, conversation: serializeConversation(ref.id, data) });
    });
    return result;
  } catch (error) {
    console.error('Conversation entry error:', error?.code || 'internal');
    return studentJson({ success: false, error: '대화를 열 수 없습니다.' }, 500);
  }
}

export async function DELETE(request) {
  try {
    const teacher = await authenticateFirebaseRequest(request);
    const { searchParams } = new URL(request.url);
    const conversationId = searchParams.get('id');

    if (!conversationId) {
      return NextResponse.json({ success: false, error: '대화 ID가 필요합니다.' }, { status: 400 });
    }

    const convRef = adminDb.collection('conversations').doc(conversationId);
    const convSnap = await convRef.get();

    if (!convSnap.exists) {
      return NextResponse.json({ success: false, error: '대화를 찾을 수 없습니다.' }, { status: 404 });
    }

    const conv = convSnap.data();
    if (!conv.assignmentId) {
      return NextResponse.json({ success: false, error: '과제 정보가 없는 대화입니다.' }, { status: 400 });
    }

    const assignmentSnap = await adminDb.collection('assignments').doc(conv.assignmentId).get();
    if (!assignmentSnap.exists || assignmentSnap.data().teacherId !== teacher.uid) {
      return NextResponse.json({ success: false, error: '이 대화를 관리할 권한이 없습니다.' }, { status: 403 });
    }

    if (!await deleteWithComments(adminDb, convSnap, 'conversationId')) {
      return NextResponse.json({ success: false, error: '답변이 바뀌었어요. 새로고침한 뒤 확인해 주세요.' }, { status: 409 });
    }

    return NextResponse.json({
      success: true,
      message: '삭제가 완료되었습니다. 학생이 다시 참여할 수 있습니다.',
    });
  } catch (error) {
    if (error instanceof RequestError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }

    console.error('Delete conversation error:', error);
    return NextResponse.json({ success: false, error: '서버 오류' }, { status: 500 });
  }
}
