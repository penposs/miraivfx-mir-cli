import type { ImageInfo } from "./image.js";

export const IMAGE_PIXELS = 32_000_000;
export const imageBytes = (canvas: boolean) => (canvas ? 500 : 20) * 1024 ** 2;

const problems = {
  image_invalid: "Cannot decode the file as a still image. Check the real format and source integrity.",
  image_multiple: "Animated or multi-page image. Ask the user to select a single frame or page before exporting.",
  image_too_large: "The original exceeds safe local decoding limits. Resize a copy locally.",
  image_conversion_failed: "Cannot fit the image within the upload limit at high quality.",
  image_unsupported: "This format is not supported. Use a trusted local image editor to export a copy.",
  image_decoder_unavailable: "The local image decoder is unavailable. Check the Node version and reinstall the official CLI with optional dependencies.",
  image_size_rejected: "The site rejected this image's size. Check the current limit for this operation.",
  image_format_rejected: "The site rejected this image. Check its actual format and the selected model's requirements.",
};

export class ImageError extends Error {
  index?: number;
  bytes?: number;
  image?: ImageInfo;
  canvas = false;
  constructor(readonly code: keyof typeof problems, readonly status?: number) {
    super(problems[code]);
  }

  advice() {
    const max_bytes = imageBytes(this.canvas);
    const next = "Keep the original and use only the selected photo. " +
      "Export a separate high-quality JPEG or transparent PNG/WebP locally if needed. " +
      "Preserve framing, orientation and aspect ratio. " +
      "Preview the copy with --dry-run before requesting upload. Never skip, replace or retry automatically.";
    return {
      code:this.code, file_index:this.index, source_bytes:this.bytes, image:this.image,
      limits:{max_pixels:IMAGE_PIXELS, max_bytes, still_only:true},
      next_step:next, ...(this.status ? {status:this.status} : {upload_started:false}),
    };
  }

  describe() {
    const {limits, next_step} = this.advice();
    return (this.index ? "File " + this.index + ": " : "") + this.message +
      " Up to 32 MP and " + limits.max_bytes / (1024 ** 2) + " MiB. " + next_step;
  }
}
