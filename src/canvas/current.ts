import { getFlagValue } from "../core/args.js";
import type { ReferenceInput } from "./reference-inputs.js";

type Data = Record<string, any>;

export function cleanClone(source: unknown): Data {
  const keep = new Set((
    "model prompt negative_prompt mode llmModel sunoTitle sunoMode sunoLyrics sunoStyle sunoDescription " +
    "sunoInstrumental sunoVersion sunoNegativeTags panoramaQuality panoramaSupplementPrompt resizeMode " +
    "resizeWidth resizeHeight splitRows splitCols upscaleResolution upscale2k preLlmEnabled hideOutput " +
    "size ratio aspectRatio aspect_ratio resolution duration seed generate_audio use_first_last_frames " +
    "return_last_frame video_purpose video_editing omniReferenceTaskType num_layers layers gif_size " +
    "quality n count style output_format temperature top_p max_tokens videoUpscale voiceName"
  ).split(" "));
  const data = (source && typeof source === "object" ? source : {}) as Data;
  const result: Data = Object.fromEntries(Object.entries(data).filter(([k,v]) =>
    keep.has(k) && (["string","number","boolean"].includes(typeof v) ||
      (k === "layers" && Array.isArray(v) && v.every(x => typeof x === "string")))));
  for (const [key, fields] of Object.entries({
    seedDraft: "mode prompt script direction separation language enhancement format sample_rate speech_rate loudness_rate pitch_rate",
    upscaleParams: "upscaling_mode detail hdr motion",
    depthSettings: "model fps maxSide startSeconds durationSeconds style invert temporal",
  })) {
    if (data[key]) result[key] = Object.fromEntries(fields.split(" ").filter(k =>
      ["string","number","boolean"].includes(typeof data[key][k])).map(k => [k, data[key][k]]));
  }
  return result;
}

export function downloadName(id: string, mime?: string | null): string {
  if (!/^[a-f\d-]{36}$/i.test(id)) throw new Error("Invalid result ID");
  const formats: Record<string,string> = { "image/png":"png", "image/jpeg":"jpg", "image/webp":"webp",
    "image/avif":"avif", "image/gif":"gif", "video/mp4":"mp4", "video/webm":"webm", "video/quicktime":"mov",
    "audio/mpeg":"mp3", "audio/mp4":"m4a", "audio/wav":"wav", "audio/x-wav":"wav", "audio/ogg":"ogg", "audio/flac":"flac" };
  return id + "." + (formats[mime?.split(";")[0] || ""] || "bin");
}

export function configureExtraNode(type: string, args: string[], data: Data, content: string | undefined,
  refs: ReferenceInput[], existing: Data = {}): void {
  function flag(name: string) {
    const value = getFlagValue(args, "--" + name);
    if (args.includes("--" + name) && !value) throw new Error("Missing --" + name + " value");
    return value;
  }
  function option(out: Data, name: string, choices?: string[]) {
    const value = flag(name);
    if (!value) return;
    if (choices && !choices.includes(value)) throw new Error("Invalid --" + name + ". Choose " + choices.join(", "));
    out[name.replaceAll("-", "_")] = value;
  }
  function number(out: Data, name: string, min: number, max: number, choices?: number[]) {
    const value = flag(name);
    if (!value) return;
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max || (choices && !choices.includes(n))) throw new Error("Invalid --" + name);
    out[name.replaceAll("-", "_")] = n;
  }
  const asset = flag("asset-id");
  if (asset) {
    if (!["image-item","video-item","audio","file"].includes(type) || content || !/^[a-f\d-]{36}$/i.test(asset))
      throw new Error("Use --asset-id on a material node without content");
    data.assetId = asset;
  }
  if (type === "seed-audio") {
    const draft = {mode: "general", ...existing.seedDraft, ...data.seedDraft};
    option(draft, "mode", ["general", "read", "translate", "separate"]);
    if (flag("voice")) data.voiceName = flag("voice");
    option(draft, "format", ["wav","mp3","ogg_opus","pcm"]);
    option(draft, "enhancement", ["off","low","medium","high"]);
    option(draft, "language", "zh en ja ko de fr pt-BR th id vi ms fil it ru nl pl tr sv es-ES es-MX ar pt-PT fi da no cs hu el ro hi".split(" "));
    number(draft, "sample-rate", 8000, 48000, [8000,16000,24000,32000,44100,48000]);
    number(draft, "speech-rate", -50, 100);
    number(draft, "loudness-rate", -50, 100);
    number(draft, "pitch-rate", -12, 12);
    if (content !== undefined) draft[draft.mode === "separate" ? "separation" : "prompt"] = content;
    const count = (kind: string) => refs.filter(r => r.kind === kind).length;
    if (count("image") > 1 || count("video") > 1 || count("audio") > 6 ||
        (count("image") && refs.length > 1) ||
        (draft.mode === "read" && count("audio") !== refs.length) ||
        (draft.mode === "translate" && count("video") !== refs.length) ||
        (draft.mode === "separate" && (count("audio") !== refs.length || refs.length > 1)))
      throw new Error("The selected audio mode does not accept these references");
    data.seedDraft = draft;
  }
  if (type === "video-upscale") {
    if (refs.length > 1 || refs.some(r => r.kind !== "video")) throw new Error("Choose one video material");
    data.videoUpscale = true;
    const params = {...existing.upscaleParams, ...data.upscaleParams};
    option(params, "upscaling-mode", ["1K","2K","4K","8K","1x (DLAA / native)","1.5x (Quality)",
      "1.724x (Balanced)","2x (Performance)","3x (Ultra Performance)"]);
    if (flag("detail")) {
      const detail = Number(flag("detail"));
      if (!(detail >= 0 && detail <= 2) || !Number.isInteger(detail * 20)) throw new Error("Use --detail 0–2 in steps of 0.05");
      params.detail = detail;
    }
    option(params, "hdr", ["on","off"]);
    option(params, "motion", ["auto","nvof","optical_flow","none"]);
    if (Object.keys(params).length) data.upscaleParams = params;
  }
  if (type === "image") {
    number(data, "num-layers", 1, 100);
    option(data, "quality");
    number(data, "frame-count", 1, 1000);
    number(data, "frame-duration-ms", 1, 60000);
    option(data, "gif-size");
    const layers = flag("layers-json");
    if (layers) {
      const values = JSON.parse(layers);
      if (!Array.isArray(values) || !values.every(v => typeof v === "string")) throw new Error("Expected layer descriptions");
      data.layers = values;
    }
  }
  if (type === "seedance2" && flag("video-purpose")) {
    option(data, "video-purpose", ["reference","edit","extend","auto"]);
    data.video_editing = data.video_purpose === "edit";
    data.omniReferenceTaskType = data.video_purpose;
  }
}
