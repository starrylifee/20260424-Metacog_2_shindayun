import { FieldValue, adminDb } from '@/lib/serverDb';
import { readStudentSession, loginRequired, studentJson } from '@/lib/studentSession';
import { anonymizeName, commentTarget } from '@/lib/studentGallery';
import { commentId, publicComments } from '@/lib/galleryReplies.mjs';

const MAX_COMMENT_LENGTH = 50;
const duplicate = () => studentJson({
  success: false, alreadyCommented: true, error: '이미 이 답변에 응원을 남겼어요.',
}, 409);
const outdated = () => studentJson({
  success: false, stale: true, error: '답변이 바뀌었거나 공개가 끝났어요. 새로고침해 주세요.',
}, 409);

async function readReplies(tx, target, session) {
  const collection = adminDb.collection('gallery_comments');
  // Only an existing, unversioned answer needs to inspect pre-update comments.
  const query = target.submission.legacySince
    ? collection.where('conversationId', '==', target.conversationId)
    : collection.where('submissionId', '==', target.submission.id);
  return publicComments((await tx.get(query)).docs, target, session);
}

// Anyone can read a visible answer. Only the session's own participation flag
// is returned, never commenters' account IDs or roster numbers.
export async function GET(request) {
  const params = new URL(request.url).searchParams;
  const conversationId = params.get('conversationId');
  const submissionId = params.get('submissionId');
  if (!conversationId) return studentJson({ success: false, error: '대화 ID가 필요합니다.' }, 400);
  try {
    const session = await readStudentSession(request);
    const result = await adminDb.runTransaction(async tx => {
      const target = await commentTarget(tx, conversationId, submissionId);
      return target ? readReplies(tx, target, session) : null;
    }, { readOnly: true });
    return result ? studentJson({ success: true, ...result }) : outdated();
  } catch (error) {
    console.error('Gallery comments GET error:', error?.code || 'internal');
    return studentJson({ success: false, error: '응원을 불러오지 못했어요.' }, 500);
  }
}

export async function POST(request) {
  try {
    const session = await readStudentSession(request);
    if (!session) return loginRequired();
    const { conversationId, submissionId, comment } = await request.json();
    const trimmed = typeof comment === 'string' ? comment.trim() : '';
    if (!conversationId || !trimmed) return studentJson({ success: false, error: '응원을 입력해 주세요.' }, 400);
    if (trimmed.length > MAX_COMMENT_LENGTH) {
      return studentJson({ success: false, error: '응원은 50자 이내로 입력해 주세요.' }, 400);
    }

    const result = await adminDb.runTransaction(async tx => {
      const target = await commentTarget(tx, conversationId, submissionId);
      if (!target) return 'stale';
      if (target.teacherId !== session.teacherId) return 'forbidden';
      const ref = adminDb.collection('gallery_comments').doc(commentId(target, session));
      // Older comments had different document IDs. For new answers create()
      // itself enforces one reply per account, including simultaneous requests.
      if (target.submission.legacySince && (await readReplies(tx, target, session)).alreadyCommented) {
        return 'duplicate';
      }
      const commenterName = anonymizeName(session.student.name);
      tx.create(ref, {
        assignmentId: target.assignmentId, conversationId, submissionId,
        commenterAccountId: session.accountId, commenterName,
        comment: trimmed, createdAt: FieldValue.serverTimestamp(),
      });
      return { id: ref.id, commenterName, comment: trimmed };
    });
    if (result === 'stale') return outdated();
    if (result === 'forbidden') return studentJson({ success: false, error: '우리 반 답변에만 응원할 수 있어요.' }, 403);
    if (result === 'duplicate') return duplicate();
    return studentJson({ success: true, comment: result, alreadyCommented: true });
  } catch (error) {
    if (error?.code === 6 || error?.code === 'already-exists') return duplicate();
    console.error('Gallery comments POST error:', error?.code || 'internal');
    return studentJson({ success: false, error: '응원을 보내지 못했어요.' }, 500);
  }
}
