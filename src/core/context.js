import { MessageFlags } from "discord.js";
import { send } from "./ui.js";

// Wraps slash and prefix commands into one shape: same fields, same reply(), either way.

export class Context {
  constructor({ client, db, config, guild, channel, user, member, args, options, source }) {
    this.client = client;
    this.db = db;
    this.config = config;
    this.guild = guild;
    this.channel = channel;
    this.user = user;
    this.member = member;
    this.args = args || [];
    this.options = options || null;

    // The raw interaction or message, for whatever the wrapper doesn't cover.
    this.source = source;
  }

  // ------------------------------------ BUILD ------------------------------------

  // Build a Context from a slash command interaction.
  static fromInteraction(interaction, { client, db, config }) {
    return new Context({
      client,
      db,
      config,
      guild: interaction.guild,
      channel: interaction.channel,
      user: interaction.user,
      member: interaction.member,
      options: interaction.options,
      source: interaction,
    });
  }

  // Build a Context from a text message, with the words after the command as args.
  static fromMessage(message, args, { client, db, config }) {
    return new Context({
      client,
      db,
      config,
      guild: message.guild,
      channel: message.channel,
      user: message.author,
      member: message.member,
      args,
      source: message,
    });
  }

  // ------------------------------------ REPLY ------------------------------------

  // Reply from anywhere. { ephemeral: true } is private on slash, ignored on prefix.
  reply(view, opts) {
    return send(this.source, view, opts);
  }

  // Buy time past Discord's 3s limit; reply() then edits the deferred message.
  defer({ ephemeral = false } = {}) {
    if (typeof this.source.deferReply === "function") {
      return this.source.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});
    }
    return this.channel.sendTyping();
  }
}
