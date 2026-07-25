import { NextResponse } from 'next/server';

import { authenticateFirebaseRequest, RequestError } from '@/lib/serverAuth';
import {
  credKey,
  findStudentConflicts,
  loadTakenCredentials,
  suggestPassword,
} from '@/lib/studentAuth';

// 교사 설정 화면이 저장 전에 미리 물어보는 창구.
//   students  : 지금 편집 중인 학생 목록 → 겹치는 항목(conflicts)을 돌려준다
//   suggestName : 이름 하나 → 아무도 안 쓰는 4자리 비밀번호(suggestion)를 발급한다
export async function POST(request) {
  try {
    const teacher = await authenticateFirebaseRequest(request);
    const { students = [], suggestName = '' } = await request.json();

    const list = Array.isArray(students)
      ? students
          .filter((s) => s && typeof s.name === 'string' && s.name.trim())
          .map((s, index) => ({
            name: s.name.trim(),
            password: typeof s.password === 'string' ? s.password : String(s.password ?? ''),
            code: Number(s.code) > 0 ? Number(s.code) : index + 1,
          }))
      : [];

    const taken = await loadTakenCredentials(teacher.uid);
    const conflicts = findStudentConflicts(list, taken);

    // 대안 비밀번호는 우리 반이 이미 쓰는 것도 피해야 한다.
    const takenIncludingMine = new Set(taken);
    for (const student of list) {
      takenIncludingMine.add(credKey(student.name, student.password));
    }

    // 제안끼리도 겹치지 않게, 발급한 것을 바로 taken에 넣어가며 만든다.
    const withSuggestion = conflicts.map((conflict) => {
      if (conflict.scope === 'code') return conflict;
      const suggestion = suggestPassword(conflict.name, takenIncludingMine);
      takenIncludingMine.add(credKey(conflict.name, suggestion));
      return { ...conflict, suggestion };
    });

    return NextResponse.json({
      success: true,
      conflicts: withSuggestion,
      suggestion: suggestName.trim()
        ? suggestPassword(suggestName.trim(), takenIncludingMine)
        : null,
    });
  } catch (error) {
    if (error instanceof RequestError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }

    console.error('Student check API error:', error);
    return NextResponse.json({ success: false, error: '서버 오류' }, { status: 500 });
  }
}
