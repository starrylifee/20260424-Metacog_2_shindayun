import { NextResponse } from 'next/server';
import { authenticateFirebaseRequest, RequestError } from '@/lib/serverAuth';
import { adminDb } from '@/lib/serverDb';
import { suggestPassword } from '@/lib/studentAuth';
import { splitRosters } from '@/lib/rosterStore.mjs';
import { inspectRoster, RosterError } from '@/lib/studentPasswords.mjs';

export async function POST(request) {
  try {
    const teacher = await authenticateFirebaseRequest(request);
    const { students = [], suggestName = '' } = await request.json();
    const snapshot = await adminDb.collection('teachers').select('students').get();
    const { mine, others } = splitRosters(snapshot, teacher.uid);
    const { drafts, conflicts } = await inspectRoster(teacher.uid, mine.students || [], students, others);
    const issued = new Set();
    for (const conflict of conflicts) {
      if (conflict.scope !== 'code') conflict.suggestion = await suggestPassword(conflict.name, drafts, others, issued);
    }
    return NextResponse.json({
      success: true, conflicts,
      suggestion: suggestName.trim() ? await suggestPassword(suggestName.trim(), drafts, others, issued) : null,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof RequestError || error instanceof RosterError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status || 409 });
    }
    return NextResponse.json({ success: false, error: '학생 계정 확인에 실패했어요.' }, { status: 500 });
  }
}
