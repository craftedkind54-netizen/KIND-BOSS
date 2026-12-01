'use strict';
// Components V2 layout for the announcement dashboard. announcements.js uses it
// when V2 is on and its classic embed when KIND_BOSS_COMPONENTS_V2=off.

const V2_FLAG = 1 << 15; // MessageFlags.IsComponentsV2
const DASHBOARD_TITLE = '🛠️ KIND SMP Announcement Dashboard';
const td = content => ({ type: 10, content });
const divider = (spacing = 1) => ({ type: 14, divider: true, spacing });
const section = (content, accessory) => ({ type: 9, components: [td(content)], accessory });
const button = (custom_id, label, emoji, style) => ({ type: 2, custom_id, label, emoji: { name: emoji }, style });

function buildDashboardComponents() {
  return {
    components: [{
      type: 17,
      accent_color: 0xf0b429,
      components: [
        td(`## ${DASHBOARD_TITLE}\n-# Create and schedule posts for KIND SMP.`),
        divider(1),
        section(
          '### ➕ Create content\n📢 Announcement · ⚡ Flash · 📅 Event · 📊 Poll · 🚀 Combined post',
          button('create_content', 'Create Content', '➕', 1),
        ),
        section(
          '### 🕒 Scheduled content\nPost now, edit or cancel anything waiting to go out.',
          button('manage_scheduled', 'Scheduled Content', '🕒', 2),
        ),
        divider(1),
        td([
          '### 🔔 Who gets pinged',
          '⚡ **Flash** → a role or everyone',
          '🕒 **Scheduled flash warning** → a role or everyone',
          '📅 **Events** → @Events',
          '📊 **Polls** → @Polls',
        ].join('\n')),
      ],
    }],
    flags: V2_FLAG,
    allowedMentions: { parse: [] },
  };
}

module.exports = { DASHBOARD_TITLE, buildDashboardComponents };
