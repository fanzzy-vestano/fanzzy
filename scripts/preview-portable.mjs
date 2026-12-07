import { spawn } from "node:child_process";
import { resolve } from "node:path";
const root = resolve(import.meta.dirname, "..");
for (const [file, args] of [["build-portable.mjs", ["--local"]], ["serve-portable.mjs", []]]) {
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [resolve(root, "scripts", file), ...args], { cwd: root, stdio: "inherit", windowsHide: true });
    child.on("error", reject);
    child.on("exit", resolve);
  });
  if (code !== 0) { process.exitCode = code ?? 1; break; }
}
