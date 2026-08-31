import { ApplicationCommandOptionType, MessageFlags } from "discord.js";

import { CommandType, Permission } from "../../core/command.js";
import { ui, Accent } from "../../core/ui.js";
import { searchQuery } from "../../music/resolve.js";
import { formatTime } from "../../music/card.js";
import { emoji } from "../../music/emojis.js";
import { escape } from "../../music/panel.js";
import { remember } from "../../music/searches.js";

// /search <query> - show what came back and let the caller pick, instead of taking the
// first hit the way /play does.

export default {
  type: CommandType.Both,
  name: "search",
  aliases: ["find"],
  description: "Search, then pick which result to queue.",
  permission: Permission.Everyone,

  options: [
    {
      name: "query",
      description: "What to search for.",
      type: ApplicationCommandOptionType.String,
      required: true,
    },
  ],

  async run(ctx) {
    const query = ctx.options?.getString("query") ?? ctx.args.join(" ");
    if (!query) return ctx.reply(ui.notice("Give me something to search for."), { ephemeral: true });

    if (!ctx.member?.voice?.channel) {
      return ctx.reply(ui.notice("Join a voice channel first, then search."), { ephemeral: true });
    }

    // A ten-result search is well past the reply window.
    await ctx.defer();

    let tracks;
    try {
      tracks = await searchQuery(query, ctx.user.id, 10);
    } catch (error) {
      console.error("Searching failed:", error.message);
      return ctx.reply(ui.notice(`The search for **${query}** didn't come back.`));
    }

    if (!tracks.length) return ctx.reply(ui.notice(`Nothing came back for **${query}**.`));

    // The picker can't carry ten tracks in a custom id, so the results are parked and the
    // id only carries the ticket.
    const ticket = remember(ctx.guild.id, ctx.user.id, tracks);

    const lines = tracks.map((track, index) => {
      const length = track.isLive ? "live" : formatTime(track.duration);
      return `\`${index + 1}.\` **${escape(track.title)}**\n-# ${escape(track.artist)} \`${length}\``;
    });

    return ctx.reply({
      components: [
        ui.container(
          Accent.primary,
          ui.text(`### ${emoji("queue")} Results for "${escape(query)}"`),
          ui.text(...lines),
          ui.divider(),
          ui.row(
            ui.select(
              `sr:pick:${ticket}`,
              "Pick a track to queue...",
              tracks.map((track, index) => ({
                label: plain(track.title, 100),
                value: String(index),
                description: plain(
                  `${track.artist} - ${track.isLive ? "live" : formatTime(track.duration)}`,
                  100
                ),
              })),
              { max: Math.min(tracks.length, 10) }
            )
          ),
          ui.text("-# Pick one or several - they queue in the order you tick them.")
        ),
      ],
      flags: MessageFlags.IsComponentsV2,
    });
  },
};

// Select menu labels are plain text: strip the markdown rather than escaping it.
function plain(text, max) {
  const value = String(text ?? "").replace(/[*_`~|\\<>]/g, "");
  return value.length > max ? `${value.slice(0, max - 3)}...` : value || "Unknown";
}
