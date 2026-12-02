import { galleryEntries } from '@/lib/studentGallery';
import { NextResponse } from 'next/server';

import { generateAIExampleAnswer } from '@/lib/aiExampleAnswer';
import { adminDb } from '@/lib/serverDb';

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');

  if (!code) {
    return NextResponse.json({ success: false, error: '입장 코드가 필요합니다.' });
  }

  try {
    const assignmentSnap = await adminDb
      .collection('assignments')
      .where('entryCode', '==', code.toUpperCase())
      .where('isActive', '==', true)
      .limit(1)
      .get();

    if (assignmentSnap.empty) {
      return NextResponse.json({ success: true, gallery: [], assignmentTitle: '' });
    }

    const assignmentDoc = assignmentSnap.docs[0];
    const assignment = assignmentDoc.data();
    const assignmentId = assignmentDoc.id;
    const gallery = await galleryEntries(assignmentId, assignment.scoreOptions);

    const showExampleAnswers = assignment.showExampleAnswers ?? false;
    let aiExampleAnswer = null;

    if (showExampleAnswers) {
      if (assignment.aiExampleAnswer) {
        aiExampleAnswer = assignment.aiExampleAnswer;
      } else {
        aiExampleAnswer = await generateAIExampleAnswer(assignment);
        if (aiExampleAnswer) {
          await assignmentDoc.ref.update({ aiExampleAnswer });
        }
      }
    }

    return NextResponse.json({
      success: true,
      gallery,
      assignmentTitle: assignment.title || '',
      assignmentId,
      galleryCommentsEnabled: assignment.galleryCommentsEnabled ?? false,
      showExampleAnswers,
      aiExampleAnswer,
    });
  } catch (error) {
    console.error('Gallery API error:', error);
    return NextResponse.json({ success: false, error: '서버 오류' }, { status: 500 });
  }
}
