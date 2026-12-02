import { DUPLICATE_LOGIN_ERROR, findStudentMatches } from '@/lib/studentAuth';
import {
  issueStudentSession, loginRequired, readStudentSession, revokeStudentSession,
  sameOriginMutation, studentJson,
} from '@/lib/studentSession';

function publicStudent(student) {
  return { success: true, studentName: student.name, studentCode: student.code };
}

export async function POST(request) {
  if (!sameOriginMutation(request)) return studentJson({ success: false, error: '허용되지 않은 요청입니다.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    return studentJson({ success: false, error: '로그인 정보를 JSON으로 보내주세요.' }, 415);
  }
  const body = await request.json().catch(() => null);
  if (typeof body?.name !== 'string' || typeof body?.password !== 'string' || !body.name.trim() || !body.password.trim()) {
    return studentJson({ success: false, error: '닉네임과 비밀번호를 입력해주세요.' }, 400);
  }
  try {
    const matches = await findStudentMatches(body.name.trim(), body.password);
    if (!matches.length) return studentJson({ success: false, error: '닉네임 또는 비밀번호가 맞지 않습니다.' }, 401);
    if (matches.length !== 1) return studentJson({ success: false, duplicate: true, error: DUPLICATE_LOGIN_ERROR }, 409);
    const response = studentJson(publicStudent(matches[0].student));
    await issueStudentSession(request, response, matches[0]);
    return response;
  } catch {
    return studentJson({ success: false, error: '로그인할 수 없습니다. 잠시 후 다시 시도해주세요.' }, 500);
  }
}

export async function GET(request) {
  const session = await readStudentSession(request);
  return session ? studentJson(publicStudent(session.student)) : loginRequired();
}

export async function DELETE(request) {
  if (!sameOriginMutation(request)) return studentJson({ success: false, error: '허용되지 않은 요청입니다.' }, 403);
  const response = studentJson({ success: true });
  await revokeStudentSession(request, response);
  return response;
}
