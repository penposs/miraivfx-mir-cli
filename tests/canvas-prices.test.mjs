import test from "node:test";
import assert from "node:assert/strict";
import { ApiHttpError } from "../dist/api/client.js";
import { canvasPrices } from "../dist/canvas/prices.js";
import { local } from "../dist/update/launch.js";

function fixture(task="video") {
  const calls=[];
  const models=["first","second","third"].map((name,i)=>({
    selection:"mdl_"+name,display_name:name,unit_price_credits:i===2?null:i+2,private:"hidden"
  }));
  return {
    calls,
    async getJson(path) {
      if(path==="/cli/capabilities")return {read:["canvas.prices.v1"]};
      assert.equal(path,"/cli/canvas-prices?task="+task);
      return {models};
    },
    async postJson(path,body) {
      assert.equal(path,"/cli/canvas-quote");
      calls.push(body);
      if(body.selection==="mdl_second")throw new ApiHttpError(422);
      return body.selection==="mdl_third"?{kind:"free",estimated_credits:0}:
        {kind:"precharge",estimated_credits:41,resolution:"720p",duration:10,private:"hidden"};
    }
  };
}

test("live previews sample both catalogs without sending user material or inventing prices",async()=>{
  for(const task of ["image","video"]){
    const api=fixture(task);
    const result=await canvasPrices(api,"prices",["--task",task,"--json"]);
    assert.equal(result.status,"preview");
    assert.equal(result.models.length,1);
    assert.equal(result.models[0].estimated_credits,41);
    assert.match(result.next,/限时优惠.*最新价格/);
    assert.match(result.next,task==="image"?/图片尺寸/:/视频时长/);
    assert.doesNotMatch(JSON.stringify(result),/hidden|mdl_second|mdl_third/);
    assert.deepEqual(api.calls.map(c=>Object.keys(c).sort()),Array(3).fill(["selection","task"]));
    const none=await canvasPrices({...api,postJson:async()=>{throw new ApiHttpError(502)}},"prices",["--task",task]);
    assert.equal(none.status,"unavailable");
    assert.deepEqual(none.models,[]);
  }
});

test("preview is bounded, respects authorization and uses actual returned settings",async()=>{
  const api=fixture();
  const models=Array.from({length:30},(_,i)=>({display_name:"Model "+i,selection:"mdl_"+i}));
  models[24].display_name="Another family";
  const get=api.getJson;
  api.getJson=async p=>p.includes("canvas-prices")?{models}:get(p);
  let calls=0;
  api.postJson=async(path,body)=>{
    assert.equal(path,"/cli/canvas-quote");
    assert.deepEqual(body,{selection:body.selection,task:"video"});
    if(++calls===1) return {kind:"estimate",estimated_credits:99};
    return {kind:"precharge",estimated_credits:25-calls,duration:5,resolution:"720p"};
  };
  const result=await canvasPrices(api,"prices",[]);
  assert.equal(result.models.length,6);
  assert.equal(calls,7);
  assert.equal(result.models[5].display_name,"Another family");
  assert.equal(result.models[0].estimated_credits,18);
  assert.equal(result.models[0].resolution,"720p");
  assert.equal(result.models[0].duration,5);
  calls=0;
  await canvasPrices({...api,postJson:async()=>{calls++;throw new ApiHttpError(422)}},"prices",[]);
  assert.equal(calls,12);
  for(const status of [401,403,429]){
    calls=0;
    await assert.rejects(canvasPrices({...api,postJson:async()=>{calls++;throw new ApiHttpError(status)}},"prices",[]));
    assert.equal(calls,1);
  }
});

test("ask for missing comparison inputs without silently applying defaults",async()=>{
  const api=fixture();
  const table=await canvasPrices(api,"prices",["--duration","5","--json"]);
  assert.deepEqual(table.missing,["references","resolution"]);
  assert.equal(table.status,"needs_inputs");
  assert.equal(table.models.length,3);
  assert.equal(api.calls.length,0);
  const result=await canvasPrices(api,"prices",["--duration","10","--resolution","1080p","--no-audio","--no-reference"]);
  assert.deepEqual(result.models.map(m=>m.estimated_credits),[0,41,undefined]);
  assert.equal(result.models[1].unit_price_credits,undefined);
  assert.equal(result.models[2].status,"check_parameters_or_references");
  assert.doesNotMatch(JSON.stringify(result),/hidden/);
  assert.equal(api.calls.length,3);
  assert.deepEqual(api.calls[0],{task:'video',duration:10,resolution:"1080p",generate_audio:false,selection:"mdl_first"});
});

