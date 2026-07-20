/**
 * claude-code-runner.js
 *
 * Wraps a headless Claude Code invocation for a single task. Runs in
 * REPO_PATH (already checked out on the task's branch by github-agent.js
 * before this is called — see run-task.js for ordering).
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

const { execFileSync } = require("child_process");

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

  const args = [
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

  const raw = execFileSync("claude", args, {
    cwd: repoPath,
    encoding: "utf-8",
    maxBuffer: 1024 * 1024 * 20, // 20MB, headroom for large diffs/output
  });

  let parsed;
  try {
    parsed = JSON.parse(raw);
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
