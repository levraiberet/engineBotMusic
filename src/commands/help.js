import { CommandType, Permission } from "../core/command.js";
import { ui } from "../core/ui.js";

// Lists every command 
export default {
  // ------------------------------------ SETTINGS ------------------------------------

  type: CommandType.Both,
  name: "help",
  description: "List every command and how to trigger it.",
  permission: Permission.Everyone,

  // ------------------------------------ RUN ------------------------------------

  run(ctx) {
    const lines = [...ctx.client.commands.values()].map((command) => {
      // A slash command shows as /name, a prefix one as !name (whatever the prefix is).
      // Both-type commands list both, joined with "or".
      const slash = command.type !== CommandType.Prefix ? `\`/${command.name}\`` : null;
      const prefix =
        command.type !== CommandType.Slash ? `\`${ctx.config.prefix}${command.name}\`` : null;

      const triggers = [slash, prefix].filter(Boolean).join(" or ");
      return `> ${triggers}\n-# ↳   *${command.description || "No description."}*`;
    });

    return ctx.reply(
      ui.container(
        ui.text("# Commands"),
        ui.divider(),
        ui.text(...lines)
      ),
      { ephemeral: true }
    );
  },
};
