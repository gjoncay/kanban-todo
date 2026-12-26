# Grophie's To-Do — what changed

Live at **`https://todo.<your-tailnet>.ts.net`** (tailnet-only). Open it on both phones.

## Shared, persistent storage (the key fix)
- `localStorage` alone would have given each phone its *own* board. Now there's a tiny
  dependency-free Node server (`server.js`) that stores the board as `tasks.json` on a
  Docker volume (`tododata`) behind a `GET/PUT /api/tasks` endpoint.
- Both phones **poll every 4 seconds**, so a task one person adds shows up on the other's
  phone within a few seconds. Polling never interrupts an in-progress drag, an open
  "add task" dialog, or an unsaved edit.
- `localStorage` is kept as an **offline cache** — if the laptop is asleep, the app still
  shows the last-known board instead of a blank screen.
- Writes are atomic (temp-file + rename), so a crash mid-save can't corrupt the board.
  Verified persistence across a container restart.

## Mobile-friendly
- Move (◀ ▶) and delete (✕) buttons are now **always visible on touch** — previously they
  were hover-only, which made cards read-only on a phone (HTML5 drag-drop barely works on
  touch).
- Tap targets enlarged to ~40px on touch; tap-highlight removed; the add-task field is
  16px so iOS won't zoom on focus. The board is a horizontal snap-scroll on narrow screens.

## Containerized (per ../app-template)
- `Dockerfile` + `docker-compose.yml` (project `grophie-todo`), Tailscale sidecar on
  hostname `todo`, in-container port 8080, no host ports. `.env` holds the reusable
  `TS_AUTHKEY` (copied from `whoami/.env`); `.env` and `data/` are gitignored.
- Verified: HTTP/2 200, trusted Let's Encrypt cert for `CN=todo.<your-tailnet>.ts.net`,
  node `todo` active on the tailnet.

## Tasks, notes & people (latest)
- **Click any task to open it** (tap on phone, or focus + Enter/Space). The editor lets
  you change the title, category, who's on it, and a free-form **Notes** field — e.g. a
  "Groceries" task can hold `milk / eggs / bread`. A one-line 🗒 preview of the notes
  shows on the card so you know there's more inside.
- **Who's on it:** each task can be tagged **Soph** or **Grant** (or left unassigned).
  The badge shows on the card (berry = Soph, teal = Grant).
- The same editor is used to add new tasks and edit existing ones; it has a **Delete**
  button when editing. The old hover-only move/delete buttons still work too.
- Title is now a painted-script **Grand Hotel** wordmark; the "household signboard" line
  under it was removed.

## Filters, sorting, due dates & search (latest)
- **Categories are now editable & shared.** The "✎ edit" chip on the category rail opens
  a manager where you can **add**, **rename** (tasks carry over to the new name), **recolor**
  (tap the dot to cycle the riso palette), and **delete** a category (its tasks fall back to
  the first category). The list lives on the server alongside the tasks, so both phones stay
  in sync. **"Groceries" is now "Chores"**, and a new **"Finance"** category was added; any
  old "Groceries" tasks are auto-migrated to "Chores" on load.
- **Search bar** filters by task title, notes, and category as you type. It stacks with the
  category and who filters; "show all" clears everything including the search.
- **Filter by who's on it** — a second chip rail (Soph / Grant / Grophie / Either). Combine
  with category filters and search to narrow the board.
- **Sort** dropdown: by **date added** (default), **due date** (soonest first, undated sink
  to the bottom), or **A → Z**. Applies within every column.
- **Due dates** — each task has an optional due date in the editor (leave blank for none).
  Cards show a date pill; it turns amber within two days and red when overdue (the pill drops
  its urgency color once the task is in **Done**).
- **Who's on it** gained **Grophie** (warm cedar) and **Either** (neutral), alongside Soph
  and Grant.

