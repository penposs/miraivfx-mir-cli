import { pathToFileURL } from "node:url";
import { getFlagValue, hasFlag } from "../core/args.js";
import { Updates } from "./installer.js";

export function local([command,action="",...args]:string[]) {
  if (!command || ["--help","-h"].includes(command)) return true;
  if (command==="auth") return ["status","logout"].includes(action);
  const preview = args.includes("--dry-run");
  if (command==="workflow" || command==="drama") {
    if (["","list","--help","-h"].includes(action)) return true;
    return preview && (command==="workflow"
      ? ["upload-files","project-create","character-create","episode-export","commerce-insert","commerce-batch","open"].includes(action)
      : ["create","upload","reference","run"].includes(action));
  }
  if (command!=="canvas") return false;
  if (action==="templates" || (action==="node" && args[0]==="types")) return true;
  if (action==="upload") return preview;
  if (action==="node" && args[0]==="add") return preview && !hasFlag(args,"--group-title")
    && !hasFlag(args,"--reference-node") && Boolean(getFlagValue(args,"--x") && getFlagValue(args,"--y"));
  if (action!=="v-camera") return false;
  if (["--help","-h","help","capabilities"].includes(args[0])) return true;
  if (args[0]==="scene") return ["compile","sample"].includes(args[1]) ||
    (args[1]==="validate" && Boolean(getFlagValue(args,"--file")) && !hasFlag(args,"--canvas-id"));
  return args[0]==="create" && preview && Boolean(getFlagValue(args,"--x") && getFlagValue(args,"--y"))
    && !hasFlag(args,"--group-title");
}

export async function launch(argv:string[], updates:Updates) {
  const [command,action,...flags] = argv;
  if (command==="updates") {
    if (!["enable","status"].includes(action) || flags.some(x => x!=="--json")) {
      throw new Error("Usage: mir-cli updates <enable|status> [--json]");
    }
    if (action==="enable") await updates.enable();
    console.log(JSON.stringify(await updates.status()));
    return;
  }
  if (command==="auth" && action==="login" && flags.includes("--accept-updates")) {
    await updates.enable();
    argv = argv.filter(v => v!=="--accept-updates");
  }
  // Select the implementation before dispatch. Never restart after entering run().
  const offline = local(argv);
  const path = offline ? await updates.offline() : await updates.select();
  const app = await import(pathToFileURL(path).href);
  await app.run(argv);
}
