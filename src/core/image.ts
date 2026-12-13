import { Worker } from "node:worker_threads";
import sharp, { type Sharp } from "sharp";
import { ImageError, IMAGE_PIXELS as PIXELS, imageBytes } from "./image-advice.js";

const MiB = 1024 ** 2;
const LOCAL_PIXELS = 128_000_000;
const inputOptions = { limitInputPixels: LOCAL_PIXELS, failOn: "warning" as const };
const formats = { jpeg: ".jpg", png: ".png", webp: ".webp", gif: ".gif", avif: ".avif" };
type Output = keyof typeof formats;
type Format = Output | "heic" | "bmp" | "tiff";

export interface ImageInfo {
  source: { format: Format; width: number; height: number; bytes: number };
  output: { format: Output; width: number; height: number; bytes: number };
  converted: boolean;
  reasons: string[];
}

const invalid = () => new ImageError("image_invalid");
const multiple = () => new ImageError("image_multiple");
const tooLarge = () => new ImageError("image_too_large");

// The decoder only receives bytes from the selected file, never paths, URLs or vector documents.
function identify(data: Buffer): Format {
  const magic = data.toString("hex", 0, 8);
  if (magic.startsWith("ffd8ff")) return "jpeg";
  if (magic === "89504e470d0a1a0a") {
    // Some PNG decoders would silently take only the default frame of an APNG.
    for (let pos = 8; pos + 12 <= data.length;) {
      const size = data.readUInt32BE(pos), type = data.toString("latin1", pos + 4, pos + 8);
      if (type === "acTL") throw multiple();
      if (type === "IEND") return "png";
      pos += size + 12;
    }
    throw invalid();
  }
  if (/^47494638(37|39)61/.test(magic)) return "gif";
  if (magic.startsWith("52494646") && data.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (/^(49492a00|4d4d002a)/.test(magic)) return "tiff";
  if (magic.startsWith("424d")) return "bmp";
  if (data.toString("latin1", 4, 8) === "ftyp") {
    const end = data.readUInt32BE(0);
    if (end < 16 || end > Math.min(4096, data.length)) throw invalid();
    const brands = new Set([data.toString("latin1", 8, 12)]);
    for (let i=16; i+4<=end; i+=4) brands.add(data.toString("latin1", i, i+4));
    if (["avis","msf1","hevc","hevx"].some(tag => brands.has(tag))) throw multiple();
    if (brands.has("avif")) return "avif";
    if (["heic","heix","mif1"].some(tag => brands.has(tag))) return "heic";
  }
  throw invalid();
}

function bitmap(data: Buffer) {
  if (data.length < 54 || data.readUInt32LE(14) < 40 || data.readUInt16LE(26) !== 1 ||
      data.readUInt32LE(30) !== 0 || ![24,32].includes(data.readUInt16LE(28))) throw invalid();
  const width = data.readInt32LE(18), rows = data.readInt32LE(22), height = Math.abs(rows);
  const start = data.readUInt32LE(10), step = data.readUInt16LE(28) / 8;
  const stride = Math.ceil(width * step / 4) * 4;
  if (width <= 0 || !height || start < 14 + data.readUInt32LE(14) || start + stride * height > data.length) throw invalid();
  if (width * height > LOCAL_PIXELS) throw tooLarge();
  // Uncompressed BI_RGB uses BGR or BGRX, with 4-byte row alignment.
  const pixels = Buffer.alloc(width * height * 3);
  for (let y=0, i=0; y<height; y++) {
    let p = start + (rows > 0 ? height - 1 - y : y) * stride;
    for (let x=0; x<width; x++,p+=step) {
      pixels[i++] = data[p+2]; pixels[i++] = data[p+1]; pixels[i++] = data[p];
    }
  }
  return { width, height, alpha: false, input: sharp(pixels, {raw:{width,height,channels:3}}) };
}

async function heic(data: Buffer) {
  if (data.length > 64 * MiB) throw tooLarge();
  const worker = new Worker(new URL("./heic-worker.js", import.meta.url), {
    workerData: data, env: {}, execArgv: [], stdout:true, stderr:true,
  });
  worker.stdout.resume();
  worker.stderr.resume();
  type Frame = { data: Uint8ClampedArray; width: number; height: number; alpha: boolean };
  let timer: NodeJS.Timeout | undefined;
  try {
    const frame = await new Promise<Frame>((resolve,reject) => {
      timer = setTimeout(() => reject(invalid()), 45_000);
      worker.once("error", () => reject(invalid()));
      worker.once("exit", () => reject(invalid()));
      worker.once("message", result => {
        if (typeof result !== "string") resolve(result);
        else reject(result === "multiple" ? multiple() : result === "size" ? tooLarge() : invalid());
      });
    });
    const { width, height, alpha } = frame;
    const input = sharp(frame.data, {raw:{ width, height, channels:4 }});
    return {width, height, alpha, input: alpha ? input : input.removeAlpha()};
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

async function openImage(data: Buffer, format: Format) {
  if (format === "bmp") return bitmap(data);
  if (format === "heic") return heic(data);
  const input = sharp(data, inputOptions);
  const meta = await input.metadata();
  if ((meta.pages ?? 1) > 1) throw multiple();
  if (format === "avif" ? meta.format !== "heif" || meta.compression !== "av1" : meta.format !== format)
    throw invalid();
  const {width, height} = meta.autoOrient;
  return { input: input.autoOrient(), width, height, alpha: meta.hasAlpha };
}

function fit(width: number, height: number, scale: number) {
  return {width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale))};
}

async function encode(input: Sharp, source: ImageInfo["source"], alpha: boolean, limit: number) {
  const { width, height, format } = source;
  let scale = Math.min(1, Math.sqrt(PIXELS / (width * height)));
  // Render every attempt from the source, never from an already lossy intermediate.
  const render = () => input.clone().resize({...fit(width,height,scale), fit:"fill", kernel:"lanczos3",
    fastShrinkOnLoad:false}).timeout({seconds:60});
  if (alpha || ["png","tiff","gif","bmp"].includes(format)) {
    const data = await render().png({compressionLevel:7}).toBuffer();
    if (data.length <= limit) return {data, format:"png" as const};
  }
  if (alpha) scale = Math.min(scale, 16383 / Math.max(width,height));
  for (let pass=0; pass<4; pass++) {
    let bytes = 0;
    for (const quality of [96,93,90]) {
      const result = alpha
        ? await render().webp({quality, alphaQuality:100, smartSubsample:true}).toBuffer()
        : await render().jpeg({quality, chromaSubsampling:"4:4:4", optimiseCoding:true}).toBuffer();
      bytes = result.length;
      if (bytes <= limit) return {data:result, format:alpha ? "webp" as const : "jpeg" as const};
    }
    scale *= Math.min(0.95, Math.sqrt(limit/bytes) * 0.98);
  }
  throw new ImageError("image_conversion_failed");
}

export async function prepareImage(file: Blob, extension: string, canvas: boolean) {
  if (file.size > 512 * MiB) throw tooLarge();
  const limit = imageBytes(canvas);
  try {
    const data = Buffer.from(await file.arrayBuffer());
    const format = identify(data);
    const {input, width, height, alpha} = await openImage(data, format);
    const source = {format, width, height, bytes:file.size};
    const supported = format === "png" || format === "jpeg" || format === "webp" ||
      (canvas && (format === "gif" || format === "avif"));
    const reasons:string[] = [];
    if (!supported) reasons.push("format");
    if (width * height > PIXELS) reasons.push("pixels");
    if (file.size > limit) reasons.push("bytes");
    if (supported && !reasons.length) {
      // Decode to catch corrupt files even when the header looks valid.
      await input.resize(1,1,{fit:"fill",fastShrinkOnLoad:false}).timeout({seconds:60}).raw().toBuffer();
      const ext = format === "jpeg" && extension === ".jpeg" ? ".jpeg" : formats[format];
      if (extension !== ext) reasons.push("extension");
      const image:ImageInfo = {source, output:{format,width,height,bytes:file.size},converted:false,reasons};
      return {file:file.slice(0,file.size,"image/"+format),ext,image};
    }
    const encoded = await encode(input, source, alpha, limit);
    const meta = await sharp(encoded.data, inputOptions).metadata();
    if (meta.format !== encoded.format || meta.width * meta.height > PIXELS || encoded.data.length > limit ||
        !encoded.data.length || (alpha && !meta.hasAlpha)) throw invalid();
    const output = {format:encoded.format,width:meta.width,height:meta.height,bytes:encoded.data.length};
    const image:ImageInfo = {source,output,converted:true,reasons};
    return {file:new Blob([new Uint8Array(encoded.data)],{type:"image/"+encoded.format}),ext:formats[encoded.format],image};
  } catch (error) {
    if (error instanceof ImageError) throw error;
    if (error instanceof Error && /pixel limit/i.test(error.message)) throw tooLarge();
    throw invalid();
  }
}
