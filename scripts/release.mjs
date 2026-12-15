import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { generateKeyPairSync, sign as signTest } from "node:crypto";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { gzipSync } from "node:zlib";
import { archive, channel, compare, digest, download, manifestFile, name, payload, point, repository, runtimeFile, stable, verified } from "../dist/update/channel.js";
import { unpack, Updates } from "../dist/update/installer.js";

const pkg = JSON.parse(readFileSync("package.json","utf8"));
const version = pkg.version;
const tag = "v"+version;
const args = process.argv.slice(2);
const publish = args.includes("--publish");
const checking = args.length===1 && args[0]==="--verify";
const security = args.includes("--required");
const rest = args.filter(a=>a!=="--publish" && a!=="--required");
assert(checking || (rest.length===2 && rest[0]==="--summary" && rest[1].trim() && !rest[1].startsWith("-") &&
  args.length===2+Number(publish)+Number(security)), "Use --summary <release text> [--required] [--publish] or --verify");
assert(pkg.name===name && pkg.type==="module" && pkg.bin["mir-cli"]==="dist/cli.js" && compare(version,"0.13.0")>=0);
const command = (exe,argv,extra={}) => execFileSync(exe,argv,{encoding:"utf8",windowsHide:true,timeout:300000,maxBuffer:8*1024*1024,...extra})?.trim();
const npm = (...argv) => command(process.execPath,[process.env.npm_execpath,...argv]);
const git = (...argv) => command("git",argv);
const repo = "github.com/"+repository;
const gh = (...argv) => command("gh",argv,{env:{...process.env,GH_HOST:"github.com",GH_PROMPT_DISABLED:"1"}});
const api = path => JSON.parse(gh("api","--hostname","github.com","repos/"+repository+"/"+path));
const source = () => {
  assert(!git("status","--porcelain"),"Commit the reviewed CLI source first");
  const head = git("rev-parse","HEAD");
  assert.equal(api("commits/main").sha,head,"GitHub main must match the reviewed checkout");
  return head;
};

async function site() {
  const response = await fetch(channel,{redirect:"error",credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(10000)});
  assert.equal(response.headers.get("x-mir-cli-channel"),digest(Buffer.from(point,"base64")),"Deploy the matching site verifier first");
  if (response.status===204) {
    assert.equal(response.headers.get("x-mir-cli-policy"),"confirm-v2","Deploy the consent channel first");
    return;
  }
  assert.equal(response.status,200);
  const bytes = await download(channel,4096,async () => response);
  return verified(JSON.parse(bytes));
}

async function confirm(record) {
  for (let i=0;i<(checking?1:36);i++) {
    if (i) await delay(10000);
    const current = await site();
    if (current?.version===version) {
      assert.deepEqual(current,record);
      console.log("Official release and site manifest match "+tag+".");
      return;
    }
  }
  throw Error("GitHub published. Site sync pending. Use npm run release:cli -- --verify. Do not republish.");
}

function checkAssets(item,record) {
  assert.equal(item.tag_name,tag);
  assert.equal(item.prerelease,false);
  for (const [file,prefix] of [[archive(version),""],[runtimeFile,"runtime_"]]) {
    const asset = item.assets.find(a=>a.name===file);
    assert(asset?.state==="uploaded" && asset.size===record[prefix+"size"] &&
      asset.digest==="sha256:"+record[prefix+"sha256"],"Unexpected GitHub asset: "+file);
  }
}

async function verifyPublic() {
  const item = api("releases/tags/"+tag);
  assert.equal(item.draft,false);
  const bytes = await download("https://github.com/"+repository+"/releases/download/"+tag+"/"+manifestFile,4096,fetch,true);
  const record = verified(JSON.parse(bytes));
  assert.equal(record.version,version);
  checkAssets(item,record);
  await confirm(record);
}

function sign(record) {
  const result = command(join(process.env.ProgramFiles,"PowerShell","7","pwsh.exe"),
    ["-NoProfile","-NonInteractive","-File","scripts/release-key.ps1","-Action","sign"],
    {input:payload(record).toString("base64")+"\n",timeout:15000});
  return verified({...record,signature:result});
}

async function rehearse(root,record,runtime) {
  // Exercise the real packaged runtime with a disposable signer, without a site login.
  const {publicKey,privateKey} = generateKeyPairSync("ec",{namedCurve:"prime256v1"});
  const {x,y} = publicKey.export({format:"jwk"});
  const testPoint = Buffer.concat([Buffer.from([4]),Buffer.from(x,"base64url"),Buffer.from(y,"base64url")]).toString("base64");
  const signature = signTest("sha256",payload(record),{key:privateKey,dsaEncoding:"ieee-p1363"}).toString("base64");
  const updates = new Updates(root,{...pkg,version:"0.11.0"},async url=>{
    if (url===channel) return Response.json({...record,signature});
    assert.equal(url,"https://github.com/"+repository+"/releases/download/"+tag+"/"+runtimeFile);
    return new Response(runtime);
  },testPoint);
  const {notice}=await updates.inspect();
  assert.equal(notice.update_available,true);
  assert.equal((await updates.status()).active,"0.11.0");
  await updates.install(version);
  const app = (await updates.inspect()).path;
  assert.equal((await updates.status()).active,version);
  assert.equal(await updates.offline(),app);
  const output = command(process.execPath,["--input-type=module","-e",
    'const app=await import(process.argv[1]); await app.run(["canvas","templates","list","--json"]);',
    pathToFileURL(app).href],{cwd:root});
  assert(JSON.parse(output).templates.length);
}

