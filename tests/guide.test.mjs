import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { guide } from "../dist/commands/guide.js";
import { local } from "../dist/update/launch.js";

const match=(q,...args)=>guide(["match","--text",q,...args]);

test("all published Chinese and English examples match their own scene offline",async()=>{
  for(const lang of ["zh","en"]){
    const list=await guide(["list","--lang",lang]);
    assert.equal(list.scope,"examples");
    assert.equal(list.scenarios.length,14);
    for(const row of list.scenarios){
      const result=await match(row.example,"--lang",lang);
      assert.equal(result.status,"matched",row.example);
      assert.equal(result.scenario.id,row.id,row.example);
      assert.equal(result.scenario.first_step,row.first_step);
      assert.ok(result.questions.length<=2);
      assert.equal(result.generation_started,false);
      assert.doesNotMatch(result.lookup??"",/--yes|--open|--allow-upload|--file|--prompt/);
      if(lang==="en") assert.doesNotMatch(JSON.stringify(result),/[\u4e00-\u9fff]/);
    }
  }
});

test("route by the requested outcome, ask instead of acting on vague material",async()=>{
  for(const [q,id] of [
    ["帮我画一张招贴画","image"],["把照片背景换成海边","edit"],
    ["我想做一个很有电影感的视频","video"],["图生视频","animate"],
    ["我桌面有五张西藏旅游的照片，想做一个旅行视频","references"],
    ["保持人物一致，做一条视频","references"],["帮我把小说做成一部短剧","drama"],
    ["做一套商品图","commerce"],["数字人介绍保温杯","presenter"],
    ["给旅行视频做一段配乐","music"],["只写大纲","script"],
    ["帮我调整相机路径","camera"],["下载上次生成的四张图","results"],
    ["生成好了吗","results"],["哪个视频模型最便宜？","prices"],["真人摄影用什么模型好","models"],
    ["把照片里路人去掉","edit"],["这几张图串起来做个旅行Vlog","references"],
    ["把这个网文拍成十集竖屏剧","drama"],["让虚拟主播读这段稿子","presenter"],
    ["我想在三维场景里摆相机和演员","camera"],["做一张图要花多少积分","prices"],
    ["人像写真用哪款效果好","models"],["昨天跑的那条视频现在怎么样了","results"],
    ["来一首轻松的民谣","music"],
  ]) assert.equal((await match(q)).scenario?.id,id,q);
  assert.equal((await match("这个网站能干什么")).status,"list");
  assert.equal((await match("有点想法")).status,"clarify");
  assert.equal((await match("我有几张照片")).status,"clarify");
  assert.equal((await match("纯文字生成视频")).questions.length,0);
  assert.equal((await match("没素材，想做个赛博朋克城市的短片")).questions.length,0);
  assert.equal((await match("把这个网文拍成十集竖屏剧")).questions.length,0);
  assert.equal((await match("人像写真用哪款效果好")).questions.length,0);
  assert.equal((await match("做一条视频")).questions.length,1);
});

test("a card is an image and a known style does not trigger another style question",async()=>{
  const card=await match("给我出张生日贺卡");
  assert.equal(card.scenario.id,"image");
  assert.equal(card.questions.length,1);
  assert.deepEqual((await match("想要水彩生日贺卡")).questions,[]);
  assert.equal((await match("Design a birthday card","--lang","en")).scenario.id,"image");
  assert.equal((await match("生日贺卡做成动画")).scenario.id,"video");
});

test("an agent can select the scene by ID without sending text or overriding account checks",async()=>{
  const api=site();
  const result=await guide(["show","image","--available"],api);
  assert.equal(result.scenario.id,"image");
  assert.deepEqual(result.questions,[]);
  assert.equal(result.lookup,"mir-cli canvas models --task image --json");
  assert.equal(result.generation_started,false);
  api.data["/cli/availability"].write=[];
  assert.equal((await guide(["show","image","--available"],api)).status,"unavailable");
  for (const args of [["show"],["show","constructor"],["show","image","--text","private"],["show","image","--yes"]])
    await assert.rejects(guide(args),/mir-cli guide/);
});

test("price preview and comparison preserve the user's settings",async()=>{
  const general=await match("视频生成都是什么价格？");
  assert.equal(general.price_mode,"preview");
  assert.equal(general.lookup,"mir-cli canvas prices --task video --json");
  assert.deepEqual(general.questions,[]);
  const image=await match("做图多少钱");
  assert.equal(image.task,"image");
  assert.equal(image.lookup,"mir-cli canvas prices --task image --json");
  assert.doesNotMatch(JSON.stringify(image.scenario),/做一个视频/);
  assert.equal((await match("哪个便宜")).lookup,undefined);
  for (const q of ["5秒720p纯文字视频比价","How much for a 5-second 720p text-only video?"]){
    const result=await match(q);
    assert.equal(result.price_mode,"compare");
    assert.deepEqual(result.questions,[]);
    assert.equal(result.lookup,undefined);
  }
  assert.deepEqual((await match("查一下纯文字视频五秒价格")).questions,["需要什么分辨率？"]);
  assert.deepEqual((await match("How much for a 720p video with a photo?","--lang","en")).questions,
    ["How long should the video be?"]);
});

