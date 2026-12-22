import { handleGenerate } from "./commands/generate.js";
import { handleCommerce } from "./commands/commerce.js";
import { handleDramaCommand } from "./commands/drama.js";
import { handleAuthCommand } from "./commands/auth.js";
import { handleCanvasCommand } from "./commands/canvas.js";
import { handleProjectCommand } from "./commands/project.js";
import { handleWorkflowCommand } from "./commands/workflow.js";
import { printHelp } from "./commands/help.js";
import { handleGuide } from "./commands/guide.js";
import { fail } from "./core/output.js";
import { ApiClient, ApiHttpError } from "./api/client.js";
import { ImageError } from "./core/image-advice.js";

async function main(argv: string[]): Promise<void> {
  const [command, subcommand, ...rest] = argv;

  if (!command || command === "--help" || command === "-h") {
    printHelp();
    return;
  }

  if (command === "generate") return handleGenerate(subcommand, rest);
  if (command === "guide") return handleGuide(argv.slice(1));
  if (command === "commerce") return handleCommerce(subcommand, rest);
  if (command === "drama") return handleDramaCommand(subcommand, rest);
  if (command === "workflow" || (command === "canvas" && ["run","review","status","batch"].includes(subcommand))) {
    await handleWorkflowCommand(subcommand, rest);
    return;
  }

  if (rest.includes("--dry-run") && !(command === "canvas" && ["node","group","v-camera","upload"].includes(subcommand))) {
    throw new Error("This operation does not support --dry-run");
  }
  if (command === "canvas" && subcommand === "node" && rest.includes("--dry-run") && !rest[0].startsWith("add")) {
    throw new Error("Use --dry-run to preview new nodes");
  }
  if (command === "auth") {
    await handleAuthCommand(subcommand, rest);
    return;
  }

  if (command === "project") {
    await handleProjectCommand(subcommand, rest);
    return;
  }

  if (command === "canvas") {
    await handleCanvasCommand(subcommand, rest);
    return;
  }

  fail(`Unknown command: ${command}`, 2);
}

export async function run(argv: string[], version = "") {
  ApiClient.version=version;
  return main(argv).catch(report);
}

function report(error: unknown) {
  if (error instanceof ImageError) {
    return fail(process.argv.includes("--json")
      ? JSON.stringify({ok:false,message:error.message,...error.advice()})
      : error.describe(), 1);
  }
  const message = error instanceof SyntaxError ? "Invalid JSON. Check the input file or flags."
    : error instanceof Error ? error.message : "Command failed";
  if (process.argv.includes("--json")) {
    fail(JSON.stringify({ok:false, message, ...(error instanceof ApiHttpError ? {status:error.status} : {})}),1);
  } else fail(message,1);
}
