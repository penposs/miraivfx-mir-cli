#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fail } from "./core/output.js";
import { Updates } from "./update/installer.js";
import { launch } from "./update/launch.js";

try {
  const root = fileURLToPath(new URL("../",import.meta.url));
  const pkg = JSON.parse(await readFile(join(root,"package.json"),"utf8"));
  await launch(process.argv.slice(2),new Updates(root,pkg));
} catch (error) {
  const message = error instanceof Error && /^(Automatic installation|Release changed|Install the official|Cannot verify the latest|CLI update failed|Usage: mir-cli updates)/.test(error.message)
    ? error.message : "CLI startup failed. Check your installation at https://miraivfx.art/cli#install.";
  fail(process.argv.includes("--json") ? JSON.stringify({ok:false,message}) : message,1);
}
