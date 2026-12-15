import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { generateKeyPairSync, sign } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import { name, channel, repository, runtimeFile, digest, verified, payload, compare } from "../dist/update/channel.js";
import { Updates, unpack } from "../dist/update/installer.js";
import { launch, local } from "../dist/update/launch.js";

const pkg = {name,version:"0.13.0",type:"module",dependencies:{example:"1.0.0"}};
const {privateKey,publicKey} = generateKeyPairSync("ec",{namedCurve:"prime256v1"});
const {x,y} = publicKey.export({format:"jwk"});
const point = Buffer.concat([Buffer.from([4]),Buffer.from(x,"base64url"),Buffer.from(y,"base64url")]).toString("base64");
function release(version="0.13.1",overrides={},minimum_version="0.0.0") {
  const files = {"dist/app.js":'export async function run(argv) { globalThis.calls.push(argv); if(argv.includes("fail")) throw Error("already submitted"); }'};
  const bytes = gzipSync(JSON.stringify({...pkg,version,files,...overrides}));
  const unsigned = {name,version,minimum_version,size:200,sha256:"a".repeat(64),runtime_size:bytes.length,runtime_sha256:digest(bytes),summary:"改进本地上传"};
  const signature = sign("sha256",payload(unsigned),{key:privateKey,dsaEncoding:"ieee-p1363"}).toString("base64");
  return {record:{...unsigned,signature},bytes};
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),"mir-update-"));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
  await writeFile(join(root,"package.json"),JSON.stringify(pkg));
  await mkdir(join(root,"dist"));
  await writeFile(join(root,"dist","app.js"),"export const run=argv=>{globalThis.calls.push(['base',...argv])}");
  await writeFile(join(root,"session.json"),"unchanged");
  const stub = {current:release(),urls:[],root};
  stub.updates=new Updates(root,pkg,async (url,options)=>{
    assert.equal(options.redirect,"manual");
    assert.equal(options.credentials,"omit");
    assert.equal(options.headers,undefined);
    assert.equal(options.body,undefined);
    stub.urls.push(String(url));
    if (stub.offline) throw Error("offline");
    if (url===channel) return Response.json(stub.current.record);
    assert.equal(url,"https://github.com/"+repository+"/releases/download/v"+stub.current.record.version+"/"+runtimeFile);
    if (stub.redirect) return Response.redirect(stub.redirect);
    return new Response(stub.current.bytes);
  },point);
  return stub;
}

test("stable signed release, fixed identity and digest, no source override",()=>{
  const {record} = release();
  assert.equal(verified(record,point),record);
  assert.throws(()=>verified(record));
  assert(compare("0.13.10","0.13.9")>0);
  for (const change of [{name:"other"},{version:"1.2.3-rc"},{version:"1.2.4"},{version:"01.1.0"},
    {url:"https://example.invalid"},{minimum_version:"0.13.1"},{summary:"other"},{runtime_sha256:"b".repeat(64)},{size:4}])
    assert.throws(()=>verified({...record,...change},point));
});

test("signed runtime only permits expected files and matching pinned dependencies",()=>{
  for (const path of ["../app.js","dist/../app.js","dist/node_modules/a.js","dist/NUL.js","package.json","dist/x.js:evil","bin/tool"]) {
    const {record,bytes} = release("0.13.1",{files:{"dist/app.js":"",[path]:""}});
    assert.throws(()=>unpack(bytes,record,pkg));
  }
  for (const changes of [{version:"0.11.0"},{dependencies:{}},{name:"other"}]) {
    const {record,bytes}=release("0.13.1",changes);
    assert.throws(()=>unpack(bytes,record,pkg));
  }
});

test("local commands stay offline and extra flags cannot exempt site reads",()=>{
  for (const args of ["--help","auth logout","auth status","canvas templates list","canvas node types",
    "drama list","drama create --dry-run","canvas upload --dry-run","workflow upload-files --dry-run",
    "canvas v-camera scene validate --file test.json"]) assert(local(args.split(" ")),args);
  for (const args of ["canvas list --help","workflow check --dry-run","auth login --print-url",
    "canvas v-camera scene validate --canvas-id foo","canvas node add --dry-run --reference-node x --x 1 --y 2",
    "drama export --dry-run","workflow apply --dry-run","project list"]) assert(!local(args.split(" ")),args);
});

