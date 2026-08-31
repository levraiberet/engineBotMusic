import { ApplicationCommandOptionType } from "discord.js";

import { CommandType, Permission } from "../../core/command.js";
import { ui } from "../../core/ui.js";
import { guarded, requireSameChannel } from "../../music/guard.js";
import { emoji } from "../../music/emojis.js";
import { repaint } from "../../music/repaint.js";
import * as player from "../../music/player.js";

// /volume [level] - read or set the volume, 0 to 200.

export default {
  type: CommandType.Both,
  name: "volume",
  aliases: ["vol", "v"],
  description: "Set the volume, 0 to 200.",
  permission: Permission.Everyone,

  options: [
    {
      name: "level",
      description: "0 to 200. Leave empty to see the current one.",
      type: ApplicationCommandOptionType.Integer,
      required: false,
      min_value: 0,
      max_value: 200,
    },
  ],

  run: guarded([requireSameChannel], async (ctx, queue) => {
    const raw = ctx.options?.getInteger("level") ?? ctx.args?.[0];

    // No argument: just report where it is.
    if (raw === undefined || raw === null || raw === "") {
      return ctx.reply(
        ui.notice(`${emoji(queue.volume === 0 ? "mute" : "volume")} Volume is **${queue.volume}%**`),
        { ephemeral: true }
      );
    }

    const value = parseInt(raw, 10);
    if (Number.isNaN(value)) {
      return ctx.reply(ui.notice(`**${raw}** isn't a number. Try 0 to 200.`), { ephemeral: true });
    }

    const before = queue.volume;
    player.setVolume(ctx.guild.id, value);
    repaint(ctx.guild.id);

    return ctx.reply(
      ui.notice(
        `${emoji(queue.volume === 0 ? "mute" : "volume")} Volume **${before}%** to **${queue.volume}%**`,
        queue.volume > 100 ? "-# Above 100% can distort, depending on the source." : null
      )
    );
  }),
};
