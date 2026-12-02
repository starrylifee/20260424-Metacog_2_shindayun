import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashStudentPassword, inspectRoster, migrateRoster, needsMigration, proposedPasswordAvailable,
  publicStudent, saveRoster, studentIdentity, verifyStudentPassword } from '../src/lib/studentPasswords.mjs';
import { commitRoster } from '../src/lib/rosterStore.mjs';

const original = { name: '초록별', code: 3, password: '3104' };
const teacher = 'synthetic-teacher';

test('legacy upgrade preserves login and identity, never returns a verifier to the teacher', async () => {
  const [student] = await migrateRoster(teacher, [original]);
  assert(!needsMigration(student));
  assert.deepEqual(studentIdentity(teacher, original), studentIdentity(teacher, student));
  assert(await verifyStudentPassword(student, original.password));
  assert(!await verifyStudentPassword(student, 'wrong'));
  assert.deepEqual(await migrateRoster(teacher, [student]), [student]);
  assert.notEqual(await hashStudentPassword(original.password), student.passwordHash);
  assert.deepEqual(Object.keys(publicStudent(teacher, student)).sort(), ['accountId', 'code', 'name']);
});

test('ordinary settings save retains the old verifier, explicit reset or identity changes revoke sessions', async () => {
  const [student] = await migrateRoster(teacher, [original]);
  const safe = publicStudent(teacher, student);
  const [unchanged] = await saveRoster(teacher, [student], [safe], []);
  assert.deepEqual(unchanged, student);
  const [reset] = await saveRoster(teacher, [student], [{...safe, password: '4201'}], []);
  assert(await verifyStudentPassword(reset,'4201'));
  assert(!await verifyStudentPassword(reset,original.password));
  assert.equal(reset.accountId, student.accountId);
  assert.notEqual(reset.credentialVersion, student.credentialVersion);
  const [renamed] = await saveRoster(teacher, [student], [{...safe, name: '다른별'}], []);
  assert.equal(renamed.passwordHash, student.passwordHash);
  assert.notEqual(renamed.credentialVersion, student.credentialVersion);
  const [newAccount] = await saveRoster(teacher, [], [{...original}], []);
  assert.notEqual(newAccount.accountId, student.accountId);
  await assert.rejects(saveRoster(teacher, [], [safe], []));
});

test('legacy collisions remain visible across migration and can be resolved by resetting one PIN', async () => {
  const [a] = await migrateRoster(teacher, [original]);
  const [b] = await migrateRoster('other', [{...original, code: 7}], [a]);
  assert.notEqual(a.passwordHash, b.passwordHash);
  assert.equal(a.passwordGroup, b.passwordGroup);
  const safe = publicStudent(teacher, a);
  assert.deepEqual((await inspectRoster(teacher, [a], [safe], [b])).conflicts.map(c=>c.scope), ['global']);
  const [reset] = await saveRoster(teacher, [a], [{...safe, password:'8802'}], [b]);
  const clean = await inspectRoster(teacher, [reset], [publicStudent(teacher,reset)], [b]);
  assert.deepEqual(clean.conflicts, []);
  assert.equal(await proposedPasswordAvailable(original.name, original.password, clean.drafts, [b]), false);
  const same = await inspectRoster(teacher, [], [original, { ...original, code: 5 }], []);
  assert.equal(same.conflicts[0].scope, 'class');
});

test('new rows require a password, retyped nickname collisions require verification, client hashes have no authority', async () => {
  const [a] = await migrateRoster(teacher, [original]);
  const safe = publicStudent(teacher,a);
  const rows = [ { ...safe, name:'빨강별' }, { name:'빨강별', code:5, password:'9923' } ];
  assert.equal((await inspectRoster(teacher,[a],rows,[])).conflicts[0].scope,'rename');
  assert.equal((await inspectRoster(teacher,[a],[{...rows[0],password:original.password},rows[1]],[])).conflicts.length,0);
  const invalid = {name:'가상학생',code:4, passwordHash:a.passwordHash, credentialVersion:'forged'};
  await assert.rejects(saveRoster(teacher,[],[invalid],[]));
  await assert.rejects(saveRoster(teacher,[a],[safe,safe],[]));
});

test('a concurrent write causes fresh preparation before the next commit', async () => {
  let version = 1, prepared = 0, writes = 0;
  const timestamp = value => ({ value, isEqual(other) { return this.value === other.value; } });
  const getRoster = () => ({size:1, docs:[{id:teacher, updateTime:timestamp(version), data:()=>({rosterRevision:version})}]});
  const gate = {get: async()=>({data:()=>({revision:1})})};
  const query = {get:async()=>getRoster()};
  const db = {doc:()=>gate, collection:()=>({select:()=>query,doc:id=>id}),
    runTransaction: async callback=>callback({
      get:async ref=>ref===gate ? gate.get() : getRoster(), set:()=>{ writes++; },
    })};
  const output=await commitRoster(db,teacher,async snapshot=>{
    prepared++;
    if(prepared===1) version++;
    return {data:{value:prepared},result:snapshot.docs[0].data().rosterRevision};
  });
  assert.equal(output,2);
  assert.equal(prepared,2);
  assert.equal(writes,2);
});
