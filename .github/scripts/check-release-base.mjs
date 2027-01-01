import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const approvedBase = "f8476f0a0016d766c2ec5e1677ec9892d9e19b47";
const sha = /^[a-f0-9]{40}$/;

export function verifyReleaseBase(candidate, liveSource) {
  for (const [label, revision] of [["candidate", candidate], ["live source", liveSource]]) {
    if (!sha.test(revision || "")) throw new Error(`Invalid ${label} commit. Deployment blocked.`);
  }
  for (const [label, revision] of [["approved admin release", approvedBase], ["currently live release", liveSource]]) {
    try {
      execFileSync("git", ["merge-base", "--is-ancestor", revision, candidate], { stdio: "pipe" });
    } catch {
      throw new Error(`Candidate ${candidate} does not include the ${label} ${revision}. Deployment blocked: preserve the latest application source. An explicit rollback approval is required to change the release policy.`);
    }
  }
}

async function main() {
  const response = await fetch(`https://fanzzy.in/_release.json?release_check=${Date.now()}`, {
    cache: "no-store", signal: AbortSignal.timeout(20000),
    headers: { "Cache-Control": "no-cache" },
  });
  if (!response.ok) throw new Error(`Cannot verify live release (${response.status}). Deployment blocked.`);
  const live = await response.json();
  verifyReleaseBase(process.env.RELEASE_SHA, live.source_commit);
  console.log(`Release base verified: ${process.env.RELEASE_SHA} includes live ${live.source_commit} and approved ${approvedBase}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
