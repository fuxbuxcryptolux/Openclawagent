/**
 * server.js
 *
 * Dashboard backend, served behind agent.lastscrap.buzz via the
 * Cloudflare Tunnel. Talks to Supabase for task/log data and to
 * GitHub for the approve → merge / reject → close actions.
 *
 * IMPORTANT: this app has no auth of its own. It is only safe to run
 * once Cloudflare Access is in front of the tunnel. Don't leave this
 * reachable without that.
 *
 * Env vars required:
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   GITHUB_TOKEN
 *   GITHUB_OWNER
 *   GITHUB_REPO
 *   PORT (default 3000)
 */

const express = require("express");
const { createClient } = require("@supabase/supabase-js");
const { Octokit } = require("@octokit/rest");

const app = express();

// CORS: Emergent's dashboard runs at a different origin than
// agent.lastscrap.buzz, so the browser needs explicit permission via
// these headers before it'll let the frontend read the response.
// This must also allow the Cloudflare Access headers through preflight
// (CF-Access-Client-Id / CF-Access-Client-Secret) or the browser will
// strip the actual request before it ever reaches Access or this server.
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", process.env.CORS_ALLOWED_ORIGIN || "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, CF-Access-Client-Id, CF-Access-Client-Secret"
  );
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

app.use(express.json());

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);
const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });
const { GITHUB_OWNER, GITHUB_REPO } = process.env;

// --- Tasks -------------------------------------------------------------

// List tasks, optionally filtered by status: GET /api/tasks?status=review
app.get("/api/tasks", async (req, res) => {
  let query = supabase.from("tasks").select("*").order("created_at", { ascending: false });
  if (req.query.status) query = query.eq("status", req.query.status);

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// Single task detail: GET /api/tasks/:id
app.get("/api/tasks/:id", async (req, res) => {
  const { data, error } = await supabase
    .from("tasks")
    .select("*")
    .eq("id", req.params.id)
    .single();
  if (error) return res.status(404).json({ error: error.message });
  res.json(data);
});

// Logs for a task: GET /api/tasks/:id/logs
app.get("/api/tasks/:id/logs", async (req, res) => {
  const { data, error } = await supabase
    .from("agent_logs")
    .select("*")
    .eq("task_id", req.params.id)
    .order("created_at", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// Create a new task (what the dashboard's "submit task" form hits):
// POST /api/tasks { title, description }
app.post("/api/tasks", async (req, res) => {
  const { title, description } = req.body;
  if (!title) return res.status(400).json({ error: "title is required" });

  const { data, error } = await supabase
    .from("tasks")
    .insert({ title, description, status: "pending" })
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

// --- Approve / Reject ---------------------------------------------------

// Approve: merge the PR, mark task done.
// POST /api/tasks/:id/approve
app.post("/api/tasks/:id/approve", async (req, res) => {
  const { id } = req.params;

  const { data: task, error: fetchErr } = await supabase
    .from("tasks")
    .select("*")
    .eq("id", id)
    .single();
  if (fetchErr) return res.status(404).json({ error: fetchErr.message });
  if (task.status !== "review") {
    return res.status(400).json({ error: `Task is '${task.status}', not 'review' — nothing to approve.` });
  }
  if (!task.pr_number) {
    return res.status(400).json({ error: "Task has no associated PR number." });
  }

  // Check if the PR is already merged (e.g. merged manually on GitHub)
  try {
    const { data: pr } = await octokit.pulls.get({
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      pull_number: task.pr_number,
    });
    if (pr.merged) {
      // Already merged — just update Supabase status and return
      const { data: updated } = await supabase
        .from("tasks")
        .update({ status: "approved", updated_at: new Date().toISOString() })
        .eq("id", id)
        .select()
        .single();
      await supabase.from("agent_logs").insert({
        task_id: id,
        message: `PR #${task.pr_number} was already merged — status synced to approved.`,
        level: "info",
      });
      return res.json(updated);
    }
  } catch (err) {
    // If we can't check, proceed with the merge attempt
  }

  try {
    // Try squash first, fall back to merge if not enabled on the repo
    try {
      await octokit.pulls.merge({
        owner: GITHUB_OWNER,
        repo: GITHUB_REPO,
        pull_number: task.pr_number,
        merge_method: "squash",
      });
    } catch (squashErr) {
      await octokit.pulls.merge({
        owner: GITHUB_OWNER,
        repo: GITHUB_REPO,
        pull_number: task.pr_number,
        merge_method: "merge",
      });
    }
  } catch (err) {
    // Common cause: branch protection requires a review/check that
    // hasn't completed yet. Surface it rather than silently failing.
    return res.status(409).json({ error: `Merge failed: ${err.message}` });
  }

  const { data: updated, error: updateErr } = await supabase
    .from("tasks")
    .update({ status: "approved", updated_at: new Date().toISOString() })
    .eq("id", id)
    .select()
    .single();
  if (updateErr) return res.status(500).json({ error: updateErr.message });

  await supabase.from("agent_logs").insert({
    task_id: id,
    message: `PR #${task.pr_number} merged by human approval.`,
    level: "info",
  });

  res.json(updated);
});

// Reject: close the PR without merging, mark task rejected.
// POST /api/tasks/:id/reject { reason?: string }
app.post("/api/tasks/:id/reject", async (req, res) => {
  const { id } = req.params;
  const { reason } = req.body || {};

  const { data: task, error: fetchErr } = await supabase
    .from("tasks")
    .select("*")
    .eq("id", id)
    .single();
  if (fetchErr) return res.status(404).json({ error: fetchErr.message });
  if (task.status !== "review") {
    return res.status(400).json({ error: `Task is '${task.status}', not 'review' — nothing to reject.` });
  }

  if (task.pr_number) {
    try {
      await octokit.pulls.update({
        owner: GITHUB_OWNER,
        repo: GITHUB_REPO,
        pull_number: task.pr_number,
        state: "closed",
      });
    } catch (err) {
      return res.status(409).json({ error: `Failed to close PR: ${err.message}` });
    }
  }

  const { data: updated, error: updateErr } = await supabase
    .from("tasks")
    .update({
      status: "rejected",
      error_message: reason || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select()
    .single();
  if (updateErr) return res.status(500).json({ error: updateErr.message });

  await supabase.from("agent_logs").insert({
    task_id: id,
    message: `PR #${task.pr_number || "n/a"} closed — rejected by human.${reason ? ` Reason: ${reason}` : ""}`,
    level: "warn",
  });

  res.json(updated);
});

// --- Health check (useful for confirming the tunnel is routing right) --

app.get("/health", (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`OpenClaw dashboard backend listening on :${PORT}`));
