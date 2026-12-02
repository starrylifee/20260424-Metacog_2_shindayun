import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';

import { CHAT_SESSION_COOKIE } from './chatSession';
import { adminDb } from './serverDb';
import { studentIdentity } from './studentPasswords.mjs';
import { currentStudent, SESSION_SECONDS, studentTokenId } from './studentSessionPolicy.mjs';

const COOKIE = 'metacog_student_session';
const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' };
const sessions = () => adminDb.collection('student_sessions');

export function sameOriginMutation(request) {
  const origin = request.headers.get('origin');
  return !origin || origin === new URL(request.url).origin;
}

export function studentJson(body, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export function loginRequired() {
  return studentJson({ success: false, error: '학생 로그인이 필요합니다.' }, 401);
}

function cookieRef(request) {
  const id = studentTokenId(request.cookies.get(COOKIE)?.value);
  return id ? sessions().doc(id) : null;
}

export async function readStudentSession(request) {
  if (request.method !== 'GET' && !sameOriginMutation(request)) return null;
  const ref = cookieRef(request);
  if (!ref) return null;
  const snap = await ref.get();
  if (!snap.exists) return null;
  const record = snap.data();
  if (!(record.expiresAt?.toMillis?.() > Date.now())) {
    await ref.delete();
    return null;
  }
  const teacher = await adminDb.collection('teachers').doc(record.teacherId).get();
  const session = currentStudent(record, teacher.data());
  if (!session) await ref.delete();
  return session;
}

export async function issueStudentSession(request, response, match) {
  const token = randomBytes(32).toString('hex');
  const previous = cookieRef(request);
  const batch = adminDb.batch();
  if (previous) batch.delete(previous);
  // Expired cookies usually never reach the server again. Discard old records as logins continue.
  const expired = await sessions().where('expiresAt', '<=', new Date()).limit(10).get();
  for (const doc of expired.docs) {
    if (doc.id !== previous?.id) batch.delete(doc.ref);
  }
  batch.create(sessions().doc(studentTokenId(token)), {
    teacherId: match.teacherId,
    ...studentIdentity(match.teacherId, match.student),
    expiresAt: new Date(Date.now() + SESSION_SECONDS * 1000),
  });
  await batch.commit();
  response.cookies.set(COOKIE, token, { ...cookieOptions, maxAge: SESSION_SECONDS });
  clearActivityCookies(response);
}

function clearActivityCookies(response) {
  response.cookies.set(CHAT_SESSION_COOKIE, '', { ...cookieOptions, maxAge: 0 });
  response.cookies.set('metacog_gallery_session', '', { ...cookieOptions, maxAge: 0 });
}

export async function revokeStudentSession(request, response) {
  const ref = cookieRef(request);
  if (ref) await ref.delete();
  response.cookies.set(COOKIE, '', { ...cookieOptions, maxAge: 0 });
  clearActivityCookies(response);
}
