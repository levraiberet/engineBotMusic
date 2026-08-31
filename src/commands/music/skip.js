import { ApplicationCommandOptionType } from "discord.js";

import { CommandType, Permission } from "../../core/command.js";
import { ui } from "../../core/ui.js";
import { guarded, requirePlaying, requireSameChannel } from "../../music/guard.js";
import { emoji } from "../../music/emojis.js";
import { escape } from "../../music/panel.js";
import { repaint } from "../../music/repaint.js";
import * as player from "../../music/player.js";

// /skip [count] - drop the current track, or several at once.

export default {
  type: CommandType.Both,
  name: "skip",
  aliases: ["s", "next"],
  description: "Skip the track that's playing.",
  permission: Permission.Everyone,

  options: [
    {
      name: "count",
      description: "How many tracks to skip. Default 1.",
      type: ApplicationCommandOptionType.Integer,
      required: false,
      min_value: 1,
      max_value: 50,
    },
  ],

  run: guarded([requirePlaying, requireSameChannel], async (ctx, queue) => {
    // ?? and || can't sit side by side unparenthesised: prefix args are strings, and an
    // unparsable one falls back to a single skip.
    const asked = ctx.options?.getInteger("count") ?? (parseInt(ctx.args?.[0], 10) || 1);
    const count = Math.max(1, Math.min(asked, queue.tracks.length + 1));

    const skipped = queue.current;

    // Resolving a stream takes seconds, and this can be a prefix command with no defer.
    await ctx.defer();

    // Dropping the ones in between costs nothing; only the last skip actually starts audio.
    if (count > 1) queue.tracks.splice(0, count - 1);
    await player.skip(ctx.guild.id);

    repaint(ctx.guild.id);

    const now = queue.current;
    return ctx.reply(
      ui.notice(
        `${emoji("skip")} Skipped **${escape(skipped.title)}**${count > 1 ? ` and ${count - 1} more` : ""}`,
        now
          ? `-# Now playing **${escape(now.title)}** - *${escape(now.artist)}*`
          : `-# That was the last one - the queue is empty.`
      )
    );
  }),
};
