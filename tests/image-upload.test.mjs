import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, realpath, rm, readdir, link, symlink, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { ApiHttpError } from "../dist/api/client.js";
import { prepareUpload } from "../dist/core/upload.js";
import { canvasUpload } from "../dist/commands/canvas.js";
import { library } from "../dist/commands/library.js";
import { drama } from "../dist/commands/drama.js";

const project=randomUUID(), target="1:SHOT", version="a".repeat(64);
const common=["--project-id",project], send=["--yes","--allow-upload"];
const caps={version:1,account_policy:1,read:["drama.v1"],write:["drama.review","drama.edit.v1"]};
const photo=(width=64,height=48)=>sharp({create:{width,height,channels:3,background:"#ce2e57"}});
const hash=b=>createHash("sha256").update(b).digest("hex");
const bytes=async blob=>Buffer.from(await blob.arrayBuffer());
const animated=Buffer.from("R0lGODlhAQABAIAAAExpcfoFASH/C05FVFNDQVBFMi4wAwEAAAAh+QQFCgAAACwAAAAAAQABAAACAkwBACH5BAUKAAAALAAAAAABAAEAgExpcQEF9QICTAEAOw==","base64");
// Synthetic, single-colour 48x32 HEVC still.
const heic=Buffer.from("AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAX1tZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABoQABAAAAAAAAAB4AAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAA5waXRtAAAAAAABAAAA/WlwcnAAAADdaXBjbwAAAHZodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQAqQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbq5Ka5uAhoMCAAAAMDIAAAAwAhYgABAAZEAcFzwIkAAAATY29scm5jbHgAAQANAAaAAAAAFGlzcGUAAAAAAAAAQAAAAEAAAAAoY2xhcAAAADAAAAABAAAAIAAAAAH////wAAAAAv///+AAAAACAAAAEHBpeGkAAAAAAwgICAAAABhpcG1hAAAAAAAAAAEAAQWBAgMFhAAAACZtZGF0AAAAGigBrwa4kYnSf7WSf//h1fof6J9oR6Qh8AD8","base64");

