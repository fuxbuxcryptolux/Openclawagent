# OpenClaw Agent Scaffold

## Setup

```bash
npm install
```

## Env vars (`.env`, loaded via `termux-boot` or manually exported)

```
SUPABASE_URL=...
SUPABASE_SERVICE_ROLE_KEY=...      # service role, never expose client-side
GITHUB_TOKEN=...                    # fine-grained PAT, Contents+PRs write, scoped to one repo
GITHUB_OWNER=...
GITHUB_REPO=...
REPO_PATH=/path/to/local/clone
DASHBOARD_BASE_URL=https://your-emergent-app.example.com
```

## Run

One-off (for testing):
```bash
npm run run-once
```

Supervisor loop (what you'd actually run on Termux, e.g. via `tmux` or `termux-services`):
```bash
npm run loop
```

## Dashboard backend (`server.js`)

This is what runs on port 3000 behind `agent.lastscrap.buzz`. It's the
API layer the dashboard frontend talks to:

- `GET /api/tasks?status=review` — list tasks, optionally filtered
- `GET /api/tasks/:id` — single task
- `GET /api/tasks/:id/logs` — logs for a task
- `POST /api/tasks` — create a task (`{ title, description }`)
- `POST /api/tasks/:id/approve` — merges the task's PR (squash merge),
  marks the task `approved`
- `POST /api/tasks/:id/reject` — closes the PR without merging, marks
  the task `rejected`
- `GET /health` — for confirming the tunnel is routing correctly

**This app has no authentication of its own.** It relies entirely on
Cloudflare Access sitting in front of the tunnel. Do not leave
`agent.lastscrap.buzz` reachable without Access configured — anyone who
finds the URL could hit `/api/tasks/:id/approve` and merge to `main`.
Lock this down before the frontend goes further than a placeholder.

Run it with `npm start`.

## Coding step: Claude Code

`performTaskWork()` now runs headless Claude Code (`claude -p`) via
`claude-code-runner.js`, on the branch already checked out, in
`REPO_PATH`. Requirements:

- The `claude` CLI must be installed and authenticated in whatever
  environment `run-task.js` executes in (Termux included — see
  `code.claude.com/docs/en/headless` for setup).
- Default tool scope is `Edit,Read,Write,Bash(npm test),Bash(npx tsc --noEmit)`
  — no arbitrary shell access. Widen this in `claude-code-runner.js` if
  a task type genuinely needs more, but scope narrowly rather than
  reaching for `--dangerously-skip-permissions`.
- `--max-turns 40` caps a single task run; raise it for tasks you expect
  to be larger, but a runaway loop is bounded either way.
- Cost (`total_cost_usd`) and `session_id` from each run are logged to
  `agent_logs` so you can see spend per task from the dashboard.

## Branch protection reminder

This scaffold never merges anything — `openPullRequest` only opens a PR.
The actual enforcement of human review lives in GitHub's branch
protection settings on `main`, not in this code. Set that up in the repo
settings: Settings → Branches → require PR review before merging.
