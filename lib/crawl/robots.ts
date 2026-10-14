type RobotRule = {
  allow: boolean;
  path: string;
};

type RobotGroup = {
  agents: string[];
  rules: RobotRule[];
};

/**
 * A named group wins over `*`. Inside the chosen group the longest matching
 * path wins, and Allow wins a tie. That is the robots.txt rule Google publishes.
 */
export function parseRobots(text: string): RobotGroup[] {
  const groups: RobotGroup[] = [];
  let current: RobotGroup | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const split = line.indexOf(":");
    if (split === -1) continue;
    const key = line.slice(0, split).trim().toLowerCase();
    const value = line.slice(split + 1).trim();

    if (key === "user-agent") {
      if (!current || current.rules.length > 0) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      continue;
    }

    if (key !== "allow" && key !== "disallow") continue;
    if (!current) {
      current = { agents: ["*"], rules: [] };
      groups.push(current);
    }
    current.rules.push({ allow: key === "allow", path: value });
  }

  return groups;
}

function rulePattern(path: string) {
  let anchored = false;
  let source = path;
  if (source.endsWith("$")) {
    anchored = true;
    source = source.slice(0, -1);
  }
  let pattern = "";
  for (const char of source) {
    pattern += char === "*" ? ".*" : char.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${pattern}${anchored ? "$" : ""}`);
}

export function robotsAllows(
  groups: RobotGroup[],
  pathname: string,
  agent = "convoqabot",
) {
  const name = agent.toLowerCase();
  const specific = groups.filter((group) => group.agents.includes(name));
  const chosen =
    specific.length > 0
      ? specific
      : groups.filter((group) => group.agents.includes("*"));
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;

  let best: { length: number; allow: boolean } | null = null;
  for (const rule of chosen.flatMap((group) => group.rules)) {
    if (!rule.path) continue;
    if (!rulePattern(rule.path).test(path)) continue;
    if (
      !best ||
      rule.path.length > best.length ||
      (rule.path.length === best.length && rule.allow && !best.allow)
    ) {
      best = { length: rule.path.length, allow: rule.allow };
    }
  }

  return best ? best.allow : true;
}
