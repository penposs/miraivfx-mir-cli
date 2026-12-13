import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdtemp, readFile, readdir, realpath, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, dirname} from "node:path";
import {ApiClient} from "../dist/api/client.js";
import {canvasBatch} from "../dist/commands/canvas-batch.js";
import {drama} from "../dist/commands/drama.js";

const cid=randomUUID(), pid=randomUUID();
const fixedArgs=["--project-id",pid,"--version","a".repeat(64),"--target","A","--target","B","--max-credits","10","--timeout","12","--wait","--yes"];
function fixedBatch(problem="") {
  const req={project_id:pid,request_id:randomUUID(),step:"image",targets:["A","B"],max_credits:10,
    expires_at:new Date(Date.now()+900000).toISOString(),submitted:0,status:"pending",jobs:[]};
  const jobs=req.targets.map(target=>({id:randomUUID(),target,kind:"image",status:"completed"}));
  let posted=0,next=0;
  const api={
    getJson:async path=>{
      if (path==="/cli/capabilities")return caps;
      if (path==="/cli/drama/"+pid) return {project:{id:pid},version:"b".repeat(64)};
      assert.equal(path,"/cli/drama/"+pid+"/requests/"+req.request_id);
      if (problem==="changed")return {...req,max_credits:100};
      if (problem==="revoke")return {...req,status:"revoked"};
      if (problem==="pending")return req;
      if (problem==="expired")return {...req,expires_at:"2000-01-01T00:00:00Z"};
      if (problem==="mismatch")return {...req,status:"next",submitted:1,jobs:[jobs[1]]};
      if (!next || problem==="repeat")return {...req,status:"next",submitted:1,jobs:jobs.slice(0,1)};
      return {...req,status:"completed",submitted:2,jobs};
    },
    postJson:async(path,body)=>{
      if (path==="/cli/drama/"+pid+"/requests") { posted++; assert.equal(body.max_credits,10);return req; }
      assert.equal(path,"/cli/drama/"+pid+"/requests/"+req.request_id+"/next");
      next++;
      if (problem==="lost")throw Error("unavailable");
      return {};
    }
  };
  return {api,counts:()=>[posted,next]};
}

test("fixed batch --wait only advances the approved cursor once and never repeats an uncertain POST",async()=>{
  const f=fixedBatch(),io=clock();
  assert.equal((await drama(f.api,"batch",fixedArgs,io)).status,"completed");
  assert.deepEqual(f.counts(),[1,1]);
  for (const problem of ["expired","lost","mismatch","changed","repeat","revoke","pending"]) {
    const attempt=fixedBatch(problem);
    if (problem==="pending") assert.equal((await drama(attempt.api,"batch",fixedArgs,clock())).timed_out,true);
    else if (problem==="revoke") assert.equal((await drama(attempt.api,"batch",fixedArgs,clock())).status,"revoked");
    else await assert.rejects(drama(attempt.api,"batch",fixedArgs,clock()));
    assert.deepEqual(attempt.counts(),[1,["lost","repeat"].includes(problem)?1:0],problem);
  }
});

