import "server-only";
import { Readability } from "@mozilla/readability";
import * as cheerio from "cheerio";
import { JSDOM } from "jsdom";
import { BODY_CHAR_LIMIT } from "@/lib/crawl/constants";

export type ExtractedPage = {
  title: string;
  text: string;
  links: string[];
};

function fallbackText(html: string) {
  const $ = cheerio.load(html);
  $("script, style, noscript, svg, iframe").remove();
  return $("body").text().replace(/\s+/g, " ").trim();
}

function clip(value: string, max: number) {
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

/** Article text via Readability, with the link list taken from the raw HTML. */
export function extractPage(html: string, pageUrl: string): ExtractedPage {
  const dom = new JSDOM(html, { url: pageUrl });
  const article = new Readability(dom.window.document).parse();
  const $ = cheerio.load(html);
  const rawTitle = article?.title || $("title").first().text() || pageUrl;
  const rawText = article?.textContent || fallbackText(html);
  const links: string[] = [];

  $("a[href]").each((_, element) => {
    const href = $(element).attr("href");
    if (!href) return;
    try {
      const next = new URL(href, pageUrl);
      if (next.protocol === "http:" || next.protocol === "https:") {
        links.push(next.href);
      }
    } catch {
      // Ignore malformed hrefs. The page itself is still usable.
    }
  });

  return {
    title: clip(rawTitle, 300) || "Untitled page",
    text: clip(rawText, BODY_CHAR_LIMIT),
    links,
  };
}
