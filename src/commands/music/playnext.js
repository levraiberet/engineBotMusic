import { ApplicationCommandOptionType } from "discord.js";

import { CommandType, Permission } from "../../core/command.js";
import { ui } from "../../core/ui.js";
import { getQueue } from "../../music/queue.js";
import { resolveQuery } from "../../music/resolve.js";
import { connect, play, isConnected } from "../../music/player.js";
import { escape } from "../../music/panel.js";
import { watch, repaint, sendPanel } from "../../music/repaint.js";
import { emoji } from "../../music/emojis.js";

// /playnext <query> - queue something at the front instead of the back.

export default {
  type: CommandType.Both,
  name: "playnext",
  aliases: ["pn", "playtop", "ptop"],
  description: "Add a track to the front of the queue.",
  permission: Permission.Everyone,

  options: [
    {
      name: "query",
      description: "A link, or what to search for.",
      type: ApplicationCommandOptionType.String,
      required: true,
    },
  ],

  async run(ctx) {
    const query = ctx.options?.getString("query") ?? ctx.args.join(" ");
    if (!query) {
      return ctx.reply(ui.notice("Give me something to play, a link or a few words."), {
        ephemeral: true,
      });
    }

    const voiceChannel = ctx.member?.voice?.channel;
    if (!voiceChannel) {
      return ctx.reply(ui.notice("Join a voice channel first, then ask again."), {
        ephemeral: true,
      });
    }

    await ctx.defer();

    let tracks;
    try {
      tracks = await resolveQuery(query, ctx.user.id);
    } catch (error) {
      console.error("Resolving failed:", error.message);
      return ctx.reply(ui.notice(`I couldn't find anything for **${query}**.`));
    }

    if (!tracks.length) return ctx.reply(ui.notice(`Nothing came back for **${query}**.`));

    const queue = getQueue(ctx.guild.id);
    const wasIdle = !queue.current;

    // Reversed, so a playlist added this way keeps its own order at the front.
    for (const track of [...tracks].reverse()) queue.addNext(track);
    queue.channelId = ctx.channel.id;

    if (!isConnected(ctx.guild.id)) await connect(voiceChannel);

    // Nothing playing: this becomes the current track and the panel goes up.
    if (wasIdle) {
      queue.next();
      await play(ctx.guild.id);

      const message = await sendPanel(queue, (view) => ctx.reply(view));
      queue.messageId = message.id;
      queue.channelId = message.channelId ?? ctx.channel.id;
      watch(ctx.guild.id);
      return;
    }

    repaint(ctx.guild.id);

    const first = tracks[0];
    return ctx.reply(
      ui.notice(
        tracks.length === 1
          ? `${emoji("queue")} Playing next: **${escape(first.title)}** - *${escape(first.artist)}*`
          : `${emoji("queue")} Added **${tracks.length} tracks** to the front of the queue`,
        "-# It starts as soon as this one ends."
      )
    );
  },
};
