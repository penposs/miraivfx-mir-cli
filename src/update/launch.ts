import { pathToFileURL } from "node:url";
import { getFlagValue, hasFlag } from "../core/args.js";
import { Updates } from "./installer.js";

export function local([command,action="",...args]:string[]) {
  if (!command || ["--help","-h"].includes(command)) return true;
  if (command==="auth") return ["status","logout"].includes(action);
  if (command==="guide") return ![action,...args].includes("--available");
  const preview = args.includes("--dry-run");
  if (command==="commerce") return ["","list","--help","-h"].includes(action) || (action==="run" && preview);
  if (command==="workflow" || command==="drama") {
    if (["","list","--help","-h"].includes(action)) return true;
    return preview && (command==="workflow"
      ? ["upload-files","project-create","character-create","episode-export","commerce-insert","commerce-batch","open"].includes(action)
      : ["create","upload","reference","run"].includes(action));
  }
  if (command!=="canvas") return false;
  if (["presets","prices","estimate"].includes(action)) return args.includes("--help");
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
    const args = flags.filter(v=>v!=="--json");
    if (action==="status" && !args.length) console.log(JSON.stringify(await updates.status()));
    else if (action==="check" && !args.length) console.log(JSON.stringify((await updates.inspect()).notice));
    else if (action==="install" && args.length===3 && args[0]==="--version" && args[2]==="--confirm") {
      await updates.install(args[1]);
      console.log(JSON.stringify(await updates.status()));
    } else throw new Error("Usage: mir-cli updates status | check | install --version <version> --confirm");
    return;
  }
  if (command==="auth" && flags.includes("--accept-updates"))
    throw new Error("Automatic installation is retired. Run mir-cli auth login without --accept-updates.");
  if (local(argv)) {
    const app=await import(pathToFileURL(await updates.offline()).href);
    return app.run(argv);
  }
  const {notice,path}=await updates.inspect();
  // Keep stdout reserved for the requested command. Never replay it after an install.
  if (notice.update_available) console.error(JSON.stringify(notice));
  if (notice.required) {
    process.exitCode=1;
    return;
  }
  const app = await import(pathToFileURL(path).href);
  await app.run(argv,notice.current_version);
}
