// OpLock buttons. The Minecraft OpLock plugin DMs the owners an op request with
// Approve / Deny buttons (custom ids "oplock:yes:<id>" and "oplock:no:<id>").
// This answers the click: it removes the buttons and adds a small embed whose
// footer holds the answer. The plugin reads that footer and does the rest.
// Only the owner and the bot are in a DM, so the clicker is always that owner.
const { Events, MessageFlags } = require('discord.js');
const client = global.__KIND_BOSS_CLIENT;

client.on(Events.InteractionCreate, async i => {
  try {
    if (!i.isButton() || typeof i.customId !== 'string') return;
    const m = /^oplock:(yes|no):(\d{4})$/.exec(i.customId);
    if (!m) return;
    if (i.guildId) return i.reply({ content: 'OpLock buttons only work in DMs.', flags: MessageFlags.Ephemeral });
    const yes = m[1] === 'yes';
    await i.update({
      // Keep it a classic message: OpLock reads the embed footer and edits the text.
      componentsV2: false,
      components: [],
      embeds: [{
        color: yes ? 0x2ecc71 : 0xe74c3c,
        description: yes ? '✅ You approved. The server will update this message.' : '❌ You denied it.',
        footer: { text: `oplock:${m[1]}:${m[2]}` }
      }]
    });
    console.log(`[OpLock] ${i.user.tag} pressed ${m[1]} on request #${m[2]}`);
  } catch (e) {
    console.error('[OpLock] button error', e);
  }
});
