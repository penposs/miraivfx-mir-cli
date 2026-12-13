import { createRequire } from "node:module";
import { parentPort, workerData } from "node:worker_threads";

// A fresh WASM instance per photo. No path or CLI credentials are passed to the codec.
async function decode() {
  const { HeifDecoder } = createRequire(import.meta.url)("libheif-js/wasm-bundle");
  const images = new HeifDecoder().decode(workerData);
  if (images.length !== 1) return parentPort!.postMessage(images.length > 1 ? "multiple" : "invalid");
  const frame = images[0];
  try {
    const width = frame.get_width(), height = frame.get_height();
    if (width < 1 || height < 1 || width * height > 64_000_000) return parentPort!.postMessage("size");
    const alpha = !!frame.has_alpha_channel();
    const data = new Uint8ClampedArray(width * height * 4);
    const decoded = await new Promise(resolve => frame.display({ data, width, height }, resolve));
    if (!decoded) return parentPort!.postMessage("invalid");
    parentPort!.postMessage({ data, width, height, alpha }, [data.buffer]);
  } finally { frame.free(); }
}

decode().catch(() => parentPort!.postMessage("invalid"));
