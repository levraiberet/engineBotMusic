import { ApplicationCommandOptionType } from "discord.js";

import { CommandType, Permission } from "../../core/command.js";
import { ui } from "../../core/ui.js";
import { guarded, requirePlaying, requireSameChannel } from "../../music/guard.js";
import { parseDuration } from "../../core/utils/duration.js";
import { formatTime } from "../../music/card.js";
import { emoji } from "../../music/emojis.js";
import { escape } from "../../music/panel.js";
import { repaint } from "../../music/repaint.js";
import * as player from "../../music/player.js";

// /seek <position> - move the playhead. Takes "1:30", "90", "1m30s", or "+30" / "-15" to
// jump relative to where it is now.

export default {
  type: CommandType.Both,
  name: "seek",
  aliases: ["goto"],
  description: "Jump to a position in the track, like 1:30 or +30.",
  permission: Permission.Everyone,

  options: [
    {
      name: "position",
      description: "1:30, 90, 1m30s, or +30 / -15 to move from here.",
      type: ApplicationCommandOptionType.String,
      required: true,
    },
  ],

  run: guarded([requirePlaying, requireSameChannel], async (ctx, queue) => {
    const raw = (ctx.options?.getString("position") ?? ctx.args?.join("") ?? "").trim();

    if (!player.canSeek()) {
      return ctx.reply(
        ui.notice(
          "Seeking needs ffmpeg, which isn't installed.",
          "-# `npm install ffmpeg-static` and restart me, and this starts working."
        ),
        { ephemeral: true }
      );
    }

    if (queue.current.isLive) {
      return ctx.reply(ui.notice("This is a live stream - there's nothing to seek through."), {
        ephemeral: true,
      });
    }

    const target = resolvePosition(raw, queue.elapsed());
    if (target === null) {
      return ctx.reply(
        ui.notice(`I can't read **${raw}** as a position.`, "-# Try `1:30`, `90`, `1m30s` or `+30`."),
        { ephemeral: true }
      );
    }

    const duration = queue.current.duration || 0;
    if (duration && target >= duration) {
      return ctx.reply(
        ui.notice(
          `That's past the end - the track is **${formatTime(duration)}** long.`,
          "-# `/skip` moves on to the next one."
        ),
        { ephemeral: true }
      );
    }

    // Re-opening the stream at an offset takes a moment.
    await ctx.defer();

    const ok = await player.seek(ctx.guild.id, target);
    if (!ok) {
      return ctx.reply(ui.notice("The seek didn't take. The track may have moved on."), {
        ephemeral: true,
      });
    }

    repaint(ctx.guild.id);

    return ctx.reply(
      ui.notice(
        `${emoji("play")} Jumped to **${formatTime(target)}**`,
        `-# ${escape(queue.current.title)} - ${formatTime(target)} / ${formatTime(duration)}`
      )
    );
  }),
};

// ------------------------------------ PARSING ------------------------------------

// Turn what someone typed into an absolute position in seconds, or null.
function resolvePosition(text, now) {
  if (!text) return null;

  // "+30" / "-15": relative to where the playhead is.
  const relative = text.match(/^([+-])\s*(.+)$/);
  if (relative) {
    const amount = parseSeconds(relative[2]);
    if (amount === null) return null;
    return Math.max(0, relative[1] === "+" ? now + amount : now - amount);
  }

  const absolute = parseSeconds(text);
  return absolute === null ? null : Math.max(0, absolute);
}

// "1:30" -> 90, "1:01:15" -> 3675, "90" -> 90, "1m30s" -> 90.
function parseSeconds(text) {
  const value = text.trim();

  // Clock form, two or three parts.
  if (/^\d+(:\d{1,2}){1,2}$/.test(value)) {
    return value
      .split(":")
      .map(Number)
      .reduce((total, part) => total * 60 + part, 0);
  }

  // Bare number of seconds.
  if (/^\d+$/.test(value)) return Number(value);

  // "1m30s" and friends, which the shared parser already understands.
  const ms = parseDuration(value);
  return ms === null ? null : Math.floor(ms / 1000);
}
