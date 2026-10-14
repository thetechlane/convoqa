export function friendlyAuthError(message: string) {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login credentials")) {
    return "Email or password is incorrect.";
  }
  if (lower.includes("email not confirmed")) {
    return "Confirm your email, then sign in.";
  }
  if (lower.includes("already registered") || lower.includes("user already")) {
    return "An account with this email already exists. Sign in instead.";
  }
  if (lower.includes("rate limit") || lower.includes("too many")) {
    return "Too many attempts. Wait a minute and try again.";
  }
  if (lower.includes("password")) {
    return "That password was rejected. Use 8 or more characters with a letter and a number.";
  }
  return "Something went wrong. Try again.";
}

export function isGenericAuthError(message: string) {
  return friendlyAuthError(message) === "Something went wrong. Try again.";
}
