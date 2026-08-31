import { Client, GatewayIntentBits, Partials } from "discord.js";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

import { config } from "./config.js";
import { Database } from "./data/Database.js";
import { loadFiles } from "./utils/loadFiles.js";
import { registerSlash } from "./handlers/registerSlash.js";
import { Router } from "./handlers/router.js";

const here = dirname(fileURLToPath(import.meta.url));

export class EngineBot {
  constructor({ intents = [], partials = [], prefix = "!" } = {}) {
    // Servers, message content for prefix commands, and voice states so the music side
    // can see who is in which channel.
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildVoiceStates,
        ...intents,
      ],
      partials: [Partials.Channel, ...partials],
    });

    // .env carries the token; the prefix and other runtime choices are set here.
    this.config = { ...config, prefix };

    this.db = new Database();
    this.router = new Router({ client: this.client, db: this.db, config: this.config });
  }

  // ------------------------------------ START ------------------------------------

  async start() {
    // Step 1. Storage first. Settings live in data/database.js; missing file falls back to "auto".
    const settings = await import(
      pathToFileURL(join(here, "..", "..", "data", "database.js")).href
    )
      .then((loaded) => loaded.database)
      .catch(() => ({ driver: "auto" }));

    await this.db.init(settings);

    // Step 2. Load commands/, components/ and events/.
    const [commands, components, events] = await Promise.all([
      loadFiles(join(here, "..", "commands")),
      loadFiles(join(here, "..", "components")),
      loadFiles(join(here, "..", "events")),
    ]);

    // Step 3. Wire everything into the router and turn events on.
    this.router.register(commands.filter((c) => c.name && c.run));
    this.router.registerComponents(components.filter((c) => c.id && c.run));
    this.bindEvents(events.filter((e) => e.name && e.run));

    this.client.commands = this.router.commands;

    // Step 4. Push slash commands to Discord
    await registerSlash(commands, this.config);

    // Step 5. Start listening, log in
    this.router.listen();
    this.bindShutdown();
    await this.client.login(this.config.token);
  }

  // ------------------------------------ EVENTS ------------------------------------

  // Each event file exports { name, once, run }; we hook them onto the client here.
  bindEvents(events) {
    for (const event of events) {
      const handler = (...args) =>
        Promise.resolve(
          event.run(...args, { client: this.client, db: this.db, config: this.config })
        ).catch((error) => console.error(`Event "${event.name}" failed:`, error));

      if (event.once) this.client.once(event.name, handler);
      else this.client.on(event.name, handler);
    }
  }

  // ------------------------------------ SHUTDOWN ------------------------------------

  // Close the db first on shutdown, so a pending save gets flushed before we exit.
  bindShutdown() {
    const stop = async () => {
      await this.db.close().catch(() => {});
      this.client.destroy();
      process.exit(0);
    };

    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  }
}
