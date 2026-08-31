// A command is a plain object: { type, name, description, permission, run(ctx) } and more.

// ------------------------------------ COMMAND TYPE ------------------------------------

// Where a command can be triggered from: slash, prefix, or both from the same run().
export const CommandType = {
  Slash: "slash",
  Prefix: "prefix",
  Both: "both",
};

// ------------------------------------ PERMISSION ------------------------------------

// Who may run a command. Everyone is the default; any PermissionFlagsBits name works here.
export const Permission = {
  Everyone: "everyone",
  ManageMessages: "ManageMessages",
  ManageGuild: "ManageGuild",
  KickMembers: "KickMembers",
  BanMembers: "BanMembers",
  Administrator: "Administrator",
};
