import { Events } from "discord.js";

import { peekQueue } from "../music/queue.js";
import { stop, isConnected } from "../music/player.js";
import { repaint, unwatch } from "../music/repaint.js";

// Leaves when the last listener does.
//
// Playing to an empty channel burns bandwidth and holds a voice slot for nobody, so the
// bot gives it a grace period and then stands down. The grace period is what keeps a
// quick reconnect, or one person hopping between channels, from killing the queue.

const GRACE = 60_000;

// guild id -> timer, so a listener coming back can cancel the countdown.
const timers = new Map();

export default {
  name: Events.VoiceStateUpdate,

  run(before, after, { client }) {
    const guildId = (after.guild || before.guild)?.id;
    if (!guildId) return;

    const queue = peekQueue(guildId);
    if (!queue?.voiceChannelId || !isConnected(guildId)) return;

    // The bot itself being moved or disconnected isn't a listener leaving.
    if (before.id === client.user.id) {
      if (after.channelId) queue.voiceChannelId = after.channelId;
      return;
    }

    const channel = client.channels.cache.get(queue.voiceChannelId);
    if (!channel) return;

    // Everyone in the channel that isn't a bot.
    const listeners = channel.members.filter((member) => !member.user.bot).size;

    if (listeners > 0) {
      // Somebody's still there: cancel any pending stand-down.
      clearTimeout(timers.get(guildId));
      timers.delete(guildId);
      return;
    }

    if (timers.has(guildId)) return; // already counting down

    timers.set(
      guildId,
      setTimeout(() => {
        timers.delete(guildId);

        // Check again on the way out; a minute is long enough for someone to come back.
        const still = client.channels.cache.get(queue.voiceChannelId);
        if (still?.members.filter((member) => !member.user.bot).size) return;

        stop(guildId);
        unwatch(guildId);
        repaint(guildId);
        console.log(`Left the voice channel in ${guildId}: nobody listening.`);
      }, GRACE)
    );
  },
};
