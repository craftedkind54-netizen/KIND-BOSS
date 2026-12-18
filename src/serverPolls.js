'use strict';
// Server-wide polls with a playtime quota.
// 1. A player requests a poll from the support panel (supportForms.js). They need a
//    linked Minecraft account and 5 hours of playtime last week (Mon-Sun, Hawaii time).
// 2. The request lands in the owner-only poll queue with Approve / Deny.
//    Only the Owner (Owner role or the Discord server owner) can press them.
// 3. Approve posts the poll in the server-polls channel. Everyone can see it;
//    only players who hit last week's quota can vote. Votes are counted by the bot.
const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionsBitField, MessageFlags, Events,
} = require('discord.js');
const { formatHours } = require('./playtimeQuota');

const POLL_CHANNEL_BASE = 'server-polls';
const POLL_CHANNEL_NAME = `🗳️・${POLL_CHANNEL_BASE}`;
const MAX_OPTIONS = 10;
const OPTION_MAX_LENGTH = 80; // Discord button label limit
const QUESTION_FIELD = 'Poll question';
const OPTIONS_FIELD = 'Answer options (one per line)';

// One answer per line. Bullets and numbering are removed. Returns { options } or { error }.
function parsePollOptions(text) {
  const seen = new Set(), options = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim();
    if (!line) continue;
    if (line.length > OPTION_MAX_LENGTH) return { error: `Each answer can be at most ${OPTION_MAX_LENGTH} characters.` };
    const key = line.toLocaleLowerCase('en-US');
    if (seen.has(key)) continue;
    seen.add(key); options.push(line);
  }
  if (options.length < 2) return { error: 'A poll needs at least 2 different answers, one per line.' };
  if (options.length > MAX_OPTIONS) return { error: `A poll can have at most ${MAX_OPTIONS} answers.` };
  return { options };
}

// The message a player sees when they cannot request or vote. Null when they can.
function quotaDenial(eligibility, action) {
  if (!eligibility.linked) {
    return `❌ You can't ${action} yet. Your Discord is not linked to a Minecraft account.\nYour account is linked when your whitelist application is approved.`;
  }
  if (!eligibility.quota.met) {
    const q = eligibility.quota;
    return [
      `❌ You can't ${action} this week.`,
      `You played **${formatHours(q.lastWeekSeconds)}** last week. You need **${formatHours(q.requiredSeconds)}**.`,
      `So far this week: **${formatHours(q.thisWeekSeconds)}**. Reach ${formatHours(q.requiredSeconds)} to unlock next week (<t:${Math.floor(q.nextWeekStart / 1000)}:F>).`,
    ].join('\n');
  }
  return null;
}

function tally(options, votes) {
  const counts = options.map(() => 0);
  for (const v of votes) if (counts[v.option] !== undefined) counts[v.option] += 1;
  return counts;
}

function pollEmbed(poll, counts, { closed = false } = {}) {
  const total = counts.reduce((a, b) => a + b, 0);
  const lines = poll.options.map((option, index) => {
    const n = counts[index] || 0;
    const pct = total ? Math.round((n / total) * 100) : 0;
    const bar = '█'.repeat(Math.round(pct / 10)).padEnd(10, '░');
    return `**${index + 1}. ${option}**\n\`${bar}\` ${n} vote${n === 1 ? '' : 's'} (${pct}%)`;
  });
  const endsAt = Math.floor(poll.ends_at / 1000);
  return new EmbedBuilder()
    .setTitle(closed ? '🗳️ Server Poll (closed)' : '🗳️ Server Poll')
    .setColor(closed ? 0x95a5a6 : 0x9b59b6)
    .setDescription([`## ${poll.question}`, '', ...lines, '', `**Total votes:** ${total}`].join('\n').slice(0, 4096))
    .addFields(
      { name: closed ? 'Ended' : 'Ends', value: `<t:${endsAt}:F> (<t:${endsAt}:R>)`, inline: true },
      { name: 'Requested by', value: `<@${poll.requester_id}>`, inline: true },
      { name: 'Who can vote', value: 'Players with a linked Minecraft account who played **5 hours last week** (Monday to Sunday, Hawaii time).' },
    )
    .setFooter({ text: `Server poll #${poll.id}` });
}

