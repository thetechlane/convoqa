import { describe, expect, it } from "vitest";
import { parseRobots, robotsAllows } from "@/lib/crawl/robots";
import {
  hostKey,
  isPrivateIp,
  isSkippedPath,
  normalizePageUrl,
  sameSite,
} from "@/lib/crawl/url";

describe("page urls", () => {
  it("treats www and the bare host as one site", () => {
    expect(sameSite("www.Example.com", "example.com")).toBe(true);
    expect(hostKey("WWW.Example.com.")).toBe("example.com");
    expect(sameSite("example.com", "other.com")).toBe(false);
  });

  it("drops the hash and a trailing slash", () => {
    const url = normalizePageUrl("https://Example.com/docs/#install");
    expect(url?.href).toBe("https://example.com/docs");
  });

  it("rejects private and non-http addresses", () => {
    expect(normalizePageUrl("http://127.0.0.1/admin")).toBeNull();
    expect(normalizePageUrl("https://user:pass@example.com")).toBeNull();
    expect(normalizePageUrl("ftp://example.com/file")).toBeNull();
    expect(isPrivateIp("10.1.2.3")).toBe(true);
    expect(isPrivateIp("192.168.1.8")).toBe(true);
    expect(isPrivateIp("172.16.0.1")).toBe(true);
    expect(isPrivateIp("8.8.8.8")).toBe(false);
    expect(isPrivateIp("::1")).toBe(true);
  });

  it("skips assets and account paths", () => {
    expect(isSkippedPath("/login")).toBe(true);
    expect(isSkippedPath("/shop/checkout")).toBe(true);
    expect(isSkippedPath("/files/guide.pdf")).toBe(true);
    expect(isSkippedPath("/pricing")).toBe(false);
  });
});

describe("robots.txt", () => {
  it("lets a ConvoqaBot group replace the star group", () => {
    const groups = parseRobots(`
      User-agent: *
      Disallow: /admin

      User-agent: ConvoqaBot
      Allow: /admin
      Disallow: /private
    `);
    expect(robotsAllows(groups, "/admin")).toBe(true);
    expect(robotsAllows(groups, "/private")).toBe(false);
    expect(robotsAllows(groups, "/blog")).toBe(true);
  });

  it("uses the star group when the bot has no group of its own", () => {
    const groups = parseRobots(`
      User-agent: *
      Disallow: /secret
    `);
    expect(robotsAllows(groups, "/secret")).toBe(false);
    expect(robotsAllows(groups, "/public")).toBe(true);
  });

  it("lets the longer rule win", () => {
    const groups = parseRobots(`
      User-agent: *
      Disallow: /docs
      Allow: /docs/public
    `);
    expect(robotsAllows(groups, "/docs/public")).toBe(true);
    expect(robotsAllows(groups, "/docs/private")).toBe(false);
  });

  it("treats an empty disallow as no restriction", () => {
    const groups = parseRobots(`
      User-agent: *
      Disallow:
    `);
    expect(robotsAllows(groups, "/anything")).toBe(true);
  });
});
