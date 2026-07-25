import { auth } from './firebase';

async function getAuthHeaders(includeJson = true) {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('로그인이 필요합니다.');
  }

  const token = await user.getIdToken();
  const headers = {
    Authorization: `Bearer ${token}`,
  };

  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }

  return headers;
}

async function parseResponse(response) {
  const data = await response.json().catch(() => null);

  if (!response.ok || data?.success === false) {
    const error = new Error(data?.error || '요청 처리에 실패했습니다.');
    // 학생 계정 충돌처럼 상세 정보가 필요한 실패는 응답 본문을 그대로 넘긴다.
    error.data = data;
    throw error;
  }

  return data;
}

export async function saveTeacherSettings(uid, settings) {
  const response = await fetch('/api/teacher/settings', {
    method: 'POST',
    headers: await getAuthHeaders(),
    body: JSON.stringify(settings),
  });

  return parseResponse(response);
}

// 저장 전에 학생 계정 충돌을 미리 확인하고, 비어 있는 비밀번호를 발급받는다.
export async function checkStudentAccounts({ students = [], suggestName = '' } = {}) {
  const response = await fetch('/api/teacher/students/check', {
    method: 'POST',
    headers: await getAuthHeaders(),
    body: JSON.stringify({ students, suggestName }),
  });

  return parseResponse(response);
}

export async function getTeacherSettings(uid) {
  const response = await fetch('/api/teacher/settings', {
    method: 'GET',
    headers: await getAuthHeaders(false),
    cache: 'no-store',
  });

  const data = await parseResponse(response);
  return data.settings;
}

export async function createAssignment(teacherId, data) {
  const response = await fetch('/api/teacher/assignments', {
    method: 'POST',
    headers: await getAuthHeaders(),
    body: JSON.stringify(data),
  });

  const result = await parseResponse(response);
  return result.assignment;
}

export async function getAssignmentsByTeacher(teacherId) {
  const response = await fetch('/api/teacher/assignments', {
    method: 'GET',
    headers: await getAuthHeaders(false),
    cache: 'no-store',
  });

  const data = await parseResponse(response);
  return data.assignments;
}

export async function getAssignmentById(id) {
  const response = await fetch(`/api/teacher/assignments/${id}`, {
    method: 'GET',
    headers: await getAuthHeaders(false),
    cache: 'no-store',
  });

  const data = await parseResponse(response);
  return data.assignment;
}

export async function toggleAssignment(id, isActive) {
  const response = await fetch(`/api/teacher/assignments/${id}`, {
    method: 'PATCH',
    headers: await getAuthHeaders(),
    body: JSON.stringify({ isActive }),
  });

  await parseResponse(response);
}

export async function deleteAssignment(id) {
  const response = await fetch(`/api/teacher/assignments/${id}`, {
    method: 'DELETE',
    headers: await getAuthHeaders(false),
  });

  await parseResponse(response);
}

export async function duplicateAssignment(id) {
  const response = await fetch(`/api/teacher/assignments/${id}`, {
    method: 'POST',
    headers: await getAuthHeaders(),
  });

  const data = await parseResponse(response);
  return data.assignment;
}

export async function updateAssignment(id, payload) {
  const response = await fetch(`/api/teacher/assignments/${id}`, {
    method: 'PATCH',
    headers: await getAuthHeaders(),
    body: JSON.stringify(payload),
  });

  const data = await parseResponse(response);
  return data.assignment;
}

export async function getConversationsByAssignment(assignmentId) {
  const response = await fetch(`/api/teacher/assignments/${assignmentId}/conversations`, {
    method: 'GET',
    headers: await getAuthHeaders(false),
    cache: 'no-store',
  });

  const data = await parseResponse(response);
  return data.conversations;
}
