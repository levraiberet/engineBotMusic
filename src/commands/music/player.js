import { CommandType, Permission } from "../../core/command.js";
import { ui } from "../../core/ui.js";
import { getQueue } from "../../music/queue.js";
import { watch, unwatch, sendPanel } from "../../music/repaint.js";

// /player - bring the panel back, or move it down after the channel has scrolled on.
// The old panel stops updating, so there is only ever one live panel per server.

export default {
  type: CommandType.Both,
  name: "player",
  aliases: ["panel", "controls"],
  description: "Show the player panel here.",
  permission: Permission.Everyone,

  async run(ctx) {
    const queue = getQueue(ctx.guild.id);

    if (!queue.current && !queue.tracks.length) {
      return ctx.reply(ui.notice("Nothing is playing. Start something with `/play`."), {
        ephemeral: true,
      });
    }

    // The card can outrun the 3s reply window on a cover-art download, so defer first.
    await ctx.defer();

    // Drop the old panel before posting the new one, so repaints follow the new message.
    unwatch(ctx.guild.id);
    const message = await sendPanel(queue, (view) => ctx.reply(view));

    queue.messageId = message.id;
    queue.channelId = message.channelId ?? ctx.channel.id;
    watch(ctx.guild.id);
  },
};
