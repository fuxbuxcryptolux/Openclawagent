/**
 * claude-code-runner.js
 *
 * Wraps a headless Claude Code invocation for a single task. Runs in
 * REPO_PATH (already checked out on the task's branch by github-agent.js
 * before this is called — see run-task.js for ordering).
 *
 * IMPORTANT — Termux/Ubuntu split:
 * The `claude` CLI's native binary isn't available for Android's Bionic
 * libc, only real Linux glibc/musl. So it's installed inside a
 * proot-distro Ubuntu container (`proot-distro install ubuntu`), not on
 * stock Termux where this script (and the rest of run-task.js) runs.
 * That means we can't just execFileSync("claude", ...) directly — we
 * have to shell out through `proot-distro login ubuntu` to reach it.
 * proot-distro shares Termux's $HOME into the guest by default, so
 * REPO_PATH (assumed to live under Termux's home, e.g.
 * ~/openclaw-agent/repo) is visible at the same path inside Ubuntu too.
 *
 * Uses `claude -p` (print/headless mode) with:
 *   --output-format json   - structured result incl. session_id, cost, is_error
 *   --allowedTools         - scoped to file edits + read-only shell, no
 *                             arbitrary Bash — tighten/loosen per your risk
 *                             tolerance
 *   --permission-mode acceptEdits - auto-accept file edits so the run
 *                             doesn't block waiting for a human; still
 *                             short of --dangerously-skip-permissions
 *   --max-turns             - hard ceiling so a confused run can't loop
 *                             forever and burn budget
 *
 * Deliberately NOT using --dangerously-skip-permissions. That flag is
 * only reasonable inside a disposable container; on a phone-hosted
 * Termux run against a real repo clone it's more risk than the
 * convenience is worth. --allowedTools + acceptEdits is closer to the
 * right shape for this setup.
 */

const { spawnSync } = require("child_process");

const DEFAULT_ALLOWED_TOOLS = "Edit,Read,Write,Bash(npm test),Bash(npx tsc --noEmit)";
const DEFAULT_MAX_TURNS = 40;

/**
 * @param {object} task - the Supabase task row (title, description)
 * @param {object} [opts]
 * @param {string} [opts.repoPath] - defaults to process.env.REPO_PATH
 * @param {string} [opts.allowedTools]
 * @param {number} [opts.maxTurns]
 * @returns {{ resultText: string, sessionId: string, costUsd: number }}
 */
function runClaudeCodeTask(task, opts = {}) {
  const repoPath = opts.repoPath || process.env.REPO_PATH;
  if (!repoPath) throw new Error("REPO_PATH is not set.");

  const allowedTools = opts.allowedTools || DEFAULT_ALLOWED_TOOLS;
  const maxTurns = opts.maxTurns || DEFAULT_MAX_TURNS;

  const prompt = [
    `Task: ${task.title}`,
    "",
    task.description || "",
    "",
    "Make the necessary code changes in this repository to complete the",
    "task above. Follow the project's existing conventions (small,",
    "modular files with clear exports). Do not commit or push — leave",
    "changes staged in the working tree; the calling script handles",
    "branch/commit/push/PR.",
  ].join("\n");

  // Shell out through the Ubuntu container. proot-distro shares
  // Termux's $HOME into the guest by default, so REPO_PATH is visible
  // at the same path inside Ubuntu. Auth is handled by stored
  // credentials in /root/.claude/ (set up via interactive `claude /login`).
  const args = [
    "login",
    "ubuntu",
    "--work-dir",
    repoPath,
    "--",
    "claude",
    "-p",
    prompt,
    "--output-format",
    "json",
    "--allowedTools",
    allowedTools,
    "--permission-mode",
    "acceptEdits",
    "--max-turns",
    String(maxTurns),
  ];

  const result = spawnSync("proot-distro", args, {
    encoding: "utf-8",
    maxBuffer: 1024 * 1024 * 20,
    stdio: ["pipe", "pipe", "inherit"], // stderr visible in terminal, stdout captured
  });

  if (result.error) {
    throw new Error(`Failed to spawn proot-distro: ${result.error.message}`);
  }

  const raw = result.stdout || "";

  // Find the JSON object in stdout — proot-distro may emit
  // its own output before/after claude's JSON block
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error(
      `No JSON found in Claude Code output.\nExit code: ${result.status}\nStdout: ${raw.slice(0, 500)}`
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch (e) {
    throw new Error(`Failed to parse Claude Code JSON output: ${e.message}\nRaw: ${raw.slice(0, 500)}`);
  }

  if (parsed.is_error) {
    throw new Error(`Claude Code reported an error: ${parsed.result || "unknown"}`);
  }

  return {
    resultText: parsed.result,
    sessionId: parsed.session_id,
    costUsd: parsed.total_cost_usd,
  };
}

module.exports = { runClaudeCodeTask };