## Recurring tasks (latest)
- Any task can be made **recurring** from the editor: "Make this a recurring task", then
  pick an interval (every N days/weeks/months) and a trigger:
  - **After I mark it Done** — the clock starts the moment the task lands in **Done**; once
    the interval elapses it pops back into **To Do** on its own.
  - **On a fixed schedule** — ticks on its own timer regardless of column, and will yank the
    task back to **To Do** even mid-Progress/Review if the interval has elapsed.
- An evergreen **🔁 every N days** badge shows on the card.
- **Monthly recurrence locks to a real calendar date.** Pick "month(s)" and a day-of-month
  input appears ("on day ___") — e.g. rent due on the 1st comes back on the 1st every month,
  not a drifting 30-day approximation. Shorter months clamp to their last day (day 31 in
  February lands on the 28th/29th) and then resume day 31 once a long month comes around.
- The check runs **server-side** (`server.js`, `applyRecurrence`) — on every `GET /api/tasks`
  and on a 60-second background sweep — so a recurring task resets even if no phone has the
  board open, as long as the container is running. If the laptop was asleep and misses
  several cycles, "fixed" mode catches up to the current time in one jump instead of firing
  once per missed interval.

## Aesthetic & functional pass (latest)
- **Fixed a real contrast bug:** the "No one yet" who's-on-it chip was rendering white text
  with no background when selected — unreadable. It now gets a neutral ink-soft background
  like every other chip.
- **Deleting a task no longer needs a blocking confirm.** It deletes immediately but shows a
  6-second **"Deleted '…' — Undo"** toast, so a stray tap on the ✕ (always visible on touch)
  or the `Delete` key is forgiving without adding friction to the common case.
- **Manual drag-to-reorder.** New **"Manual (drag to reorder)"** sort mode — in that mode,
  dropping a card directly on another one slots it above/below (a hairline shows where it'll
  land); dropping in open column space still sends it to the bottom. Other sort modes are
  unaffected. The hand-arranged order is per-task (`order` field) and syncs across devices
  like everything else.
- **Installable to the home screen.** Added a web app manifest + a small evergreen/checkmark
  icon (`/manifest.webmanifest`, `/icon.svg`, served inline from `server.js` — no new files
  in the Docker build) plus Apple meta tags, so "Add to Home Screen" gets a real icon and
  opens standalone instead of as a bookmarked tab. (No service worker/offline app-shell —
  intentionally skipped, since this file changes often and a stale cached copy would be a
  worse failure mode than the existing localStorage fallback.)
- **Automatic daily backups** — the server snapshots `tasks.json` into `/data/backups/` once
  per calendar day (piggybacking on the existing 60-second sweep), keeping the last 14 days.
  Plus a manual **⇓ export** chip on the category rail that downloads the current board as a
  JSON file on demand.
- **Checklists inside notes.** A notes line starting `- [ ] ` (or `+ add checklist item`
  below the notes field) renders as a tappable checkbox on the card instead of plain text,
  with a "2/5 done" progress line. Plain free-text notes are untouched — it's the same
  `notes` string, just parsed a bit smarter.
- **Recur badge recolored** from teal to evergreen — teal was also Finance's default
  category color, so a recurring Finance task had two teal badges sitting side by side.
- **Empty columns got some personality** — "Board's bare — pin something up", "Nothing's
  cooking right now", etc., instead of one generic "Drop a task here" for every column.
- **Dark mode.** A ☾ toggle in the masthead switches to a dark-paper palette (same riso ink
  accents), remembers your choice, and defaults to your OS's light/dark preference on first
  visit.
- **A small flourish on completion** — dragging or arrow-shifting a card into Done now gets
  a brief green pulse and a checkmark stamp, instead of just silently re-rendering.

## Sync safety, phone layout & dark-mode fixes (Dec 2026)
- **Two phones can't erase each other's edits anymore.** Saves used to be last-writer-wins:
  if one phone had the editor open (polling pauses) while the other added a task, saving
  silently deleted the other phone's task. Now every server write gets a revision number,
  each save says which revision it started from, and a stale save gets a `409` with the
  current board. The phone then merges **field by field** (whatever it changed wins,
  everything else comes from the server) and re-sends. So if one of you ticks a checklist
  item while the other drags the card to Done, both stick. Editing a task the other phone
  just deleted brings it back rather than losing the edit.
