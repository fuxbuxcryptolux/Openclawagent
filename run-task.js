/**
 * run-task.js
 *
 * Fresh-process-per-task entrypoint. Meant to be invoked by a supervisor
 * loop (cron, or a bash `while true` loop with a sleep) on Termux.
 *
 * Flow:
 *   1. Atomically claim one pending task from Supabase (SKIP LOCKED)
 *   2. Create the feature branch
 *   3. Run headless Claude Code against the task description, on that
 *      branch, in REPO_PATH (see claude-code-runner.js)
 *   4. Commit + push the resulting changes, open a PR
 *   5. Update task status to 'review' with pr_url/branch/commit
 *   6. On any failure, mark task 'failed' and log the error
 *
 * Env vars required:
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY   - service role, NOT anon key (server-side only)
 *   plus everything github-agent.js and claude-code-runner.js need
 *   (notably: REPO_PATH, and `claude` must be installed/authenticated
 *   in the environment run-task.js executes in)
 */

const { createClient } = require("@supabase/supabase-js");
const { resetRepoToMain, createBranch, commitAndPush, openPullRequest } = require("./github-agent");
const { runClaudeCodeTask } = require("./claude-code-runner");

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function log(taskId, message, level = "info") {
  await supabase.from("agent_logs").insert({ task_id: taskId, message, level });
  console.log(`[${level}] ${message}`);
}

async function claimTask() {
  const { data, error } = await supabase.rpc("claim_next_task");
  if (error) throw error;
  return data && data.length ? data[0] : null;
}

/**
 * Runs the actual coding step via headless Claude Code. Leaves changes
 * staged in the working tree — does not commit or push (that happens
 * in main(), after this returns, using the branch already checked out).
 */
async function performTaskWork(task) {
  return runClaudeCodeTask(task);
}

async function main() {
  const task = await claimTask();
  if (!task) {
    console.log("No pending tasks.");
    return;
  }

  await log(task.id, `Claimed task: ${task.title}`);

  try {
    resetRepoToMain();
    const branchName = createBranch(task.id);
    await log(task.id, `Created branch ${branchName}`);

    const { resultText, sessionId, costUsd } = await performTaskWork(task);
    await log(
      task.id,
      `Claude Code finished (session ${sessionId}, ~$${costUsd?.toFixed(4) ?? "?"}): ${resultText?.slice(0, 300) || ""}`
    );

    const commitSha = commitAndPush(branchName, `Agent: ${task.title}`);
    const { prUrl, prNumber } = await openPullRequest({
      branchName,
      title: task.title,
      taskId: task.id,
      description: task.description,
      dashboardUrl: `${process.env.DASHBOARD_BASE_URL}/tasks/${task.id}`,
    });

    await supabase
      .from("tasks")
      .update({
        status: "review",
        branch_name: branchName,
        commit_sha: commitSha,
        pr_url: prUrl,
        pr_number: prNumber,
        updated_at: new Date().toISOString(),
      })
      .eq("id", task.id);

    await log(task.id, `PR opened: ${prUrl}`);
  } catch (err) {
    await log(task.id, `Task failed: ${err.message}`, "error");
    await supabase
      .from("tasks")
      .update({
        status: "failed",
        error_message: err.message,
        updated_at: new Date().toISOString(),
      })
      .eq("id", task.id);
  }
}

main().catch((err) => {
  console.error("Fatal error in run-task.js:", err);
  process.exit(1);
});