function pollRows(poll, { closed = false } = {}) {
  if (closed) return [];
  const rows = [];
  for (let start = 0; start < poll.options.length; start += 5) {
    rows.push(new ActionRowBuilder().addComponents(...poll.options.slice(start, start + 5).map((option, offset) =>
      new ButtonBuilder().setCustomId(`sp:vote:${poll.id}:${start + offset}`).setLabel(`${start + offset + 1}. ${option}`.slice(0, 80)).setStyle(ButtonStyle.Primary))));
  }
  rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('sp:hours').setLabel('Check My Hours').setEmoji('⏱️').setStyle(ButtonStyle.Secondary)));
  return rows;
}

function requestRows() {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('sp:approve').setLabel('Approve').setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('sp:deny').setLabel('Deny').setEmoji('✖️').setStyle(ButtonStyle.Danger))];
}

function createServerPolls({ db, client, GUILD_ID, OWNER_ROLE_ID, playtime, accountsFor, durationHours = 72, now = () => Date.now() }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS server_polls (
      id INTEGER PRIMARY KEY AUTOINCREMENT, question TEXT NOT NULL, options TEXT NOT NULL,
      requester_id TEXT NOT NULL, approved_by TEXT NOT NULL, request_message_id TEXT UNIQUE,
      channel_id TEXT, message_id TEXT, created_at INTEGER NOT NULL, ends_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'open'
    );
    CREATE TABLE IF NOT EXISTS server_poll_votes (
      poll_id INTEGER NOT NULL REFERENCES server_polls(id), user_id TEXT NOT NULL, option INTEGER NOT NULL,
      last_week_seconds INTEGER NOT NULL, voted_at INTEGER NOT NULL, PRIMARY KEY (poll_id, user_id)
    );
  `);
  const q = {
    insert: db.prepare(`INSERT INTO server_polls(question,options,requester_id,approved_by,request_message_id,created_at,ends_at)
      VALUES(?,?,?,?,?,?,?)`),
    get: db.prepare('SELECT * FROM server_polls WHERE id=?'),
    byRequest: db.prepare('SELECT id FROM server_polls WHERE request_message_id=?'),
    setMessage: db.prepare('UPDATE server_polls SET channel_id=?, message_id=? WHERE id=?'),
    due: db.prepare("SELECT * FROM server_polls WHERE status='open' AND ends_at<=?"),
    close: db.prepare("UPDATE server_polls SET status='closed' WHERE id=? AND status='open'"),
    vote: db.prepare(`INSERT INTO server_poll_votes(poll_id,user_id,option,last_week_seconds,voted_at) VALUES(?,?,?,?,?)
      ON CONFLICT(poll_id,user_id) DO UPDATE SET option=excluded.option, last_week_seconds=excluded.last_week_seconds, voted_at=excluded.voted_at`),
    votes: db.prepare('SELECT option FROM server_poll_votes WHERE poll_id=?'),
  };
  const load = id => { const row = q.get.get(id); return row && { ...row, options: JSON.parse(row.options) }; };
  const isOwner = (member, guild) => !!member && (guild?.ownerId === member.id || (!!OWNER_ROLE_ID && member.roles?.cache?.has(OWNER_ROLE_ID)));

  function eligibility(userId, at = now()) {
    const accounts = accountsFor(userId);
    const quota = playtime.quota(accounts.uuids, at);
    return { linked: accounts.linked, username: accounts.username, quota, ok: accounts.linked && quota.met };
  }
  const requestDenial = userId => quotaDenial(eligibility(userId), 'request a server poll');

  async function ensurePollChannel(guild) {
    if (process.env.SERVER_POLLS_CHANNEL_ID) {
      const byId = await guild.channels.fetch(process.env.SERVER_POLLS_CHANNEL_ID).catch(() => null);
      if (byId) return byId;
    }
    let channel = guild.channels.cache.find(c => c.type === ChannelType.GuildText && c.name.replace(/^[^a-z0-9]+/, '') === POLL_CHANNEL_BASE);
    if (channel) return channel;
    const F = PermissionsBitField.Flags;
    channel = await guild.channels.create({
      name: POLL_CHANNEL_NAME, type: ChannelType.GuildText,
      topic: 'Server-wide polls. Everyone can see them. Players with 5 hours last week (Mon-Sun, Hawaii time) can vote with the buttons.',
      permissionOverwrites: [
        { id: guild.roles.everyone.id, type: 0, allow: [F.ViewChannel, F.ReadMessageHistory], deny: [F.SendMessages, F.AddReactions, F.CreatePublicThreads, F.CreatePrivateThreads, F.SendMessagesInThreads] },
        { id: client.user.id, type: 1, allow: [F.ViewChannel, F.ReadMessageHistory, F.SendMessages, F.EmbedLinks] },
      ],
      reason: 'Server polls channel',
    });
    console.log(`✅ Created #${POLL_CHANNEL_NAME}`);
    return channel;
  }

  const fieldValue = (embed, name) => embed?.fields?.find(f => f.name === name)?.value || '';
  const requesterOf = embed => (String(embed?.footer?.text || '').match(/user=(\d+)/) || [])[1] || null;
  const withStatus = (message, status) => {
    const embed = EmbedBuilder.from(message.embeds[0]);
    return embed.setDescription((embed.data.description || '').replace(/\*\*Status:\*\*.*$/m, `**Status:** ${status}`));
  };
  const dm = (userId, content) => client.users.fetch(userId).then(u => u.send({ content })).catch(() => {});

  async function refreshPollMessage(poll, closed = false) {
    if (!poll.channel_id || !poll.message_id) return;
    const channel = await client.channels.fetch(poll.channel_id).catch(() => null);
    const message = channel && await channel.messages.fetch(poll.message_id).catch(() => null);
    if (!message) return;
    const counts = tally(poll.options, q.votes.all(poll.id));
    await message.edit({ embeds: [pollEmbed(poll, counts, { closed })], components: pollRows(poll, { closed }), componentsV2: false });
  }

  async function approve(i) {
    const embed = i.message.embeds[0];
    const requesterId = requesterOf(embed);
    const question = fieldValue(embed, QUESTION_FIELD).trim();
    const parsed = parsePollOptions(fieldValue(embed, OPTIONS_FIELD));
    if (!requesterId || !question) return i.editReply('❌ This request could not be read.');
    if (parsed.error) return i.editReply(`❌ ${parsed.error} Deny this request and ask the player to send it again.`);
    if (q.byRequest.get(i.message.id)) return i.editReply('This request was already approved.');
    const created = now();
    const id = q.insert.run(question.slice(0, 300), JSON.stringify(parsed.options), requesterId, i.user.id, i.message.id, created, created + durationHours * 3600000).lastInsertRowid;
    const poll = load(id);
    const channel = await ensurePollChannel(i.guild);
    const posted = await channel.send({ embeds: [pollEmbed(poll, tally(poll.options, []))], components: pollRows(poll), allowedMentions: { parse: [] }, componentsV2: false });
    q.setMessage.run(channel.id, posted.id, id);
    await i.message.edit({ embeds: [withStatus(i.message, `✅ Approved by <@${i.user.id}>. Poll posted: ${posted.url}`)], components: [], componentsV2: false });
    await dm(requesterId, `✅ Your server poll request was approved! It is now live: ${posted.url}`);
    return i.editReply(`✅ Poll posted in ${channel}.`);
  }

  async function deny(i) {
    const requesterId = requesterOf(i.message.embeds[0]);
    await i.message.edit({ embeds: [withStatus(i.message, `✖️ Denied by <@${i.user.id}>`)], components: [], componentsV2: false });
    if (requesterId) await dm(requesterId, '✖️ Your server poll request was not approved this time.');
    return i.editReply('✖️ Request denied.');
  }

  async function vote(i, pollId, option) {
    const poll = load(pollId);
    if (!poll || poll.status !== 'open' || poll.ends_at <= now()) return i.reply({ content: 'This poll is closed.', flags: MessageFlags.Ephemeral });
    if (!poll.options[option]) return i.reply({ content: 'That answer could not be found.', flags: MessageFlags.Ephemeral });
    const e = eligibility(i.user.id);
    const denial = quotaDenial(e, 'vote');
    if (denial) return i.reply({ content: `${denial}\nYour vote was **not counted**.`, flags: MessageFlags.Ephemeral });
    q.vote.run(poll.id, i.user.id, option, e.quota.lastWeekSeconds, now());
    await i.reply({ content: `✅ Your vote for **${poll.options[option]}** counted. You can press another answer to change it.`, flags: MessageFlags.Ephemeral });
    await refreshPollMessage(poll).catch(err => console.error('Server poll refresh error:', err));
  }

  function hours(i) {
    const e = eligibility(i.user.id);
    if (!e.linked) return i.reply({ content: quotaDenial(e, 'vote'), flags: MessageFlags.Ephemeral });
    const qd = e.quota;
    return i.reply({
      content: [
        `⏱️ **Your playtime** (${e.username || 'linked account'})`,
        `Last week: **${formatHours(qd.lastWeekSeconds)}** / ${formatHours(qd.requiredSeconds)} ${qd.met ? '✅ You can vote and request polls this week.' : '❌ Not enough to vote this week.'}`,
        `This week so far: **${formatHours(qd.thisWeekSeconds)}** (counts for next week, starting <t:${Math.floor(qd.nextWeekStart / 1000)}:F>)`,
      ].join('\n'),
      flags: MessageFlags.Ephemeral,
    });
  }

  async function closeDuePolls() {
    for (const row of q.due.all(now())) {
      if (!q.close.run(row.id).changes) continue;
      await refreshPollMessage({ ...row, options: JSON.parse(row.options) }, true).catch(err => console.error('Server poll close error:', err));
    }
  }

  client.on(Events.InteractionCreate, async i => {
    if (!i.isButton() || !i.customId.startsWith('sp:') || !i.guild || i.guild.id !== GUILD_ID) return;
    try {
      const [, action, pollId, option] = i.customId.split(':');
      if (action === 'vote') return await vote(i, Number(pollId), Number(option));
      if (action === 'hours') return await hours(i);
      if (action === 'approve' || action === 'deny') {
        if (!isOwner(i.member, i.guild)) return i.reply({ content: '❌ Only the Owner can approve or deny poll requests.', flags: MessageFlags.Ephemeral });
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        return action === 'approve' ? await approve(i) : await deny(i);
      }
    } catch (err) {
      console.error('Server poll error:', err);
      const content = '❌ Something went wrong with that poll. Please try again.';
      try { await (i.deferred || i.replied ? i.editReply(content) : i.reply({ content, flags: MessageFlags.Ephemeral })); } catch {}
    }
  });
  client.once(Events.ClientReady, async () => {
    try { const guild = await client.guilds.fetch(GUILD_ID); await guild.channels.fetch(); await ensurePollChannel(guild); }
    catch (err) { console.error('Server polls channel setup error:', err); }
  });
  const timer = setInterval(() => closeDuePolls().catch(() => {}), 60000);
  timer.unref?.();

  return { eligibility, requestDenial, requestRows, closeDuePolls, parsePollOptions };
}

module.exports = { createServerPolls, parsePollOptions, quotaDenial, tally, pollEmbed, pollRows, requestRows };
