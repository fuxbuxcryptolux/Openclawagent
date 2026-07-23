# BADGER — Handoff Notes for Emergent

## What this is

BADGER is a personal AI-agent development hub built and run entirely
from an Android phone (Termux). It manages coding tasks for a target
project (currently the LastScrap game repo) through a human-in-the-loop
pipeline: submit a task, an agent (Claude Code) does the work on a
branch, opens a PR, and the human approves or rejects it from this
dashboard.

**Identity:**
- Name: BADGER
- Motto: *Built on a phone. Running on frustration.*
- Aesthetic: bones, blood-red accents, distressed textures, deep black field

## Status labels (use these everywhere, not the raw API values)

| API value    | Display label                  |
|--------------|-------------------------------|
| pending      | Feeling angsty...             |
| in_progress  | Attacking...                  |
| review       | Assessing Damage...           |
| approved     | Another One Bites the Dust... |
| rejected     | Rejected                      |
| failed       | Failed                        |
| done         | Done                          |

## Dashboard components to build

### Task list ("The War Room")
- Pull `GET /api/tasks`, filterable by status
- Each task card shows title, status label (from table above), and time since last update
- Status badge colors: pending → muted bone/grey, in_progress → blood-red pulse, review → amber, approved → dark green, failed/rejected → dim red

### Task detail ("Intel")
- Task metadata: title, description, branch, commit, PR link, claimed timestamp
- PR link styled prominently — "Inspect the damage on GitHub" — so human always reviews diff before approving
- Approve button: "EXECUTE" (only enabled when status === 'review')
- Reject button: "STAND DOWN" (only enabled when status === 'review')
- Approve calls `POST /api/tasks/:id/approve`
- Reject calls `POST /api/tasks/:id/reject` with optional `{ reason }`

### Damage Report (log stream)
- Pull `GET /api/tasks/:id/logs`, poll every 3–5s while status is in_progress
- Styled as a heart-rate monitor / vital signs panel — monospace font, dark background, each log line pulses in like a spike on a flatline
- No boring INFO/WARN tags — just the raw message text, timestamped, line by line
- Blood-red for error level, bone-white for info, amber for warn

### New task trigger
- Main action button: **[ BEGIN MAYHEM ]**
- Opens a form/modal with title + description fields
- Posts to `POST /api/tasks` with `{ title, description }`
- On submit: button briefly reads "UNLEASHING..." before returning to idle

### Settings
- API base URL field (defaults to `https://agent.lastscrap.buzz`)
- Cloudflare Access Client ID + Client Secret fields (masked, required for backend auth)
- "Test connection" button that pings `/health`

## API surface (server.js at agent.lastscrap.buzz)

- `GET /api/tasks?status=<value>` — list tasks
- `GET /api/tasks/:id` — single task detail
- `GET /api/tasks/:id/logs` — log entries for a task
- `POST /api/tasks` — create task `{ title, description }`
- `POST /api/tasks/:id/approve` — merge PR + mark approved
- `POST /api/tasks/:id/reject` — close PR + mark rejected `{ reason? }`
- `GET /health` — tunnel/server health check

Every request must include:
```
CF-Access-Client-Id: <value from settings>
CF-Access-Client-Secret: <value from settings>
```

## Deployment context

- Backend runs on Termux (Android), exposed via Cloudflare Tunnel at `agent.lastscrap.buzz`
- Cloudflare Access sits in front — the CF headers above are required for all requests
- Single repo (LastScrap) for v1 — no repo picker needed
- Auth is entirely Cloudflare Access — no user login in the dashboard itself

## Art assets (supply separately)

The following assets should be plugged in when supplied:
- BADGER wordmark / logo (PNG with transparency or SVG)
- Background texture (dark, distressed — bone/concrete/torn fabric)
- Status icons (skull, claws, cracked bone, tombstone — one per status)
- Favicon (BADGER skull or claw mark)
- Heart-rate baseline SVG for the Damage Report panel

If assets aren't supplied yet, use CSS-only placeholders in the same
aesthetic (deep black bg, blood-red `#8B0000` accents, bone `#E8DCC8`
text, distressed/torn border treatments) so the vibe is right even
before final art lands.

## Explicitly out of scope for v1

- Multi-repo / multi-project support
- User accounts or auth beyond Cloudflare Access
- Editing agent-generated code from within the dashboard
- Real-time log streaming (polling every 3–5s is fine)
