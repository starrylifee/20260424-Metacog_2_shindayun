import { createHash } from 'node:crypto';

import { adminDb } from './serverDb';
import { needsLegacyRosterLookup, ownsConversation } from './studentSessionPolicy.mjs';

export function conversationDocumentId(assignmentId, accountId) {
  return createHash('sha256').update(JSON.stringify([assignmentId, accountId])).digest('hex');
}

export async function findStudentConversation(session, assignmentId, transaction) {
  const conversations = adminDb.collection('conversations');
  const get = (ref) => transaction ? transaction.get(ref) : ref.get();
  const known = await get(conversations.doc(conversationDocumentId(assignmentId, session.accountId)));
  if (known.exists && ownsConversation(session, known.data())) return known;

  let query = conversations.where('assignmentId', '==', assignmentId);
  if (!needsLegacyRosterLookup(session)) query = query.where('studentCode', '==', session.student.code);
  const snapshot = await get(query);
  return snapshot.docs.find((doc) => ownsConversation(session, doc.data()));
}

export async function studentHistory(session, assignmentIds) {
  const conversations = adminDb.collection('conversations');
  const assigned = new Set(assignmentIds);
  const documents = new Map();
  const tagged = await conversations.where('studentAccountId', '==', session.accountId).get();
  for (const doc of tagged.docs) {
    if (assigned.has(doc.data().assignmentId)) documents.set(doc.id, doc);
  }

  // Older records have only the roster number. Verify their original identity before returning them.
  for (let start = 0; start < assignmentIds.length; start += 30) {
    let query = conversations.where('assignmentId', 'in', assignmentIds.slice(start, start + 30));
    if (!needsLegacyRosterLookup(session)) query = query.where('studentCode', '==', session.student.code);
    const legacy = await query.get();
    for (const doc of legacy.docs) {
      if (ownsConversation(session, doc.data())) documents.set(doc.id, doc);
    }
  }
  return [...documents.values()];
}
