'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { createPlaytimeQuota, formatHours } = require('../src/playtimeQuota');
const { parsePollOptions, quotaDenial, tally, pollRows } = require('../src/serverPolls');
const { createDiscordMinecraftLookup } = require('../src/playerDiscordLinks');

const H = 3600000;
// Monday 2026-12-14 00:00 in Hawaii (UTC-10) = 10:00 UTC.
const MON_LAST = Date.parse('2026-12-14T10:00:00Z');
const MON_THIS = MON_LAST + 7 * 24 * H;
const UUID = '1234abcd-0000-0000-0000-00000000beef';

function setup(clock) {
  const db = new Database(':memory:');
  const pt = createPlaytimeQuota(db, { now: () => clock.t });
  return { db, pt };
}

test('week runs Monday 00:00 to Monday 00:00 Hawaii time', () => {
  const clock = { t: MON_THIS + 5 * H };
  const { pt } = setup(clock);
  const b = pt.weekBounds();
  assert.equal(b.thisWeekStart, MON_THIS);
  assert.equal(b.lastWeekStart, MON_LAST);
  // Sunday 23:59 Hawaii is still last week.
  assert.equal(pt.weekBounds(MON_THIS - 60000).thisWeekStart, MON_LAST);
});

test('join to leave counts; 5 hours last week unlocks this week', () => {
  const clock = { t: MON_LAST + H };
  const { pt } = setup(clock);
  pt.recordJoin(UUID, MON_LAST + H); pt.recordLeave(UUID, MON_LAST + 4 * H);          // 3h
  pt.recordJoin(UUID, MON_LAST + 30 * H); pt.recordLeave(UUID, MON_LAST + 31.5 * H);  // 1.5h
  clock.t = MON_THIS + H;
  let q = pt.quota([UUID]);
  assert.equal(q.lastWeekSeconds, 4.5 * 3600);
  assert.equal(q.met, false);
  // UUID with or without dashes is the same player.
  assert.equal(pt.quota([UUID.replace(/-/g, '').toUpperCase()]).lastWeekSeconds, 4.5 * 3600);
  pt.recordJoin(UUID, MON_THIS - 0.5 * H); pt.recordLeave(UUID, MON_THIS + 2 * H); // 0.5h last week, 2h this week
  clock.t = MON_THIS + 3 * H;
  q = pt.quota([UUID]);
  assert.equal(q.lastWeekSeconds, 5 * 3600);
  assert.equal(q.thisWeekSeconds, 2 * 3600);
  assert.equal(q.met, true);
});

test('server offline closes sessions; a crash only counts until the last heartbeat', () => {
  const clock = { t: MON_LAST };
  const { pt } = setup(clock);
  pt.recordJoin(UUID, MON_LAST + H);
  pt.serverOffline(MON_LAST + 2 * H);
  pt.recordLeave(UUID, MON_LAST + 9 * H); // late leave after offline changes nothing
  clock.t = MON_THIS;
  assert.equal(pt.quota([UUID]).lastWeekSeconds, 3600);

  // Crash: join, heartbeats, then silence. The next start closes the session at the last heartbeat + 2 min.
  pt.recordJoin(UUID, MON_LAST + 10 * H);
  pt.heartbeat(MON_LAST + 11 * H);
  clock.t = MON_LAST + 20 * H;
  assert.equal(pt.secondsBetween([UUID], MON_LAST, MON_THIS, clock.t), 3600 + 3600 + 120);
  pt.serverOnline(MON_LAST + 20 * H);
  assert.equal(pt.secondsBetween([UUID], MON_LAST, MON_THIS, MON_THIS), 3600 + 3600 + 120);
});

test('a second join without a leave ends the first session', () => {
  const clock = { t: MON_LAST };
  const { pt } = setup(clock);
  pt.recordJoin(UUID, MON_LAST + H);
  pt.recordJoin(UUID, MON_LAST + 2 * H);
  pt.recordLeave(UUID, MON_LAST + 3 * H);
  assert.equal(pt.secondsBetween([UUID], MON_LAST, MON_THIS, MON_THIS), 2 * 3600);
});

