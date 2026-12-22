import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, writeFile, readFile, rm, readdir, realpath} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, dirname} from "node:path";
import {randomUUID} from "node:crypto";
import {drama} from "../dist/commands/drama.js";
import {ApiClient} from "../dist/api/client.js";
import sharp from "sharp";

const pid=randomUUID(), rid=randomUUID(), mid=randomUUID(), version="a".repeat(64);
const project=["--project-id",pid], scope=[...project,"--version",version], request=[...project,"--request-id",rid];
const approved={version:1,account_policy:1,read:["drama.v1"],write:["drama.review"]};
const options={branches:[],styles:[],model_checks:[{role:"writing",status:"ready",label:"Writer"},{role:"image",status:"optional"}],
  model_choices:[{role:"writing",label:"Writer"},{role:"image",label:"Illustrator"}]};
const state={project_id:pid,request_id:rid,step:"image",targets:["A","B"],submitted:0,status:"pending"};
const view={project:{id:pid},version,artifacts:[{key:"screenplay/1",screenplay:"text"}]};
const batch=[...scope,"--target","A","--target","B","--max-credits","10","--yes"];

async function folder(t) {
  const dir=await realpath(await mkdtemp(join(tmpdir(),"mir-drama-")));
  t.after(async()=>{if (dirname(dir)===await realpath(tmpdir())) await rm(dir,{recursive:true});});
  return dir;
}

test("dry run previews metadata only, creation reads exactly the selected text with explicit consent",async t=>{
  const file=join(await folder(t),"actor.md");
  await writeFile(file,"\uFEFF剧本原文");
  const args=["--title","星光","--branch-id","modern_live_action_v1","--file",file,"--mode","script"];
  const preview=await drama({},"create",[...args,"--dry-run"]);
  assert.equal(preview.characters,4);
  assert.equal(preview.model_state,"not_checked");
  assert.ok(!JSON.stringify(preview).includes("剧本原文"));
  const send=[...args,"--request-id",preview.request_id,"--yes"];
  await assert.rejects(drama({},"create",send),/allow-upload/);
  await assert.rejects(drama({getJson:async()=>({version:1})},"create",[...send,"--allow-upload"]),/not enabled/);
  let sent=0;
  const api={getJson:async path=>path==="/cli/capabilities"?approved:options,postJson:async(path,input)=>{
    sent++; assert.equal(path,"/cli/drama/create"); assert.equal(input.text,"剧本原文");
    assert.equal("models" in input,false);
    assert.equal(input.request_id,preview.request_id); assert.ok(!JSON.stringify(input).includes("actor.md"));return view;
  }};
  const result=await drama(api,"create",[...send,"--allow-upload"]);
  assert.equal(result.project_url,"https://miraivfx.art/mvp/projects/"+pid);
  assert.equal(sent,1);
  await writeFile(file,new Uint8Array([255,254,0]));
  await assert.rejects(drama(api,"create",[...send,"--allow-upload"]));
  assert.equal(sent,1);
});

test("a stale model, unknown site version or invalid check never sends a script",async t=>{
  const file=join(await folder(t),"private.md");
  await writeFile(file,"仅在本地");
  const args=["--title","短剧","--mode","script","--branch-id","modern_live_action_v1","--file",file,
    "--request-id",rid,"--allow-upload","--yes"];
  let current=options;
  const api={getJson:async path=>{
    if(path==="/cli/capabilities")return approved;
    assert.equal(path,"/cli/drama/options");
    return current;
  },postJson:async()=>assert.fail("unexpected script submission")};
  assert.equal((await drama(api,"options",[])).model_state,"ready");
  for(const [writing,image,role] of [["unavailable","optional","writing"],["missing","ready","writing"],["ready","unavailable","image"]]){
    current={...options,model_checks:[{role:"writing",status:writing,label:"Writer"},{role:"image",status:image,label:"Illustrator"}],
      model_choices:options.model_choices.map(c=>({...c,id:"private-id"}))};
    const result=await drama(api,"create",args);
    assert.equal(result.submitted,false);
    assert.equal(result.model_state,"needs_selection");
    assert.deepEqual(result.model_choices,options.model_choices.filter(c=>c.role===role));
    assert.doesNotMatch(JSON.stringify(result),/仅在本地|private-id/);
  }
  for(current of [{branches:[],styles:[]},{...options,model_checks:[]},{...options,model_choices:[]},
    {...options,model_checks:[options.model_checks[0],options.model_checks[0]]}]){
    const result=await drama(api,"create",args);
    assert.equal(result.model_state,"unknown");
    assert.equal(result.submitted,false);
  }
  await assert.rejects(drama(api,"create",[...args,"--model","custom"]),/Unexpected/);
});

test("local validation rejects unknown steps, targets, duplicate flags and direct approval",async()=>{
  for(const [action,args] of [
    ["run",[...scope,"--step","shell","--yes"]],
    ["run",[...scope,"--step","assets","--yes","--approve"]],
    ["run",[...scope,"--step","choose","--yes"]],
    ["run",[...scope,"--step","image","--target","A","--target","B","--yes"]],
    ["run",[...scope,"--step","assets","--yes","--dry-run"]],
    ["batch",[...batch,"--target","A"]],
    ["batch",[...batch,"--max-credits","100"]],
    ["batch",[...scope,"--target","A","--target","B","--yes"]],
    ["download",[...project,"--media-id","../account","--output","."]],
    ["download",[...project,"--media-id",mid,"--output","//remote/share"]],
    ["status",[...request,"--continue-batch"]],
    ["approve",request],
  ]) await assert.rejects(drama({},action,args),e=>!(e instanceof TypeError));
});

