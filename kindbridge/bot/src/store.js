import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export class Store {
  constructor(path, { scoreboardIntegration = false } = {}) {
    this.scoreboardIntegration = scoreboardIntegration;
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS applications (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, edition TEXT NOT NULL, username TEXT NOT NULL,
        answers TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', created INTEGER NOT NULL,
        decided INTEGER, reviewer TEXT, reason TEXT, uuid TEXT, log_id TEXT,
        role_done INTEGER DEFAULT 0, dm_done INTEGER DEFAULT 0, notification_done INTEGER DEFAULT 0);
      CREATE UNIQUE INDEX IF NOT EXISTS active_user ON applications(user_id) WHERE state IN ('pending','approved','ready');
      CREATE UNIQUE INDEX IF NOT EXISTS active_account ON applications(edition,username COLLATE NOCASE) WHERE state IN ('pending','approved','ready');
      CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, unique_key TEXT UNIQUE NOT NULL, kind TEXT NOT NULL,
        payload TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'queued', lease TEXT, until INTEGER DEFAULT 0,
        attempts INTEGER DEFAULT 0, error TEXT, result TEXT);
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS drafts (user_id TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS verifications (user_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, code TEXT NOT NULL,
        expires INTEGER NOT NULL, next_check INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS creators (user_id TEXT PRIMARY KEY, channel_id TEXT UNIQUE NOT NULL,
        uuid TEXT UNIQUE NOT NULL, minecraft_name TEXT NOT NULL, data TEXT NOT NULL, refreshed INTEGER DEFAULT 0,
        verified_at INTEGER NOT NULL, role_done INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS videos (id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, data TEXT NOT NULL,
        checked INTEGER NOT NULL, first_seen INTEGER NOT NULL, ended INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS posts (key TEXT PRIMARY KEY, channel TEXT NOT NULL, body TEXT NOT NULL,
        message_id TEXT, attempts INTEGER DEFAULT 0, next_try INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS quota (day TEXT PRIMARY KEY, used INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS bounties (
        id TEXT PRIMARY KEY, poster_uuid TEXT NOT NULL, poster_name TEXT NOT NULL,
        target_uuid TEXT NOT NULL, target_name TEXT NOT NULL, payload TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'pending', created INTEGER NOT NULL, expires INTEGER NOT NULL,
        reviewer_id TEXT, review_message_id TEXT, public_message_id TEXT,
        result TEXT NOT NULL DEFAULT '{}', discord_dirty INTEGER NOT NULL DEFAULT 1
      );
      CREATE UNIQUE INDEX IF NOT EXISTS one_open_bounty_per_poster ON bounties(poster_uuid)
        WHERE state IN ('pending','approved','active');
      CREATE TABLE IF NOT EXISTS bounty_actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, bounty_id TEXT NOT NULL, action TEXT NOT NULL,
        reviewer_id TEXT NOT NULL, created INTEGER NOT NULL, acknowledged INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY(bounty_id) REFERENCES bounties(id)
      );

    `);
    if (!this.get('accountReapplicationsV1', false)) {
      this.transaction(() => {
        this.db.exec("DROP INDEX IF EXISTS active_user; CREATE UNIQUE INDEX active_user ON applications(user_id) WHERE state IN ('pending','approved'); CREATE UNIQUE INDEX IF NOT EXISTS ready_user ON applications(user_id) WHERE state='ready';");
        this.set('accountReapplicationsV1', true);
      });
    }
    if (!this.get('youtubeApprovalLabelsV1',false)) {
      this.run("UPDATE applications SET notification_done=0 WHERE state<>'pending'");
      this.set('youtubeApprovalLabelsV1',true);
    }
  }
  one(sql, ...params) { return this.db.prepare(sql).get(...params); }
  all(sql, ...params) { return this.db.prepare(sql).all(...params); }
  run(sql, ...params) { return this.db.prepare(sql).run(...params); }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  get(key, fallback = null) { const r = this.one('SELECT value FROM kv WHERE key=?', key); return r ? JSON.parse(r.value) : fallback; }
  set(key, value) { this.run('INSERT INTO kv VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, JSON.stringify(value)); }
  queue(key, kind, payload) {
    if (!this.scoreboardIntegration && ['creator', 'unlink'].includes(kind)) return;
    this.run('INSERT OR IGNORE INTO jobs(id,unique_key,kind,payload) VALUES (?,?,?,?)', randomUUID(), key, kind, JSON.stringify(payload));
  }
  lease(now = Date.now()) {
    return this.transaction(() => {
      this.run("UPDATE jobs SET state='failed',lease=NULL WHERE state IN ('queued','leased') AND (instr(lower(coalesce(error,'')),'account not found')>0 OR instr(lower(coalesce(error,'')),'gamertag not found')>0)");
      if (!this.scoreboardIntegration) this.run("UPDATE jobs SET state='cancelled',lease=NULL WHERE kind IN ('creator','unlink') AND state IN ('queued','leased')");
      const r = this.one("SELECT * FROM jobs WHERE (state='queued' AND until<=?) OR (state='leased' AND until<?) ORDER BY rowid LIMIT 1", now, now);
      if (!r) return null;
      const lease = randomUUID();
      this.run("UPDATE jobs SET state='leased',lease=?,until=?,attempts=attempts+1 WHERE id=?", lease, now + 180000, r.id);
      return { id: r.id, lease, kind: r.kind, payload: JSON.parse(r.payload) };
    });
  }
  ack(id, lease, success, result = {}, error = '', now = Date.now()) {
    return this.transaction(() => {
      const r = this.one("SELECT * FROM jobs WHERE id=? AND lease=? AND state='leased'", id, lease);
      if (!r) return false;
      const retryLimit = r.kind === 'whitelist' ? 60000 : 3600000;
      const errorText = String(error).slice(0, 300);
      const terminal = /(?:account|gamertag) not found/i.test(errorText);
      this.run('UPDATE jobs SET state=?,result=?,error=?,until=? WHERE id=?', success ? 'done' : terminal ? 'failed' : 'queued', JSON.stringify(result), errorText, now + Math.min(retryLimit, 15000 * 2 ** Math.min(r.attempts, 8)), id);
      if (success && r.kind === 'whitelist') {
        const payload = JSON.parse(r.payload);
        // A finished job that can't be recorded used to throw, which rolled the ack back and left the job leased,
        // so the server re-ran it every 3 minutes forever ("Railway HTTP 400"). Close it as failed instead;
        // /health lists it with this reason so staff can sort it out.
        const stop = reason => { this.run("UPDATE jobs SET state='failed',lease=NULL,error=? WHERE id=?", reason, id); return true; };
        if (!/^[0-9a-f-]{36}$/i.test(result.uuid || '')) return stop('Missing resolved player UUID');
        // Staff "whitelist again" on an already accepted member: the server re-added them; nothing else changes.
        if (payload.redo) { this.set('whitelistRedo:' + payload.applicationId, {uuid: result.uuid, at: now}); return true; }
        const existing = this.one("SELECT id FROM applications WHERE uuid=? AND id<>? AND state IN ('approved','ready')", result.uuid, payload.applicationId);
        if (existing) return stop('This Minecraft account is already assigned to another member');
        const app = this.one("SELECT * FROM applications WHERE id=? AND state='approved'", payload.applicationId);
        if (!app) return stop('Application is no longer awaiting whitelisting');
        const creator = this.one('SELECT * FROM creators WHERE user_id=?', app.user_id);
        this.run("UPDATE applications SET state='superseded',notification_done=0 WHERE user_id=? AND state='ready'", app.user_id);
        this.run("UPDATE applications SET state='ready',uuid=?,notification_done=0 WHERE id=? AND state='approved'", result.uuid, payload.applicationId);
        if (creator) {
          this.run("UPDATE jobs SET state='cancelled' WHERE kind='creator' AND state IN ('queued','leased') AND json_extract(payload,'$.uuid')=?", creator.uuid);
          if (creator.uuid !== result.uuid) this.queue('account-unlink:' + app.id, 'unlink', {uuid: creator.uuid});
          this.run('UPDATE creators SET uuid=?,minecraft_name=? WHERE user_id=?', result.uuid, app.username, app.user_id);
          this.queue('account-creator:' + app.id, 'creator', {...JSON.parse(creator.data), uuid: result.uuid, minecraftName: app.username, refreshedAt: creator.refreshed, nextRefreshAt: creator.refreshed + 7*86400000});
        }
      }
      return true;
    });
  }
  submitBounty(row) {
    return this.transaction(() => {
      const existing = this.one('SELECT id,state FROM bounties WHERE id=?', row.id);
      if (existing) return existing.id;
      // KindCore holds the escrow and refuses a new bounty while the poster
      // still has an open one, so a new submission proves any older open
      // record here is stale (its cancel/expiry update never arrived, e.g.
      // during an authentication outage). Close those records instead of
      // blocking the new bounty forever.
      const stale = this.all("SELECT id,result FROM bounties WHERE poster_uuid=? AND state IN ('pending','approved','active')", row.posterUuid);
      for (const old of stale) {
        const result = { ...JSON.parse(old.result || '{}'), supersededBy: row.id, supersededAt: Date.now() };
        this.run("UPDATE bounties SET state='cancelled',result=?,discord_dirty=1 WHERE id=?", JSON.stringify(result), old.id);
      }
      const initialState = 'pending';
      this.run(`INSERT INTO bounties(id,poster_uuid,poster_name,target_uuid,target_name,payload,state,created,expires)
        VALUES (?,?,?,?,?,?,?,?,?)`, row.id, row.posterUuid, row.posterName, row.targetUuid,
        row.targetName, JSON.stringify(row), initialState, row.created, row.expires);
      return row.id;
    });
  }
  bountyDecision(id, action, reviewerId) {
    return this.transaction(() => {
      const state = action === 'approve' ? 'approved' : 'rejected';
      const r = this.run("UPDATE bounties SET state=?,reviewer_id=?,discord_dirty=1 WHERE id=? AND state='pending'", state, reviewerId, id);
      if (!r.changes) return false;
      this.run('INSERT INTO bounty_actions(bounty_id,action,reviewer_id,created) VALUES (?,?,?,?)', id, action, reviewerId, Date.now());
      return true;
    });
  }
  importFrom(sourcePath) {
    if (this.get('kindBridgeDbImportedV1', false)) throw new Error('The Kind Bridge database has already been imported');
    const targetTables = new Set(this.db.prepare("SELECT name FROM main.sqlite_master WHERE type='table'").all().map(r => r.name));
    this.db.prepare('ATTACH DATABASE ? AS kindbridge_import').run(sourcePath);
    const imported = {};
    try {
      this.transaction(() => {
        for (const table of ['applications','jobs','kv','drafts','verifications','creators','videos','posts','quota']) {
          const sourceExists = this.db.prepare("SELECT 1 FROM kindbridge_import.sqlite_master WHERE type='table' AND name=?").get(table);
          if (!sourceExists || !targetTables.has(table)) continue;
          const targetColumns = this.db.prepare(`PRAGMA main.table_info("${table}")`).all().map(r => r.name);
          const sourceColumns = new Set(this.db.prepare(`PRAGMA kindbridge_import.table_info("${table}")`).all().map(r => r.name));
          const columns = targetColumns.filter(name => sourceColumns.has(name));
          if (!columns.length) continue;
          const names = columns.map(name => `"${name}"`).join(',');
          const result = this.db.prepare(`INSERT OR IGNORE INTO main."${table}" (${names}) SELECT ${names} FROM kindbridge_import."${table}"`).run();
          imported[table] = result.changes;
        }
        this.set('kindBridgeDbImportedV1', { importedAt: Date.now(), rows: imported });
      });
      return imported;
    } finally {
      this.db.exec('DETACH DATABASE kindbridge_import');
    }
  }
  post(key, channel, body) {
    if (channel) this.run('INSERT OR IGNORE INTO posts(key,channel,body) VALUES (?,?,?)', key, channel, JSON.stringify(body));
  }
  close() { this.db.close(); }
}
