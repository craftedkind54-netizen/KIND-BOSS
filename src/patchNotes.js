'use strict';
// Auto patch notes: on every start, post any entry of patch-notes.json that isn't in #patch-notes yet.
// To publish an update, add an entry at the end of patch-notes.json and push; the deploy posts it.
const fs = require('node:fs');
const path = require('node:path');

const GUILD_ID = process.env.GUILD_ID || '1555704317552361563';
const DATA_DIR = process.env.PERSISTENT_DATA_DIR || process.env.DATA_DIR || '/app/data';

function readPosted(file) {
  try { return new Set(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return new Set(); }
}

async function postPatchNotes(client, { entries, stateFile, log = console }) {
  const guild = await client.guilds.fetch(GUILD_ID);
  const channels = await guild.channels.fetch();
  const channel = [...channels.values()].find(c => c && c.name.endsWith('patch-notes') && c.isTextBased());
  if (!channel) { log.warn('[PatchNotes] No #patch-notes channel found.'); return 0; }

  const posted = readPosted(stateFile);
  // The channel itself is checked too, so a lost data file never posts anything twice.
  const history = await channel.messages.fetch({ limit: 100 });
  const already = new Set([...history.values()].filter(m => m.author.id === client.user.id).map(m => m.content.trim()));

  let sent = 0;
  for (const entry of entries) {
    const text = String(entry.text || '').trim();
    if (!entry.id || !text || posted.has(entry.id)) continue;
    if (text.length > 2000) { log.error(`[PatchNotes] "${entry.id}" is over 2000 characters, not posted.`); continue; }
    if (!already.has(text)) {
      // Classic message (not Components V2), so the history check above can read it back.
      await channel.send({ content: text, componentsV2: false, allowedMentions: { parse: [] } });
      sent++;
    }
    posted.add(entry.id);
    try {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      fs.writeFileSync(stateFile, JSON.stringify([...posted]));
    } catch (e) { log.warn('[PatchNotes] Could not save state:', e.message); }
  }
  if (sent) log.log(`[PatchNotes] Posted ${sent} message(s).`);
  return sent;
}

function register(client, log = console) {
  client.once('clientReady', () => {
    setTimeout(() => {
      let entries;
      try { entries = require('../patch-notes.json').entries; } catch (e) { log.error('[PatchNotes] patch-notes.json:', e.message); return; }
      postPatchNotes(client, { entries, stateFile: path.join(DATA_DIR, 'patch-notes-posted.json'), log })
        .catch(e => log.error('[PatchNotes]', e.message));
    }, 10000).unref?.();
  });
}

module.exports = { register, postPatchNotes };