test("episode export pins chosen versions, uses only safe filenames, and never labels partial downloads complete",async t=>{
  const dir=await realpath(await mkdtemp(join(tmpdir(),"episode-export-")));
  t.after(async()=>{ if(dirname(dir)===await realpath(tmpdir()))await rm(dir,{recursive:true}); });
  const chosen=randomUUID(),other=randomUUID(),second=randomUUID();
  const state={version,project:{id:pid},artifacts:[{key:"storyboard/1",confirmed:true}],
    fragments:[{episode:1,code:"../../A"},{episode:1,code:"B"},{episode:2,code:"C"}],
    media:[{id:chosen,target:"1:../../A",role:"clip",selected:true,current:true},
           {id:other,target:"1:../../A",role:"clip",current:true},
           {id:second,target:"1:B",role:"clip",current:true}]};
  let broken=false;
  const ids=[];
  const api=new ApiClient({baseUrl:"https://api.miraivfx.art/api",token:"fixture"});
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(options.redirect,"error");
    const headers={"X-Mirai-CLI-View":"1"};
    if(url.endsWith("/cli/capabilities"))return Response.json(caps,{headers});
    if(url.endsWith("/cli/drama/"+pid))return Response.json(state,{headers});
    const id=url.split("/").at(-2);
    ids.push(id);
    return new Response(broken && id===second ? "" : "fixture",{headers:{...headers,"Content-Type":"video/mp4"}});
  });
  const args=["--project-id",pid,"--episode","1","--version",version,"--output",dir];
  const plan=await drama(api,"export",[...args,"--dry-run"]);
  assert.deepEqual(plan.clips.map(c=>c.media_id),[chosen,second]);
  assert.deepEqual(await readdir(dir),[]);
  state.media[0].current=false;
  await assert.rejects(drama(api,"export",[...args,"--yes"]));
  assert.deepEqual(ids,[]);
  state.media[0].current=true;
  const result=await drama(api,"export",[...args,"--yes"]);
  assert.equal(result.status,"completed");
  assert.deepEqual(ids,[chosen,second]);
  const manifest=JSON.parse(await readFile(join(result.folder,"manifest.json"),"utf8"));
  assert.match(manifest.clips[0].file,/^001-[a-f0-9-]+\.mp4$/);
  assert.match(manifest.clips[1].file,/^002-[a-f0-9-]+\.mp4$/);
  broken=true;
  const partial=await drama(api,"export",[...args,"--yes"]);
  assert.equal(partial.status,"stopped");
  assert.notEqual(partial.folder,result.folder);
  assert.equal(partial.downloaded.length,1);
  assert.ok(!(await readdir(partial.folder)).includes("manifest.json"));
});
const version="a".repeat(64);
const caps={version:1,account_policy:1,read:["canvas.status","drama.v1"],write:["drama.review"],generation:"review_in_browser"};
function clock(onOpen=()=>{}) {
  let time=Date.now();
  const events=[], links=[];
  return {events,links,now:()=>time,pause:async n=>{ time+=n; },report:e=>events.push(e),
    open:async link=>{ links.push(link);onOpen(new URL(link)); }};
}
const canvasArgs=["--canvas-id",cid,"--revision","7","--timeout","10"];
const pair=["--node-id","video","--node-id","image"];
const group=["--group-id","G"];
const live=["--yes","--open"];
function graph() {
  const data={id:cid,project_id:pid,revision:7,
    nodes:[{id:"image",type:"image",data:{prompt:"portrait"}},{id:"r",type:"relay"},
           {id:"video",type:"seedance2",data:{prompt:"clip"}},{id:"image1",type:"image-item",media_available:true}],
    groups:[{id:"G",nodeIds:["video","image","r","image1"]}],
    connections:[{fromNode:"image",toNode:"r"},{fromNode:"r",toNode:"video"},{fromNode:"image1",toNode:"image"}]};
  const old={id:randomUUID(),created_at:"2026-01-01T00:00:00Z",status:"completed"};
  const latest={image:old,video:null};
  const results=[],calls=[];
  const api={getJson:async p=>{
    calls.push(p);
    if (p==="/cli/capabilities") return caps;
    if (p==="/canvas/"+cid) return {success:true,data:structuredClone(data)};
    if (p==="/canvas/"+cid+"/results?limit=200") return {success:true,data:{canvas_id:cid,results}};
    const id=new URL(p,"https://local.invalid").searchParams.get("node_id");
    assert.equal(p,"/cli/canvas/"+cid+"/status?node_id="+id);
    return {canvas_id:cid,node_id:id,revision:data.revision,node_status:"idle",latest:latest[id]};
  }};
  function finish(url) {
    const id=url.searchParams.get("reviewNode");
    assert.equal(url.origin,"https://miraivfx.art");
    assert.equal(url.searchParams.get("reviewRevision"),String(data.revision));
    data.revision++;
    latest[id] = {id:randomUUID(),created_at:"2026-02-01T00:00:00Z",status:"completed"};
    results.push({id:latest[id].id,node_id:id,canvas_id:cid,status:"completed"});
  }
  return {data,latest,results,api,calls,finish};
}

