import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { ApiClient } from "../dist/api/client.js";
import { workflow, applyPlan } from "../dist/commands/workflow.js";
import { addGenericNode } from "../dist/commands/canvas.js";
import { cleanClone, downloadName } from "../dist/canvas/current.js";
import { privateDirectory } from "../dist/auth/private-file.js";
import { isSessionExpired } from "../dist/auth/session.js";

const cid = randomUUID(), pid = randomUUID(), rid = randomUUID();
const canvas = {id:cid, project_id:pid, revision:7, nodes:[{id:"n",type:"image-item",media_available:true}],connections:[]};
const args = ["--canvas-id",cid,"--node-id","n"];
const read = async (path) => {
  assert.equal(path, "/canvas/" + cid);
  return {success:true,data:structuredClone(canvas)};
};

test("A review link is bound to the selected node and revision, without submitting", async () => {
  const result = await workflow({getJson:read}, "run", args);
  assert.equal(result.generation_started,false);
  assert.equal(result.state,"awaiting_web_confirmation");
  const url = new URL(result.url);
  assert.equal(url.origin,"https://miraivfx.art");
  assert.deepEqual(Object.fromEntries(url.searchParams),{projectId:pid,canvasId:cid,reviewNode:"n",reviewRevision:"7"});
  await assert.rejects(workflow({getJson:read},"run",["--node-id","missing",...args]));
  for (const action of ["deploy","shell","delete","constructor","../admin"])
    await assert.rejects(workflow({},action,args));
  assert.equal(await workflow({getJson:async p => p},"status",args),"/cli/canvas/"+cid+"/status?node_id=n");
});

test("A plan previews without writing, then commits a typed graph against one version", async () => {
  const plan = {nodes:[{key:"line",type:"text",prompt:"Dialogue"},{key:"voice",type:"seed-audio",mode:"read",inputs:["line"]}]};
  let writes = 0;
  const api = {getJson:read, postJson:async(path,body) => {
    writes++;
    assert.equal(path,"/canvas/" + cid + "/ops");
    assert.equal(body.conflictPolicy,"strict");
    assert.equal(body.baseRevision,7);
    assert.equal(body.ops[1].node.data.seedDraft.mode,"read");
    assert.equal(body.ops[2].fromNode,body.ops[0].node.id);
    assert.equal(body.ops[2].toNode,body.ops[1].node.id);
    return {success:true,data:{revision:8}};
  }};
  assert.equal((await applyPlan(api,cid,7,plan,true)).operations,3);
  assert.equal(writes,0);
  assert.equal((await applyPlan(api,cid,7,plan,false)).revision,8);
  await assert.rejects(applyPlan(api,cid,6,plan,false));
  for (const edit of [{command:"anything"},{prompt:"--yes"},{prompt:"--prompt-file"},{inputs:["missing"]},
                      {url:"https://example.invalid"},{type:"unsupported"},{data:{status:"completed"}}]) {
    await assert.rejects(applyPlan(api,cid,7,{nodes:[{...plan.nodes[0],...edit}]},false));
  }
  assert.equal(writes,1);
});

test("Workflows send only fields assigned to the selected operation", async () => {
  const input = [...args,"--request-id",rid,"--result-id",rid,"--name","R","--role","admin"];
  assert.equal((await workflow({},"character-create",[...input,"--dry-run"])).dry_run,true);
  await assert.rejects(workflow({},"character-create",input));
  await assert.rejects(workflow({},"character-create",[...input,"--yes","--dry-run"]));
  const result = await workflow({postJson: async(path,body) => ({path,body})},"character-create",[...input,"--yes"]);
  assert.deepEqual(result,{path:"/cli/characters",body:{canvas_id:cid,request_id:rid,result_id:rid,name:"R"}});
  await assert.rejects(workflow({},"skill",["--skill-id","../other"]));
  await assert.rejects(workflow({},"open",["--page","https://example.invalid/"]));
});

