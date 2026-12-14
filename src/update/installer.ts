import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gunzipSync } from "node:zlib";
import { privatePermissions } from "../auth/private-file.js";
import { channel, check, compare, digest, download, name, point, repository, runtimeFile, stable, verified, type Release } from "./channel.js";

type Package = {name:string; version:string; dependencies:Record<string,string>};
const migrate = "Install the official CLI in a private user-owned directory from https://miraivfx.art/cli#install.";
const unavailable = "Cannot verify the latest CLI release. Check your connection and try again. No task was submitted.";

async function stat(path:string) {
  try { return await lstat(path); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw e;
  }
}

async function directory(path:string) {
  const info = await lstat(path);
  check(info.isDirectory() && !info.isSymbolicLink());
  if (process.platform === "win32") {
    const rel = relative(homedir(),path);
    check(rel && !isAbsolute(rel) && !rel.startsWith(".."));
  } else {
    check(info.uid === process.getuid?.() && info.uid !== 0 && !(info.mode & 0o022));
  }
}

export function unpack(bytes:Buffer, release:Release, pkg:Package):Record<string,string> {
  check(bytes.length === release.runtime_size && digest(bytes) === release.runtime_sha256);
  const data = JSON.parse(gunzipSync(bytes,{maxOutputLength:8388608}).toString("utf8"));
  check(data.name === name && data.version === release.version && isDeepStrictEqual(data.dependencies,pkg.dependencies));
  const files = data.files;
  check(files && Object.hasOwn(files,"dist/app.js") && Object.keys(files).length <= 512);
  const seen = new Set<string>();
  for (const [path,body] of Object.entries(files)) {
    check(/^(?:dist\/(?:[\w-]+\/)*[\w-]+\.js|examples\/(?:[\w-]+\/)*[\w-]+\.json)$/.test(path));
    check(!/(^|\/)(node_modules|con|prn|aux|nul|com\d|lpt\d)(\/|\.)/i.test(path));
    check(typeof body === "string" && !seen.has(path.toLowerCase()));
    seen.add(path.toLowerCase());
  }
  return files;
}

async function validateTree(root:string, release:Release, pkg:Package) {
  await directory(root);
  const bundle = join(root,runtimeFile);
  const info = await lstat(bundle);
  check(info.isFile() && info.nlink === 1 && info.size === release.runtime_size);
  const files = unpack(await readFile(bundle),release,pkg);
  const remaining = new Set(Object.keys(files));
  async function inspect(parent:string) {
    for (const entry of await readdir(join(root,parent),{withFileTypes:true})) {
      const path = parent + entry.name;
      if (path === runtimeFile) continue;
      check(!entry.isSymbolicLink());
      if (entry.isDirectory()) {
        check(Object.keys(files).some(f => f.startsWith(path+"/")));
        await inspect(path+"/");
      } else {
        check(entry.isFile() && remaining.delete(path));
        const file = join(root,path);
        const meta = await lstat(file);
        check(meta.nlink === 1 && meta.size === Buffer.byteLength(files[path]) && await readFile(file,"utf8") === files[path]);
      }
    }
  }
  await inspect("");
  check(!remaining.size);
}

export class Updates {
  private readonly cache:string;
  constructor(private root:string, private pkg:Package, private request=fetch, private publicPoint=point) {
    this.cache = join(root,".mir-versions");
    check(pkg.name === name && stable.test(pkg.version));
  }

  async enable() {
    try {
      await directory(this.root);
      if (!await stat(this.cache)) {
        try { await mkdir(this.cache,{mode:0o700}); }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
      }
      await directory(this.cache);
      await privatePermissions(this.cache,true);
      const marker = join(this.cache,"enabled");
      if (!await stat(marker)) {
        try { await writeFile(marker,"v1\n",{flag:"wx",mode:0o600}); }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
      }
      check(await this.enabled());
    } catch { throw new Error(migrate); }
  }

