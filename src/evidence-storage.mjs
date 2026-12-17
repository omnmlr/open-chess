import { isDeepStrictEqual } from 'node:util';

const catalog = {
  audits: 'oc_evidence_audits_v1',
  assignments: 'oc_evidence_assignments_v1',
  attempts: 'oc_evidence_attempts_v1',
};
const maxPayloadBytes = 8 * 1024 * 1024;

function key(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 256 || value.includes('\0')) {
    throw new TypeError('Expected a nonempty bounded evidence identifier');
  }
  return value;
}

function instant(value) {
  if (typeof value !== 'string' && (!Number.isSafeInteger(value) || value < 0)) {
    throw new TypeError('Expected ISO time or epoch milliseconds');
  }
  const millis = typeof value === 'string' ? Date.parse(value) : value;
  if (!Number.isSafeInteger(millis) || millis < 0 || !Number.isFinite(new Date(millis).getTime())) {
    throw new TypeError('Invalid evidence timestamp');
  }
  return millis;
}

function encode(value) {
  const data = JSON.stringify(value);
  if (typeof data !== 'string' || Buffer.byteLength(data) > maxPayloadBytes) {
    throw new RangeError('Evidence exceeds the stored record limit');
  }
  return data;
}

function decode(row) {
  return row ? JSON.parse(row.payload) : null;
}

// Savepoints preserve any caller transaction without holding a lock across grading.
function atomic(db, work) {
  db.exec('SAVEPOINT oc_evidence_storage');
  try {
    const value = work();
    db.exec('RELEASE oc_evidence_storage');
    return value;
  } catch (error) {
    db.exec('ROLLBACK TO oc_evidence_storage; RELEASE oc_evidence_storage');
    throw error;
  }
}

export function initEvidenceStorage(db) {
  atomic(db, () => db.exec(`
    CREATE TABLE IF NOT EXISTS oc_evidence_audits_v1(
      id TEXT PRIMARY KEY NOT NULL,
      scope_id TEXT NOT NULL,
      created_ms INTEGER NOT NULL,
      payload TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS oc_evidence_audits_scope_v1
      ON oc_evidence_audits_v1(scope_id,created_ms DESC,id);
    CREATE TABLE IF NOT EXISTS oc_evidence_assignments_v1(
      id TEXT PRIMARY KEY NOT NULL,
      scope_id TEXT NOT NULL,
      created_ms INTEGER NOT NULL,
      payload TEXT NOT NULL,
      abandoned_ms INTEGER,
      UNIQUE(id,scope_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS oc_evidence_assignments_scope_v1
      ON oc_evidence_assignments_v1(scope_id,created_ms DESC,id);

    CREATE TABLE IF NOT EXISTS oc_evidence_attempts_v1(
      assignment_id TEXT PRIMARY KEY NOT NULL,
      scope_id TEXT NOT NULL,
      submitted_ms INTEGER NOT NULL,
      payload TEXT NOT NULL,
      FOREIGN KEY(assignment_id,scope_id)
        REFERENCES oc_evidence_assignments_v1(id,scope_id)
        ON DELETE CASCADE
    ) STRICT;
    CREATE INDEX IF NOT EXISTS oc_evidence_attempts_scope_v1
      ON oc_evidence_attempts_v1(scope_id,submitted_ms DESC,assignment_id);
  `));
}

function saveImmutable(db, table, record) {
  const id = key(record?.id), scope = key(record?.scopeId);
  const time = instant(record.createdAt), payload = encode(record);
  return atomic(db, () => {
    const { changes } = db.prepare(`
      INSERT INTO ${table}(id,scope_id,created_ms,payload) VALUES(?,?,?,?)
      ON CONFLICT(id) DO NOTHING
    `).run(id, scope, time, payload);
    if (changes) return { inserted: true };
    const previous = decode(db.prepare(`SELECT payload FROM ${table} WHERE id=? AND scope_id=?`).get(id, scope));
    if (previous && isDeepStrictEqual(previous, JSON.parse(payload))) return { inserted: false };
    throw new Error('Evidence record identifier is already in use');
  });
}

export function saveAudit(db, record) {
  if (!record?.condition || !record.coverage || !Array.isArray(record.observations)) {
    throw new TypeError('Audit requires condition, coverage, and observations');
  }
  return saveImmutable(db, catalog.audits, record);
}

