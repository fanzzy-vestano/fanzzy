import { readdirSync } from "node:fs";
import { spawn } from "node:child_process";

// Discover all non-browser suites so new regression files cannot silently
// disappear from the regular test command. Rendered exports run after build.
const files = readdirSync(new URL("../tests/", import.meta.url))
  .filter(name => name.endsWith(".test.mjs") && !name.endsWith(".browser.test.mjs") && name !== "rendered-html.test.mjs")
  .sort().map(name => `tests/${name}`);
// Bound Windows process pressure and fail a stuck test instead of hanging CI.
const child = spawn(process.execPath, ["--require", "./tests/no-network.cjs", "--test", "--test-concurrency=4", "--test-timeout=120000", ...files], { stdio: "inherit", windowsHide: true });
child.once("error", error => { console.error(error); process.exitCode = 1; });
child.once("exit", code => { process.exitCode = code ?? 1; });
