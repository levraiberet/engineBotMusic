import { Events } from "discord.js";

import { loadEmojis } from "../music/emojis.js";
import { startRepaint, repaint } from "../music/repaint.js";
import { onPlayerChange } from "../music/player.js";

// Fired once, right after the bot logs in. The music side needs the client before it can
// resolve its emojis or edit any panel, so both get wired up here.

export default {
  name: Events.ClientReady,
  once: true,

  async run(client) {
    // Buttons are built from these, so they have to land before anyone can click.
    await loadEmojis(client);

    // A track change inside the player repaints the panel that started it.
    onPlayerChange((guildId) => repaint(guildId));

    startRepaint(client);

    console.log(`Logged in as ${client.user.tag}. Ready.`);
  },
};