export function recentAudit(db, scopeId) {
  return decode(db.prepare(`
    SELECT payload FROM oc_evidence_audits_v1 WHERE scope_id=?
    ORDER BY created_ms DESC,id LIMIT 1
  `).get(key(scopeId)));
}

export function saveAssignment(db, record, { onePending = false } = {}) {
  if (record?.abandonedAt !== undefined) throw new TypeError('New assignments cannot be abandoned');
  if (!onePending) {
    const result = saveImmutable(db, catalog.assignments, record);
    return { ...result, assignment: JSON.parse(encode(record)) };
  }
  const id = key(record?.id), scope = key(record?.scopeId);
  const time = instant(record.createdAt), payload = encode(record);
  return atomic(db, () => {
    const { changes } = db.prepare(`
      INSERT INTO oc_evidence_assignments_v1(id,scope_id,created_ms,payload)
      SELECT ?,?,?,? WHERE NOT EXISTS(
        SELECT 1 FROM oc_evidence_assignments_v1 AS assignment
        WHERE scope_id=? AND abandoned_ms IS NULL AND NOT EXISTS(
          SELECT 1 FROM oc_evidence_attempts_v1 AS attempt WHERE attempt.assignment_id=assignment.id
        )
      ) ON CONFLICT(id) DO NOTHING
    `).run(id, scope, time, payload, scope);
    if (changes) return { inserted: true, assignment: JSON.parse(payload) };
    const pending = pendingAssignment(db,scope);
    if (pending) return { inserted: false, assignment: pending };
    throw new Error('Assignment identifier is already in use');
  });
}

export function getAssignment(db, id, scopeId) {
  return decode(db.prepare(`
    SELECT payload FROM oc_evidence_assignments_v1 WHERE id=? AND scope_id=?
  `).get(key(id), key(scopeId)));
}

export function pendingAssignment(db, scopeId) {
  return decode(db.prepare(`
    SELECT assignment.payload FROM oc_evidence_assignments_v1 AS assignment
    WHERE assignment.scope_id=? AND assignment.abandoned_ms IS NULL AND NOT EXISTS(
      SELECT 1 FROM oc_evidence_attempts_v1 AS attempt WHERE attempt.assignment_id=assignment.id
    )
    ORDER BY assignment.created_ms DESC,assignment.id LIMIT 1
  `).get(key(scopeId)));
}

export function updateAssignment(db, { id, scopeId, expected, record }) {
  id = key(id); scopeId = key(scopeId);
  if (expected?.id !== id || record?.id !== id || expected.scopeId !== scopeId || record.scopeId !== scopeId ||
      instant(expected.createdAt) !== instant(record.createdAt) || record.abandonedAt !== undefined) {
    throw new TypeError('Assignment identity and creation time are immutable');
  }
  return atomic(db, () => {
    const payload = encode(record);
    const updated = db.prepare(`
      UPDATE oc_evidence_assignments_v1 AS assignment SET payload=?
      WHERE id=? AND scope_id=? AND payload=? AND abandoned_ms IS NULL AND NOT EXISTS(
        SELECT 1 FROM oc_evidence_attempts_v1 AS attempt WHERE attempt.assignment_id=assignment.id
      )
    `).run(payload,id,scopeId,encode(expected));
    if (!updated.changes) throw new Error('Assignment changed or was already submitted');
    return JSON.parse(payload);
  });
}

export function getAttempt(db, id, scopeId) {
  return decode(db.prepare(`
    SELECT payload FROM oc_evidence_attempts_v1 WHERE assignment_id=? AND scope_id=?
  `).get(key(id),key(scopeId)));
}

export function abandonAssignment(db, { id, scopeId, abandonedAt, expected }) {
  id = key(id); scopeId = key(scopeId);
  const time = instant(abandonedAt);
  if (expected !== undefined && (expected?.id !== id || expected.scopeId !== scopeId)) throw new TypeError('Expected assignment does not match the abandonment scope');
  const snapshot = expected === undefined ? null : encode(expected);
  return atomic(db, () => {
    const row = db.prepare(`
      UPDATE oc_evidence_assignments_v1 AS assignment
      SET abandoned_ms=?, payload=json_set(payload,'$.abandonedAt',?)
      WHERE id=? AND scope_id=? AND abandoned_ms IS NULL AND (? IS NULL OR payload=?) AND NOT EXISTS(
        SELECT 1 FROM oc_evidence_attempts_v1 AS attempt WHERE attempt.assignment_id=assignment.id
      ) RETURNING payload
    `).get(time,new Date(time).toISOString(),id,scopeId,snapshot,snapshot);
    if (!row) throw new Error('Assignment changed, was abandoned, or was already submitted');
    return decode(row);
  });
}

