// Components V2 layouts for the Kind SMP join panel and the staff whitelist
// check panel. discord.js uses these when V2 is on and its plain-text
// versions when KIND_BOSS_COMPONENTS_V2=off.

const V2_FLAG = 1 << 15; // MessageFlags.IsComponentsV2
const td = content => ({ type: 10, content });
const divider = (spacing = 1) => ({ type: 14, divider: true, spacing });
const button = (custom_id, label, emoji, style = 1) => ({ type: 2, custom_id, label, emoji: { name: emoji }, style });

/** Public join panel: welcome, the three steps with the apply buttons right under them, then addresses and tips. */
export function buildApplicationPanelComponents(c) {
  const java = c.java || 'yourkindsmp.minekeep.gg';
  const bedrock = c.bedrock || 'yourkindsmp.bedrock.minekeep.gg';
  return {
    components: [{
      type: 17,
      accent_color: 0x57f287,
      components: [
        td('## 🌱 Welcome to Kind SMP\nA friendly survival server for **Java and Bedrock**. You must be **13 or older** to join.'),
        divider(1),
        td([
          '### 📝 How to join',
          `1. Read <#${c.rules}>.`,
          '2. Pick your edition below and fill in the one short form (you can add your YouTube channel too).',
          '3. Staff review it privately. Once approved, you are whitelisted and get a DM with the server address.',
        ].join('\n')),
        { type: 1, components: [
          button('edition:java', 'Apply · Java', '☕'),
          button('edition:bedrock', 'Apply · Bedrock', '🧱'),
          button('status', 'Check my status', '🔍', 2),
        ] },
        divider(1),
        td([
          '### 🌐 Server address',
          `**Java** · \`${java}\``,
          `**Bedrock** · \`${bedrock}\`${c.bedrockPort ? ` · Port \`${c.bedrockPort}\`` : ''}`,
        ].join('\n')),
        divider(1),
        td([
          '### 💡 Good to know',
          '• Wrong username or a new account? Use **/apply**. Approved but cannot join? Click **Check my status** and choose Reapply.',
          '• Rejected? Fix your answers and apply again right away.',
          '• Leaving the Discord removes you from the whitelist automatically.',
          '• Trouble getting in? DM **KindCrafted**.',
        ].join('\n')),
      ],
    }],
    flags: V2_FLAG,
    allowedMentions: { parse: [] },
  };
}

/** Staff-only whitelist lookup panel in the log channel. */
export function buildWhitelistCheckComponents() {
  return {
    components: [{
      type: 17,
      accent_color: 0x5865f2,
      components: [{
        type: 9,
        components: [td('### 🔎 Whitelist check (staff)\nType a Bedrock or Java username, or a Discord user ID, to see if they were whitelisted.')],
        accessory: button('wlcheck', 'Check a player', '🔎'),
      }],
    }],
    flags: V2_FLAG,
    allowedMentions: { parse: [] },
  };
}
