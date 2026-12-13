import { openAsBlob } from "node:fs";
import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { basename, extname, resolve } from "node:path";
import type { ImageInfo } from "./image.js";
import { ImageError } from "./image-advice.js";
import { ApiHttpError, type ApiClient } from "../api/client.js";

/** Stream a user-selected ordinary local file without buffering the entire video. */
export async function selectedMedia(path: string, type = "application/octet-stream") {
  const requested = resolve(path);
  if (/^[\\/]{2}/.test(path) || /^[\\/]{2}/.test(requested) ||
      /:/.test(path.replace(/^[A-Za-z]:[\\/]/,"")) ||
      /(?:^|[\\/])(?:\.miraivfx|\.ssh|\.aws|\.gnupg)(?:[\\/]|$)/i.test(requested)) {
    throw new Error("Select a local media file");
  }
  const before = await lstat(requested);
  const actual = await realpath(requested);
  const direct = process.platform === "win32" ? actual.toLowerCase() === requested.toLowerCase() : actual === requested;
  if (!direct || !before.isFile() || before.nlink !== 1 || !before.size)
    throw new Error("Choose one regular, nonempty local file without links");
  const blob = await openAsBlob(requested, {type});
  const after = await lstat(requested);
  if (!after.isFile() || after.nlink !== 1 || before.ino !== after.ino || before.dev !== after.dev ||
      before.ctimeMs !== after.ctimeMs ||
      before.size !== blob.size || after.size !== blob.size || after.mtimeMs !== before.mtimeMs)
    throw new Error("File changed. Select the file again.");
  return blob;
}

const references: Record<string,string> = {
  ".wav":"audio/wav", ".mp3":"audio/mpeg", ".mp4":"video/mp4", ".mov":"video/quicktime", ".webm":"video/webm",
};
export type UploadTarget = "canvas" | "candidate" | "reference";
export interface PreparedUpload {
  file: Blob;
  name: string;
  image?: ImageInfo;
}

export async function uploadDigest(file: Blob) {
  const hash = createHash("sha256");
  const reader = file.stream().getReader();
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) return hash.digest("hex");
      hash.update(value);
    }
  } finally { reader.releaseLock(); }
}

/** No directory discovery, user-provided URLs or persistent converted copies. */
export async function prepareUpload(path: string, target: UploadTarget): Promise<PreparedUpload> {
  const ext = extname(path).toLowerCase();
  const image = /^\.(?:jpe?g|jpe|jfif|png|webp|gif|avif|heic|heif|hif|tiff?|bmp)$/.test(ext);
  const canvas = target === "canvas";
  if (!image && !(target !== "candidate" && Object.hasOwn(references, ext)) &&
      !(canvas && /^\.(?:ogg|m4a|flac|srt|vtt|txt)$/.test(ext))) {
    const sequence = [".apng",".heics",".heifs",".avifs"].includes(ext);
    if (sequence || /^\.(?:raw|cr[23]|dng|nef|arw|psd|jp2|jxl|ico|svgz?|tga)$/i.test(ext)) {
      const error = new ImageError(sequence ? "image_multiple" : "image_unsupported");
      error.canvas = canvas;
      throw error;
    }
    throw new Error("Choose a supported local file. For an unsupported image, export a single PNG or JPEG.");
  }
  const original = await selectedMedia(path, references[ext]);
  const name = canvas ? basename(path) : target + ext;
  if (!image) return { file: original, name };
  const result = await import("./image.js").then(mod => mod.prepareImage(original, ext, canvas)).catch(error => {
    const failure = error instanceof ImageError ? error : new ImageError("image_decoder_unavailable");
    failure.canvas = canvas;
    failure.bytes = original.size;
    throw failure;
  });
  const stem = name.slice(0, -ext.length);
  const outputName = stem + result.ext;
  return {
    file: result.file, image: result.image,
    name: outputName.length > 200 || /[\\/:;\x00-\x1f]/.test(outputName) ? "image" + result.ext : outputName,
  };
}

export async function postUpload<T>(api: ApiClient, path: string, form: FormData, image?: ImageInfo) {
  try {
    return await api.postForm<T>(path, form);
  } catch (error) {
    if (image && error instanceof ApiHttpError && [413,415].includes(error.status)) {
      const failure = new ImageError(error.status === 413 ? "image_size_rejected" : "image_format_rejected", error.status);
      failure.canvas = path === "/files/upload";
      failure.bytes = image.source.bytes;
      failure.image = image;
      throw failure;
    }
    throw error;
  }
}
