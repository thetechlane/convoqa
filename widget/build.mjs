import { existsSync, readFileSync } from "node:fs";
import { build } from "esbuild";

function readAppOrigin() {
  let raw = process.env.NEXT_PUBLIC_APP_URL?.trim() ?? "";
  if (!raw && existsSync(".env.local")) {
    const match = readFileSync(".env.local", "utf8").match(/^NEXT_PUBLIC_APP_URL=(.*)$/m);
    if (match) raw = match[1].trim().replace(/^["']|["']$/g, "");
  }
  if (!raw) raw = "http://localhost:3000";
  try {
    return new URL(raw).origin;
  } catch {
    return "http://localhost:3000";
  }
}

await build({
  entryPoints: ["widget/src/loader.ts"],
  bundle: true,
  format: "iife",
  minify: true,
  legalComments: "none",
  outfile: "public/widget.js",
  target: "es2018",
  define: {
    __CONVOQA_APP_ORIGIN__: JSON.stringify(readAppOrigin()),
  },
});
