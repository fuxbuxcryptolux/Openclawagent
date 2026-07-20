/**
 * github-agent.js
 *
 * Handles the GitHub side of a task: create branch, commit + push changes,
 * open a PR, and report status back to Supabase via the provided logger.
 *
 * Assumes the working directory is already a clone of the target repo
 * (agent code itself is responsible for making file edits before calling
 * `openPullRequest`).
 *
 * Env vars required:
 *   GITHUB_TOKEN   - fine-grained PAT or GitHub App installation token,
 *                    scoped to Contents:write + Pull requests:write on
 *                    this repo only
 *   GITHUB_OWNER   - repo owner/org
 *   GITHUB_REPO    - repo name
 *   REPO_PATH      - local path to the cloned repo (default: cwd)
 */

const { execSync } = require("child_process");
const { Octokit } = require("@octokit/rest");

const REPO_PATH = process.env.REPO_PATH || process.cwd();
const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });

function run(cmd) {
  return execSync(cmd, { cwd: REPO_PATH, stdio: "pipe" }).toString().trim();
}

/**
 * Ensures the repo is in a clean state on main before starting a task.
 * Discards any uncommitted changes and untracked files left behind by
 * a previous failed run — without this, a task that fails mid-edit
 * (or a branch name collision from a retried task) will break every
 * subsequent run.
 */
function resetRepoToMain() {
  run(`git checkout main`);
  run(`git fetch origin main`);
  run(`git reset --hard origin/main`);
  run(`git clean -fd`);
}

/**
 * Creates a new branch off the latest main. If a branch of the same
 * name already exists locally (e.g. a retried task), it's deleted
 * first so this is safe to call repeatedly.
 * @param {string} taskId - short task id, used for a traceable branch name
 * @returns {string} branch name
 */
function createBranch(taskId) {
  const branchName = `agent/${taskId.slice(0, 8)}`;
  run(`git fetch origin main`);
  try {
    run(`git branch -D ${branchName}`);
  } catch {
    // branch didn't exist locally — fine, this is the common case
  }
  run(`git checkout -b ${branchName} origin/main`);
  return branchName;
}

/**
 * Commits whatever is currently staged/modified in the working tree
 * and pushes the branch. Throws if there's nothing to commit.
 */
function commitAndPush(branchName, commitMessage) {
  run(`git add -A`);
  const status = run(`git status --porcelain`);
  if (!status) {
    throw new Error("No changes to commit — task produced no file diffs.");
  }
  run(`git commit -m ${JSON.stringify(commitMessage)}`);
  run(`git push -u origin ${branchName}`);
  return run(`git rev-parse HEAD`); // commit sha
}

/**
 * Opens a PR from branchName into main.
 * @param {object} opts
 * @param {string} opts.branchName
 * @param {string} opts.title
 * @param {string} opts.taskId
 * @param {string} opts.description
 * @param {string} [opts.dashboardUrl] - link back to the task in the dashboard
 */
async function openPullRequest({ branchName, title, taskId, description, dashboardUrl }) {
  const body = [
    description || "",
    "",
    "---",
    `Task ID: \`${taskId}\``,
    dashboardUrl ? `Dashboard: ${dashboardUrl}` : null,
    "",
    "_Opened automatically by OpenClaw. Do not merge without review._",
  ]
    .filter(Boolean)
    .join("\n");

  const { data: pr } = await octokit.pulls.create({
    owner: process.env.GITHUB_OWNER,
    repo: process.env.GITHUB_REPO,
    title,
    head: branchName,
    base: "main",
    body,
    draft: false,
  });

  return { prUrl: pr.html_url, prNumber: pr.number };
}

/**
 * Full happy-path flow for a single task. Caller is expected to have
 * already made the file edits in REPO_PATH before invoking this.
 */
async function runTaskGithubFlow({ taskId, title, description, commitMessage, dashboardUrl }) {
  const branchName = createBranch(taskId);
  const commitSha = commitAndPush(branchName, commitMessage || `Agent: ${title}`);
  const { prUrl, prNumber } = await openPullRequest({
    branchName,
    title,
    taskId,
    description,
    dashboardUrl,
  });

  return { branchName, commitSha, prUrl, prNumber };
}

module.exports = {
  resetRepoToMain,
  createBranch,
  commitAndPush,
  openPullRequest,
  runTaskGithubFlow,
};
