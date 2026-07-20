# OpenClaw — Handoff Notes for Emergent

## What this is

OpenClaw is a personal AI-agent development hub. v1 scope: manage
coding tasks for a single project (the LastScrap game repo) through a
human-in-the-loop pipeline — submit a task, an agent (Claude Code)
does the work on a branch, opens a PR, and a human approves or rejects
it from this dashboard. Designed to generalize to multiple
repos/projects later, but that's explicitly out of scope for v1.

## What's already built (backend, in this folder)

- `schema.sql` — Supabase tables (`tasks`, `agent_logs`, `agent_files`)
  and an atomic task-claim function.
- `server.js` — Express API the dashboard frontend should call. Routes:
  `GET/POST /api/tasks`, `GET /api/tasks/:id`, `GET /api/tasks/:id/logs`,
  `POST /api/tasks/:id/approve`, `POST /api/tasks/:id/reject`, `GET /health`.
- `github-agent.js`, `claude-code-runner.js`, `run-task.js` — the agent
  side. Runs on Termux, not part of what Emergent needs to build, but
  useful context for what data will show up in `tasks`/`agent_logs`.

## What Emergent needs to build

A frontend that talks to the `server.js` API above:

1. **Task list view** — pull `GET /api/tasks`, filterable by status
   (`pending`, `in_progress`, `review`, `approved`, `rejected`, `failed`, `done`).
2. **Task detail view** — task metadata + `GET /api/tasks/:id/logs`
   rendered as a log stream (polling is fine for v1; real-time via
   Supabase subscriptions is a nice-to-have, not required).
3. **New task form** — posts to `POST /api/tasks` with `{ title, description }`.
4. **Approve / Reject buttons** — only enabled when `status === 'review'`.
   Approve calls `POST /api/tasks/:id/approve`, reject calls
   `POST /api/tasks/:id/reject` with an optional `{ reason }`. Show the
   `pr_url` prominently so the human can read the diff on GitHub before
   deciding — the dashboard should never be the only place someone
   judges a code change.

## Deployment context (so Emergent doesn't need to guess)

- Backend is served from Termux, exposed via Cloudflare Tunnel at
  `agent.lastscrap.buzz`. Emergent's frontend should point its API
  base URL there.
- **No auth exists on the backend yet.** Cloudflare Access will be
  configured in front of the tunnel before this goes further than
  local testing — flag this if Emergent's build assumes an auth layer
  that isn't there yet.
- Single GitHub repo (LastScrap) for v1. `GITHUB_OWNER`/`GITHUB_REPO`
  are fixed env vars on the backend, not something the frontend
  selects — don't build a repo-picker UI for v1.

## Explicitly out of scope for v1

- Multi-repo / multi-project support
- Auth/user management beyond Cloudflare Access
- Editing agent-generated code from within the dashboard (review on
  GitHub, decide here)
