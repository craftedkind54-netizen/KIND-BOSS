'use strict';

// Season 2 clean-up, run by the Owner or Co-Owner from a panel in the private strike approvals channel.
//   * Strikes: every total goes to 0. The history stays, with a "season-reset" entry per player.
//   * Teams: deletes last season's team channels and team roles.
// Nothing changes until an owner opens the list and presses its confirm button.

const PANEL_KEY = 'season2_reset_panel_message_id';
const CHANNEL_NAME_RE = /^(archived-)?team-/;
const SNOWFLAKE_EPOCH = 1420070400000n;
const createdAt = id => Number((BigInt(id) >> 22n) + SNOWFLAKE_EPOCH);

/**
 * @param {object} deps
 * @param {() => Promise<any>} deps.getGuild
 * @param {() => {uuid:string,username:string,total:number}[]} deps.activePlayers
 * @param {(input:object) => any} deps.applyAction     strike transaction, safe to repeat per actionId
 * @param {(uuid:string) => Promise<any>} deps.syncActiveEntry
 * @param {number} deps.cutoff  Only channels and roles made before this time are last season's.
 */
function createSeasonReset({ db, getGuild, activePlayers, applyAction, syncActiveEntry, categoryId = '', cutoff, discord, log = console }) {
  const { ChannelType } = discord;
  const state = key => db.prepare('SELECT value FROM app_state WHERE key=?').get(key)?.value || '';

  async function findTeams() {
    const guild = await getGuild();
    const records = db.prepare('SELECT * FROM discord_teams').all();
    const channelIds = new Set(records.map(r => r.channel_id).filter(Boolean));
    const roleIds = new Set(records.map(r => r.role_id).filter(Boolean));
    const category = categoryId || state('team_category_id');
    const channels = [...(await guild.channels.fetch()).values()].filter(c => c && c.type === ChannelType.GuildText
      && CHANNEL_NAME_RE.test(c.name) && createdAt(c.id) < cutoff
      && (channelIds.has(c.id) || (category && c.parentId === category)));
    const roles = [...(await guild.roles.fetch()).values()].filter(r => roleIds.has(r.id) && /^Team /.test(r.name) && createdAt(r.id) < cutoff);
    return { guild, channels, roles };
  }

  async function deleteTeams(who, expected) {
    const { channels, roles } = await findTeams();
    const key = fingerprint(channels, roles);
    if (key !== expected) throw new Error('The list changed since you opened it. Open it again and check it.');
    const result = { channels: 0, roles: 0, errors: [] };
    for (const c of channels) {
      try { await c.delete(`Season 2 reset by ${who}`); result.channels++; db.prepare('UPDATE discord_teams SET channel_id=NULL WHERE channel_id=?').run(c.id); }
      catch (e) { result.errors.push(`#${c.name}: ${e.message}`); }
    }
    for (const r of roles) {
      try {
        await r.delete(`Season 2 reset by ${who}`); result.roles++;
        db.prepare('DELETE FROM discord_team_members WHERE team_id IN (SELECT team_id FROM discord_teams WHERE role_id=?)').run(r.id);
        db.prepare('UPDATE discord_teams SET role_id=NULL WHERE role_id=?').run(r.id);
      } catch (e) { result.errors.push(`${r.name}: ${e.message}`); }
    }
    db.prepare('DELETE FROM discord_teams WHERE channel_id IS NULL AND role_id IS NULL').run();
    return result;
  }

  async function resetStrikes(who) {
    const players = activePlayers();
    for (const p of players) {
      applyAction({ actionId: `season2-reset:${p.uuid}`, playerUuid: p.uuid, username: p.username, action: 'remove', amount: p.total,
        reason: 'Season 2 reset', source: 'season-reset', staffIdentity: who });
      await Promise.resolve(syncActiveEntry(p.uuid)).catch(e => log.error(`Season reset: ${p.username}: ${e.message || e}`));
    }
    // Old requests to add strikes must not be approved into the new season.
    const denied = db.prepare(`UPDATE pending_strike_proposals SET status='denied',decided_at=?,decided_by=? WHERE status='pending' AND action='add'`)
      .run(new Date().toISOString(), `${who} (season 2 reset)`).changes;
    return { players: players.length, left: activePlayers().length, denied };
  }

  return { findTeams, deleteTeams, resetStrikes };
}

