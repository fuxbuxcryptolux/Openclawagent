# BADGER

> *Built on a phone. Running on frustration.*

BADGER is a personal AI-agent development hub that runs entirely from
Termux on Android. It manages coding tasks through a human-in-the-loop
pipeline: submit a task via the dashboard, the agent (Claude Code) works
it on a feature branch, opens a PR, and you approve or reject from your
phone.

Built to escape the vibe-coding credit rat race. Runs on a Pro
subscription via OAuth — no per-token billing.

---

## Stack

- **Agent runner:** Node.js on Termux (Android)
- **Claude Code:** Installed inside Ubuntu via proot-distro (required —
  Claude Code's native binary doesn't run on Android's Bionic libc)
- **Tunnel:** Cloudflare Tunnel → `agent.lastscrap.buzz`
- **Auth:** Cloudflare Access (service token for dashboard, email OTP for human login)
- **State:** Supabase (tasks, logs, files tables)
- **VCS:** GitHub (fine-grained PAT, scoped to target repo only)
- **Dashboard:** Emergent (BADGER aesthetic — bones, blood-red, distressed black)

---

## Setup

```bash
npm install
```

### Env vars (`.env`)

```
SUPABASE_URL=https://yourproject.supabase.co
SUPABASE_SERVICE_ROLE_KEY=...     # service role only — never client-side
GITHUB_TOKEN=github_pat_...       # fine-grained PAT, Contents+PRs write
GITHUB_OWNER=your-github-username
GITHUB_REPO=your-repo-name
REPO_PATH=/data/data/com.termux/files/home/openclaw-agent/repo
PORT=3000
CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-...  # from `claude setup-token` inside Ubuntu
```

### Claude Code auth (one-time, inside Ubuntu)

Claude Code's native binary requires real Linux glibc. Run it through
proot-distro:

```bash
proot-distro login ubuntu
claude /login   # select option 1 (Claude subscription)
# complete browser auth flow, paste code back
exit
```

Credentials are stored in Ubuntu's `/root/.claude/` and persist across
headless `proot-distro login ubuntu -- claude ...` invocations.

---

## Run

### Dashboard backend (server.js)
```bash
node --env-file=.env server.js
```
Serves on port 3000 behind `agent.lastscrap.buzz`.

### Tunnel (separate session)
```bash
cloudflared tunnel run lastscrap-agent
```

### Agent (manual trigger per task)
```bash
node --env-file=.env run-task.js
```
Claims one pending task, runs Claude Code, commits, pushes, opens PR,
updates Supabase. Run this manually or set up a supervisor loop.

---

## API routes (server.js)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/tasks` | List tasks (filter: `?status=review`) |
| GET | `/api/tasks/:id` | Single task |
| GET | `/api/tasks/:id/logs` | Task log entries |
| POST | `/api/tasks` | Create task `{ title, description }` |
| POST | `/api/tasks/:id/approve` | Merge PR → status `approved` |
| POST | `/api/tasks/:id/reject` | Close PR → status `rejected` |
| GET | `/health` | Health check |

All requests from the dashboard require Cloudflare Access service token
headers:
```
CF-Access-Client-Id: ...
CF-Access-Client-Secret: ...
```

---

## Task prompt tips

Claude Code needs something to commit — pure analysis tasks will fail
at the commit step. Frame tasks to produce a file:

✅ "Audit the codebase and write your findings to AUDIT.md"
✅ "Add a player health regeneration mechanic to src/game/player.ts"
❌ "Review the code and tell me what's wrong" (nothing to commit)

---

## BADGER status labels

| Status | Display |
|--------|---------|
| pending | Feeling angsty... |
| in_progress | Attacking... |
| review | Assessing Damage... |
| approved | Another One Bites the Dust... |
| rejected | Rejected |
| failed | Failed |

---

## Security notes

- `server.js` has no auth of its own — Cloudflare Access is the only gate
- Never expose `agent.lastscrap.buzz` without Access configured
- Service role key stays server-side only (`.env`, never in the dashboard frontend)
- GitHub PAT is fine-grained and scoped to a single repo
