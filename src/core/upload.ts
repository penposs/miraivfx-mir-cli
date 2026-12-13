import { openAsBlob } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { resolve } from "node:path";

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
      before.size !== blob.size || after.size !== blob.size || after.mtimeMs !== before.mtimeMs)
    throw new Error("File changed. Select the file again.");
  return blob;
}
