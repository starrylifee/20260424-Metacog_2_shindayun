import { NextResponse } from 'next/server';

import { getTeacherConstraintDefaults } from '@/lib/chatConstraints';
import { generateUniqueClassCode } from '@/lib/classCode';
import { FieldValue, adminDb, serializeData } from '@/lib/serverDb';
import { authenticateFirebaseRequest, RequestError } from '@/lib/serverAuth';
import { commitRoster, splitRosters } from '@/lib/rosterStore.mjs';
import { publicStudent, RosterError, saveRoster } from '@/lib/studentPasswords.mjs';

export async function GET(request) {
  try {
    const teacher = await authenticateFirebaseRequest(request);
    const snapshot = await adminDb.collection('teachers').doc(teacher.uid).get();
    let settings = null;
    if (snapshot.exists) {
      const { students = [], ...rest } = snapshot.data();
      settings = { ...serializeData(rest), students: students.map((s) => publicStudent(teacher.uid, s)) };
    }
    return NextResponse.json({ success: true, settings }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof RequestError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return NextResponse.json({ success: false, error: '설정을 읽지 못했습니다.' }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const teacher = await authenticateFirebaseRequest(request);
    const input = await request.json();
    const limits = getTeacherConstraintDefaults(input);
    const settings = {
      growndClassId: (input.growndClassId || '').trim(),
      growndApiKey: (input.growndApiKey || '').trim(),
      className: (input.className || '').trim(),
      email: input.email || teacher.email || '',
      displayName: input.displayName || teacher.name || '',
      defaultMathMinTurns: limits.minTurns,
      defaultMathMaxTurns: limits.maxTurns,
      defaultMinStudentMessageBytes: limits.minStudentMessageBytes,
      defaultMaxStudentMessageBytes: limits.maxStudentMessageBytes,
    };
    const result = await commitRoster(adminDb, teacher.uid, async (snapshot) => {
      const { mine, others } = splitRosters(snapshot, teacher.uid);
      const currentRevision = mine.rosterRevision || 0;
      if (input.rosterRevision !== currentRevision) {
        throw new RosterError('다른 창에서 명단이 바뀌었어요. 새로고침한 뒤 다시 저장해 주세요.');
      }
      const students = await saveRoster(teacher.uid, mine.students || [], input.students, others);
      const classCode = mine.classCode || generateUniqueClassCode(new Set(snapshot.docs.map((d) => d.data().classCode)));
      const rosterRevision = currentRevision + 1;
      const created = snapshot.docs.some((d) => d.id === teacher.uid) ? {} : { createdAt: FieldValue.serverTimestamp() };
      return {
        data: { ...settings, ...created, students, rosterRevision, classCode, updatedAt: FieldValue.serverTimestamp() },
        result: { classCode, rosterRevision, students: students.map((s) => publicStudent(teacher.uid, s)) },
      };
    });
    return NextResponse.json({ success: true, ...result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof RosterError || error instanceof RequestError) {
      return NextResponse.json({ success: false, error: error.message, conflicts: error.conflicts }, { status: error.status || 409 });
    }
    return NextResponse.json({ success: false, error: '설정을 저장하지 못했습니다.' }, { status: 500 });
  }
}