export function loadScopedEvidence(db, scopeId, { limit = 1000 } = {}) {
  const scope = key(scopeId);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new RangeError('Evidence limit must be 1–10000');
  return atomic(db, () => {
    const assignments = db.prepare(`
      SELECT payload FROM oc_evidence_assignments_v1 WHERE scope_id=?
      ORDER BY created_ms DESC,id LIMIT ?
    `).all(scope, limit + 1);
    const attempts = db.prepare(`
      SELECT payload FROM oc_evidence_attempts_v1 WHERE scope_id=?
      ORDER BY submitted_ms DESC,assignment_id LIMIT ?
    `).all(scope, limit + 1);
    return {
      assignments: assignments.slice(0, limit).map(decode),
      attempts: attempts.slice(0, limit).map(decode),
      pending: pendingAssignment(db, scope),
      omitted: { assignments: assignments.length > limit, attempts: attempts.length > limit },
    };
  });
}

// 'attempt' is an opaque pre-graded, retry-stable record. Do not include a new
// wall-clock timestamp inside it; submittedAt is recorded separately.
export function submitAssignmentOnce(db, { id, scopeId, submittedAt, attempt, expected }) {
  id = key(id); scopeId = key(scopeId);
  const submitted = instant(submittedAt);
  if (expected !== undefined && (expected?.id !== id || expected.scopeId !== scopeId)) throw new TypeError('Expected assignment does not match the submission scope');
  const snapshot = expected === undefined ? null : encode(expected);
  if (!attempt || typeof attempt !== 'object' || Array.isArray(attempt)) throw new TypeError('Attempt record is required');
  const payload = encode({
    ...attempt,
    assignmentId: id,
    scopeId,
    submittedAt: new Date(submitted).toISOString(),
  });
  return atomic(db, () => {
    const { changes } = db.prepare(`
      INSERT INTO oc_evidence_attempts_v1(assignment_id,scope_id,submitted_ms,payload)
      SELECT id,scope_id,?,? FROM oc_evidence_assignments_v1 WHERE id=? AND scope_id=? AND abandoned_ms IS NULL AND (? IS NULL OR payload=?)
      ON CONFLICT(assignment_id) DO NOTHING
    `).run(submitted, payload, id, scopeId, snapshot, snapshot);
    if (changes) return { inserted: true, attempt: JSON.parse(payload) };
    const previous = decode(db.prepare(`
      SELECT payload FROM oc_evidence_attempts_v1 WHERE assignment_id=? AND scope_id=?
    `).get(id, scopeId));
    if (!previous) {
      if (snapshot && getAssignment(db,id,scopeId)) throw new Error('Assignment changed before the attempt could be recorded');
      throw new Error('Assignment not found for this scope');
    }
    const { submittedAt: previousTime, ...previousGrade } = previous;
    const { submittedAt: candidateTime, ...candidateGrade } = JSON.parse(payload);
    if (!isDeepStrictEqual(previousGrade, candidateGrade)) throw new Error('Assignment already has a different recorded attempt');
    return { inserted: false, attempt: previous };
  });
}

export function exportEvidenceStorage(db) {
  return atomic(db, () => ({
    format: 'openchess-evidence-v1',
    audits: db.prepare('SELECT payload FROM oc_evidence_audits_v1 ORDER BY created_ms,id').all().map(decode),
    assignments: db.prepare('SELECT payload FROM oc_evidence_assignments_v1 ORDER BY created_ms,id').all().map(decode),
    attempts: db.prepare('SELECT payload FROM oc_evidence_attempts_v1 ORDER BY submitted_ms,assignment_id').all().map(decode),
  }));
}

// Caller handles secure_delete and any outer transaction/VACUUM.
export function eraseEvidenceStorage(db) {
  atomic(db, () => db.exec(`
    DELETE FROM oc_evidence_attempts_v1;
    DELETE FROM oc_evidence_assignments_v1;
    DELETE FROM oc_evidence_audits_v1;
  `));
}
