import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const script = path.resolve(import.meta.dirname, "../worktree-audit.sh");
// What the audit runs, minus rg. gh is left out too, so no test reaches GitHub.
const tools = ["awk", "bash", "date", "du", "git", "grep", "head", "mktemp", "rm", "sed", "sort", "stat", "xargs"];

/** The audit's BUCKET for a merged worktree when one fresh chat mentions `chatPath(worktree)`. */
function bucketWithoutRg(chatPath: (worktree: string) => string, { symlinked = false } = {}): string {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "audit-")));
  try {
    const bin = path.join(tmp, "bin");
    fs.mkdirSync(bin);
    for (const tool of tools) {
      const found = execFileSync("bash", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim();
      fs.symlinkSync(found, path.join(bin, tool));
    }
    const env = { PATH: bin, HOME: path.join(tmp, "home"), GIT_CONFIG_NOSYSTEM: "1" };
    const repo = path.join(tmp, "repo");
    const worktree = path.join(tmp, "feature");
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { env, stdio: "pipe" });
    fs.mkdirSync(repo);
    git("init", "-q", "-b", "main");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "init");
    git("worktree", "add", "-q", "-b", "feature", worktree);

    const slug = repo.replace(/^\//, "").replaceAll("/", "-");
    const transcripts = path.join(env.HOME, ".cursor/projects", slug, "agent-transcripts");
    const chats = symlinked ? path.join(tmp, "chats") : transcripts;
    fs.mkdirSync(chats, { recursive: true });
    if (symlinked) {
      fs.mkdirSync(path.dirname(transcripts), { recursive: true });
      fs.symlinkSync(chats, transcripts);
    }
    fs.writeFileSync(path.join(transcripts, "chat.jsonl"), `${JSON.stringify({ cwd: chatPath(worktree) })}\n`);

    const table = execFileSync("bash", [script, "-b", "main", repo], { env, encoding: "utf8", stdio: "pipe" });
    const row = table.split("\n").find((line) => line.endsWith(`\t${worktree}`));
    assert.ok(row, table);
    return row.split("\t")[7]!;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test("without rg, a recent chat still holds its worktree for verification", () => {
  assert.equal(bucketWithoutRg((worktree) => worktree), "verify-recent-chat");
});

test("without rg, a chat in a worktree with a longer name does not hold this one", () => {
  assert.equal(bucketWithoutRg((worktree) => `${worktree}-r2`), "safe");
});

test("without rg, a symlinked transcripts folder is still searched", () => {
  assert.equal(bucketWithoutRg((worktree) => worktree, { symlinked: true }), "verify-recent-chat");
});
