import { NextResponse } from 'next/server';

import { FieldValue, adminDb } from '@/lib/serverDb';
import { readStudentSession, loginRequired, studentJson } from '@/lib/studentSession';
import { anonymizeName, commentTarget } from '@/lib/studentGallery';
import { createHash } from 'node:crypto';

const MAX_COMMENT_LENGTH = 50;

// GET: fetch comments for a conversation (public)
export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const conversationId = searchParams.get('conversationId');

  if (!conversationId) {
    return NextResponse.json(
      { success: false, error: '대화 ID가 필요합니다.' },
      { status: 400 }
    );
  }

  try {
    if (!await commentTarget(conversationId)) return studentJson({ success: false, error: '공개된 갤러리 답변이 아닙니다.' }, 403);
    const commentsSnap = await adminDb
      .collection('gallery_comments')
      .where('conversationId', '==', conversationId)
      .limit(100)
      .get();

    const comments = commentsSnap.docs
      .map((doc) => {
        const data = doc.data();
        return {
          id: doc.id,
          commenterName: data.commenterName,
          comment: data.comment,
          createdAt: data.createdAt ? data.createdAt.toMillis() : 0,
        };
      })
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(({ id, commenterName, comment }) => ({ id, commenterName, comment }));

    return NextResponse.json({ success: true, comments });
  } catch (error) {
    console.error('Gallery comments GET error:', error);
    return NextResponse.json({ success: false, error: '서버 오류' }, { status: 500 });
  }
}

// POST: create a comment (requires gallery session)
export async function POST(request) {
  try {
    const session = await readStudentSession(request);
    if (!session) return loginRequired();

    const { conversationId, comment } = await request.json();

    if (typeof conversationId !== 'string' || !conversationId || typeof comment !== 'string' || !comment.trim()) {
      return NextResponse.json(
        { success: false, error: '댓글 내용을 입력해주세요.' },
        { status: 400 }
      );
    }

    const trimmed = comment.trim();
    if (trimmed.length > MAX_COMMENT_LENGTH) {
      return NextResponse.json(
        { success: false, error: `댓글은 ${MAX_COMMENT_LENGTH}자 이내로 입력해주세요.` },
        { status: 400 }
      );
    }

    const assignmentId = await commentTarget(conversationId, session.teacherId);
    if (!assignmentId) return studentJson({ success: false, error: '우리 반 갤러리에 공개된 답변에만 댓글을 달 수 있습니다.' }, 403);

    const comments = adminDb.collection('gallery_comments');
    const key = createHash('sha256').update(JSON.stringify([conversationId, session.accountId])).digest('hex');
    const docRef = comments.doc(key);
    const commenterName = anonymizeName(session.student.name);
    const created = await adminDb.runTransaction(async (tx) => {
      const previous = await tx.get(comments.where('conversationId', '==', conversationId));
      if (previous.docs.some((doc) => {
        const data = doc.data();
        if (data.commenterAccountId) return data.commenterAccountId === session.accountId;
        return session.accountId.startsWith('legacy-') && data.commenterCode === session.student.code;
      })) return false;
      tx.create(docRef, {
        assignmentId, conversationId, commenterAccountId: session.accountId,
        commenterCode: session.student.code, commenterName, comment: trimmed, createdAt: FieldValue.serverTimestamp(),
      });
      return true;
    });
    if (!created) return studentJson({ success: false, error: '이미 이 답변에 응원을 남겼어요.' }, 409);

    return NextResponse.json({
      success: true,
      comment: {
        id: docRef.id,
        commenterName,
        comment: trimmed,
      },
    });
  } catch (error) {
    console.error('Gallery comments POST error:', error);
    return NextResponse.json({ success: false, error: '서버 오류' }, { status: 500 });
  }
}