test("drama reviews default to 120 minutes and accept shorter windows",async t=>{
  const run=[...scope,"--step","directions","--dry-run"];
  assert.equal((await drama({},"run",run)).minutes,120);
  assert.equal((await drama({},"run",[...run,"--minutes","30"])).minutes,30);
  await assert.rejects(drama({},"run",[...run,"--minutes","121"]),/Invalid --minutes/);
  assert.equal((await drama({},"batch",[...batch.slice(0,-1),"--dry-run"])).minutes,120);
  const file=join(await folder(t),"reference.png");
  await sharp({create:{width:8,height:8,channels:3,background:"red"}}).png().toFile(file);
  const ref=[...scope,"--target","1:SHOT-1","--file",file,"--dry-run"];
  assert.equal((await drama({},"reference",ref)).minutes,120);
});

test("run returns website-only approval for one step, without calling jobs or approve",async()=>{
  let calls=[];
  const api={getJson:async()=>approved,postJson:async(path,body)=>{
    calls.push(path); assert.equal(body.version,version);assert.equal(body.step,"normalize_screenplay");
    return {...state,step:body.step,targets:[]};
  }};
  const result=await drama(api,"run",[...scope,"--step","normalize_screenplay","--yes"]);
  assert.equal(result.status,"pending");
  assert.equal(result.review_url,"https://miraivfx.art/mvp/projects/"+pid+"/cli-review/"+rid);
  assert.deepEqual(calls,["/cli/drama/"+pid+"/requests"]);
});

test("only explicitly enabled batch wait continues and stops on uncertainty",async()=>{
  const calls=[];
  let status="next";
  const receipt={...state,max_credits:10,expires_at:new Date(Date.now()+600000).toISOString(),
    jobs:[{id:randomUUID(),target:"A",kind:"image",status:"completed"}]};
  const finished = {...receipt,submitted:2,jobs:[...receipt.jobs,{id:randomUUID(),target:"B",kind:"image",status:"completed"}]};
  const api={getJson:async p=>p.endsWith("capabilities")?approved:p.endsWith(pid)?view:
    status==="completed"?{...finished,status}:{...receipt,status,submitted:1},
    postJson:async(p,b)=>{calls.push(p);if(p.endsWith("/next")){assert.deepEqual(b,{});status="completed";}return state;}};
  assert.equal((await drama(api,"batch",batch)).status,"pending");
  assert.equal((await drama(api,"wait",request)).status,"next");
  for(const s of ["expired","cancelled","revoked","attention","failed","awaiting_credits"]){
    status=s;assert.equal((await drama(api,"wait",[...request,"--continue-batch"])).status,s);
  }
  assert.equal(calls.length,1);
  status="next";
  const done=await drama(api,"wait",[...request,"--continue-batch"]);
  assert.equal(done.result.artifacts[0].screenplay,"text");
  assert.deepEqual(calls,["/cli/drama/"+pid+"/requests","/cli/drama/"+pid+"/requests/"+rid+"/next"]);
});

test("card upload sends only the selected file and opaque project version",async t=>{
  const file=join(await folder(t),"private-name.png");
  await sharp({create:{width:8,height:8,channels:3,background:"red"}}).png().toFile(file);
  const args=[...scope,"--file",file,"--target","A"];
  await assert.rejects(drama({},"upload",[...args,"--yes"]),/allow-upload/);
  const api={getJson:async()=>approved,postForm:async(p,body)=>{
    assert.equal(p,"/cli/drama/"+pid+"/image");assert.equal(body.get("file").name,"candidate.png");
    assert.equal(body.get("expected"),version); assert.equal(body.get("target"),"A");
    return {media_id:mid};
  }};
  assert.equal((await drama(api,"upload",[...args,"--yes","--allow-upload"])).media_id,mid);
});

test("download uses only the authenticated media route, ignores server filenames and removes broken streams",async t=>{
  const dir=await folder(t);
  const api=new ApiClient({baseUrl:"https://api.miraivfx.art/api",token:"fixture"});
  let broken=false;
  t.mock.method(globalThis,"fetch",async (url,init)=>{
    assert.equal(init.redirect,"error");
    const headers={"X-Mirai-CLI-View":"1"};
    if (url.endsWith("/cli/capabilities")) return Response.json(approved,{headers});
    assert.equal(url,"https://api.miraivfx.art/api/cli/drama/"+pid+"/media/"+mid+"/download");
    return new Response(broken ? "" : "bytes",{headers:{...headers,"Content-Type":"image/png","Content-Disposition":"attachment; filename=../../unsafe"}});
  });
  const args=[...project,"--media-id",mid,"--output",dir];
  const saved=await drama(api,"download",args);
  assert.equal(dirname(saved.file),dir);
  assert.equal(await readFile(saved.file,"utf8"),"bytes");
  broken=true;
  await assert.rejects(drama(api,"download",args),/Empty/);
  assert.equal((await readdir(dir)).length,1);
});