async function folder(t) {
  const root=await realpath(tmpdir());
  const dir=await mkdtemp(join(root,"mir-image-test-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}

test("preserves compatible bytes, fixes mislabeled stills without recompression and never edits the original",async t=>{
  const dir=await folder(t);
  for (const ext of ["png","jpeg","webp","gif","avif"]) {
    const original=await photo()[ext]().toBuffer();
    const path=join(dir,"original."+ext);
    await writeFile(path,original);
    const plan=await prepareUpload(path,"canvas");
    assert.equal(plan.image.converted,false);
    assert.deepEqual(await bytes(plan.file),original);
    assert.deepEqual(await readFile(path),original);
    assert.equal(plan.file.type,"image/"+ext);
  }
  const jpg=join(dir,"wrong.jpg"), original=await photo().png().toBuffer();
  await writeFile(jpg,original);
  const plan=await prepareUpload(jpg,"canvas");
  assert.deepEqual(plan.image.reasons,["extension"]);
  assert.equal(plan.name,"wrong.png");
  assert.deepEqual(await bytes(plan.file),original);
});

test("48 MP phone photo keeps orientation, framing, colour and close to the full accepted resolution",async t=>{
  const dir=await folder(t), path=join(dir,"phone.jpg");
  const original=await photo(8000,6000).withExif({IFD0:{Artist:"Test"}}).withMetadata({orientation:6}).jpeg({quality:98}).toBuffer();
  await writeFile(path,original);
  const before=await stat(path), args=[...common,"--file",path];
  const preview=await canvasUpload({},[...args,"--dry-run"]);
  assert.deepEqual(preview.image.reasons,["pixels"]);
  assert.equal(preview.image.converted,true);
  let calls=0;
  const result=await canvasUpload({postForm:async(url,form)=>{
    calls++;
    assert.equal(url,"/files/upload");
    assert.deepEqual([...form.keys()],["file","project_id"]);
    assert.equal(form.get("project_id"),project);
    const sent=form.get("file"), data=await bytes(sent);
    const info=await sharp(data).metadata();
    assert.equal(info.format,"jpeg");
    assert.equal(info.exif,undefined);
    assert.ok(info.width*info.height<=32e6 && info.width*info.height>31.9e6);
    assert.ok(Math.abs(info.width/info.height-.75)<.001);
    const rgb=await sharp(data).resize(1,1).raw().toBuffer();
    assert.ok([206,46,87].every((c,i)=>Math.abs(c-rgb[i])<5));
    assert.equal(preview.sha256,hash(data));
    return {asset_id:randomUUID(),filename:sent.name,size:sent.size,mime_type:sent.type};
  }},[...args,"--allow-upload"]);
  assert.equal(calls,1);
  assert.equal(result.sha256,preview.sha256);
  assert.equal((await stat(path)).mtimeMs,before.mtimeMs);
  assert.deepEqual(await readFile(path),original);
  assert.deepEqual(await readdir(dir),["phone.jpg"]);
});

test("HEIC, TIFF with transparency and uncompressed BMP become ordinary stills",async t=>{
  const dir=await folder(t);
  const phone=join(dir,"test.HEIC");
  await writeFile(phone,heic);
  const a=await prepareUpload(phone,"canvas");
  assert.equal(a.file.type,"image/jpeg");
  assert.equal(a.name,"test.jpg");
  assert.equal(a.image.output.width,48);
  assert.deepEqual(a.image.reasons,["format"]);
  assert.deepEqual(await readFile(phone),heic);
  const path=join(dir,"layer.tif");
  await sharp({create:{width:24,height:18,channels:4,background:"#23334480"}}).tiff({compression:"lzw"}).toFile(path);
  const b=await prepareUpload(path,"candidate");
  assert.equal(b.name,"candidate.png");
  const pixels=await sharp(await bytes(b.file)).raw().toBuffer();
  assert.equal(pixels[3],128);
  const bmp=Buffer.alloc(58);
  bmp.write("BM"); bmp.writeUInt32LE(58,2);bmp.writeUInt32LE(54,10);bmp.writeUInt32LE(40,14);
  bmp.writeUInt32LE(1,18);bmp.writeUInt32LE(1,22);bmp.writeUInt16LE(1,26);bmp.writeUInt16LE(24,28);
  bmp[56]=253;
  const bm=join(dir,"tiny.bmp");
  await writeFile(bm,bmp);
  const c=await prepareUpload(bm,"reference");
  assert.equal(c.file.type,"image/png");
  assert.deepEqual([...await sharp(await bytes(c.file)).raw().toBuffer()],[253,0,0]);
});

test("20 MiB applies to drama only and re-encoding first preserves full resolution",async t=>{
  const dir=await folder(t),path=join(dir,"large.png");
  await photo(3000,2500).png({compressionLevel:0}).toFile(path);
  const original=await stat(path);
  assert.ok(original.size>20*1024**2);
  const canvas=await prepareUpload(path,"canvas");
  assert.equal(canvas.image.converted,false);
  const result=await prepareUpload(path,"candidate");
  assert.deepEqual(result.image.reasons,["bytes"]);
  assert.ok(result.file.size<=20*1024**2);
  assert.equal(result.image.output.width,3000);
  assert.equal(result.image.output.height,2500);
  assert.equal((await stat(path)).size,original.size);
});

test("candidate and reference requests retain project, version, model limits and website review",async t=>{
  const dir=await folder(t), path=join(dir,"private.gif");
  await photo().gif().toFile(path);
  const args=[...common,"--version",version,"--file",path,"--target",target];
  for(const action of ["upload","reference"]) {
    const preview=await drama({},action,[...args,"--dry-run"]);
    assert.equal(preview.image.output.format,"png");
    assert.equal(preview.type,"image/png");
    await assert.rejects(drama({},action,[...args,"--yes"]),/allow-upload/);
  }
  const calls=[];
  let allowed=0;
  const api={getJson:async url=>url.endsWith("/capabilities")?caps:{
    project:{id:project},version,fragments:[{episode:1,code:"SHOT"}],references:[],
    video_options:[{channel:"default",field:"image_count",value:allowed}]},
    postForm:async(url,form)=>{
      const shot=url.endsWith("/references");
      calls.push(url);
      assert.equal(form.get("file").name,shot?"reference.png":"candidate.png");
      assert.equal(form.get("expected"),version);
      assert.equal(form.get("target"),target);
      assert.equal(form.get("file").type,"image/png");
      assert.equal((await sharp(await bytes(form.get("file"))).metadata()).format,"png");
      return shot ? {project_id:project,request_id:randomUUID(),step:"add-reference",targets:[target],channel:"default",status:"pending"}
        : {project_id:project,media_id:randomUUID()};
    }};
  await assert.rejects(drama(api,"reference",[...args,...send]),/limits/);
  assert.equal(calls.length,0);
  await drama(api,"upload",[...args,...send]);
  allowed=1;
  const review=await drama(api,"reference",[...args,...send]);
  assert.equal(review.status,"pending");
  assert.match(review.review_url,/cli-review/);
  assert.deepEqual(calls,["/cli/drama/"+project+"/image","/cli/drama/"+project+"/references"]);
});

test("no upload for unapproved, linked, hidden credentials, malformed, animated or multi-page input",async t=>{
  const dir=await folder(t), name=join(dir,"original.png");
  await writeFile(name,await photo().png().toBuffer());
  await assert.rejects(canvasUpload({},[...common,"--file",name]),/allow-upload/);
  await assert.rejects(canvasUpload({},[...common,"--file",name,...send,"--dry-run"]),/dry-run/);
  await assert.rejects(prepareUpload("https://example.invalid/p.png","canvas"),/local/);
  await assert.rejects(prepareUpload(join(dir,".ssh","p.png"),"canvas"),/local/);
  await assert.rejects(prepareUpload(dir,"canvas"));
  const linked=join(dir,"linked.png");
  await link(name,linked);
  await assert.rejects(prepareUpload(linked,"canvas"),/without links/);
  if(process.platform!=="win32"){
    const ln=join(dir,"symlink.png"); await symlink(name,ln);
    await assert.rejects(prepareUpload(ln,"canvas"));
  }
  const bad=join(dir,"broken.jpg");
  for(const data of ["<svg/>",Buffer.from([255,216,255]),Buffer.from("not an image")]){
    await writeFile(bad,data);
    await assert.rejects(prepareUpload(bad,"canvas"),err=>err.code==="image_invalid");
  }
  for(const [ext,b] of [["gif",animated],["tif",await sharp(Buffer.alloc(6),{raw:{width:1,height:2,channels:3,pageHeight:1}}).tiff().toBuffer()]]){
    const multi=join(dir,"animation."+ext);
    await writeFile(multi,b);
    await assert.rejects(prepareUpload(multi,"canvas"),err=>err.code==="image_multiple");
  }
});

test("batch validates every selection before upload and preserves partial progress on remote 415",async t=>{
  const dir=await folder(t),a=join(dir,"one.tif"),b=join(dir,"two.gif"),c=join(dir,"three.txt");
  await photo().tiff().toFile(a);await writeFile(b,animated);await writeFile(c,"hello");
  const args=[...common,"--file",a,"--file",b,"--file",c];
  let calls=0;
  const api={postForm:async(_,f)=>{
    calls++;
    if(calls>1)throw new ApiHttpError(415,"private error ignored");
    const file=f.get("file");
    assert.equal(file.name,"one.png");
    return {asset_id:randomUUID(),size:file.size};
  }};
  await assert.rejects(library(api,"upload-files",[...args,...send]),e=>e.code==="image_multiple" && e.advice().file_index===2);
  assert.equal(calls,0);
  await writeFile(b,await photo().gif().toBuffer());
  const preview=await library(api,"upload-files",[...args,"--dry-run"]);
  assert.equal(preview.files[0].image.converted,true);
  assert.equal(calls,0);
  const result=await library(api,"upload-files",[...args,...send]);
  assert.equal(result.status,"stopped");
  assert.equal(calls,2);assert.equal(result.completed.length,1);assert.equal(result.remaining,1);
  assert.equal(result.error.status,415);assert.equal(result.error.file_index,2);
  assert.ok(!JSON.stringify(result).includes("private error"));
});

test("CLI reports actionable safe JSON locally without disclosing the selected path",async t=>{
  const dir=await folder(t), path=join(dir,"original.gif");await writeFile(path,animated);
  const run=()=>spawnSync(process.execPath,["dist/cli.js","canvas","upload",...common,"--file",path,"--dry-run","--json"],{encoding:"utf8"});
  const failure=run();
  assert.equal(failure.status,1);
  const err=JSON.parse(failure.stderr);
  assert.equal(err.code,"image_multiple");
  assert.equal(err.limits.max_pixels,32_000_000);
  assert.equal(err.upload_started,false);
  assert.match(err.next_step,/original/);
  assert.equal(failure.stderr.includes(dir),false);
  await writeFile(path,await photo().gif().toBuffer());
  const valid=run();
  assert.equal(valid.status,0);
  assert.equal(JSON.parse(valid.stdout).image.converted,false);
});

test("exact pixel threshold is inclusive and site rejections never trigger a second request",async t=>{
  const dir=await folder(t),path=join(dir,"limit.jpg");
  await photo(8000,4000).jpeg().toFile(path);
  const check=await prepareUpload(path,"canvas");
  assert.equal(check.image.converted,false);
  assert.equal(check.image.output.width * check.image.output.height,32_000_000);
  let posts=0;
  const api={postForm:async()=>{posts++;throw new ApiHttpError(413,"hidden");}};
  await assert.rejects(canvasUpload(api,[...common,"--file",path,"--allow-upload"]),err=>{
    const info=err.advice();
    return info.status===413 && info.image.output.width===8000 && !err.describe().includes("hidden");
  });
  assert.equal(posts,1);
});

test("audio, video and user-selected text stay on the original non-image path",async t=>{
  const dir=await folder(t);
  for(const ext of ["mp3","mov","wav","webm","mp4","txt"]) {
    const path=join(dir,"sample."+ext);
    await writeFile(path,"sample data");
    const value=await prepareUpload(path,ext==="txt"?"canvas":"reference");
    assert.equal(value.image,undefined);
    assert.equal(await value.file.text(),"sample data");
    await assert.rejects(prepareUpload(path,"candidate"));
  }
});

test("oversized decoder inputs stop before reading the body",async()=>{
  const {prepareImage}=await import("../dist/core/image.js");
  const fake={size:513*1024**2,arrayBuffer:()=>assert.fail("Input body must stay unread")};
  await assert.rejects(prepareImage(fake,".png",true),e=>e.code==="image_too_large");
});
