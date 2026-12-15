'use strict';

// The Minecraft chat filter used to give strikes on its own. It was removed, so the strikes it gave are taken back, once.
// Strikes given by staff stay. The history is kept, with a "chat-filter-revert" entry per player.

const DONE_KEY = 'chat_filter_strikes_reverted_at';
const REPORT_KEY = 'chat_filter_revert_report';

/** How many of a player's current strikes came from the chat filter. */
function autoStrikesLeft(actions, isFilterAppeal) {
  let auto = 0;
  for (const a of actions) {
    if (a.action === 'add') { if (a.source === 'chat-filter') auto += a.applied_amount; }
    else if (a.source === 'appeal' && isFilterAppeal(a.action_id)) auto -= a.applied_amount;
    // Staff removals and season resets can't leave more filter strikes than strikes.
    auto = Math.max(0, Math.min(auto, a.new_total));
  }
  return auto;
}

function revertChatFilterStrikes({ db, applyAction, punishmentFor, now = () => new Date().toISOString() }) {
  const state = db.prepare('SELECT value FROM app_state WHERE key=?');
  const save = db.prepare('INSERT INTO app_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  if (state.get(DONE_KEY)) return null;
  const isFilterAppeal = actionId => Boolean(db.prepare(`SELECT 1 FROM strike_appeals ap JOIN strike_actions a ON a.id=ap.strike_action_id
    WHERE ap.appeal_id=? AND a.source='chat-filter'`).get(String(actionId).replace(/^appeal-reversal:/, '')));
  const players = [];
  for (const { uuid } of db.prepare(`SELECT DISTINCT player_uuid AS uuid FROM strike_actions WHERE source='chat-filter'`).all()) {
    const actions = db.prepare('SELECT * FROM strike_actions WHERE player_uuid=? ORDER BY id').all(uuid);
    const last = actions.at(-1);
    const amount = autoStrikesLeft(actions, isFilterAppeal);
    if (!amount) continue;
    const result = applyAction({ actionId: `chat-filter-revert:${uuid}`, playerUuid: uuid, username: last.username_at_time, action: 'remove', amount,
      reason: 'Automatic chat filter strikes reverted', source: 'chat-filter-revert', staffIdentity: 'KIND BOSS' });
    // A staff strike on top of filter strikes may have given a longer ban than it should have: tell the owners, don't undo it.
    const add = actions.filter(a => a.action === 'add').at(-1);
    const was = punishmentFor(add.new_total), fair = punishmentFor(Math.max(1, add.new_total - amount));
    const check = add.source !== 'chat-filter' && was.type !== 'jail' && (was.type !== fair.type || was.duration !== fair.duration);
    players.push({ uuid, username: last.username_at_time, removed: result.appliedAmount, total: result.newTotal, check });
  }
  // Appeals against these strikes are settled by this.
  const appeals = db.prepare(`UPDATE strike_appeals SET status='approved',decided_at=?,decided_by='Chat filter strikes reverted'
    WHERE status='pending' AND strike_action_id IN (SELECT id FROM strike_actions WHERE source='chat-filter')`).run(now()).changes;
  const report = { players, appeals: Number(appeals) };
  save.run(REPORT_KEY, JSON.stringify(report));
  save.run(DONE_KEY, now());
  return report;
}

function reportText({ players, appeals }) {
  const lines = players.map(p => `**${p.username}**: −${p.removed}, now ${p.total}${p.check ? ' ⚠️ a later staff strike was punished at the higher total, so check their ban' : ''}`);
  let text = '**Automatic chat filter strikes reverted**\nThe Minecraft chat filter is gone (players use /ffc instead). Staff strikes were not changed.\n\n'
    + (lines.join('\n') || 'Nobody had any left.');
  if (appeals) text += `\n\n${appeals} pending appeal(s) about these strikes were closed as approved.`;
  return text.length > 1900 ? `${text.slice(0, 1900)}\n… list cut short` : text;
}

/** Posts the list once in the private owner channel. Kept until it could be sent. */
async function postRevertReport({ db, getChannel }) {
  const saved = db.prepare('SELECT value FROM app_state WHERE key=?').get(REPORT_KEY)?.value;
  if (!saved) return false;
  const channel = await getChannel();
  if (!channel) return false;
  await channel.send({ content: reportText(JSON.parse(saved)), allowedMentions: { parse: [] } });
  db.prepare('DELETE FROM app_state WHERE key=?').run(REPORT_KEY);
  return true;
}

module.exports = { autoStrikesLeft, revertChatFilterStrikes, reportText, postRevertReport };