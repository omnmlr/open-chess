/**
 * Search projection for the private game archive. The games JSON remains the
 * authority; import and migration update this index in the caller's transaction.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS openchess_archive_meta_v1 (
  version INTEGER PRIMARY KEY CHECK(version=1)
);
CREATE TABLE IF NOT EXISTS openchess_archive_game_v1 (
  id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  import_order INTEGER NOT NULL,
  played_at INTEGER,
  white_key TEXT,
  black_key TEXT,
  source TEXT,
  time_control TEXT NOT NULL,
  rated INTEGER,
  complete INTEGER NOT NULL,
  opening_key TEXT NOT NULL,
  result TEXT
);
CREATE INDEX IF NOT EXISTS openchess_archive_date_v1
  ON openchess_archive_game_v1(played_at DESC, import_order DESC);
CREATE INDEX IF NOT EXISTS openchess_archive_white_date_v1
  ON openchess_archive_game_v1(white_key, played_at DESC, import_order DESC);
CREATE INDEX IF NOT EXISTS openchess_archive_black_date_v1
  ON openchess_archive_game_v1(black_key, played_at DESC, import_order DESC);
CREATE INDEX IF NOT EXISTS openchess_archive_pool_date_v1
  ON openchess_archive_game_v1(source, time_control, rated, complete, played_at DESC, import_order DESC);
CREATE INDEX IF NOT EXISTS openchess_archive_provenance_v1
  ON sources(game, source);
`;

const UPSERT = `
INSERT INTO openchess_archive_game_v1
 (id, import_order, played_at, white_key, black_key, source, time_control, rated, complete, opening_key, result)
VALUES (?, (SELECT rowid FROM games WHERE id = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (id) DO UPDATE SET
 import_order=excluded.import_order, played_at=excluded.played_at,
 white_key=excluded.white_key, black_key=excluded.black_key,
 source=excluded.source, time_control=excluded.time_control,
 rated=excluded.rated, complete=excluded.complete, opening_key=excluded.opening_key, result=excluded.result
`;

const stringOrNull = x => typeof x === 'string' ? x : null;
const playerKey = x => stringOrNull(x)?.trim().toLowerCase() ?? null;
export const ARCHIVE_DATE_MAX = 8640000000000000;
const validEpoch = x => Number.isSafeInteger(x) && Math.abs(x) <= ARCHIVE_DATE_MAX;

export function archivePlayedTime(game) {
  if (validEpoch(game.playedAt) && game.playedAt >= 0) return game.playedAt;
  const h = game.headers ?? {};
  const date = (stringOrNull(h.UTCDate ?? h.Date) ?? '').replaceAll('.', '-');
  const time = /^\d{2}:\d{2}:\d{2}$/.test(h.UTCTime ?? '') ? h.UTCTime : '00:00:00';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const millis = Date.parse(date + 'T' + time + 'Z');
  return Number.isFinite(millis) && new Date(millis).toISOString().startsWith(date + 'T') ? millis : null;
}

function writeProjection(statement, id, game) {
  const h=game.headers ?? {};
  statement.run(id,id,archivePlayedTime(game),playerKey(h.White),playerKey(h.Black),
    stringOrNull(game.source),stringOrNull(game.timeClass ?? h.TimeControl) ?? 'unclassified',
    typeof game.rated === 'boolean' ? Number(game.rated) : null,
    Number(game.complete === true), (stringOrNull(h.Opening ?? h.ECO) ?? '').toLowerCase(),
    stringOrNull(game.result));
}

/** Called inside the store schema transaction; uses bounded batches on legacy stores. */
export function initArchiveIndex(db) {
  db.exec(SCHEMA);
  if (db.prepare('SELECT 1 FROM openchess_archive_meta_v1 WHERE version=1').get()) return;
  const write = db.prepare(UPSERT);
  const batch = db.prepare('SELECT rowid, id, payload FROM games WHERE rowid > ? ORDER BY rowid LIMIT 200');
  let rowid = 0;
  for (;;) {
    const rows = batch.all(rowid);
    if (!rows.length) break;
    for (const row of rows) {
      writeProjection(write,row.id,JSON.parse(row.payload));
      rowid=row.rowid;
    }
  }
  db.exec('INSERT INTO openchess_archive_meta_v1 (version) VALUES (1)');
}

/** Call after inserting/updating games JSON, with the canonical ID chosen by import. */
export function upsertArchiveGame(db, game) {
  writeProjection(db.prepare(UPSERT),game.id,game);
}

function checkedText(x, label) {
  if (typeof x !== 'string' || x.length > 512) throw new TypeError(label + ' must be text up to 512 characters');
  return x;
}

