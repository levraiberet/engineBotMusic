import { ApplicationCommandOptionType } from "discord.js";

import { CommandType, Permission } from "../../core/command.js";
import { ui } from "../../core/ui.js";
import { getQueue } from "../../music/queue.js";
import { resolveQuery } from "../../music/resolve.js";
import { connect, play, isConnected } from "../../music/player.js";
import { watch, repaint, sendPanel } from "../../music/repaint.js";
import { emoji } from "../../music/emojis.js";
import { formatTime } from "../../music/progress.js";

// /play <query> - the only command needed to get music going. Everything after this
// happens on the panel's buttons.

export default {
  type: CommandType.Both,
  name: "play",
  aliases: ["p"],
  description: "Play a track, or add it to the queue. Takes a link or a few words.",
  permission: Permission.Everyone,

  options: [
    {
      name: "query",
      description: "A link, or what to search for.",
      type: ApplicationCommandOptionType.String,
      required: true,
    },
  ],

  // ------------------------------------ RUN ------------------------------------

  async run(ctx) {
    // Slash reads the option; prefix takes everything after the command name.
    const query = ctx.options?.getString("query") ?? ctx.args.join(" ");
    if (!query) return ctx.reply(ui.notice("Give me something to play, a link or a few words."), { ephemeral: true });

    const voiceChannel = ctx.member?.voice?.channel;
    if (!voiceChannel) {
      return ctx.reply(ui.notice("Join a voice channel first, then ask again."), { ephemeral: true });
    }

    // Searching and resolving takes longer than Discord's 3s reply window.
    await ctx.defer();

    let tracks;
    try {
      tracks = await resolveQuery(query, ctx.user.id);
    } catch (error) {
      console.error("Resolving failed:", error.message);
      return ctx.reply(ui.notice(`I couldn't find anything for **${query}**.`));
    }

    if (!tracks.length) {
      return ctx.reply(ui.notice(`Nothing came back for **${query}**.`));
    }

    const queue = getQueue(ctx.guild.id);
    const wasIdle = !queue.current;

    queue.add(tracks);
    queue.channelId = ctx.channel.id;

    // Connect before playing; the queue holds the tracks either way.
    if (!isConnected(ctx.guild.id)) {
      await connect(voiceChannel);
    }

    if (wasIdle) {
      queue.next(); // move the first track onto the deck
      await play(ctx.guild.id);
    }

    await showPanel(ctx, queue, wasIdle, tracks);
  },
};

// ------------------------------------ PANEL ------------------------------------

// Post the panel, or point at the one already up when tracks were only queued.
async function showPanel(ctx, queue, wasIdle, added) {
  // Queued onto a running panel: say what landed, and let the panel repaint itself.
  if (!wasIdle && queue.messageId) {
    repaint(ctx.guild.id);
    return ctx.reply(queuedNotice(added, queue));
  }

  // Otherwise this reply becomes the panel. Sent in two passes so the controls land now and
  // the card fills in behind them.
  const message = await sendPanel(queue, (view) => ctx.reply(view));

  queue.messageId = message.id;
  queue.channelId = message.channelId ?? ctx.channel.id;
  watch(ctx.guild.id);
}

// A short line about what was added, so a queue-up doesn't need the whole panel again.
function queuedNotice(added, queue) {
  if (added.length === 1) {
    const track = added[0];
    return ui.notice(
      `${emoji("queue")} Queued **${track.title}** - *${track.artist}*`,
      `-# Position ${queue.tracks.length} - starts in about ${formatTime(queue.totalRemaining() - (track.duration || 0))}`
    );
  }

  return ui.notice(
    `${emoji("queue")} Queued **${added.length} tracks**`,
    `-# ${queue.tracks.length} waiting - ${formatTime(queue.totalRemaining())} of music`
  );
}