test("canvas group preview checks relay order, never submits or opens",async()=>{
  const f=graph(), io=clock();
  const result=await canvasBatch(f.api,[...canvasArgs,...group,"--dry-run"],io);
  assert.deepEqual(result.steps.map(s=>[s.node_id,s.depends_on]),[["image",[]],["video",["image"]]]);
  assert.equal(io.links.length,0);
  assert.equal(io.events.length,0);
  assert.ok(!JSON.stringify(result).includes("portrait"));
});
test("selected nodes are reviewed in dependency order against updated revisions with exact results",async()=>{
  const f=graph(),io=clock(f.finish);
  const result=await canvasBatch(f.api,[...canvasArgs,...pair,...live],io);
  assert.equal(result.status,"completed");
  assert.deepEqual(result.completed.map(item=>item.target),["image","video"]);
  assert.deepEqual(result.completed.map(item=>item.result_id),f.results.map(r=>r.id));
  assert.equal(io.links.length,2);
  assert.deepEqual(io.events.map(e=>e.event),["awaiting_web_confirmation","completed","awaiting_web_confirmation","completed"]);
});
test("a replaced upstream result cannot become an input without a fresh plan", async()=>{
  const f=graph(),io=clock(f.finish);
  io.report=e=>{ if(e.event==="completed")f.latest.image.id=randomUUID(); };
  const r=await canvasBatch(f.api,[...canvasArgs,...pair,...live],io);
  assert.equal(r.reason,"upstream_changed");
  assert.equal(r.completed.length,1);
  assert.equal(io.links.length,1);
});
test("canvas batch rejects invalid scope, stale revision, unsupported types, busy jobs and missing dependencies before review",async()=>{
  for (const mutate of [
    f=>f.data.revision++, f=>f.data.connections.push({fromNode:"video",toNode:"image"}),
    f=>f.data.nodes.pop(), f=>f.data.nodes[3].media_available=false,
    f=>f.data.nodes[0].type="existing", f=>f.data.groups[0].collapsed=true,
    f=>f.latest.image.status="running", f=>f.data.nodes.push({id:"image",type:"image"}),
    f=>{f.data.nodes.push({id:"other",type:"image"});f.data.connections.push({fromNode:"other",toNode:"image"});},
    f=>f.api.getJson=async()=>({version:1,read:["canvas.status"]}),
  ]) {
    const f=graph(),io=clock(); mutate(f);
    await assert.rejects(canvasBatch(f.api,[...canvasArgs,...group,...live],io));
    assert.equal(io.links.length,0);
  }
  for(const extra of [["--approve"],["--node-id","video"],group,["--max-credits","50"],["--dry-run"],["--continue-batch"]])
    await assert.rejects(canvasBatch({},[...canvasArgs,...pair,...live,...extra]));
});
test("old results, missing media, wrong node, cancellation, input drift and uncertain tasks stop the queue",async()=>{
  for(const change of ["old","missing","wrong","cancelled","changed","unknown","network"]) {
    const f=graph();
    const io=clock(url=>{
      if(change==="old")return;
      f.finish(url);
      if (change==="missing") f.results.length=0;
      if (change==="wrong") f.results[0].node_id="other";
      if (change==="cancelled") f.latest.image.status="cancelled";
      if (change==="changed") f.data.nodes[2].data.prompt="changed";
      if (change==="unknown") f.latest.image.status="unknown";
      if (change==="network") f.api.getJson=async()=>{throw Error("raw internal response")};
    });
    const r=await canvasBatch(f.api,[...canvasArgs,...pair,...live],io);
    assert.equal(r.status,"stopped",change);
    assert.equal(io.links.length,1,change);
    assert.equal(r.completed.length,change==="changed"?1:0);
    assert.ok(!JSON.stringify(r).includes("raw internal"));
  }
});

