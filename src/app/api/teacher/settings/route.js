import { NextResponse } from 'next/server';

import { getTeacherConstraintDefaults } from '@/lib/chatConstraints';
import { generateUniqueClassCode } from '@/lib/classCode';
import { FieldValue, adminDb, serializeData } from '@/lib/serverDb';
import { authenticateFirebaseRequest, RequestError } from '@/lib/serverAuth';
import {
  conflictMessage,
  findStudentConflicts,
  loadTakenCredentials,
} from '@/lib/studentAuth';

export async function GET(request) {
  try {
    const teacher = await authenticateFirebaseRequest(request);
    const snapshot = await adminDb.collection('teachers').doc(teacher.uid).get();

    return NextResponse.json({
      success: true,
      settings: snapshot.exists ? serializeData(snapshot.data()) : null,
    });
  } catch (error) {
    if (error instanceof RequestError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }

    console.error('Teacher settings GET error:', error);
    return NextResponse.json({ success: false, error: '서버 오류' }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const teacher = await authenticateFirebaseRequest(request);
    const {
      growndClassId = '',
      growndApiKey = '',
      className = '',
      email = '',
      displayName = '',
      defaultMathMinTurns = null,
      defaultMathMaxTurns = null,
      defaultMinStudentMessageBytes = null,
      defaultMaxStudentMessageBytes = null,
      students = [],
    } = await request.json();

    const mathDefaults = getTeacherConstraintDefaults({
      defaultMathMinTurns,
      defaultMathMaxTurns,
      defaultMinStudentMessageBytes,
      defaultMaxStudentMessageBytes,
    });

    // Validate and normalize student list
    const normalizedStudents = Array.isArray(students)
      ? students
          .filter((s) => s && typeof s.name === 'string' && s.name.trim())
          .map((s, index) => ({
            name: s.name.trim(),
            password: typeof s.password === 'string' ? s.password : '',
            code: Number.isInteger(Number(s.code)) && Number(s.code) > 0
              ? Number(s.code)
              : index + 1,
          }))
      : [];

    // 학생 계정이 다른 학급과 겹치면 로그인 때 남의 반 기록이 열린다.
    // 저장 자체를 막아서 겹치는 계정이 만들어지지 않게 한다.
    const taken = await loadTakenCredentials(teacher.uid);
    const conflicts = findStudentConflicts(normalizedStudents, taken);

    if (conflicts.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: conflicts.map(conflictMessage).join(' '),
          conflicts,
        },
        { status: 409 }
      );
    }

    const ref = adminDb.collection('teachers').doc(teacher.uid);
    const snapshot = await ref.get();

    // 학급 코드는 한 번 생성되면 고정 (없을 때만 새로 발급)
    let classCode = snapshot.exists ? snapshot.data()?.classCode : null;
    if (!classCode) {
      classCode = await generateUniqueClassCode();
    }

    const payload = {
      growndClassId: growndClassId.trim(),
      growndApiKey: growndApiKey.trim(),
      className: className.trim(),
      classCode,
      email: email || teacher.email || '',
      displayName: displayName || teacher.name || '',
      defaultMathMinTurns: mathDefaults.minTurns,
      defaultMathMaxTurns: mathDefaults.maxTurns,
      defaultMinStudentMessageBytes: mathDefaults.minStudentMessageBytes,
      defaultMaxStudentMessageBytes: mathDefaults.maxStudentMessageBytes,
      students: normalizedStudents,
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (snapshot.exists) {
      await ref.update(payload);
    } else {
      await ref.set({
        ...payload,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    return NextResponse.json({ success: true, classCode });
  } catch (error) {
    if (error instanceof RequestError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }

    console.error('Teacher settings POST error:', error);
    return NextResponse.json({ success: false, error: '서버 오류' }, { status: 500 });
  }
}
