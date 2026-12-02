import { randomUUID } from 'node:crypto';

export function splitRosters(snapshot, teacherId) {
  const mine = snapshot.docs.find((doc) => doc.id === teacherId)?.data() || {};
  return {
    mine,
    others: snapshot.docs.filter((doc) => doc.id !== teacherId).flatMap((doc) => doc.data().students || []),
  };
}

// Hashes are calculated outside of Firestore's transaction lock deadline.
// Reject a stale snapshot if another teacher, an older writer, or the migrator won.
export async function commitRoster(db, teacherId, prepare) {
  const teachers = db.collection('teachers');
  const lock = db.doc('studentRosterState/writes');
  const query = teachers.select('students', 'classCode', 'rosterRevision');
  for (let attempt = 0; attempt < 5; attempt++) {
    const initial = await lock.get();
    const snapshot = await query.get();
    const change = await prepare(snapshot);
    if (!change.data) return change.result;
    const committed = await db.runTransaction(async (tx) => {
      const gate = await tx.get(lock);
      if (initial.data()?.revision !== gate.data()?.revision) return false;
      const refreshed = await tx.get(query);
      const versions = new Map(snapshot.docs.map((doc) => [doc.id, doc.updateTime]));
      if (refreshed.size !== versions.size || refreshed.docs.some((doc) => !versions.get(doc.id)?.isEqual(doc.updateTime))) {
        return false;
      }
      tx.set(teachers.doc(teacherId), change.data, { merge: true });
      tx.set(lock, { revision: randomUUID() });
      return true;
    });
    if (committed) return change.result;
  }
  throw new Error('다른 창에서 명단을 저장하고 있습니다. 잠시 후 다시 시도해 주세요.');
}