async function pack(dir,minimum_version) {
  command(process.execPath,[process.env.npm_execpath,"test"],{stdio:"inherit"});
  const [plan] = JSON.parse(npm("pack","--dry-run","--ignore-scripts","--json"));
  const [packed] = JSON.parse(npm("pack","--ignore-scripts","--json","--pack-destination",dir));
  assert.deepEqual(plan.files,packed.files);
  assert.equal(packed.filename,archive(version));
  const path = join(dir,packed.filename);
  const bytes = readFileSync(path);
  const prefix = join(dir,"check");
  npm("install","--prefix",prefix,"--ignore-scripts","--no-audit","--no-fund","--prefer-offline",path);
  const root = join(prefix,"node_modules",name);
  const cli = join(root,"dist","cli.js");
  const installed = JSON.parse(readFileSync(join(root,"package.json"),"utf8"));
  assert.equal(installed.name,name);
  assert.equal(installed.version,version);
  assert.deepEqual(installed.dependencies,pkg.dependencies);
  const files = {};
  for (const {path} of packed.files) {
    assert(/^(?:package\.json|README\.md|docs\/[\w-]+\.md|skills\/miraivfx-mir-cli\/(?:SKILL\.md|agents\/openai\.yaml)|examples\/[\w/-]+\.(?:md|json)|dist\/[\w/-]+\.js)$/.test(path), "Unexpected package file: "+path);
    if (path.startsWith("dist/")) readFileSync("src/"+path.slice(5,-3)+".ts");
    if (path.startsWith("dist/") || path.endsWith(".json") && path.startsWith("examples/")) {
      files[path] = readFileSync(join(root,path),"utf8");
    }
  }
  assert.match(command(process.execPath,[cli,"--help"],{cwd:dir}),/updates check/);
  assert.equal(JSON.parse(command(process.execPath,[cli,"updates","status","--json"],{cwd:dir})).active,version);
  assert(JSON.parse(command(process.execPath,[cli,"canvas","templates","list","--json"],{cwd:dir})).templates.length);
  const runtime = gzipSync(JSON.stringify({name,version,dependencies:installed.dependencies,files}));
  const record = {name,version,sha256:digest(bytes),size:bytes.length,runtime_sha256:digest(runtime),runtime_size:runtime.length,summary:rest[1],minimum_version};
  payload(record);
  unpack(runtime,record,pkg);
  await rehearse(root,record,runtime);
  writeFileSync(join(dir,runtimeFile),runtime,{flag:"wx"});
  console.log("Verified "+packed.files.length+" package files and clean install. "+tag);
  return record;
}

async function release(dir) {
  const head = publish && source();
  const current = publish ? await site() : undefined;
  const minimum = security ? version : current?.minimum_version ?? "0.0.0";
  const record = await pack(dir,minimum);
  if (!publish) {
    console.log("Dry run. No release or notification. Signing key pinned: "+(point!=="UNCONFIGURED"));
    return;
  }
  assert.equal(source(),head);
  assert.notEqual(point,"UNCONFIGURED","Pin the same official public key in CLI and site first");
  if (current) assert(compare(version,current.version)>=0,"Site version is newer");
  if (publish && security) console.log("Minimum supported CLI version: "+version);
  if (current && current.version!==version) {
    const previous = api("contents/package.json?ref=v"+current.version);
    const old = JSON.parse(Buffer.from(previous.content,"base64").toString("utf8"));
    assert.deepEqual(pkg.dependencies,old.dependencies,"Plan a compatible updater migration before changing dependencies");
    assert.deepEqual(pkg.engines,old.engines,"Plan a runtime migration before changing Node requirements");
  }
  const existing = api("releases?per_page=100");
  for (const item of existing) {
    const v=item.tag_name.slice(1);
    if (!item.draft && !item.prerelease && item.tag_name.startsWith("v") && stable.test(v))
      assert(compare(version,v)>=0,"GitHub version is newer");
  }
  const prior = existing.find(item=>item.tag_name===tag);
  if (prior && !prior.draft) {
    checkAssets(prior,record);
    assert.equal(api("commits/"+tag).sha,head);
    return verifyPublic();
  }
  assert(!current || compare(version,current.version)>0);
  const refs = api("git/matching-refs/tags/"+tag);
  assert(!refs.some(ref=>ref.ref==="refs/tags/"+tag),"Tag already exists. Review the release manually.");
  if (!prior) {
    const signed = sign(record);
    writeFileSync(join(dir,manifestFile),JSON.stringify(signed),{flag:"wx"});
    gh("release","create",tag,"--repo",repo,"--draft","--target",head,"--title","MiraiVFX CLI "+tag,
      "--notes",record.summary,...[archive(version),runtimeFile,manifestFile].map(f=>join(dir,f)));
  }
  const draft = api("releases?per_page=100").find(item=>item.tag_name===tag);
  assert(draft?.draft && draft.target_commitish===head && draft.body===record.summary && draft.assets.length===3,
    "Inspect the existing draft. No files were overwritten.");
  checkAssets(draft,record);
  const folder = join(dir,"verify");
  gh("release","download",tag,"--repo",repo,"--dir",folder,"--pattern",manifestFile);
  const {signature,...remote} = verified(JSON.parse(readFileSync(join(folder,manifestFile),"utf8")));
  assert.deepEqual(remote,record);
  assert.equal(source(),head);
  gh("release","edit",tag,"--repo",repo,"--draft=false","--latest");
  console.log("GitHub published "+tag+". Waiting for site sync.");
  await verifyPublic();
}

if (checking) await verifyPublic();
else {
  const dir = mkdtempSync(join(tmpdir(),"mir-cli-package-"));
  try { await release(dir); }
  finally { rmSync(dir,{recursive:true,force:true,maxRetries:3}); }
}
