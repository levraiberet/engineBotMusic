import {
  ContainerBuilder,
  TextDisplayBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ThumbnailBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  FileBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
  RoleSelectMenuBuilder,
  ChannelSelectMenuBuilder,
  MentionableSelectMenuBuilder,
  ModalBuilder,
  LabelBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} from "discord.js";

// Components v2 in one short call each. Every helper returns a plain discord.js builder.

// ------------------------------------ ACCENT COLORS ------------------------------------

// Named colors so calls read like English. Add your brand colors here.
export const Accent = {
  primary: 0x5865f2,
  success: 0x57f287,
  danger: 0xed4245,
  warning: 0xfee75c,
  muted: 0x2b2d31,
};

// ------------------------------------ INTERNAL ------------------------------------

// Accept an emoji as a bare "🎉" / "<:pepe:1234>" or an already-shaped object.
function toEmoji(emoji) {
  if (!emoji || typeof emoji === "object") return emoji;

  const custom = emoji.match(/^<(a?):(\w+):(\d+)>$/);
  if (custom) {
    return { animated: custom[1] === "a", name: custom[2], id: custom[3] };
  }
  return { name: emoji };
}

// Style names, but the raw ButtonStyle enum passes through too.
const STYLES = {
  primary: ButtonStyle.Primary,
  secondary: ButtonStyle.Secondary,
  success: ButtonStyle.Success,
  danger: ButtonStyle.Danger,
};

// Add a part to a container by its type, so container() can take parts in any order.
function append(box, part) {
  if (part instanceof TextDisplayBuilder) return box.addTextDisplayComponents(part);
  if (part instanceof SectionBuilder) return box.addSectionComponents(part);
  if (part instanceof SeparatorBuilder) return box.addSeparatorComponents(part);
  if (part instanceof ActionRowBuilder) return box.addActionRowComponents(part);
  if (part instanceof MediaGalleryBuilder) return box.addMediaGalleryComponents(part);
  if (part instanceof FileBuilder) return box.addFileComponents(part);

  throw new Error(
    "ui.container() got something it cannot place. Use the ui helpers (text, section, divider, row, gallery, file) or the matching discord.js builders."
  );
}

// ------------------------------------ UI ------------------------------------

export const ui = {
  // The outer box. Leading number = accent color; strings become text, falsy parts skipped.
  container(...parts) {
    const box = new ContainerBuilder();
    if (typeof parts[0] === "number") box.setAccentColor(parts.shift());

    for (const part of parts.flat(Infinity)) {
      if (!part) continue;
      append(box, typeof part === "string" ? ui.text(part) : part);
    }
    return box;
  },

  // A block of markdown text. Several arguments become several lines.
  text(...lines) {
    return new TextDisplayBuilder().setContent(lines.join("\n"));
  },

  // Text with a button or image docked on its right. Accessory: a button, a thumb, or a URL.
  section(content, accessory) {
    const box = new SectionBuilder();

    const lines = Array.isArray(content) ? content : [content];
    box.addTextDisplayComponents(lines.map((line) => ui.text(line)));

    if (typeof accessory === "string") accessory = ui.thumb(accessory);
    if (accessory instanceof ButtonBuilder) box.setButtonAccessory(accessory);
    else if (accessory instanceof ThumbnailBuilder) box.setThumbnailAccessory(accessory);

    return box;
  },

  // A small image, mainly used as a section accessory. alt is the screen reader text.
  thumb(url, alt) {
    const thumb = new ThumbnailBuilder().setURL(url);
    if (alt) thumb.setDescription(alt);
    return thumb;
  },

  // A horizontal line with breathing room. Pass true for a taller gap.
  divider(large = false) {
    return new SeparatorBuilder().setSpacing(
      large ? SeparatorSpacingSize.Large : SeparatorSpacingSize.Small
    );
  },

  // Empty vertical space, no line, where a visible rule would look too heavy.
  gap(large = true) {
    return new SeparatorBuilder()
      .setDivider(false)
      .setSpacing(large ? SeparatorSpacingSize.Large : SeparatorSpacingSize.Small);
  },

  // A horizontal strip of buttons or one select menu. Rows hold up to five buttons.
  row(...items) {
    return new ActionRowBuilder().addComponents(...items.flat());
  },

  // A button. Style: primary, secondary (default), success, danger. The id routes the click.
  // Pass an empty label with an emoji for an icon-only button: Discord wants one or the
  // other, and rejects a label that is only whitespace.
  button(id, label, style = "secondary", emoji) {
    const button = new ButtonBuilder().setCustomId(id).setStyle(STYLES[style] ?? style);

    if (label?.trim()) button.setLabel(label);
    if (emoji) button.setEmoji(emoji);
    return button;
  },

  // A button that opens a URL instead of talking to the bot.
  link(url, label, emoji) {
    const button = new ButtonBuilder().setURL(url).setLabel(label).setStyle(ButtonStyle.Link);
    if (emoji) button.setEmoji(emoji);
    return button;
  },

  // A dropdown. Options are strings, or { label, value, description, emoji, default }.
  select(id, placeholder, options, { min, max, disabled } = {}) {
    const menu = new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder);

    menu.addOptions(
      options.map((option) => {
        if (typeof option === "string") return { label: option, value: option };
        return { ...option, emoji: toEmoji(option.emoji) };
      })
    );

    if (min !== undefined) menu.setMinValues(min);
    if (max !== undefined) menu.setMaxValues(max);
    if (disabled) menu.setDisabled(true);
    return menu;
  },

  // Dropdowns where Discord fills in the choices for you.
  userSelect(id, placeholder, { min, max } = {}) {
    return configureAuto(new UserSelectMenuBuilder(), id, placeholder, min, max);
  },
  roleSelect(id, placeholder, { min, max } = {}) {
    return configureAuto(new RoleSelectMenuBuilder(), id, placeholder, min, max);
  },
  // Channel picker. types narrows the kinds shown (ChannelType values), defaults pre-selects by id.
  channelSelect(id, placeholder, { min, max, types, defaults } = {}) {
    const menu = configureAuto(new ChannelSelectMenuBuilder(), id, placeholder, min, max);
    if (types?.length) menu.setChannelTypes(...types);
    if (defaults?.length) menu.setDefaultChannels(...defaults);
    return menu;
  },
  mentionableSelect(id, placeholder, { min, max } = {}) {
    return configureAuto(new MentionableSelectMenuBuilder(), id, placeholder, min, max);
  },

  // A strip of full-width images. Each item is a URL, or { url, alt, spoiler }.
  gallery(...items) {
    return new MediaGalleryBuilder().addItems(
      items.flat().map((item) => {
        if (typeof item === "string") item = { url: item };
        const built = new MediaGalleryItemBuilder().setURL(item.url);
        if (item.alt) built.setDescription(item.alt);
        if (item.spoiler) built.setSpoiler(true);
        return built;
      })
    );
  },

  // An attached file in the container. URL must be "attachment://name".
  file(url, spoiler = false) {
    const file = new FileBuilder().setURL(url);
    if (spoiler) file.setSpoiler(true);
    return file;
  },

  // ------------------------------------ MODALS ------------------------------------

  // A popup form. Show with interaction.showModal(...); handle it like any component by id.
  modal(id, title, ...inputs) {
    return new ModalBuilder().setCustomId(id).setTitle(title).addLabelComponents(...inputs);
  },

  // A modal field. Short text unless { long: true }. Read it via getTextInputValue(id).
  input(id, label, { long, required = true, placeholder, value, min, max } = {}) {
    const field = new TextInputBuilder()
      .setCustomId(id)
      .setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(required);

    if (placeholder) field.setPlaceholder(placeholder);
    if (value) field.setValue(value);
    if (min !== undefined) field.setMinLength(min);
    if (max !== undefined) field.setMaxLength(max);

    return new LabelBuilder().setLabel(label).setTextInputComponent(field);
  },

  // ------------------------------------ PRESET ------------------------------------

  // A bare container of your lines. No fixed title/body: a heading is just a line with #.
  notice(...lines) {
    return ui.container(ui.text(...lines.flat().filter(Boolean)));
  },
};