// A short check value so a confirm button only works for the list the owner was shown.
function fingerprint(channels, roles) {
  return require('node:crypto').createHash('sha256').update([...channels, ...roles].map(x => x.id).sort().join(',')).digest('hex').slice(0, 16);
}

const chunk = text => text.length > 1900 ? `${text.slice(0, 1900)}\n… list cut short` : text;

function registerSeasonReset({ client, reset, db, isOwner, getChannel, activePlayers, ui, log = console }) {
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, Events } = ui;
  const row = (...b) => [new ActionRowBuilder().addComponents(...b)];
  const button = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

  async function postPanel() {
    if (db.prepare('SELECT value FROM app_state WHERE key=?').get(PANEL_KEY)) return;
    const channel = await getChannel();
    if (!channel) return;
    const m = await channel.send({ allowedMentions: { parse: [] },
      content: '**Season 2 reset**\nOwner and Co-Owner only. Each button shows you the full list first. Nothing changes until you confirm.',
      components: row(button('season:teams', 'Old team channels', ButtonStyle.Secondary), button('season:strikes', 'Reset strikes', ButtonStyle.Secondary)) });
    db.prepare('INSERT INTO app_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(PANEL_KEY, m.id);
  }

  async function handle(i) {
    if (!i.isButton?.() || typeof i.customId !== 'string' || !i.customId.startsWith('season:')) return;
    if (!isOwner(i)) return i.reply({ content: 'Only the Owner or Co-Owner can use the season reset.', flags: MessageFlags.Ephemeral });
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const who = `${i.user.tag} (${i.user.id})`;
    const say = (content, components = []) => i.editReply({ content: chunk(content), components, allowedMentions: { parse: [] } });
    try {
      if (i.customId === 'season:teams') {
        const { channels, roles } = await reset.findTeams();
        if (!channels.length && !roles.length) return say('No team channels or roles are left from last season.');
        return say(`This permanently deletes **${channels.length} channels** and **${roles.length} roles**, with all their messages. It can't be undone.\n\n**Channels:** ${channels.map(c => `#${c.name}`).join(', ') || 'none'}\n\n**Roles:** ${roles.map(r => r.name).join(', ') || 'none'}`,
          row(button(`season:teams-confirm:${fingerprint(channels, roles)}`, `Delete ${channels.length} channels and ${roles.length} roles`, ButtonStyle.Danger)));
      }
      if (i.customId.startsWith('season:teams-confirm:')) {
        const r = await reset.deleteTeams(who, i.customId.slice('season:teams-confirm:'.length));
        return say(`Deleted ${r.channels} channels and ${r.roles} roles.${r.errors.length ? `\nCould not delete:\n${r.errors.join('\n')}` : ''}`);
      }
      if (i.customId === 'season:strikes') {
        const players = activePlayers();
        return say(players.length ? `This sets strikes to 0 for **${players.length} players** and denies pending requests to add strikes. The history is kept.\n\n${players.map(p => `${p.username}: ${p.total}`).join('\n')}` : 'Nobody has strikes right now. Confirming still denies pending requests to add strikes.',
          row(button('season:strikes-confirm', 'Reset all strikes to 0', ButtonStyle.Danger)));
      }
      if (i.customId === 'season:strikes-confirm') {
        const r = await reset.resetStrikes(who);
        return say(`Reset ${r.players} players to 0 strikes and denied ${r.denied} pending requests.${r.left ? ` ${r.left} players still have strikes: this reset was already used for them.` : ''}`);
      }
    } catch (error) {
      log.error('Season reset failed:', error);
      return say(`That didn't work: ${error.message}`);
    }
  }

  client.once(Events.ClientReady, () => { setTimeout(() => postPanel().catch(e => log.error('Season reset panel:', e.message)), 15000).unref?.(); });
  client.on(Events.InteractionCreate, i => { Promise.resolve(handle(i)).catch(e => log.error('Season reset interaction:', e.message)); });
  return { handle, postPanel };
}

module.exports = { createSeasonReset, registerSeasonReset, fingerprint, createdAt };