- **Failed saves retry on their own.** Before, if a save failed (laptop asleep), the phone
  stopped pulling updates entirely until the next edit. Now unsynced edits are kept on the
  device (they survive closing the app), retried every few seconds, and merged in once the
  board is reachable.
- **Offline tag.** When the board can't be reached, a small tag hangs off the sign:
  "Offline · showing last copy" or "Offline · changes waiting to sync". It disappears once
  you're back in sync.
- **Cheaper polling.** The 4-second poll sends its revision; the server answers
  `{unchanged: true}` instead of the whole board when nothing changed.
- **Done stays short.** It shows the last 14 days of wins, newest first; the rest fold
  behind **"Show N older"**. Search still finds everything. Done no longer starts collapsed.
- **Phone layout.** The filter chips were a wall that pushed the board below the first
  screen. Now each chip rail is one swipeable row, search and sort share a line, and the
  sign is shorter. There's a **sticky column switcher** (To Do · Doing · Review · Done,
  with counts) that jumps between the swipeable columns and tracks the one in view, and a
  **floating + button** within thumb reach. The header clears the iPhone status bar when
  the app runs from the home screen.
- **One-tap ✓ Mark done** on every open card (or press `D`), plus a **Status** row in the
  editor to move a task to any column directly, including creating one straight into
  Review.
- **Dark mode fixes.** Dialog titles, the 🔁 badge and the To Do count were near-invisible
  (dark green or white on dark/cream). Column wells looked washed-out grey, and dashed
  separators vanished. Those colors are now theme variables, and assignee badges are
  lifted for contrast on the dark card.
- **Yellow labels** (Life) now use dark text instead of white (contrast ~9:1 vs ~1.9:1).
- **Sign tallies:** "on the list", an **"N overdue"** line when anything's late, and
  "wrapped up **this week**" instead of an all-time count that only grows.
- **Friendlier dates:** weekdays within the week ("Friday"), and overdue open tasks say by
  how much ("Dec 20 · 6d late"). A finished recurring task shows when it's **back**
  ("↻ every week · back Jan 2").
- **Smaller things:** `N` = new task, `/` = search, `Esc` clears search; search also
  matches who's on it; "show all" only appears when there's a filter to clear; the tab
  title is "Grophie's To-Do"; `index.html` is served `no-cache` so a home-screen copy picks
  up new versions; category names are HTML-escaped.

## A proper sign for the header (Dec 2026)
- **Painted-sign masthead.** Horizontal wood grain instead of pinstripes, a warmer
  lantern glow behind the name, a routed frame with a gilt pinline and brass corner tacks,
  and a fir treeline (with a faint ridge behind it) along the foot of the sign.
- **Sign-painter lettering:** the cream script gets a stepped gilt drop shade, and its
  descenders now sit inside the frame instead of cutting through the border.
- **Today's date** is lettered above the name (phones too) and re-stamps itself after
  midnight if the app is left open.
- **Tallies on a plaque** (desktop): big amber numbers — on the list / overdue / done this
  week — set into a recessed panel; a slimmer plaque on narrow laptops keeps it beside the
  name instead of wrapping.
- **Drawn sun/moon icons** for the theme toggle — the old ☀/🌙 rendered as a plain glyph
  on one side and a color emoji on the other. On small phones the toggle no longer
  crowds the title.

## Two things worth knowing
- **Reachable only while the laptop is awake and on the tailnet** (lid-closed sleep =
  offline) — inherent to running on this machine.
- **Redeploying after an edit:** use `docker compose up -d --build` for the *whole*
  project. If you rebuild only the `todo` service, you must also
  `docker compose up -d --force-recreate todo-ts` — recreating the app container gives it
  a new network namespace and the sidecar has to rejoin it.
