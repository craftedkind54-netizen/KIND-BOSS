// Formats anti-cheat reports that KindCore sends through the bridge.
const ANTICHEAT_CHANNEL_ID = process.env.ANTICHEAT_CHANNEL_ID || '1576686047394398230';
const plain = v => String(v ?? '').replace(/[*_~`|>\@]/g, '').slice(0, 64);

function antiCheatMessage(body) {
  const kind = body?.kind === 'test' ? 'test' : 'report';
  const player = plain(body?.player);
  if (!player) throw new Error('player required');
  if (kind === 'test') return `🧪 **Anti-cheat test** — sent by **${player}**. If you can see this, anti-cheat reports reach this channel.`;
  const check = plain(body?.check);
  const detail = String(body?.detail ?? '').replace(/@/g, '').slice(0, 1500);
  if (!check) throw new Error('check required');
  return `🚨 **Anti-cheat: ${check}** — **${player}** ${detail}`;
}

// Player Handbook, "Example strike values": X-ray +8–11, Hacked client +8–12 (reach, fly/speed,
// movement and packet cheats, KillAura, cheat clients). Starting points staff adjust, not automatic.
function handbookStrikes(check) {
  if (/x-?ray/i.test(String(check || ''))) return { label: 'X-ray', min: 8, max: 11, suggested: 8 };
  return { label: 'Hacked client', min: 8, max: 12, suggested: 8 };
}

module.exports = { ANTICHEAT_CHANNEL_ID, antiCheatMessage, handbookStrikes };
