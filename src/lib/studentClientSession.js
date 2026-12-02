const SESSION_URL = '/api/student/session';
const MIGRATED_KEY = 'student-session-upgraded-v1';
const SESSION_CHANNEL = 'student-session-changed';
let upgrade;
let activeChannel;

function announceChange() {
  if (typeof BroadcastChannel === 'undefined') return;
  if (activeChannel) {
    activeChannel.postMessage('changed');
    return;
  }
  const channel = new BroadcastChannel(SESSION_CHANNEL);
  channel.postMessage('changed');
  channel.close();
}

async function postLogin(name, password) {
  return fetch(SESSION_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ name, password }),
  });
}

function withSessionLock(operation) {
  return navigator.locks ? navigator.locks.request(MIGRATED_KEY, operation) : operation();
}

async function upgradeOldSession() {
  try {
    const saved = sessionStorage.getItem('metacog_student') || sessionStorage.getItem('metacog_auth');
    sessionStorage.removeItem('metacog_student');
    sessionStorage.removeItem('metacog_auth');
    if (!saved || !navigator.locks) return;
    const { name, password } = JSON.parse(saved);
    if (typeof name !== 'string' || typeof password !== 'string' || !name.trim() || !password.trim()) return;
    await withSessionLock(async () => {
      if (localStorage.getItem(MIGRATED_KEY)) return;
      localStorage.setItem(MIGRATED_KEY, '1');
      const session = await fetch(SESSION_URL, { cache: 'no-store' });
      if (session.status === 401) {
        const response = await postLogin(name, password);
        if (response.ok) announceChange();
      }
    });
  } catch {
    // Private or expired sessions can sign in again using the regular form.
  }
}

export function prepareStudentSession() {
  if (!upgrade) upgrade = upgradeOldSession();
  return upgrade;
}

function markNewSession() {
  try { localStorage.setItem(MIGRATED_KEY, '1'); } catch { /* Storage can be disabled. */ }
  announceChange();
}

export async function loginStudent(name, password) {
  await prepareStudentSession();
  await withSessionLock(async () => {
    const response = await postLogin(name.trim(), password.trim());
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || '닉네임과 비밀번호를 확인해주세요.');
    markNewSession();
  });
}

export async function logoutStudent() {
  await prepareStudentSession();
  await withSessionLock(async () => {
    const response = await fetch(SESSION_URL, { method: 'DELETE', cache: 'no-store' });
    if (!response.ok && response.status !== 401) throw new Error('로그아웃하지 못했어요. 다시 시도해주세요.');
    markNewSession();
  });
}

export function watchStudentSession() {
  const refresh = () => {
    if (/^\/(dashboard|portfolio|chat|gallery)(\/|$)/.test(location.pathname)) location.reload();
  };
  const onPageShow = (event) => { if (event.persisted) refresh(); };
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(SESSION_CHANNEL);
  activeChannel = channel;
  if (channel) channel.onmessage = refresh;
  window.addEventListener('pageshow', onPageShow);
  return () => {
    channel?.close();
    if (activeChannel === channel) activeChannel = null;
    window.removeEventListener('pageshow', onPageShow);
  };
}
