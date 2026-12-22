import test from "node:test";
import assert from "node:assert/strict";
import { videoPresets } from "../dist/canvas/video-presets.js";
import { addGenericNode, updateCanvasNode, cloneCanvasNode } from "../dist/commands/canvas.js";
import { applyPlan } from "../dist/commands/workflow.js";

const flags = ["--style","夜景","--filter","胶片","--composition","中心","--camera","环绕"];
const choices = {style:"a",filter:"b",composition:"c",camera:"d"};
function fixture() {
  const items = ["夜景","胶片","中心","环绕"].map((name,i)=>({
    id:"abcd"[i],kind:Object.keys(choices)[i],name,category:"category",prompt:name+"\nfull"
  }));
  const writes = [];
  const node = {id:"source",type:"seedance2",x:0,y:0,content:"scene",data:{prompt:"scene",videoPromptChoices:choices}};
  return {items,writes,
    async getJson(path) {
      if (path==="/cli/capabilities") return {read:["video.presets.v1"]};
      if (path==="/cli/video-presets") return {version:1,items};
      assert.equal(path,"/canvas/c");
      return {success:true,data:{id:"c",project_id:"p",revision:8,nodes:[node],connections:[],groups:[]}};
    },
    async postJson(path,body) {
      assert.equal(path,"/canvas/c/ops");
      assert.equal(body.baseRevision,8);
      writes.push(body.ops);
      return {success:true,data:{canvas_id:"c",project_id:"p",revision:9}};
    }
  };
}

test("catalog follows site changes and ambiguous names require an ID",async()=>{
  const api=fixture();
  assert.equal((await videoPresets(api,["list","--kind","camera","--search","环"])).total,1);
  api.items.push({...api.items[0],id:"new"});
  assert.equal((await videoPresets(api,["list","--limit","2"])).total,5);
  assert.equal((await videoPresets(api,["show","--id","new"])).prompt,"夜景\nfull");
  await assert.rejects(videoPresets(api,["show","--name","夜景"]),/Ambiguous/);
  await assert.rejects(videoPresets(api,["compose","--style","d"]),/Unknown/);
  await assert.rejects(videoPresets({getJson:async()=>({read:[]})},["list"]),/unavailable/);
  assert.equal(api.writes.length,0);
});

test("compose preserves prompt text, normalizes mentions, and creates an editable node",async()=>{
  const api=fixture();
  const body="看@图片1 与 @音频2";
  const preview=await videoPresets(api,["compose","--prompt",body,...flags]);
  assert.equal(preview.prompt,"夜景\nfull\n胶片\nfull\n中心\nfull\n看@image1 与 @audio2\n环绕\nfull");
  const args=["--canvas-id","c","--type","seedance2","--prompt",body,...flags];
  const dry=await addGenericNode(api,[...args,"--dry-run"],"");
  assert.equal(dry.ops[0].node.data.prompt,body);
  assert.deepEqual(dry.ops[0].node.data.videoPromptChoices,choices);
  assert.equal(api.writes.length,0);
  await addGenericNode(api,[...args,"--yes"],"");
  assert.deepEqual(api.writes[0][0].node.data.videoPromptChoices,choices);
  await assert.rejects(addGenericNode(api,["--canvas-id","c","--type","text","--camera","d","--yes"],""),/video generation/);
});

test("update clears a single choice or all; clone retains the other slots",async()=>{
  const api=fixture(), args=["--canvas-id","c","--node-id","source","--yes"];
  await updateCanvasNode(api,[...args,"--filter","none"],"");
  const delta=api.writes[0][0].patch.data;
  assert.deepEqual(delta.videoPromptChoices,{style:"a",composition:"c",camera:"d"});
  assert.ok(!("prompt" in delta));
  await updateCanvasNode(api,[...args,"--clear-presets"],"");
  assert.deepEqual(api.writes[1][0].patch.data.videoPromptChoices,{});
  await cloneCanvasNode(api,[...args,"--style","none"],"");
  assert.deepEqual(api.writes[2][0].node.data.videoPromptChoices,{filter:"b",composition:"c",camera:"d"});
});

test("plans support the four video choices",async()=>{
  const api=fixture();
  await applyPlan(api,"c",8,{nodes:[{key:"shot",type:"seedance2",prompt:"scene",...choices}]},false);
  assert.deepEqual(api.writes[0][0].node.data.videoPromptChoices,choices);
});
