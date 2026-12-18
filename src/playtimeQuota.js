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

  // AFK: going AFK ends the session, coming back starts a new one. The afk:<uuid>
  // flag makes sure "back from AFK" only reopens a session that AFK closed, so a
  // late afk_end after a leave can never start a session for someone offline.
  const afkKey = id => `afk:${id}`;
  const clearAfk = db.prepare('DELETE FROM playtime_state WHERE key=?');
  const clearAllAfk = db.prepare("DELETE FROM playtime_state WHERE key LIKE 'afk:%'");

  const recordJoin = db.transaction((uuid, at = now()) => {
    const id = normalizeUuid(uuid); if (!id) return;
    q.closeOne.run(at, id); // a second join without a leave ends the first session
    q.open.run(id, at);
    clearAfk.run(afkKey(id));
    q.setState.run('last_heartbeat', at);
  });
  const recordLeave = db.transaction((uuid, at = now()) => {
    const id = normalizeUuid(uuid); if (!id) return;
    q.closeOne.run(at, id);
    clearAfk.run(afkKey(id));
  });
  const recordAfkStart = db.transaction((uuid, at = now()) => {
    const id = normalizeUuid(uuid); if (!id) return;
    if (q.closeOne.run(at, id).changes) q.setState.run(afkKey(id), at);
  });
  const recordAfkEnd = db.transaction((uuid, at = now()) => {
    const id = normalizeUuid(uuid); if (!id) return;
    if (!q.getState.get(afkKey(id))) return;
    clearAfk.run(afkKey(id));
    q.closeOne.run(at, id);
    q.open.run(id, at);
  });
  const serverOffline = db.transaction((at = now()) => { q.closeAll.run(at); clearAllAfk.run(); });
  const serverOnline = db.transaction((at = now()) => {
    // Nobody is online right after a start, so anything still open is from before it.
    const hb = lastHeartbeat();
    q.closeAll.run(hb !== null ? Math.min(at, hb + HEARTBEAT_GRACE_MS) : at);
    clearAllAfk.run();
    q.setState.run('last_heartbeat', at);
  });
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

  // One-time import of history (e.g. the Minecraft feed channel) from before live
  // tracking started. events: [{ type: 'join'|'leave'|'online'|'offline', uuid, at }].
  // Sessions that began before live tracking are added with their real end, even
  // if the leave came later: live tracking had no open session to close for them.
  // A session still open now is added as open, so the next live leave closes it.
  const importHistory = db.transaction(events => {
    if (q.getState.get('history_imported')) return { imported: 0, skipped: true };
    const firstLive = db.prepare('SELECT MIN(joined_at) AS t FROM playtime_sessions').get().t;
    const cutoff = firstLive ?? now();
    const open = new Map(), sessions = [];
    const closeAllAt = at => { for (const [uuid, joined] of open) sessions.push([uuid, joined, at]); open.clear(); };
    for (const e of [...events].sort((a, b) => a.at - b.at)) {
      const uuid = normalizeUuid(e.uuid);
      if (e.type === 'online' || e.type === 'offline') closeAllAt(e.at);
      else if (e.type === 'join' && uuid) {
        if (open.has(uuid)) sessions.push([uuid, open.get(uuid), e.at]);
        open.set(uuid, e.at);
      } else if (e.type === 'leave' && uuid && open.has(uuid)) {
        sessions.push([uuid, open.get(uuid), e.at]);
        open.delete(uuid);
      }
    }
    for (const [uuid, joined] of open) sessions.push([uuid, joined, null]);
    const insertClosed = db.prepare('INSERT INTO playtime_sessions(uuid,joined_at,left_at) VALUES(?,?,?)');
    const insertOpen = db.prepare('INSERT OR IGNORE INTO playtime_sessions(uuid,joined_at) VALUES(?,?)');
    let imported = 0;
    for (const [uuid, joined, left] of sessions) {
      if (joined >= cutoff) continue; // live tracking already has these
      if (left === null) imported += insertOpen.run(uuid, joined).changes;
      else if (left > joined) imported += insertClosed.run(uuid, joined, left).changes;
    }
    q.setState.run('history_imported', now());
    return { imported, skipped: false, cutoff };
  });
  const historyImported = () => !!q.getState.get('history_imported');

  return { recordJoin, recordLeave, recordAfkStart, recordAfkEnd, serverOffline, serverOnline, heartbeat, weekBounds, secondsBetween, quota, importHistory, historyImported, requiredSeconds, timezone };
}

// Reads a Minecraft feed post (classic embed or Components V2) back into an event.
// msg: { createdTimestamp, embeds: [{ description, thumbnail: { url } }], components: [API JSON] }
function feedEventFromMessage(msg) {
  const texts = [], images = [];
  for (const e of msg.embeds || []) {
    if (e.description) texts.push(e.description);
    if (e.title) texts.push(e.title);
    if (e.thumbnail?.url) images.push(e.thumbnail.url);
  }
  const walk = c => {
    if (!c || typeof c !== 'object') return;
    if (typeof c.content === 'string') texts.push(c.content);
    if (c.media?.url) images.push(c.media.url);
    for (const child of [...(c.components || []), ...(c.items || []), c.accessory].filter(Boolean)) walk(child);
  };
  (msg.components || []).forEach(walk);
  const text = texts.join('\n');
  const at = msg.createdTimestamp;
  if (/KIND SMP is online/i.test(text)) return { type: 'online', at };
  if (/KIND SMP is offline/i.test(text)) return { type: 'offline', at };
  const type = /joined the game/.test(text) ? 'join' : /left the game/.test(text) ? 'leave' : null;
  if (!type) return null;
  const uuid = images.map(url => (url.match(/mc-heads\.net\/avatar\/([0-9a-f]{32}|[0-9a-f-]{36})/i) || [])[1]).find(Boolean);
  return uuid ? { type, uuid, at } : null;
}

function formatHours(seconds) {
  const total = Math.max(0, Math.floor(seconds / 60));
  const h = Math.floor(total / 60), m = total % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

module.exports = { createPlaytimeQuota, feedEventFromMessage, formatHours, normalizeUuid, DEFAULTS };