test("Chinese and English prompts ask for exactly the missing comparison inputs",async()=>{
  const uid="b90a008f-7eb0-4df5-9876-b11111111111";
  const cases=[
    [["--duration","5"],["references","resolution"]],
    [["--resolution","720p"],["references","duration"]],
    [["--duration","5","--resolution","720p"],["references"]],
    [["--no-reference"],["duration","resolution"]],
    [["--project-id",uid,"--asset-id",uid,"--duration","5"],["resolution"]],
    [["--resolution","720p","--no-reference"],["duration"]],
    [["--ratio","16:9"],["references","duration","resolution"]],
    [["--task","image","--count","2"],["references"]],
  ];
  for(const [args,expected] of cases){
    const api=fixture(args.includes("image")?"image":"video");
    const result=await canvasPrices(api,"prices",args);
    assert.equal(result.status,"needs_inputs");
    assert.deepEqual(result.missing,expected);
    for(const [key,zh,en] of [
      ["references",/参考/,/reference|upload|asset-id|project-id/i],
      ["duration",/秒|时长/,/duration|seconds|length/i],
      ["resolution",/分辨率/,/resolution/i],
    ]){
      assert.equal(zh.test(result.message),expected.includes(key));
      assert.equal(en.test(result.next),expected.includes(key));
    }
    assert.equal(api.calls.length,0);
  }
});

test("quote one clip with selected uploads and an explicit target, never upload or generate",async()=>{
  const api=fixture(), uid="b90a008f-7eb0-4df5-9876-b11111111111";
  const result=await canvasPrices(api,"estimate",["--model","mdl_first","--project-id",uid,"--asset-id",uid,"--ratio","16:9"]);
  assert.equal(result.kind,"precharge");
  assert.deepEqual(api.calls,[{task:"video",selection:"mdl_first",project_id:uid,assets:[uid],ratio:"16:9"}]);
  assert.ok(local(["canvas","estimate","--help"]));
  assert.ok(!local(["canvas","prices","--json"]));
});

test("fail closed for missing policy, invented amounts, duplicate or private inputs and limits",async()=>{
  const api=fixture();
  for(const args of [["--model","private"],["--model","mdl_missing"],["--duration","1.5"],["--asset-id","https://example.test"],
    ["--generate-audio","--no-audio"],["--prompt","private"],["--task","image","--duration","5"],["--task","other"],["--task","video","--quality","high"],["--yes"]])
    await assert.rejects(canvasPrices(api,"prices",args));
  await assert.rejects(canvasPrices(api,"estimate",[]));
  await assert.rejects(canvasPrices({...api,getJson:async()=>({read:[]})},"prices",[]),/not enabled/);
  assert.equal(api.calls.length,0);
  for(const bad of [{},{kind:"estimate",estimated_credits:null},{kind:"free",estimated_credits:2},
    {kind:"range",estimated_credits:5,low:6,high:1}])
    await assert.rejects(canvasPrices({...api,postJson:async()=>bad},"estimate",["--model","mdl_first"]),/Invalid website/);
  for (const status of [401,403,429]) {
    let count=0;
    await assert.rejects(canvasPrices({...api,postJson:async()=>{count++;throw new ApiHttpError(status)}},"estimate",["--model","mdl_first"]));
    assert.equal(count,1);
  }
});

test("image run prices and identical selected references for every model",async()=>{
  const api=fixture("image"), uid="b90a008f-7eb0-4df5-9876-b11111111111";
  const compare=["--task","image","--quality","high","--project-id",uid,"--asset-id",uid];
  const result=await canvasPrices(api,"prices",compare);
  assert.equal(api.calls.length,3);
  for (const call of api.calls) assert.deepEqual(call.assets,[uid]);
  assert.equal(result.models[2].status,"check_parameters_or_references");
  await assert.rejects(canvasPrices(api,"prices",[...compare,"--no-reference"]));
  const quote=await canvasPrices({...api,postJson:async()=>({kind:"price",estimated_credits:6})},
    "estimate",["--task","image","--model","mdl_first"]);
  assert.equal(quote.unit_price_credits,6);
  assert.equal(quote.unit,"run");
});
