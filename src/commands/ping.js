import { CommandType, Permission } from "../core/command.js";
import { ui } from "../core/ui.js";

// ping command

export default {
  // ------------------------------------ SETTINGS ------------------------------------

  type: CommandType.Both,
  name: "ping",
  description: "Check that the bot is alive.",
  permission: Permission.Everyone,
  cooldown: 3,

  // ------------------------------------ RUN ------------------------------------

  run(ctx) {
    const ms = Math.round(ctx.client.ws.ping);

    // A tiny bit of reaction to the number instead of a flat readout.
    const mood = ms < 0 ? "still measuring" : ms < 150 ? "nice and snappy" : "a little sluggish today";

    return ctx.reply(ui.notice("# Pong!", `> I'm here. Gateway ping is **${ms}ms**, ${mood}.`));
  },
};