  private async enabled() {
    if (!await stat(this.cache)) return false;
    await directory(this.root);
    await directory(this.cache);
    const marker = join(this.cache,"enabled");
    const info = await stat(marker);
    return Boolean(info?.isFile() && info.nlink === 1 && info.size === 3 && await readFile(marker,"utf8") === "v1\n");
  }

  private async known(installed=false) {
    const versions = (await readdir(this.cache)).filter(f => f.endsWith(".json")).map(f => f.slice(0,-5));
    const folders = installed ? new Set(await readdir(this.cache)) : undefined;
    const highest = versions.filter(v => !folders || folders.has(v)).sort(compare).pop();
    if (!highest) return;
    check(stable.test(highest));
    const path = join(this.cache,highest+".json");
    const info = await lstat(path);
    check(info.isFile() && info.nlink === 1 && info.size <= 4096);
    const record = verified(JSON.parse(await readFile(path,"utf8")),this.publicPoint);
    check(record.version === highest);
    return record;
  }

  async status() {
    const base = this.pkg.version;
    const enabled = await this.enabled();
    const latest = enabled ? await this.known() : undefined;
    let active = base;
    const installed = enabled ? await this.known(true) : undefined;
    if (installed && compare(installed.version,base)>0) {
      await validateTree(join(this.cache,installed.version),installed,this.pkg);
      active = installed.version;
    }
    return {enabled,base,active,required:latest?.version ?? null,pending:Boolean(latest && latest.version!==active)};
  }

  async offline() {
    try {
      const {active,base} = await this.status();
      if (active!==base) return join(this.cache,active,"dist","app.js");
    } catch { /* Local help and logout remain available even if a cached update is damaged. */ }
    return join(this.root,"dist","app.js");
  }

  async select():Promise<string> {
    if (!await this.enabled()) throw new Error("One-time approval required for automatic CLI updates. Run mir-cli updates enable as the installing user.");
    let release:Release;
    try {
      const bytes = await download(channel,4096,this.request);
      release = verified(JSON.parse(bytes.toString("utf8")),this.publicPoint);
      check(compare(release.version,this.pkg.version)>=0);
      const known = await this.known();
      if (known) {
        check(compare(release.version,known.version)>=0);
        if (known.version===release.version) check(isDeepStrictEqual(known,release));
      }
      if (release.version===this.pkg.version) return join(this.root,"dist","app.js");
    } catch { throw new Error(unavailable); }

    const dest = join(this.cache,release.version);
    try {
      const marker = dest+".json";
      if (!await stat(marker)) {
        // An interrupted download still leaves a signed minimum for future launches.
        const stage = await mkdtemp(join(this.cache,".record-"));
        try {
          const file = join(stage,"release");
          await writeFile(file,JSON.stringify(release),{flag:"wx"});
          try { await rename(file,marker); }
          catch (e) { if (!await stat(marker)) throw e; }
        } finally { await rm(stage,{recursive:true,force:true}); }
      }
      check(isDeepStrictEqual(await this.known(),release));
      if (!await stat(dest)) {
        const url = "https://github.com/"+repository+"/releases/download/v"+release.version+"/"+runtimeFile;
        const bytes = await download(url,release.runtime_size,this.request,true);
        const files = unpack(bytes,release,this.pkg);
        const stage = await mkdtemp(join(this.cache,".install-"));
        try {
          await writeFile(join(stage,runtimeFile),bytes,{flag:"wx"});
          for (const [path,body] of Object.entries(files)) {
            const target = join(stage,path);
            await mkdir(dirname(target),{recursive:true,mode:0o700});
            await writeFile(target,body,{flag:"wx",mode:0o600});
          }
          await validateTree(stage,release,this.pkg);
          try { await rename(stage,dest); }
          catch (e) { if (!await stat(dest)) throw e; }
        } finally { await rm(stage,{recursive:true,force:true}); }
      }
      await validateTree(dest,release,this.pkg);
      check(isDeepStrictEqual(await this.known(),release));
      return join(dest,"dist","app.js");
    } catch {
      throw new Error("Required CLI update failed. No task was submitted. Retry or reinstall. "+migrate);
    }
  }
}
