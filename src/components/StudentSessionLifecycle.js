'use client';

import { useEffect } from 'react';
import { prepareStudentSession, watchStudentSession } from '@/lib/studentClientSession';

export default function StudentSessionLifecycle() {
  useEffect(() => {
    void prepareStudentSession();
    return watchStudentSession();
  }, []);
  return null;
}