const dramaArgs=["--project-id",pid,"--version",version,"--minutes","2","--timeout","10"];
const targets=["--target","1","--target","2"];
function production(step, problem="") {
  const proposals=[], decisions=[];
  const state={project:{id:pid,revision:1,episode_count:2,content_mode:"idea",status:"active"},version,
    jobs:[],media:[],artifacts:["assets","references","development"].map(key=>({key,confirmed:true,revision:1})),fragments:[]};
  for(const n of [1,2]) {
    if (step!=="screenplay") state.artifacts.push({key:"screenplay/"+n,confirmed:true,revision:1});
    if (step==="video") {
      state.artifacts.push({key:"storyboard/"+n,confirmed:true,revision:1});
      state.fragments.push({episode:n,code:"SC-01",prompt:"Sunrise"});
    }
  }
  let receipt;
  const io=clock(url=>{
    decisions.push(url.pathname);
    assert.ok(url.pathname.endsWith("/cli-review/"+receipt.request_id));
    if(problem==="wait")return;
    if(problem==="failed"||problem==="revoked"){receipt.status=problem;return;}
    const target=receipt.targets[0];
    const job={kind:step,id:randomUUID(),status:"completed",target};
    receipt={...receipt,submitted:1,status:"completed",jobs:[job]};
    if(problem==="wrong")receipt.targets=["8"];
    state.jobs.push(job);
    state.version=(proposals.length===1?"b":"c").repeat(64);
    if(problem==="changed")state.project.revision++;
    if(problem==="missing")return;
    if(step==="video")state.media.push({id:randomUUID(),target,current:true,role:"clip"});
    else {
      state.artifacts.push({key:step+"/"+target,confirmed:step!=="screenplay",revision:1,screenplay:"Draft"});
      if(step==="storyboard")state.fragments.push({episode:Number(target),code:"SC-01"});
    }
  });
  const api={
    getJson:async path=>{
      if(path==="/cli/capabilities")return caps;
      if(path==="/cli/drama/"+pid)return structuredClone(state);
      assert.equal(path,"/cli/drama/"+pid+"/requests/"+receipt.request_id);
      return structuredClone(receipt);
    },
    postJson:async(path,body)=>{
      assert.equal(path,"/cli/drama/"+pid+"/requests");
      assert.equal(body.version,state.version);
      assert.equal(body.targets.length,1);
      assert.equal(body.step,step);
      proposals.push(body);
      if(problem==="uncertain")throw Error("unknown");
      receipt={...body,project_id:pid,request_id:randomUUID(),submitted:0,status:"pending"};
      return structuredClone(receipt);
    },
  };
  const args=[...dramaArgs,"--step",step,...(step==="video"?["--target","1:SC-01","--target","2:SC-01"]:targets)];
  return {api,io,proposals,decisions,args,state};
}
for (const step of ["screenplay","storyboard","video"]) {
  test(step+" batch opens one web review per target and verifies new saved outputs",async()=>{
    const f=production(step);
    const plan=await drama(f.api,"batch",[...f.args,"--dry-run"],f.io);
    assert.equal(plan.dry_run,true);
    assert.equal(f.proposals.length,0);
    const done=await drama(f.api,"batch",[...f.args,...live],f.io);
    assert.equal(done.status,"completed");
    assert.deepEqual(f.proposals.map(p=>p.version),[version,"b".repeat(64)]);
    assert.equal(new Set(f.decisions).size,2);
    assert.ok(done.completed.every(i=>i.job_id && (i.result_id || i.artifact)));
    assert.ok(!JSON.stringify(done).includes("Draft"));
  });
}
test("a failed, declined, timed out, unverified or ambiguous drama action never submits the next proposal",async()=>{
  for(const problem of ["wait","failed","revoked","wrong","changed","missing","uncertain"]) {
    const f=production("storyboard",problem);
    const result=await drama(f.api,"batch",[...f.args,...live],f.io);
    assert.equal(result.status,"stopped",problem);
    assert.deepEqual(result.remaining,["2"]);
    assert.equal(f.proposals.length,1);
  }
});
test("reject stale, out-of-scope and already generated drama targets and no implicit budget changes",async()=>{
  for(const mutate of [
    f=>f.state.project.episode_count=1,f=>f.state.version="c".repeat(64),
    f=>f.state.artifacts.push({key:"storyboard/2",confirmed:true,revision:1}),
    f=>f.state.artifacts[0].confirmed=false,f=>f.state.jobs.push({status:"waiting"}),
    f=>f.args.push("--max-credits","50"),f=>f.args.push("--continue-batch"),
  ]) {
    const f=production("storyboard"); mutate(f);
    await assert.rejects(drama(f.api,"batch",[...f.args,...live],f.io));
    assert.equal(f.proposals.length,0);
  }
});