test('Discord member to Minecraft account lookup uses approved applications', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kind-polls-'));
  const file = path.join(dir, 'kind-smp.db');
  const db = new Database(file);
  db.exec("CREATE TABLE applications (id INTEGER PRIMARY KEY, user_id TEXT, username TEXT, state TEXT, uuid TEXT, decided INTEGER)");
  db.prepare('INSERT INTO applications(user_id,username,state,uuid) VALUES(?,?,?,?)').run('111', 'OldName', 'superseded', 'old-uuid');
  db.prepare('INSERT INTO applications(user_id,username,state,uuid) VALUES(?,?,?,?)').run('111', 'KindCrafted', 'ready', UUID);
  db.prepare('INSERT INTO applications(user_id,username,state,uuid) VALUES(?,?,?,?)').run('222', 'Pending', 'pending', null);
  db.close();
  const lookup = createDiscordMinecraftLookup({ databasePath: file, DatabaseClass: Database });
  const linked = lookup('111');
  assert.equal(linked.linked, true);
  assert.equal(linked.username, 'KindCrafted');
  assert.deepEqual(linked.uuids.sort(), ['old-uuid', UUID].sort());
  assert.equal(lookup('222').linked, false);
  assert.equal(lookup('333').linked, false);
  lookup.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('denial messages: no link, under quota, and allowed', () => {
  const quota = { lastWeekSeconds: 2 * 3600 + 15 * 60, thisWeekSeconds: 3600, requiredSeconds: 5 * 3600, met: false, nextWeekStart: MON_THIS };
  assert.match(quotaDenial({ linked: false, quota }, 'vote'), /not linked/);
  const under = quotaDenial({ linked: true, quota }, 'vote');
  assert.match(under, /2h 15m/);
  assert.match(under, /5h/);
  assert.equal(quotaDenial({ linked: true, quota: { ...quota, met: true } }, 'vote'), null);
  assert.equal(formatHours(45 * 60), '45m');
});

test('poll answers: one per line, 2 to 10, no duplicates', () => {
  assert.deepEqual(parsePollOptions('- Yes\n2. No\n\nyes\n').options, ['Yes', 'No']);
  assert.match(parsePollOptions('Only one').error, /at least 2/);
  assert.match(parsePollOptions(Array.from({ length: 11 }, (_, n) => `A${n}`).join('\n')).error, /at most 10/);
  assert.match(parsePollOptions(`Yes\n${'x'.repeat(81)}`).error, /80/);
});

test('vote counts and buttons', () => {
  assert.deepEqual(tally(['A', 'B', 'C'], [{ option: 0 }, { option: 2 }, { option: 2 }, { option: 9 }]), [1, 0, 2]);
  const poll = { id: 4, options: ['A', 'B', 'C', 'D', 'E', 'F'] };
  const rows = pollRows(poll).map(r => r.toJSON());
  assert.equal(rows.length, 3); // 5 + 1 answers, then Check My Hours
  assert.equal(rows[1].components[0].custom_id, 'sp:vote:4:5');
  assert.equal(rows[2].components[0].custom_id, 'sp:hours');
  assert.deepEqual(pollRows(poll, { closed: true }), []);
});

const { feedEventFromMessage } = require('../src/playtimeQuota');

test('reads join/leave from classic and Components V2 feed posts', () => {
  const head = `https://mc-heads.net/avatar/${UUID.replace(/-/g, '')}/64`;
  assert.deepEqual(feedEventFromMessage({ createdTimestamp: 5, embeds: [{ description: '**👋 Kind joined the game**', thumbnail: { url: head } }] }),
    { type: 'join', uuid: UUID.replace(/-/g, ''), at: 5 });
  const v2 = { createdTimestamp: 9, embeds: [], components: [{ type: 17, components: [{ type: 9, components: [{ type: 10, content: '**👋 Kind left the game**' }], accessory: { type: 11, media: { url: head } } }] }] };
  assert.equal(feedEventFromMessage(v2).type, 'leave');
  assert.equal(feedEventFromMessage({ createdTimestamp: 1, components: [{ type: 17, components: [{ type: 10, content: '**🔴 KIND SMP is offline**' }] }] }).type, 'offline');
  assert.equal(feedEventFromMessage({ createdTimestamp: 1, embeds: [{ description: '🏆 Kind has made the advancement [x]', thumbnail: { url: head } }] }), null);
});

test('history import rebuilds last week once, without double counting live tracking', () => {
  const clock = { t: MON_THIS + 2 * H };
  const { pt } = setup(clock);
  const OTHER = 'ffff0000ffff0000ffff0000ffff0000';
  // Live tracking started this week: OTHER joined live.
  pt.recordJoin(OTHER, MON_THIS + H);
  const r = pt.importHistory([
    { type: 'join', uuid: UUID, at: MON_LAST + H },
    { type: 'leave', uuid: UUID, at: MON_LAST + 4 * H },        // 3h
    { type: 'join', uuid: UUID, at: MON_LAST + 50 * H },
    { type: 'offline', at: MON_LAST + 52 * H },                  // 2h, closed by offline
    { type: 'join', uuid: UUID, at: MON_THIS - H },               // still online at cutoff: open
    { type: 'join', uuid: OTHER, at: MON_THIS + H },              // after cutoff: live has it
  ]);
  assert.equal(r.imported, 3);
  assert.equal(pt.importHistory([{ type: 'join', uuid: UUID, at: MON_LAST }]).skipped, true);
  pt.recordLeave(UUID, MON_THIS + H); // live leave closes the imported open session
  const q = pt.quota([UUID]);
  assert.equal(q.lastWeekSeconds, 6 * 3600);
  assert.equal(q.met, true);
  assert.equal(q.thisWeekSeconds, 3600);
  pt.heartbeat(clock.t);
  assert.equal(pt.quota([OTHER]).thisWeekSeconds, 3600);
});

test('AFK time does not count; back from AFK starts counting again', () => {
  const clock = { t: MON_LAST };
  const { pt } = setup(clock);
  pt.recordJoin(UUID, MON_LAST + H);
  pt.recordAfkStart(UUID, MON_LAST + 2 * H);   // 1h active
  pt.recordAfkEnd(UUID, MON_LAST + 5 * H);     // 3h AFK, not counted
  pt.recordLeave(UUID, MON_LAST + 6 * H);      // 1h active
  // A late "back from AFK" after leaving must not start a session.
  pt.recordAfkStart(UUID, MON_LAST + 6 * H);
  pt.recordAfkEnd(UUID, MON_LAST + 7 * H);
  // Going AFK and leaving while AFK: the leave changes nothing more.
  pt.recordJoin(UUID, MON_LAST + 10 * H);
  pt.recordAfkStart(UUID, MON_LAST + 11 * H);  // 1h active
  pt.recordLeave(UUID, MON_LAST + 15 * H);
  pt.recordAfkEnd(UUID, MON_LAST + 15 * H);    // late, ignored
  assert.equal(pt.secondsBetween([UUID], MON_LAST, MON_THIS, MON_THIS), 3 * 3600);
});
