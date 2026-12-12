import { join } from "node:path";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";

export interface OpenUrlOptions {
  browser?: string;
  browserCommand?: string;
}

export async function openUrl(url: string, options: OpenUrlOptions = {}): Promise<void> {
  if (options.browserCommand) throw new Error("Custom shell commands are disabled. Use --browser or --no-open.");
  const target = new URL(url);
  if (!["https://miraivfx.art", "https://auth.miraivfx.art"].includes(target.origin)
      || target.username || target.password) throw new Error("Invalid site URL");

  const platform = process.platform;
  const browser = normalizeBrowserName(options.browser);
  const { command, args } = browser
    ? getBrowserCommand(platform, browser, url)
    : getDefaultOpenCommand(platform, url);

  await spawnDetached(command, args);
}

async function spawnDetached(command: string, args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

function getDefaultOpenCommand(platform: NodeJS.Platform, url: string): { command: string; args: string[] } {
  if (platform === "win32") {
    return { command: join(process.env.SystemRoot || "C:\\Windows", "System32", "rundll32.exe"), args: ["url.dll,FileProtocolHandler", url] };
  }
  if (platform === "darwin") {
    return { command: "open", args: [url] };
  }
  return { command: "xdg-open", args: [url] };
}

function getBrowserCommand(
  platform: NodeJS.Platform,
  browser: string,
  url: string,
): { command: string; args: string[] } {
  if (platform === "darwin") {
    const appName = browserAppNames[browser] ?? browser;
    return { command: "open", args: ["-a", appName, url] };
  }

  const executable = browserExecutables[browser];
  if (platform === "win32") {
    const file = { chrome: "Google/Chrome/Application/chrome.exe", msedge: "Microsoft/Edge/Application/msedge.exe",
      firefox: "Mozilla Firefox/firefox.exe", chromium: "Chromium/Application/chrome.exe" }[executable];
    if (!file) throw new Error("Use --browser edge, chrome or firefox");
    for (const root of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA]) {
      if (root && existsSync(join(root, file))) return { command: join(root, file), args: [url] };
    }
    throw new Error("Browser not found. Use --no-open.");
  }
  return { command: executable, args: [url] };
}

function normalizeBrowserName(value?: string): string | undefined {
  const normalized = value?.trim().toLowerCase();
  if (!normalized || normalized === "default") return undefined;
  if (!Object.hasOwn(browserExecutables, normalized) && !(process.platform === "darwin" && normalized === "safari"))
    throw new Error("Unsupported browser name");
  return normalized;
}

const browserExecutables: Record<string, string> = {
  edge: "msedge",
  msedge: "msedge",
  chrome: "chrome",
  googlechrome: "chrome",
  "google-chrome": "google-chrome",
  chromium: "chromium",
  firefox: "firefox",
};

const browserAppNames: Record<string, string> = {
  edge: "Microsoft Edge",
  msedge: "Microsoft Edge",
  chrome: "Google Chrome",
  googlechrome: "Google Chrome",
  "google-chrome": "Google Chrome",
  chromium: "Chromium",
  firefox: "Firefox",
  safari: "Safari",
};
