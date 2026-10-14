const DEMO_NOTES = [
  {
    title: "What Convoqa does",
    body: "Convoqa trains a chatbot on a business website. The owner adds a site, PDF, DOCX, or a question and answer. The bot answers only from that material. It can be embedded on the owner's site and can reply on WhatsApp on the Pro and Agency plans.",
  },
  {
    title: "Plans",
    body: "Free is $0 and includes 1 bot, 100 messages a month, and 50 pages. The Powered by Convoqa badge stays on. Starter is $19 or ₹999 a month, with 1 bot, 1,500 messages, and 500 pages. The badge can be removed and lead capture is included. Pro is $49 or ₹2,499 a month, with 3 bots, 5,000 messages, 2,000 pages, WhatsApp, and lead webhooks. Agency is $99 or ₹4,999 a month, with 15 bots, 20,000 messages, 10,000 pages, and white-label. Yearly billing is 10 months, so two months are free.",
  },
  {
    title: "Leads and limits",
    body: "When the monthly message cap is reached, the bot stays online, asks for contact details, and saves the lead. The owner is emailed once in that month. Canceling a paid plan keeps access until the period ends, then the workspace returns to Free. Bots and leads stay.",
  },
];

/** Product facts the public demo may answer from. This is the only context that bot receives. */
export const DEMO_FACTS = DEMO_NOTES.map((note) => `${note.title}\n${note.body}`).join("\n\n");

export const DEMO_TTL_MS = 7 * 24 * 60 * 60 * 1000;
