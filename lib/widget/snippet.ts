export function installSnippet(origin: string, botId: string) {
  const base = origin.replace(/\/$/, "");
  return `<script src="${base}/widget.js" data-bot-id="${botId}" async></script>`;
}
