import { setTimeout as delay } from "node:timers/promises";
import { ApiHttpError } from "../api/client.js";
import { openUrl } from "../core/open.js";

export const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
export const nodeId = /^[a-zA-Z0-9_.:-]{1,128}$/;

export function distinctTargets(targets: string[]) {
  if (targets.length < 2 || targets.length > 20 || targets.length !== new Set(targets).size)
    throw new Error("Select 2–20 distinct targets");
}

export function canvasLink(projectId: string, canvasId: string, id: string, revision: number) {
  if (!uuid.test(projectId) || !uuid.test(canvasId) || !nodeId.test(id)
      || !Number.isSafeInteger(revision) || revision < 0) throw new Error("Invalid canvas review");
  const url = new URL("/canvas", "https://miraivfx.art");
  url.search = new URLSearchParams({projectId, canvasId, reviewNode:id, reviewRevision:String(revision)}).toString();
  return url;
}

export class Stop extends Error {}

export type ReviewRuntime = {
  now: () => number;
  pause: (ms:number) => Promise<void>;
  report: (event:object) => void;
  open: (url:string) => Promise<void>;
};

const live: ReviewRuntime = {
  now: Date.now,
  pause: ms => delay(ms),
  report: event => console.error(JSON.stringify(event)),
  open: openUrl,
};

export type Item = {
  target: string;
  review_url?: string;
  request_id?: string;
  job_id?: string;
  result_id?: string;
  artifact?: string;
  revision?: number;
  estimated_credits?: number;
};

export type Session = {
  check: () => void;
  pause: () => Promise<void>;
  review: (url:string) => Promise<void>;
};

type Options = { open: boolean; timeout: number; runtime?: ReviewRuntime };

// One foreground invocation. There is no background runner or saved continuation.
export async function reviewSeries(targets: string[], options: Options,
    execute: (item:Item, session:Session) => Promise<void>) {
  distinctTargets(targets);
  const io = options.runtime ?? live;
  const deadline = io.now() + options.timeout * 1000;
  const completed: Item[] = [];
  function check() {
    if (io.now() >= deadline) throw new Stop("timed_out");
  }
  for (const target of targets) {
    const item: Item = {target};
    const session: Session = {
      check,
      async pause() {
        check();
        await io.pause(Math.min(3000, Math.max(0, deadline - io.now())));
        check();
      },
      async review(url) {
        item.review_url = url;
        check();
        io.report({event:"awaiting_web_confirmation", index:completed.length + 1, total:targets.length, ...item});
        if (options.open) await io.open(url);
        check();
      },
    };
    try {
      check();
      await execute(item, session);
    } catch (error) {
      const reason = error instanceof Stop ? error.message
        : error instanceof ApiHttpError ? "http_" + error.status : "check_website";
      return {status:"stopped" as const, reason, completed, current:item, remaining:targets.slice(completed.length + 1)};
    }
    completed.push(item);
    io.report({event:"completed", index:completed.length, total:targets.length, ...item});
  }
  return {status:"completed" as const, completed, remaining:[]};
}
