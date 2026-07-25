import { randomInt } from 'crypto';

import { adminDb } from './serverDb';

// 학생 계정(이름+비밀번호)의 전역 유일성을 다루는 서버 전용 헬퍼.
// 학생 로그인은 이름+비밀번호 두 개뿐이라, 다른 학급에 같은 조합이 있으면
// 남의 반 학생 기록이 열린다. 그래서 (1) 교사가 저장할 때 겹치는 조합을 막고,
// (2) 이미 겹쳐 있는 계정은 로그인 자체를 차단한다.

const norm = (v) => String(v ?? '').trim();

// 이름과 비밀번호의 경계가 섞이지 않도록 배열로 감싸 직렬화한다.
// ("홍 길"+"동1234" 와 "홍"+"길 동1234" 가 같은 키가 되는 것을 막는다)
export const credKey = (name, password) => JSON.stringify([norm(name), norm(password)]);

export const DUPLICATE_LOGIN_ERROR =
  '같은 이름·비밀번호를 쓰는 학생이 다른 학급에도 있어요. 선생님께 새 비밀번호를 받아주세요.';

async function loadAllTeachers() {
  const snapshot = await adminDb.collection('teachers').get();
  return snapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() }));
}

function studentsOf(teacherData) {
  return Array.isArray(teacherData?.students) ? teacherData.students : [];
}

// 이름+비밀번호가 일치하는 학생을 모든 학급에서 찾는다.
// 결과가 2건 이상이면 계정이 겹친 것이므로 호출부에서 로그인을 막아야 한다.
export async function findStudentMatches(name, password) {
  const teachers = await loadAllTeachers();
  const matches = [];

  for (const teacher of teachers) {
    const student = studentsOf(teacher.data).find(
      (s) => norm(s.name) === norm(name) && norm(s.password) === norm(password)
    );
    if (student) {
      matches.push({ teacherId: teacher.id, teacherData: teacher.data, student });
    }
  }

  return matches;
}

// 다른 학급이 이미 쓰고 있는 (이름+비밀번호) 조합 목록
export async function loadTakenCredentials(excludeTeacherId) {
  const teachers = await loadAllTeachers();
  const taken = new Set();

  for (const teacher of teachers) {
    if (teacher.id === excludeTeacherId) continue;
    for (const student of studentsOf(teacher.data)) {
      if (norm(student.name)) taken.add(credKey(student.name, student.password));
    }
  }

  return taken;
}

// 이름은 그대로 두고, 아무도 쓰지 않는 4자리 비밀번호를 찾아준다.
export function suggestPassword(name, taken) {
  for (let i = 0; i < 200; i += 1) {
    const candidate = String(randomInt(1000, 10000));
    if (!taken.has(credKey(name, candidate))) return candidate;
  }
  return String(randomInt(1000, 10000));
}

// 학생 목록에서 겹치는 것을 모두 찾는다.
//   global : 다른 학급이 쓰는 이름+비밀번호 → 남의 반 기록이 열린다
//   class  : 같은 반 안에서 이름+비밀번호가 중복 → 누구로 로그인될지 모른다
//   code   : 번호(code) 중복 → 두 학생의 학습기록이 통째로 섞인다
//   empty  : 비밀번호가 비어 있음
export function findStudentConflicts(students, taken) {
  const conflicts = [];
  const seenCred = new Map();
  const seenCode = new Map();

  students.forEach((student, index) => {
    const name = norm(student.name);
    if (!name) return;

    const codeKey = String(student.code);
    if (seenCode.has(codeKey)) {
      conflicts.push({ index, name, scope: 'code', with: seenCode.get(codeKey) });
    } else {
      seenCode.set(codeKey, index);
    }

    if (!norm(student.password)) {
      conflicts.push({ index, name, scope: 'empty' });
      return;
    }

    const key = credKey(name, student.password);
    if (seenCred.has(key)) {
      conflicts.push({ index, name, scope: 'class', with: seenCred.get(key) });
    } else {
      seenCred.set(key, index);
      if (taken.has(key)) conflicts.push({ index, name, scope: 'global' });
    }
  });

  return conflicts;
}

export function conflictMessage(conflict) {
  switch (conflict.scope) {
    case 'global':
      return `${conflict.name}: 다른 학급에서 이미 쓰는 이름+비밀번호예요.`;
    case 'class':
      return `${conflict.name}: 우리 반에 같은 이름+비밀번호가 또 있어요.`;
    case 'code':
      return `${conflict.name}: 번호가 다른 학생과 겹쳐요.`;
    default:
      return `${conflict.name}: 비밀번호가 비어 있어요.`;
  }
}