// Shared setup for the auto-filled select menus, which differ only by class.
function configureAuto(menu, id, placeholder, min, max) {
  menu.setCustomId(id).setPlaceholder(placeholder);
  if (min !== undefined) menu.setMinValues(min);
  if (max !== undefined) menu.setMaxValues(max);
  return menu;
}

// ------------------------------------ PAYLOAD ------------------------------------

// Build the discord.js payload from a string, container, components array, or payload object.
export function payload(view, { ephemeral = false } = {}) {
  let built;

  if (typeof view === "string") {
    built = { content: view };
  } else if (Array.isArray(view)) {
    built = { components: view, flags: MessageFlags.IsComponentsV2 };
  } else if (view instanceof ContainerBuilder) {
    built = { components: [view], flags: MessageFlags.IsComponentsV2 };
  } else {
    built = { ...view };
  }

  if (ephemeral) built.flags = (built.flags || 0) | MessageFlags.Ephemeral;
  return built;
}

// ------------------------------------ DISABLE ------------------------------------

// The component types a person can click or pick from: buttons and the five selects.
const INTERACTIVE = new Set([2, 3, 5, 6, 7, 8]);

// Disable everything interactive in a component, at any depth. Returns JSON for message.edit().
export function disableAll(view) {
  const node = typeof view.toJSON === "function" ? view.toJSON() : structuredClone(view);

  const strip = (part) => {
    if (INTERACTIVE.has(part.type)) part.disabled = true;
    if (part.components) part.components.forEach(strip);
    if (part.accessory) strip(part.accessory);
    return part;
  };
  return strip(node);
}

// Disable a message's components by id. The optional delay is a timer, so no reboot survival.
export async function disableComponents(client, channelId, messageId, { delay = 0 } = {}) {
  const apply = async () => {
    const channel = await client.channels.fetch(channelId);
    const message = await channel.messages.fetch(messageId);
    return message.edit({ components: message.components.map(disableAll) });
  };

  if (!delay) return apply();
  setTimeout(() => apply().catch((error) => console.error("disableComponents failed:", error)), delay);
}

// ------------------------------------ SEND ------------------------------------

// Send to any target: an interaction, a message, or a channel. Ephemeral only on interactions.
export function send(target, view, opts = {}) {
  const body = payload(view, opts);

  if (typeof target.deferReply === "function") {
    if (target.deferred) return target.editReply(body);
    if (target.replied) return target.followUp(body);
    return target.reply(body);
  }

  // Messages and channels reject the Ephemeral flag, so rebuild the body without opts.
  if (typeof target.reply === "function") return target.reply(payload(view));
  return target.send(payload(view));
}