function querySpec({player,playerColor,source,timeControl,rated,complete,opening,fromEpoch,throughEpoch,limit=20,result='all'}={}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) {
    throw new RangeError('Archive limit must be an integer in [1, 10000]');
  }
  const where=[], args=[];
  const add=(sql,...values)=>{where.push(sql);args.push(...values);};
  const who=player === undefined ? null : playerKey(checkedText(player,'Player'));
  if (playerColor !== undefined && (who === null || !['white','black'].includes(playerColor)))
    throw new TypeError('Supply player and white or black to filter by color');
  if (playerColor === 'white') add('a.white_key=? AND a.black_key IS NOT ?',who,who);
  else if (playerColor === 'black') add('a.black_key=? AND a.white_key IS NOT ?',who,who);
  else if (who !== null) add('(a.white_key=? OR a.black_key=?)',who,who);
  if (source !== undefined) {
    const provider=checkedText(source,'Source');
    add('(a.source=? OR EXISTS (SELECT 1 FROM sources p WHERE p.game=a.id AND p.source=?))',provider,provider);
  }
  if (timeControl !== undefined) add('a.time_control=?',checkedText(timeControl,'Time control'));
  if (rated === null) add('a.rated IS NULL');
  else if (rated !== undefined) {
    if (typeof rated !== 'boolean') throw new TypeError('Rated must be true, false or null');
    add('a.rated=?',Number(rated));
  }
  if (complete !== undefined) {
    if (typeof complete !== 'boolean') throw new TypeError('Complete must be true or false');
    add('a.complete=?',Number(complete));
  }
  if (opening !== undefined) add('instr(a.opening_key,?)>0',checkedText(opening,'Opening').toLowerCase());
  if (fromEpoch !== undefined) {
    if (!validEpoch(fromEpoch)) throw new TypeError('Invalid starting epoch in milliseconds');
    add('a.played_at>=?',fromEpoch);
  }
  if (throughEpoch !== undefined) {
    if (!validEpoch(throughEpoch)) throw new TypeError('Invalid ending epoch in milliseconds');
    add('a.played_at<=?',throughEpoch);
  }
  if (fromEpoch !== undefined && throughEpoch !== undefined && fromEpoch > throughEpoch) {
    throw new RangeError('Starting epoch is after ending epoch');
  }
  if (!['all','draw','win','loss'].includes(result)) throw new TypeError('Unknown archive result filter');
  if (result !== 'all' && who === null) throw new TypeError('Supply player to filter by outcome');
  if (result === 'draw') add("a.result='1/2-1/2'");
  if (result === 'win' || result === 'loss') {
    const win = "(COALESCE(a.white_key=?,0) AND a.result='1-0') OR (COALESCE(a.black_key=?,0) AND a.result='0-1')";
    add("a.result IN ('1-0','0-1')");
    add(result === 'win' ? '('+win+')' : 'NOT ('+win+')',who,who);
  }
  const sql='SELECT a.id FROM openchess_archive_game_v1 a' +
    (where.length ? ' WHERE '+where.join(' AND ') : '') +
    ' ORDER BY a.played_at DESC, a.import_order DESC LIMIT ?';
  return {sql,args:[...args,limit]};
}

/** Filters run in SQLite before the result cap; unknown dates sort last. */
export function queryArchiveIds(db, filters) {
  const {sql,args}=querySpec(filters);
  return db.prepare(sql).all(...args).map(row=>row.id);
}

/** Internal streaming traversal of the complete matching local archive.
 * There is no public result-size override: consumers must aggregate or write
 * bounded batches, never return the entire iterator as chat content. */
export function* iterateArchiveIds(db, filters={}) {
  const {sql,args}=querySpec({...filters,limit:1});
  const unbounded=sql.replace(/ LIMIT \?$/,'');
  if(unbounded===sql)throw new Error('Unexpected archive query shape');
  for(const row of db.prepare(unbounded).iterate(...args.slice(0,-1)))yield row.id;
}

/** Stable import-order page for a local snapshot. A later synchronization can
 * take a new high-water mark; inserts during this scan cannot change its scope. */
export function localArchiveSnapshot(db){
  return db.prepare('SELECT COALESCE(MAX(import_order),0) AS upper FROM openchess_archive_game_v1').get().upper;
}
export function localArchivePage(db,filters={},after=0,upper=localArchiveSnapshot(db),limit=50){
  if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(upper)||upper<after||!Number.isSafeInteger(limit)||limit<1||limit>100)
    throw new RangeError('Invalid local archive cursor or batch.');
  const {sql,args}=querySpec({...filters,limit:1});
  const parts=sql.split(' ORDER BY a.played_at DESC, a.import_order DESC LIMIT ?');
  if(parts.length!==2)throw new Error('Unexpected archive query shape');
  const from=parts[0].replace(/^SELECT a.id /,'SELECT a.id, a.import_order AS cursor ');
  const rows=db.prepare(from+(from.includes(' WHERE ')?' AND ':' WHERE ')+
    'a.import_order>? AND a.import_order<=? ORDER BY a.import_order LIMIT ?').all(...args.slice(0,-1),after,upper,limit+1);
  const records=rows.slice(0,limit),complete=rows.length<=limit;
  return {records,nextCursor:complete?upper:records.at(-1).cursor,upper,complete};
}

/** Read-only diagnostic; no raw game contents. */
export function explainArchiveQuery(db, filters) {
  const {sql,args}=querySpec(filters);
  return db.prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map(row=>row.detail);
}
