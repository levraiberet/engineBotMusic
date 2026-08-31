import { CommandType } from "../command.js";
import { Context } from "../context.js";
import { isAllowed } from "./permissions.js";
import { ui, send } from "../ui.js";

// everything triggerable

export class Router {
  constructor({ client, db, config }) {
    this.client = client;
    this.db = db;
    this.config = config;

    // name -> command, plus alias -> command so "!p" can reach "play" at full speed.
    this.commands = new Map();
    this.aliases = new Map();

    // customId prefix -> component handler (buttons, selects, modals).
    this.components = new Map();

    // command name -> (user id -> timestamp when they may run it again).
    this.cooldowns = new Map();
  }

  // ------------------------------------ REGISTER ------------------------------------

  register(commands) {
    for (const command of commands) {
      this.commands.set(command.name, command);
      for (const alias of command.aliases || []) {
        this.aliases.set(alias, command);
      }
    }
  }

  // A handler is { id, run }; its id matches by prefix, so "mp" catches "mp:skip".
  registerComponents(handlers) {
    for (const handler of handlers) {
      this.components.set(handler.id, handler);
    }
  }

  // Start listening. Called once after everything is registered.
  listen() {
    this.client.on("interactionCreate", (interaction) => this.onInteraction(interaction));
    this.client.on("messageCreate", (message) => this.onMessage(message));
  }

  // ------------------------------------ INTERACTIONS ------------------------------------

  async onInteraction(interaction) {
    if (interaction.isChatInputCommand()) return this.onSlash(interaction);
    if (interaction.isAutocomplete()) return this.onAutocomplete(interaction);

    // Buttons, selects and submitted modals all route through the component table.
    if (interaction.isMessageComponent() || interaction.isModalSubmit()) {
      return this.onComponent(interaction);
    }
  }

  async onSlash(interaction) {
    const command = this.commands.get(interaction.commandName);
    if (!command) return;

    if (!isAllowed(command, interaction.member)) return this.refuse(interaction);

    const wait = this.onCooldown(command, interaction.user.id);
    if (wait) return this.coolOff(interaction, wait);

    const ctx = Context.fromInteraction(interaction, this);
    await this.run(command, ctx, interaction);
  }

  async onAutocomplete(interaction) {
    const command = this.commands.get(interaction.commandName);
    if (!command || !command.autocomplete) return;

    try {
      await command.autocomplete(interaction, { client: this.client, db: this.db });
    } catch (error) {
      console.error(`Autocomplete for "${command.name}" failed:`, error);
    }
  }

  // Find a custom id's handler, trimming one ":" segment at a time until one matches.
  async onComponent(interaction) {
    let key = interaction.customId;

    while (true) {
      const handler = this.components.get(key);
      if (handler) {
        try {
          await handler.run(interaction, {
            client: this.client,
            db: this.db,
            config: this.config,
            parts: interaction.customId.split(":"),
          });
        } catch (error) {
          console.error(`Component "${handler.id}" failed:`, error);
          this.fail(interaction);
        }
        return;
      }

      const cut = key.lastIndexOf(":");
      if (cut === -1) return; // nobody claimed it; some other library's component
      key = key.slice(0, cut);
    }
  }

  // ------------------------------------ PREFIX ------------------------------------

  async onMessage(message) {
    // Ignore other bots and anything that does not start with our prefix.
    if (message.author.bot) return;
    if (!message.content.startsWith(this.config.prefix)) return;

    // Split "!give start 10m" into name "give" and args ["start", "10m"].
    const withoutPrefix = message.content.slice(this.config.prefix.length).trim();
    const [name, ...args] = withoutPrefix.split(/\s+/);

    const command = this.commands.get(name) || this.aliases.get(name);
    if (!command) return;

    // Slash-only commands do not answer to the prefix.
    if (command.type === CommandType.Slash) return;

    if (!isAllowed(command, message.member)) return this.refuse(message);

    const wait = this.onCooldown(command, message.author.id);
    if (wait) return this.coolOff(message, wait);

    const ctx = Context.fromMessage(message, args, this);
    await this.run(command, ctx, message);
  }

  // ------------------------------------ COOLDOWNS ------------------------------------

  // 0 if the user can run now, else the seconds left. Expired entries are dropped on the way.
  onCooldown(command, userId) {
    if (!command.cooldown) return 0;

    let users = this.cooldowns.get(command.name);
    if (!users) {
      users = new Map();
      this.cooldowns.set(command.name, users);
    }

    const now = Date.now();
    const until = users.get(userId);

    if (until && until > now) return Math.ceil((until - now) / 1000);

    users.set(userId, now + command.cooldown * 1000);
    return 0;
  }

  // ------------------------------------ SHARED ------------------------------------

  // Run a command and turn any thrown error into a friendly reply instead of a crash.
  async run(command, ctx, source) {
    try {
      await command.run(ctx);
    } catch (error) {
      console.error(`Command "${command.name}" failed:`, error);
      this.fail(source);
    }
  }

  refuse(source) {
    return this.notice(source, "Hold on", "You don't have permission to use that one.");
  }

  coolOff(source, seconds) {
    return this.notice(source, "Easy there", `Give it **${seconds}s** and try that again.`);
  }

  fail(source) {
    return this.notice(source, "Oops, that broke", "Something went wrong on my end. I've logged it.");
  }

  // Small ephemeral reply. If even this fails, there's nothing more to do, so swallow it.
  notice(source, title, body) {
    return Promise.resolve(
      send(source, ui.notice(`# ${title}`, `> ${body}`), { ephemeral: true })
    ).catch(() => {});
  }
}
