import { adminDb } from '@/lib/serverDb';
import { anonymizeName } from '@/lib/studentGallery';
import { readStudentSession, studentJson } from '@/lib/studentSession';

export async function GET(request) {
  const session = await readStudentSession(request);
  const assignmentId = request.nextUrl.searchParams.get('assignmentId');
  if (!session || !assignmentId) return studentJson({ success: true, loggedIn: false });

  const assignment = (await adminDb.collection('assignments').doc(assignmentId).get()).data();
  if (!assignment?.isActive || !assignment.galleryCommentsEnabled || assignment.teacherId !== session.teacherId) {
    return studentJson({ success: true, loggedIn: false });
  }
  return studentJson({
    success: true, loggedIn: true, anonymizedName: anonymizeName(session.student.name),
    studentCode: session.student.code,
  });
}
