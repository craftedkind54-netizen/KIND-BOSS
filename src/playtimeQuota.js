'use strict';
// Weekly playtime quota for server-wide polls.
// The Minecraft bridge already posts join / leave / server_offline / active_sample
// events. Each join opens a session, each leave closes it. Last week's total
// (Monday 00:00 to Monday 00:00, Hawaii time) decides who may request polls and
// vote this week.

const { DateTime } = require('luxon');

const DEFAULTS = Object.freeze({ timezone: 'Pacific/Honolulu', requiredSeconds: 5 * 60 * 60 });
// If the server crashes, no leave or offline event arrives. Until the next
// server_online closes them, open sessions only count up to the last heartbeat
// (active_sample, sent every 20 s) plus this grace.
const HEARTBEAT_GRACE_MS = 2 * 60 * 1000;
const normalizeUuid = value => String(value || '').toLowerCase().replace(/-/g, '');

function createPlaytimeQuota(db, { timezone = DEFAULTS.timezone, requiredSeconds = DEFAULTS.requiredSeconds, now = () => Date.now() } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS playtime_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT NOT NULL,
      joined_at INTEGER NOT NULL, left_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS playtime_sessions_uuid ON playtime_sessions(uuid, joined_at);
    CREATE UNIQUE INDEX IF NOT EXISTS playtime_one_open ON playtime_sessions(uuid) WHERE left_at IS NULL;
    CREATE TABLE IF NOT EXISTS playtime_state (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
  `);
  const q = {
    open: db.prepare('INSERT INTO playtime_sessions(uuid,joined_at) VALUES(?,?)'),
    closeOne: db.prepare('UPDATE playtime_sessions SET left_at=MAX(joined_at,?) WHERE uuid=? AND left_at IS NULL'),
    closeAll: db.prepare('UPDATE playtime_sessions SET left_at=MAX(joined_at,?) WHERE left_at IS NULL'),
    getState: db.prepare('SELECT value FROM playtime_state WHERE key=?'),
    setState: db.prepare('INSERT INTO playtime_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value'),
    inRange: db.prepare(`SELECT joined_at, left_at FROM playtime_sessions
      WHERE uuid=? AND joined_at < ? AND (left_at IS NULL OR left_at > ?)`),
  };
  const lastHeartbeat = () => q.getState.get('last_heartbeat')?.value || null;

  const recordJoin = db.transaction((uuid, at = now()) => {
    const id = normalizeUuid(uuid); if (!id) return;
    q.closeOne.run(at, id); // a second join without a leave ends the first session
    q.open.run(id, at);
    q.setState.run('last_heartbeat', at);
  });
  function recordLeave(uuid, at = now()) {
    const id = normalizeUuid(uuid); if (!id) return;
    q.closeOne.run(at, id);
  }
  function serverOffline(at = now()) { q.closeAll.run(at); }
  function serverOnline(at = now()) {
    // Nobody is online right after a start, so anything still open is from before it.
    const hb = lastHeartbeat();
    q.closeAll.run(hb !== null ? Math.min(at, hb + HEARTBEAT_GRACE_MS) : at);
    q.setState.run('last_heartbeat', at);
  }
  function heartbeat(at = now()) {
    q.setState.run('last_heartbeat', at);
  }

  // Monday 00:00 of this week and last week, in the SMP time zone.
  function weekBounds(at = now()) {
    const thisWeek = DateTime.fromMillis(at, { zone: timezone }).startOf('week'); // luxon weeks start Monday
    const lastWeek = thisWeek.minus({ weeks: 1 });
    return { lastWeekStart: lastWeek.toMillis(), thisWeekStart: thisWeek.toMillis(), nextWeekStart: thisWeek.plus({ weeks: 1 }).toMillis() };
  }
  function secondsBetween(uuids, start, end, at = now()) {
    const hb = lastHeartbeat();
    const openEnd = hb !== null && at - hb > HEARTBEAT_GRACE_MS ? hb + HEARTBEAT_GRACE_MS : at;
    let ms = 0;
    for (const uuid of new Set(uuids.map(normalizeUuid).filter(Boolean))) {
      for (const row of q.inRange.all(uuid, end, start)) {
        const from = Math.max(row.joined_at, start);
        const to = Math.min(row.left_at ?? openEnd, end);
        if (to > from) ms += to - from;
      }
    }
    return Math.floor(ms / 1000);
  }
  // uuids: every Minecraft account linked to one Discord member.
  function quota(uuids, at = now()) {
    const { lastWeekStart, thisWeekStart, nextWeekStart } = weekBounds(at);
    const lastWeekSeconds = secondsBetween(uuids, lastWeekStart, thisWeekStart, at);
    const thisWeekSeconds = secondsBetween(uuids, thisWeekStart, Math.min(at, nextWeekStart), at);
    return { lastWeekSeconds, thisWeekSeconds, requiredSeconds, met: lastWeekSeconds >= requiredSeconds, lastWeekStart, thisWeekStart, nextWeekStart, timezone };
  }

  return { recordJoin, recordLeave, serverOffline, serverOnline, heartbeat, weekBounds, secondsBetween, quota, requiredSeconds, timezone };
}

function formatHours(seconds) {
  const total = Math.max(0, Math.floor(seconds / 60));
  const h = Math.floor(total / 60), m = total % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

module.exports = { createPlaytimeQuota, formatHours, normalizeUuid, DEFAULTS };