test("ordinary release only notifies on stderr, does not create a cache or install",async t=>{
  const f=await fixture(t);
  globalThis.calls=[];
  t.after(()=>{delete globalThis.calls});
  const notices=[], out=[];
  t.mock.method(console,"error",s=>notices.push(JSON.parse(s)));
  t.mock.method(console,"log",s=>out.push(JSON.parse(s)));
  await launch(["workflow","check","--json"],f.updates);
  assert.deepEqual(globalThis.calls,[["base","workflow","check","--json"]]);
  assert.deepEqual(notices,[{event:"cli_update",update_available:true,current_version:"0.13.0",
    latest_version:"0.13.1",required:false,changes:"改进本地上传",action:"request_user_confirmation"}]);
  assert.deepEqual(out,[]);
  await launch(["updates","check","--json"],f.updates);
  assert.deepEqual(out[0],notices[0]);
  await assert.rejects(launch(["updates","enable"],f.updates),/Usage/);
  await assert.rejects(launch(["auth","login","--accept-updates"],f.updates),/retired/);
  await assert.rejects(launch(["updates","install","--version","0.13.1"],f.updates),/Usage/);
  await assert.rejects(launch(["updates","install","--version","0.13.2","--confirm"],f.updates),/Release changed/);
  assert.deepEqual(await readdir(f.root).then(r=>r.sort()),["dist","package.json","session.json"]);
  assert(f.urls.every(u=>u===channel));
});

test("required update stops before dispatch, pending commands never replay",async t=>{
  const f=await fixture(t);
  f.current=release("0.14.0",{},"0.14.0");
  const old=process.exitCode;
  globalThis.calls=[];
  t.after(()=>{delete globalThis.calls;process.exitCode=old});
  const notices=[];
  t.mock.method(console,"error",s=>notices.push(JSON.parse(s)));
  t.mock.method(console,"log",()=>{});
  await launch(["drama","run","--yes"],f.updates);
  assert.equal(process.exitCode,1);
  assert.equal(notices[0].required,true);
  assert.deepEqual(f.urls,[channel]);
  assert.deepEqual(globalThis.calls,[]);
  await launch(["updates","install","--version","0.14.0","--confirm"],f.updates);
  assert.deepEqual(globalThis.calls,[]);
  await launch(["workflow","check"],f.updates);
  assert.deepEqual(globalThis.calls,[["workflow","check"]]);
  assert.equal(notices.length,1);
  f.current=release("0.15.0");
  await assert.rejects(f.updates.inspect(),/Cannot verify/);
});

test("concurrent explicit installation and single dispatch after approval",async t=>{
  const f=await fixture(t);
  await Promise.all([f.updates.install("0.13.1"),f.updates.install("0.13.1")]);
  const path=(await f.updates.inspect()).path;
  assert.deepEqual((await readdir(join(f.root,".mir-approved-versions"))).sort(),["0.13.1","0.13.1.json","enabled"]);
  globalThis.calls=[];
  t.after(()=>{delete globalThis.calls});
  await launch(["workflow","check","--json"],f.updates);
  await assert.rejects(launch(["drama","run","fail"],f.updates),/already submitted/);
  assert.deepEqual(globalThis.calls,[["workflow","check","--json"],["drama","run","fail"]]);
  assert.equal(await readFile(join(f.root,"session.json"),"utf8"),"unchanged");
  assert.equal((await f.updates.status()).active,"0.13.1");
  await writeFile(path,"tampered");
  await assert.rejects(launch(["drama","run"],f.updates));
  assert.equal(globalThis.calls.length,2);
});

test("failed download, downgrade, offline or invalid signature never resume a request",async t=>{
  const f=await fixture(t);
  await f.updates.install("0.13.1");
  const first=f.current, path=await f.updates.offline();
  f.current=release("0.14.0");
  f.current.bytes[0]^=1;
  await assert.rejects(f.updates.install("0.14.0"),/update failed/);
  assert.deepEqual(await f.updates.status(),{active:"0.13.1",base:"0.13.0",automatic_install:false});
  assert.equal(await f.updates.offline(),path);
  f.current=first;
  await assert.rejects(f.updates.inspect(),/Cannot verify/);
  f.current=release("0.15.0");
  f.redirect="https://example.invalid/other";
  await assert.rejects(f.updates.install("0.15.0"),/update failed/);
  assert(!f.urls.some(url=>url.startsWith("https://example.invalid")));
  f.current.record.summary="tampered";
  await assert.rejects(f.updates.inspect(),/Cannot verify/);
  f.offline=true;
  await assert.rejects(f.updates.inspect(),/Cannot verify/);
  assert.equal(await f.updates.offline(),path);
  assert.equal(await readFile(join(f.root,"session.json"),"utf8"),"unchanged");
});

test("unwritable installation boundary never replaces a file or requests elevation",async t=>{
  const f=await fixture(t);
  const target=join(f.root,".mir-approved-versions");
  await writeFile(target,"preserve");
  await assert.rejects(f.updates.install("0.13.1"));
  assert.equal(await readFile(target,"utf8"),"preserve");
  assert(f.urls.every(u=>u===channel));
});
