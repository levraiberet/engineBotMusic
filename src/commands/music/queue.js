import { ApplicationCommandOptionType } from "discord.js";

import { CommandType, Permission } from "../../core/command.js";
import { getQueue } from "../../music/queue.js";
import { renderQueuePage } from "../../music/queueView.js";

// /queue [page] - the waiting list, paged, with a menu to jump straight to a track.

export default {
  type: CommandType.Both,
  name: "queue",
  aliases: ["q", "list"],
  description: "Show what's waiting to play.",
  permission: Permission.Everyone,

  options: [
    {
      name: "page",
      description: "Which page to open on.",
      type: ApplicationCommandOptionType.Integer,
      required: false,
      min_value: 1,
    },
  ],

  async run(ctx) {
    // ?? and || can't sit side by side unparenthesised: prefix args are strings, and an
    // unparsable one opens the first page.
    const asked = ctx.options?.getInteger("page") ?? (parseInt(ctx.args?.[0], 10) || 1);
    const queue = getQueue(ctx.guild.id);

    // Pages are 1-based for people, 0-based in the view.
    return ctx.reply(renderQueuePage(queue, Math.max(0, asked - 1)));
  },
};
