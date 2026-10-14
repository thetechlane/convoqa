declare const __CONVOQA_APP_ORIGIN__: string;

type WidgetConfig = {
  token: string;
  color: string;
  position: "left" | "right";
  launcherText: string;
  avatarUrl: string | null;
};

function foreground(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  if (!Number.isFinite(value)) return "#ffffff";
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return (red * 299 + green * 587 + blue * 114) / 1000 > 160 ? "#0f172a" : "#ffffff";
}

function botIdFromPage() {
  const current = document.currentScript as HTMLScriptElement | null;
  const fromCurrent = current?.getAttribute("data-bot-id")?.trim();
  if (fromCurrent) return fromCurrent;
  const scripts = document.querySelectorAll('script[src*="widget.js"][data-bot-id]');
  const last = scripts.item(scripts.length - 1) as HTMLScriptElement | null;
  return last?.getAttribute("data-bot-id")?.trim() ?? "";
}

function visitorToken(botId: string) {
  const key = `convoqa:${botId}`;
  try {
    const existing = localStorage.getItem(key);
    if (existing && existing.length >= 20) return existing;
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const token = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    localStorage.setItem(key, token);
    return token;
  } catch {
    return "";
  }
}

function mount(app: string, botId: string) {
  if (!botId || document.querySelector(`[data-convoqa-root="${botId}"]`)) return;

  const button = document.createElement("button");
  button.type = "button";
  button.dataset.convoqaRoot = botId;
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", `convoqa-panel-${botId}`);
  const label = document.createElement("span");
  label.textContent = "Chat";
  button.append(label);
  button.style.cssText =
    "position:fixed;bottom:16px;right:16px;z-index:2147483000;border:0;border-radius:999px;padding:12px 16px;font:600 14px/1 system-ui,sans-serif;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.2);display:flex;align-items:center;gap:8px;background:#115e59;color:#fff";
  document.body.append(button);

  let config: WidgetConfig | null = null;
  let panel: HTMLDivElement | null = null;
  let frame: HTMLIFrameElement | null = null;
  let open = false;

  const apply = (next: WidgetConfig) => {
    config = next;
    label.textContent = next.launcherText || "Chat";
    button.setAttribute("aria-label", next.launcherText || "Chat");
    button.style.background = next.color || "#115e59";
    button.style.color = foreground(next.color || "#115e59");
    button.style.left = next.position === "left" ? "16px" : "auto";
    button.style.right = next.position === "left" ? "auto" : "16px";
    if (!next.avatarUrl) return;
    let image = button.querySelector("img");
    if (!image) {
      image = document.createElement("img");
      image.alt = "";
      image.width = 20;
      image.height = 20;
      image.style.cssText = "width:20px;height:20px;border-radius:999px;object-fit:cover";
      button.prepend(image);
    }
    if (image.getAttribute("src") !== next.avatarUrl) image.src = next.avatarUrl;
  };

  const layout = () => {
    if (!panel || !config) return;
    const narrow = window.matchMedia("(max-width: 640px)").matches;
    const side = config.position === "left" ? "left:16px;right:auto;" : "right:16px;left:auto;";
    panel.style.cssText = narrow
      ? "position:fixed;inset:0;z-index:2147483000;width:100%;height:100%;background:#fff"
      : `position:fixed;bottom:80px;${side}z-index:2147483000;width:380px;height:560px;max-height:calc(100vh - 96px);border-radius:16px;overflow:hidden;box-shadow:0 16px 48px rgba(0,0,0,.24);background:#fff`;
  };

  const sendToken = () => {
    if (!frame || !config) return;
    frame.contentWindow?.postMessage(
      { source: "convoqa", token: config.token, visitorToken: visitorToken(botId) },
      app,
    );
  };

  const close = () => {
    open = false;
    button.setAttribute("aria-expanded", "false");
    if (panel) panel.style.display = "none";
  };

  const onMessage = (event: MessageEvent) => {
    if (event.origin !== app || !frame || event.source !== frame.contentWindow) return;
    const data = event.data as { source?: string; type?: string } | null;
    if (!data || data.source !== "convoqa-frame") return;
    if (data.type === "ready") sendToken();
    if (data.type === "close") close();
  };

  const openPanel = () => {
    if (!config) return;
    open = true;
    button.setAttribute("aria-expanded", "true");
    if (!panel || !frame) {
      panel = document.createElement("div");
      panel.id = `convoqa-panel-${botId}`;
      frame = document.createElement("iframe");
      frame.title = "Chat";
      frame.src = `${app}/embed/${encodeURIComponent(botId)}`;
      frame.style.cssText = "border:0;width:100%;height:100%;background:#fff";
      panel.append(frame);
      document.body.append(panel);
      window.addEventListener("message", onMessage);
      frame.addEventListener("load", sendToken);
    }
    layout();
    panel.style.display = "block";
    sendToken();
  };

  const loadConfig = async () => {
    try {
      const response = await fetch(`${app}/api/widget/${encodeURIComponent(botId)}`, {
        method: "GET",
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
      });
      if (!response.ok) return null;
      const data = (await response.json()) as Partial<WidgetConfig>;
      if (!data || typeof data.token !== "string") return null;
      return {
        token: data.token,
        color: typeof data.color === "string" ? data.color : "#115e59",
        position: data.position === "left" ? "left" : "right",
        launcherText: typeof data.launcherText === "string" ? data.launcherText : "Chat",
        avatarUrl: typeof data.avatarUrl === "string" ? data.avatarUrl : null,
      } satisfies WidgetConfig;
    } catch {
      return null;
    }
  };

  button.addEventListener("click", () => {
    if (open) {
      close();
      return;
    }
    if (config) {
      openPanel();
      return;
    }
    void loadConfig().then((next) => {
      if (!next) {
        button.title = "This chat could not be loaded.";
        return;
      }
      apply(next);
      openPanel();
    });
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && open) close();
  });

  void loadConfig().then((next) => {
    if (next) apply(next);
  });
}

const appOrigin = __CONVOQA_APP_ORIGIN__.replace(/\/$/, "");
const botId = botIdFromPage();
if (appOrigin && botId) {
  if (document.body) mount(appOrigin, botId);
  else document.addEventListener("DOMContentLoaded", () => mount(appOrigin, botId));
}
