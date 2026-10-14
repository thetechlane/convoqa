const GENERIC = "Something went wrong. Try again.";

const KNOWN_MESSAGES: Array<[string, string]> = [
  ["bot limit reached", "This plan has no room for another bot."],
  ["page limit reached", "This plan has no room for another page."],
  ["workspace must keep an active owner", "This workspace needs an owner. Promote someone else first."],
  ["invalid workspace name", "Use a name between 2 and 80 characters."],
  ["invalid workspace slug", "That workspace address is not valid."],
  ["invite not found", "This invite link is invalid or has already been used."],
  ["invite email does not match signed-in account", "Sign in with the email address that received the invite."],
  ["account email is required", "Your account has no email address."],
  ["not authenticated", "Sign in and try again."],
  ["not allowed", "You need to be an owner to do that."],
  ["plan cannot be changed from the client", "The plan can only change through billing."],
  ["slug cannot be changed from the client", "The workspace address cannot be changed."],
  ["member account cannot be reassigned", "That member is already linked to an account."],
  ["active member email cannot be changed", "An active member's email cannot be changed."],
];

export function friendlyDatabaseError(error: { message: string; code?: string }) {
  const message = error.message.toLowerCase();

  if (error.code === "23505" && message.includes("slug")) {
    return "That workspace address is already taken.";
  }
  if (
    error.code === "23505" &&
    (message.includes("email") || message.includes("workspace_members"))
  ) {
    return "That email is already on this workspace.";
  }
  if (error.code === "23505" && message.includes("sources_bot_url")) {
    return "That page is already on this bot.";
  }

  for (const [needle, friendly] of KNOWN_MESSAGES) {
    if (message.includes(needle)) return friendly;
  }

  return GENERIC;
}

export function isGenericDatabaseError(error: { message: string; code?: string }) {
  return friendlyDatabaseError(error) === GENERIC;
}

export function isSchemaMissing(error: { code?: string; message: string }) {
  return (
    error.code === "PGRST202" ||
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    error.code === "42703" ||
    error.code === "42P01" ||
    error.message.toLowerCase().includes("schema cache")
  );
}

export const SCHEMA_MISSING_MESSAGE =
  "Run supabase/migrations in order in the SQL editor, then reload this page.";