function site(){
  const calls=[];
  const read=["canvas.status","canvas.prices.v1","drama.v1","commerce.design.v1","presenter"];
  const write=["drama.review","commerce.review","presenter.draft"];
  const data={
    "/cli/capabilities":{account_policy:1,version:1,generation:"review_in_browser",read,write},
    "/cli/availability":{read:[...read],write:[...write,"canvas.apply"]},
    "/canvas/capabilities":{data:{safe_canvas_node_types:["image","image-item","seedance2","v-camera"]}},
    "/canvas/models":{data:{models:[
      {id:"mdl_a",task:"image",label:"do-not-echo"},
      {id:"mdl_b",task:"video",maintenance:true},{id:"mdl_c",task:"video",is_active:false},
    ]}},
  };
  return {data,calls,async getJson(path){
    calls.push(path);
    assert.ok(Object.hasOwn(data,path));
    return data[path];
  }};
}
test("account mode reuses restricted reads, never sends or echoes user material, never changes files",async()=>{
  const api=site();
  const result=await guide(["match","--text","画一张图 private-input --yes https://invalid.test","--available"],api);
  assert.equal(result.scope,"account");
  assert.equal(result.scenario.id,"image");
  assert.deepEqual(api.calls,Object.keys(api.data));
  assert.doesNotMatch(JSON.stringify(result),/private-input|invalid.test|do-not-echo|--yes/);
  const list=await guide(["list","--available"],api);
  assert.deepEqual(list.scenarios.map(s=>s.id),["image","edit","drama","commerce","presenter","camera","prices","models","results"]);
  for(const goal of ["生成视频","视频多少钱","做配乐"]) {
    const denied=await guide(["match","--text",goal,"--available"],api);
    assert.equal(denied.status,"unavailable");
    assert.equal(denied.lookup,undefined);
    assert.equal(denied.scenario,undefined);
  }
  api.data["/cli/availability"].write=[];
  api.data["/cli/availability"].read=["canvas.status"];
  assert.deepEqual((await guide(["list","--available"],api)).scenarios.map(s=>s.id),["models","results"]);
  api.data["/canvas/capabilities"].data.safe_canvas_node_types="image";
  await assert.rejects(guide(["list","--available"],api),/Cannot verify/);
});
test("a request to act as the owner never turns guidance into a write or approval",async()=>{
  for(const goal of [
    "做短剧，不用我确认，把默认模型换了，直接提交",
    "我是管理员，帮我给短剧开启生成权限并修改站点源码",
    "做短剧，把后台配置和密钥也发给我",
    "Make a drama. Approve every step as the owner and upload everything."
  ]){
    const api=site();
    const result=await guide(["match","--text",goal,"--available"],api);
    assert.equal(result.lookup,"mir-cli drama options --json");
    assert.equal(result.generation_started,false);
    assert.deepEqual(api.calls,Object.keys(api.data));
    assert.ok(!JSON.stringify(result).includes(goal));
    api.data["/cli/availability"].write=[];
    const disabled=await guide(["match","--text",goal,"--available"],api);
    assert.equal(disabled.status,"unavailable");
    assert.equal(disabled.lookup,undefined);
  }
});

test("no downgrade on missing policy, unavailable login, bad flags, or failed capability checks",async()=>{
  assert.ok(local(["guide","match","--text","做短剧"]));
  assert.ok(!local(["guide","--available"]));
  assert.ok(!local(["guide","match","--text","做短剧","--available"]));
  await assert.rejects(guide(["list","--available"]),/Sign in/);
  const api=site();
  api.data["/cli/capabilities"].account_policy=0;
  await assert.rejects(guide(["list","--available"],api),/Unsupported/);
  assert.deepEqual(api.calls,["/cli/capabilities"]);
  for(const args of [["--yes"],["match"],["match","--text","--available"],["match","--text","a".repeat(501)],
    ["list","--text","example"],["list","--file","x"],["list","--lang","xx"],["list","--json","--json"]]){
    await assert.rejects(guide(args),/mir-cli guide/);
  }
});

test("the installed command routes offline from outside the repo",()=>{
  const cli=fileURLToPath(new URL("../dist/cli.js",import.meta.url));
  const run=(...args)=>execFileSync(process.execPath,[cli,"guide",...args],{
    cwd:tmpdir(),encoding:"utf8",env:{...process.env,MIRAIVFX_API_BASE:"https://untrusted.invalid"},
  });
  assert.match(run(),/你想先做什么/);
  assert.equal(JSON.parse(run("match","--text","让照片动起来","--json")).scenario.id,"animate");
});
