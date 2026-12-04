// Tells whether Node started a module itself (`node file.mjs`, a shebang or an npm bin link) rather
// than importing it. Zero project paths or secrets.
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * True when `argvPath` (by default `process.argv[1]`) started the module at `moduleUrl`.
 *
 * Node gives `import.meta.url` the file's real path but keeps links in `process.argv[1]`, so both
 * are resolved before comparing. Without that, `avw` does nothing at all when started through the
 * link npm makes for a global install on macOS and Linux, or through a linked package folder
 * (`npm install -g .`, a junction on Windows).
 */
export function isEntryPoint(moduleUrl, argvPath = process.argv[1]) {
  if (!argvPath) return false;
  const self = fileURLToPath(moduleUrl);
  const started = path.resolve(argvPath);
  if (started === self) return true;
  try {
    return realpathSync(started) === realpathSync(self);
  } catch {
    return false;
  }
}
