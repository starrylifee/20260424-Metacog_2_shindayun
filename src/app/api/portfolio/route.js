import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/serverDb';
import { readStudentSession, loginRequired, studentJson } from '@/lib/studentSession';
import { studentHistory } from '@/lib/studentConversations';

export async function GET(request) {
  try {
    const session = await readStudentSession(request);
    if (!session) return loginRequired();
    const { teacherId, student } = session;
    const name = student.name;

    // 해당 교사의 전체 과제 조회
    const assignmentsSnap = await adminDb
      .collection('assignments')
      .where('teacherId', '==', teacherId)
      .get();

    const assignmentIds = assignmentsSnap.docs.map((d) => d.id);
    const assignmentMap = {};
    for (const doc of assignmentsSnap.docs) {
      assignmentMap[doc.id] = { id: doc.id, ...doc.data() };
    }

    if (assignmentIds.length === 0) {
      return studentJson({ success: true, conversations: [], studentName: name });
    }

    // Firestore 'in' 연산자는 최대 30개 지원 → 배치 처리
    const conversations = [];

    for (const doc of await studentHistory(session, assignmentIds)) {
      const data = doc.data();
      const assignment = assignmentMap[data.assignmentId] || null;
      conversations.push({
        id: doc.id,
        status: data.status,
        score: data.score ?? null,
        originalScore: data.originalScore ?? null,
        approved: Boolean(data.approved),
        feedback: data.feedback || '',
        higherScoreTip: data.higherScoreTip || '',
        messages: data.messages || [],
        completedAt: data.completedAt || null,
        startedAt: data.startedAt || null,
        assignment: assignment
          ? {
              id: assignment.id,
              title: assignment.title,
              subject: assignment.subject || '수학',
              grade: assignment.grade || '',
              standards: assignment.standards || [],
              scoreOptions: assignment.scoreOptions || [],
            }
          : null,
      });
    }

    return studentJson({ success: true, conversations, studentName: name });
  } catch (error) {
    console.error('Portfolio API error:', error);
    return NextResponse.json({ success: false, error: '서버 오류' }, { status: 500 });
  }
}
