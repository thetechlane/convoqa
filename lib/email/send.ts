export type OutboundEmail = {
  to: string;
  subject: string;
  text: string;
};

/**
 * Local email driver. Prints the message to the server log.
 * A real provider (for example Resend) can replace this function later.
 */
export async function sendEmail(message: OutboundEmail) {
  console.info(
    JSON.stringify({
      event: "email",
      provider: "console",
      to: message.to,
      subject: message.subject,
      text: message.text,
    }),
  );
}
