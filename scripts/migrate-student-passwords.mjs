import { adminApp, adminDb } from '../src/lib/serverDb.js';
import { commitRoster, splitRosters } from '../src/lib/rosterStore.mjs';
import { migrateRoster, needsMigration, studentIdentity, verifyStudentPassword } from '../src/lib/studentPasswords.mjs';

const mode = process.argv[2];
if (!['--check', '--apply'].includes(mode)) {
  console.error('Usage: node --env-file=<project environment> scripts/migrate-student-passwords.mjs --check|--apply');
  process.exit(2);
}

async function main() {
  const project = adminApp.options.projectId || adminApp.options.credential?.projectId;
  if (project !== 'metacog-2-shindayun') throw new Error('Unexpected project');
  // Never export a roster or print credentials, student names, or document IDs.
  let converted = 0;
  if (mode === '--apply') {
    const list = await adminDb.collection('teachers').select().get();
    for (const doc of list.docs) {
      converted += await commitRoster(adminDb, doc.id, async (snapshot) => {
        const { mine, others } = splitRosters(snapshot, doc.id);
        const original = mine.students || [];
        const count = original.filter(needsMigration).length;
        if (!count) return { result: 0 };
        const students = await migrateRoster(doc.id, original, others);
        for (const [index, old] of original.entries()) {
          const next = students[index];
          if (Object.hasOwn(next, 'password') || studentIdentity(doc.id, old).accountId !== next.accountId ||
              (old.password?.trim() && !await verifyStudentPassword(next, old.password))) {
            throw new Error('Credential migration invariant failed');
          }
        }
        return { data: { students }, result: count };
      });
    }
  }
  const result = await adminDb.collection('teachers').select('students').get();
  let accounts = 0, legacy = 0, plaintextFields = 0;
  for (const doc of result.docs) {
    for (const student of doc.data().students || []) {
      accounts++;
      if (needsMigration(student)) legacy++;
      if (Object.hasOwn(student, 'password')) plaintextFields++;
    }
  }
  console.log(JSON.stringify({ project, accounts, converted, legacy, plaintextFields }));
  if (legacy || plaintextFields) process.exitCode = 3;
}

main().catch(() => {
  console.error('마이그레이션이 완료되지 않았습니다. 프로젝트와 관리자 권한을 확인한 뒤 같은 명령으로 재시도하세요.');
  process.exitCode = 1;
});
