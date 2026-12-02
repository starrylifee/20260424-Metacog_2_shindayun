'use client';

import { Fragment, useState, useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { auth } from '@/lib/firebase';
import BotAvatar from '@/components/BotAvatar';
import { onAuthStateChanged } from 'firebase/auth';
import { getChatLengthExamples, getTeacherConstraintDefaults } from '@/lib/chatConstraints';
import { checkStudentAccounts, getTeacherSettings, saveTeacherSettings } from '@/lib/firestore';

// 번호는 1~99. 빈 번호 중 가장 작은 것을 쓴다. (max+1 로 하면 99번 학생이 있을 때 100이 된다)
function nextAvailableCode(students) {
  const used = new Set(students.map((s) => Number(s.code)));
  for (let n = 1; n <= 99; n += 1) {
    if (!used.has(n)) return n;
  }
  return 99;
}

const CONFLICT_TEXT = {
  global: '다른 학급에서 이미 쓰는 이름+비밀번호예요',
  class: '우리 반에 같은 이름+비밀번호가 또 있어요',
  code: '번호가 다른 학생과 겹쳐요 (기록이 섞입니다)',
  empty: '비밀번호가 비어 있어요',
  rename: '같은 닉네임이 있어 사용할 비밀번호를 한 번 입력해 주세요',
};

export default function TeacherSettings() {
  const router = useRouter();
  const mathDefaults = getTeacherConstraintDefaults({});
  const lengthExamples = getChatLengthExamples();
  const [user, setUser] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const [settings, setSettings] = useState({
    className: '',
    classCode: '',
    growndClassId: '',
    growndApiKey: '',
    defaultMathMinTurns: mathDefaults.minTurns,
    defaultMathMaxTurns: mathDefaults.maxTurns,
    defaultMinStudentMessageBytes: mathDefaults.minStudentMessageBytes,
    defaultMaxStudentMessageBytes: mathDefaults.maxStudentMessageBytes,
    students: [],
    rosterRevision: 0,
  });

  const [newStudent, setNewStudent] = useState({ name: '', password: '', code: '' });

  // 학생 계정 충돌 (다른 학급과 겹침 / 우리 반 안에서 겹침 / 번호 겹침)
  const [conflicts, setConflicts] = useState([]);
  const [checking, setChecking] = useState(false);

  // 이미 겹쳐 있는 계정은 화면에 들어오자마자 모달로 알린다. (편집 중에는 다시 뜨지 않게)
  const [showConflictModal, setShowConflictModal] = useState(false);
  const warnedRef = useRef(false);

  // 행 번호 → 충돌 정보. 짝이 되는 상대 행도 같이 표시한다.
  const conflictByRow = useMemo(() => {
    const map = {};
    for (const conflict of conflicts) {
      map[conflict.index] = conflict;
      if (typeof conflict.with === 'number' && !map[conflict.with]) {
        map[conflict.with] = { ...conflict, index: conflict.with };
      }
    }
    return map;
  }, [conflicts]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (u) => {
      if (!u) {
        router.push('/teacher');
        return;
      }
      setUser(u);

      const existing = await getTeacherSettings(u.uid);
      if (existing) {
        setSettings({
          className: existing.className || '',
          classCode: existing.classCode || '',
          growndClassId: existing.growndClassId || '',
          growndApiKey: existing.growndApiKey || '',
          defaultMathMinTurns: existing.defaultMathMinTurns ?? mathDefaults.minTurns,
          defaultMathMaxTurns: existing.defaultMathMaxTurns ?? mathDefaults.maxTurns,
          defaultMinStudentMessageBytes: existing.defaultMinStudentMessageBytes ?? mathDefaults.minStudentMessageBytes,
          defaultMaxStudentMessageBytes: existing.defaultMaxStudentMessageBytes ?? mathDefaults.maxStudentMessageBytes,
          students: Array.isArray(existing.students) ? existing.students : [],
          rosterRevision: existing.rosterRevision || 0,
        });
      }
    });
    return () => unsubscribe();
  }, [router]);

  // 학생 목록이 바뀔 때마다 겹치는 계정이 없는지 서버에 물어본다.
  useEffect(() => {
    if (!user) return undefined;

    const timer = setTimeout(async () => {
      setChecking(true);
      try {
        const result = await checkStudentAccounts({ students: settings.students });
        const found = result.conflicts || [];
        setConflicts(found);

        if (found.length > 0 && !warnedRef.current) {
          warnedRef.current = true;
          setShowConflictModal(true);
        }
      } catch {
        // 검사 실패는 저장 단계에서 서버가 다시 막는다.
      } finally {
        setChecking(false);
      }
    }, 600);

    return () => clearTimeout(timer);
  }, [settings.students, user]);

  const handleSave = async (e) => {
    e.preventDefault();

    if (conflicts.length > 0) {
      alert('겹치는 학생 계정이 있어요. 빨간 표시를 먼저 정리해주세요.');
      return;
    }

    setSaving(true);
    setSaved(false);

    try {
      const result = await saveTeacherSettings(user.uid, {
        rosterRevision: settings.rosterRevision,
        className: settings.className,
        growndClassId: settings.growndClassId,
        growndApiKey: settings.growndApiKey,
        defaultMathMinTurns: settings.defaultMathMinTurns,
        defaultMathMaxTurns: settings.defaultMathMaxTurns,
        defaultMinStudentMessageBytes: settings.defaultMinStudentMessageBytes,
        defaultMaxStudentMessageBytes: settings.defaultMaxStudentMessageBytes,
        students: settings.students,
        email: user.email,
        displayName: user.displayName,
      });
      setSettings((prev) => ({
        ...prev, classCode: result.classCode, rosterRevision: result.rosterRevision, students: result.students,
      }));
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      console.error('Save error:', err);
      if (err?.data?.conflicts?.length) {
        setConflicts(err.data.conflicts);
        alert(`겹치는 학생 계정이 있어 저장하지 못했어요.\n${err.message}`);
      } else {
        alert(err.message || '저장에 실패했습니다.');
      }
    }
    setSaving(false);
  };

  // 아무도 쓰지 않는 4자리 비밀번호를 서버에서 받아온다.
  const fetchPassword = async (name) => {
    try {
      const result = await checkStudentAccounts({
        students: settings.students,
        suggestName: name,
      });
      return result.suggestion || '';
    } catch {
      return '';
    }
  };

  const addStudent = async () => {
    const name = newStudent.name.trim();
    if (!name) {
      alert('학생이 로그인할 닉네임을 입력해 주세요.');
      return;
    }

    // 비밀번호를 비워두면 겹치지 않는 것으로 자동 발급한다.
    let password = newStudent.password.trim();
    if (!password) {
      password = await fetchPassword(name);
      if (!password) {
        alert('비밀번호를 만들지 못했어요. 직접 입력해주세요.');
        return;
      }
    }

    const nextCode = newStudent.code ? Number(newStudent.code) : nextAvailableCode(settings.students);

    setSettings((prev) => ({
      ...prev,
      students: [...prev.students, { name, password, code: nextCode }],
    }));
    setNewStudent({ name: '', password: '', code: '' });
  };

  // 겹치는 비밀번호를 한 번에 바꾼다. (번호 겹침은 어느 쪽을 살릴지 알 수 없어 제외)
  const resolveAllPasswords = () => {
    const fixes = {};
    for (const conflict of conflicts) {
      if (conflict.scope !== 'code' && conflict.suggestion) {
        fixes[conflict.index] = conflict.suggestion;
      }
    }
    if (Object.keys(fixes).length === 0) return;

    setSettings((prev) => ({
      ...prev,
      students: prev.students.map((s, i) => (fixes[i] ? { ...s, password: fixes[i] } : s)),
    }));
  };

  // 충돌 행 고치기: 비밀번호 충돌이면 대안 비밀번호로, 번호 충돌이면 빈 번호로 바꾼다.
  const resolveConflict = async (index, conflict) => {
    if (conflict.scope === 'code') {
      updateStudent(index, 'code', nextAvailableCode(settings.students));
      return;
    }

    const password =
      conflict.suggestion || (await fetchPassword(settings.students[index]?.name || ''));
    if (password) updateStudent(index, 'password', password);
  };

  const removeStudent = (index) => {
    setSettings((prev) => ({
      ...prev,
      students: prev.students.filter((_, i) => i !== index),
    }));
  };

  const updateStudent = (index, field, value) => {
    setSettings((prev) => {
      const next = [...prev.students];
      next[index] = { ...next[index], [field]: field === 'code' ? Number(value) : value };
      return { ...prev, students: next };
    });
  };

  if (!user) return null;

  const conflictNames = [...new Set(conflicts.map((c) => c.name))];
  const hasCodeConflict = conflicts.some((c) => c.scope === 'code');
  const fixableCount = conflicts.filter((c) => c.scope !== 'code' && c.suggestion).length;

  return (
    <div className="page-container">
      {showConflictModal && (
        <div
          onClick={() => setShowConflictModal(false)}
          style={{
            position: 'fixed', inset: 0, zIndex: 1000,
            background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(4px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: 'var(--bg-card)',
              borderRadius: 'var(--radius-xl)',
              padding: '2rem 2.25rem',
              boxShadow: 'var(--shadow-md)',
              maxWidth: '30rem',
              width: '100%',
            }}
          >
            <p style={{ fontSize: '1.15rem', fontWeight: 700, margin: '0 0 0.75rem', color: '#d70015' }}>
              ⚠️ 학생 계정이 겹쳐 있어요
            </p>
            <p style={{ fontSize: '0.92rem', lineHeight: 1.65, color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
              학생 {conflictNames.length}명의 이름+비밀번호가 다른 학급 학생과 같습니다.
              이대로면 <strong>이 학생들은 로그인할 수 없고</strong>, 예전에는 남의 반 기록이
              열리기도 했습니다.
            </p>
            <p style={{
              fontSize: '0.88rem', color: 'var(--text-muted)', margin: '0 0 1.25rem',
              wordBreak: 'keep-all',
            }}>
              대상: {conflictNames.slice(0, 12).join(', ')}
              {conflictNames.length > 12 ? ` 외 ${conflictNames.length - 12}명` : ''}
            </p>

            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={fixableCount === 0}
                onClick={() => {
                  resolveAllPasswords();
                  setShowConflictModal(false);
                }}
              >
                🔑 비밀번호 {fixableCount}건 한 번에 바꾸기
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowConflictModal(false)}
              >
                직접 고칠게요
              </button>
            </div>

            <p className="form-hint" style={{ margin: '0.9rem 0 0' }}>
              바꾼 뒤 반드시 <strong>저장</strong>하고, 새 비밀번호를 학생들에게 알려주세요.
              {hasCodeConflict && ' 번호가 겹친 학생은 자동으로 못 고쳐서 직접 수정해야 합니다.'}
            </p>
          </div>
        </div>
      )}

      <nav className="navbar">
        <Link href="/teacher" className="navbar-brand">
          <BotAvatar size={22} /> 오늘배움봇
        </Link>
        <Link href="/teacher" className="btn btn-ghost btn-sm">← 대시보드</Link>
      </nav>

      <div className="content-wrapper content-narrow">
        <h1 className="heading-section">⚙️ 설정</h1>

        <form onSubmit={handleSave}>
          {/* 학급 정보 */}
          <div className="card-glass" style={{ marginBottom: '1.5rem' }}>
            <h3 style={{ marginBottom: '1rem', fontSize: '1rem', color: 'var(--purple-light)' }}>
              🏫 학급 정보
            </h3>
            <div className="form-group">
              <label className="form-label">학급 이름</label>
              <input
                type="text"
                className="form-input"
                placeholder="예: 5학년 4반 배움 탐구노트"
                value={settings.className}
                onChange={(e) => setSettings((prev) => ({ ...prev, className: e.target.value }))}
              />
              <p className="form-hint">학급 대시보드(작업장) 상단에 표시됩니다.</p>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">학급 코드</label>
              {settings.classCode ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <strong style={{
                    fontSize: '1.4rem',
                    letterSpacing: '0.2em',
                    color: 'var(--cyan-primary)',
                  }}>
                    {settings.classCode}
                  </strong>
                  <Link href={`/class/${settings.classCode}`} className="btn btn-secondary btn-sm">
                    🗂️ 작업장 열기
                  </Link>
                </div>
              ) : (
                <p className="form-hint" style={{ marginTop: 0 }}>
                  저장하면 학급 코드가 자동으로 만들어집니다. 이 코드로 학생·교사 모두 학급 작업장에 입장합니다.
                </p>
              )}
            </div>
          </div>

          {/* 학생 목록 */}
          <div className="card-glass" style={{ marginBottom: '1.5rem' }}>
            <h3 style={{ marginBottom: '1rem', fontSize: '1rem', color: 'var(--purple-light)' }}>
              🎒 학생 목록 (닉네임 / 비밀번호 / Grownd 번호)
            </h3>
            <p className="form-hint" style={{ marginBottom: '1rem' }}>
              학생은 여기에 등록한 닉네임과 비밀번호로 로그인합니다. Grownd 번호는 포인트 전송에 사용됩니다.
              학생을 추가할 때 비밀번호를 비우면 자동으로 발급합니다. 새 비밀번호는 저장하기 전에 학생에게 알려 주세요.
              기존 학생은 비밀번호 칸을 비우면 그대로 유지되고, 새 값을 입력한 뒤 저장하면 재설정됩니다.
            </p>

            {conflicts.length > 0 && (
              <div
                className="card"
                style={{
                  padding: '0.75rem 1rem',
                  marginBottom: '1rem',
                  border: '1.5px solid rgba(215, 0, 21, 0.5)',
                  background: 'rgba(215, 0, 21, 0.06)',
                }}
              >
                <p style={{ margin: '0 0 0.6rem', fontSize: '0.88rem', color: '#d70015' }}>
                  ⚠️ 겹치는 학생 계정이 {conflicts.length}건 있어요. 정리해야 저장됩니다.
                  다른 학급과 이름+비밀번호가 같으면 학생이 남의 반 기록을 보게 됩니다.
                </p>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={resolveAllPasswords}
                  disabled={!conflicts.some((c) => c.scope !== 'code' && c.suggestion)}
                >
                  🔑 겹치는 비밀번호 한 번에 바꾸기
                </button>
                <p className="form-hint" style={{ margin: '0.5rem 0 0' }}>
                  바뀐 비밀번호는 표에서 바로 확인할 수 있어요. 저장한 뒤 학생들에게 알려주세요.
                  (번호가 겹친 학생은 어느 쪽을 살릴지 알 수 없어 직접 고쳐야 합니다)
                </p>
              </div>
            )}

            {settings.students.length > 0 && (
              <div style={{ marginBottom: '1rem' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <th style={{ padding: '0.5rem', textAlign: 'left', color: 'var(--text-secondary)', fontWeight: 500 }}>닉네임</th>
                      <th style={{ padding: '0.5rem', textAlign: 'left', color: 'var(--text-secondary)', fontWeight: 500 }}>비밀번호</th>
                      <th style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--text-secondary)', fontWeight: 500, width: '80px' }}>번호</th>
                      <th style={{ width: '48px' }} />
                    </tr>
                  </thead>
                  <tbody>
                    {settings.students.map((student, index) => {
                      const conflict = conflictByRow[index];
                      const badField = conflict?.scope === 'code' ? 'code' : 'password';
                      const badStyle = {
                        borderColor: '#d70015',
                        boxShadow: '0 0 0 1px rgba(215, 0, 21, 0.35)',
                      };
                      return (
                        <Fragment key={index}>
                        <tr style={conflict ? undefined : { borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                          <td style={{ padding: '0.4rem 0.5rem' }}>
                            <input
                              type="text"
                              className="form-input"
                              style={{ padding: '0.35rem 0.6rem', fontSize: '0.88rem' }}
                              value={student.name}
                              onChange={(e) => updateStudent(index, 'name', e.target.value)}
                            />
                          </td>
                          <td style={{ padding: '0.4rem 0.5rem' }}>
                            <input
                              type="text"
                              className="form-input"
                              style={{
                                padding: '0.35rem 0.6rem',
                                fontSize: '0.88rem',
                                ...(conflict && badField === 'password' ? badStyle : {}),
                              }}
                              value={student.password || ''}
                              autoComplete="off"
                              aria-label={student.name + '의 새 비밀번호'}
                              placeholder={student.accountId ? '변경 시 입력' : '새 비밀번호'}
                              onChange={(e) => updateStudent(index, 'password', e.target.value)}
                            />
                          </td>
                          <td style={{ padding: '0.4rem 0.5rem' }}>
                            <input
                              type="number"
                              min="1"
                              max="99"
                              className="form-input"
                              style={{
                                padding: '0.35rem 0.4rem',
                                fontSize: '0.88rem',
                                textAlign: 'center',
                                ...(conflict && badField === 'code' ? badStyle : {}),
                              }}
                              value={student.code}
                              onChange={(e) => updateStudent(index, 'code', e.target.value)}
                            />
                          </td>
                          <td style={{ padding: '0.4rem 0.5rem', textAlign: 'center' }}>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              style={{ padding: '0.25rem 0.5rem' }}
                              onClick={() => removeStudent(index)}
                            >
                              ✕
                            </button>
                          </td>
                        </tr>

                        {conflict && (
                          <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                            <td colSpan={4} style={{ padding: '0 0.5rem 0.5rem' }}>
                              <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.5rem',
                                flexWrap: 'wrap',
                              }}>
                                <span style={{ fontSize: '0.78rem', color: '#d70015' }}>
                                  ⚠️ {CONFLICT_TEXT[conflict.scope]}
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  style={{ padding: '0.15rem 0.5rem', fontSize: '0.76rem' }}
                                  onClick={() => resolveConflict(index, conflict)}
                                >
                                  {conflict.scope === 'code'
                                    ? '빈 번호로 바꾸기'
                                    : `${conflict.suggestion || '새 비밀번호'}로 바꾸기`}
                                </button>
                              </div>
                            </td>
                          </tr>
                        )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* 학생 추가 행 */}
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div className="form-group" style={{ marginBottom: 0, flex: 2, minWidth: '100px' }}>
                <label className="form-label" style={{ fontSize: '0.8rem' }}>닉네임</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="예: 초록별"
                  value={newStudent.name}
                  onChange={(e) => setNewStudent((prev) => ({ ...prev, name: e.target.value }))}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addStudent())}
                />
              </div>
              <div className="form-group" style={{ marginBottom: 0, flex: 2, minWidth: '100px' }}>
                <label className="form-label" style={{ fontSize: '0.8rem' }}>비밀번호</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="비우면 자동"
                  value={newStudent.password}
                  onChange={(e) => setNewStudent((prev) => ({ ...prev, password: e.target.value }))}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addStudent())}
                />
              </div>
              <div className="form-group" style={{ marginBottom: 0, width: '80px' }}>
                <label className="form-label" style={{ fontSize: '0.8rem' }}>번호</label>
                <input
                  type="number"
                  min="1"
                  max="99"
                  className="form-input"
                  placeholder="자동"
                  value={newStudent.code}
                  onChange={(e) => setNewStudent((prev) => ({ ...prev, code: e.target.value }))}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addStudent())}
                />
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ marginBottom: 0 }}
                onClick={addStudent}
              >
                + 추가
              </button>
            </div>
          </div>

          {/* Grownd 설정 */}
          <div className="card-glass" style={{ marginBottom: '1.5rem' }}>
            <h3 style={{ marginBottom: '1.5rem', fontSize: '1rem', color: 'var(--purple-light)' }}>
              🌱 Grownd API 설정
            </h3>

            <div className="form-group">
              <label className="form-label">클래스 ID (Class ID)</label>
              <input
                id="input-class-id"
                type="text"
                className="form-input"
                placeholder="예: NP0hetJ3wyQKFtRnFeftmPiy8Dl4_2"
                value={settings.growndClassId}
                onChange={(e) => setSettings(prev => ({ ...prev, growndClassId: e.target.value }))}
              />
            </div>

            <div className="form-group">
              <label className="form-label">API 키 (API Key)</label>
              <input
                id="input-api-key"
                type="password"
                className="form-input"
                placeholder="Grownd에서 발급받은 API 키"
                value={settings.growndApiKey}
                onChange={(e) => setSettings(prev => ({ ...prev, growndApiKey: e.target.value }))}
              />
              <p className="form-hint">채팅 완료 시 해당 학생의 Grownd 번호로 포인트가 자동 전송됩니다.</p>
            </div>
          </div>

          {/* 대화 기본값 */}
          <div className="card-glass" style={{ marginBottom: '1.5rem' }}>
            <h3 style={{ marginBottom: '1rem', fontSize: '1rem', color: 'var(--purple-light)' }}>
              💬 새 과제 기본값
            </h3>

            <div className="form-group">
              <label className="form-label">수학 최소 / 최대 턴</label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <input
                  type="number"
                  min="1"
                  max={settings.defaultMathMaxTurns}
                  className="form-input"
                  value={settings.defaultMathMinTurns}
                  onChange={(e) => {
                    const v = Number(e.target.value || 1);
                    setSettings((prev) => ({
                      ...prev,
                      defaultMathMinTurns: v,
                      defaultMathMaxTurns: Math.max(prev.defaultMathMaxTurns, v),
                    }));
                  }}
                />
                <input
                  type="number"
                  min={settings.defaultMathMinTurns}
                  max="12"
                  className="form-input"
                  value={settings.defaultMathMaxTurns}
                  onChange={(e) => {
                    const v = Number(e.target.value || settings.defaultMathMinTurns);
                    setSettings((prev) => ({
                      ...prev,
                      defaultMathMaxTurns: Math.max(v, prev.defaultMathMinTurns),
                    }));
                  }}
                />
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">학생 답변 길이 기본값 (최소 / 최대 바이트)</label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <input
                  type="number"
                  min="1"
                  max={settings.defaultMaxStudentMessageBytes}
                  className="form-input"
                  value={settings.defaultMinStudentMessageBytes}
                  onChange={(e) => {
                    const v = Number(e.target.value || 1);
                    setSettings((prev) => ({
                      ...prev,
                      defaultMinStudentMessageBytes: v,
                      defaultMaxStudentMessageBytes: Math.max(prev.defaultMaxStudentMessageBytes, v),
                    }));
                  }}
                />
                <input
                  type="number"
                  min={settings.defaultMinStudentMessageBytes}
                  max="4000"
                  className="form-input"
                  value={settings.defaultMaxStudentMessageBytes}
                  onChange={(e) => {
                    const v = Number(e.target.value || settings.defaultMinStudentMessageBytes);
                    setSettings((prev) => ({
                      ...prev,
                      defaultMaxStudentMessageBytes: Math.max(v, prev.defaultMinStudentMessageBytes),
                    }));
                  }}
                />
              </div>
              <p className="form-hint" style={{ marginTop: '0.75rem' }}>
                바이트 예시: {lengthExamples.map((ex) => `${ex.label} ${ex.bytes}B`).join(' · ')}
              </p>
            </div>
          </div>

          <button
            id="btn-save-settings"
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%' }}
            disabled={saving || checking || conflicts.length > 0}
          >
            {saving
              ? '저장 중...'
              : checking
                ? '학생 계정 확인 중...'
                : conflicts.length > 0
                  ? '⚠️ 겹치는 학생 계정을 정리해주세요'
                  : saved
                    ? '✅ 저장 완료!'
                    : '💾 저장'}
          </button>
        </form>
      </div>
    </div>
  );
}