test("Current model handles, references, enhancement and audio parameters follow the web controls", async () => {
  const model = "mdl_f05f8fc4867647c2";
  const api = {getJson: async path => path.startsWith("/canvas/models") ? {data:{models:[{
    id:model,task:"video",label:"Sample",ui_hints:{video_node:true,seed_controls:true,video_media_policy:{max_images:1}},
    param_schema:{properties:{duration:{minimum:2,maximum:10}}}
  }]}} : read(path)};
  const draft = async(type,...options) => (await addGenericNode(api,["--type",type,...args,"--dry-run",...options],"")).ops[0].node;
  const video = await draft("seedance2","--model",model,"--duration","6","--reference-node","n");
  assert.equal(video.data.model,model);
  await assert.rejects(draft("seedance2","--model",model,"--duration","12"));
  const enhance = await draft("video-upscale","--detail","0.75","--upscaling-mode","2K");
  assert.equal(enhance.type,"video");
  assert.equal(enhance.data.videoUpscale,true);
  assert.equal(enhance.data.upscaleParams.detail,0.75);
  const audio = await draft("seed-audio","--mode","read","--voice","Narrator","--prompt","abc","--sample-rate","24000");
  assert.equal(audio.data.voiceName,"Narrator");
  assert.equal(audio.data.seedDraft.sample_rate,24000);
  await assert.rejects(draft("seed-audio","--mode","read","--reference-node","n"));
  const image = await draft("image-item","--asset-id",rid);
  assert.equal(image.data.assetId,rid);
  assert.equal(image.content,"");
  assert.deepEqual(cleanClone({output:"private",error:"private",seedRun:{},seedDraft:{mode:"read",voice:{url:"private"}},prompt:"hello"}),
    {prompt:"hello",seedDraft:{mode:"read"}});
});

test("Downloads never double the API prefix. Unrestricted servers, redirects and diagnostics are refused", async t => {
  const urls = [];
  const make = () => new ApiClient({baseUrl:"https://api.miraivfx.art/api",token:"fixture"});
  const path = "/api/canvas/" + cid + "/results/" + rid + "/download";
  const headers = {"X-Mirai-CLI-View":"1"};
  const fetch = t.mock.method(globalThis,"fetch",async(url,init) => {
    urls.push(url);
    assert.equal(init.redirect,"error");
    return new Response(url.endsWith("/cli/capabilities") ? '{"version":1,"account_policy":1}' : "data",{headers});
  });
  await make().getBinary(path);
  assert.equal(urls[1],"https://api.miraivfx.art"+path);
  await assert.rejects(make().getBinary("https://example.invalid"));
  assert.throws(() => downloadName("../file","image/png"));
  assert.equal(downloadName(rid,"image/jpeg"),rid+".jpg");
  fetch.mock.mockImplementation(async () => new Response('{"version":1}'));
  await assert.rejects(make().postJson("/projects",{}),/restricted/);
  assert.equal(fetch.mock.callCount(),3);
  fetch.mock.mockImplementation(async () => Response.json({version:1},{headers}));
  await assert.rejects(make().postJson("/projects",{}),/account policy/);
  await assert.rejects(make().postForm("/files/upload",new FormData()),/account policy/);
  assert.equal(fetch.mock.callCount(),5);
  assert.ok(fetch.mock.calls.slice(-2).every(call => call.arguments[0].endsWith("/cli/capabilities")));
  fetch.mock.mockImplementation(async () => new Response("private",{status:403}));
  await assert.rejects(make().getJson("/projects"),err => err.status===403 && !err.message.includes("private"));
});

test("An old upload cache can coexist with private credentials without being read or overwritten", async () => {
  const dir = await mkdtemp(join(tmpdir(),"mir-cli-test-"));
  try {
    await writeFile(join(dir,"upload-cache.json"),"legacy");
    await privateDirectory(dir);
    assert.equal(await readFile(join(dir,"upload-cache.json"),"utf8"),"legacy");
    await writeFile(join(dir,"other.txt"),"unrelated");
    await assert.rejects(privateDirectory(dir));
    assert(isSessionExpired({accessToken:"a."+Buffer.from('{"exp":1}').toString("base64url")+".b"}));
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
});
