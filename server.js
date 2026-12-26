"use strict";

// Grophie's To-Do — tiny dependency-free server.
// Serves index.html and a /api/tasks endpoint backed by a JSON file on a
// mounted volume, so the board is shared and persistent across devices.

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT) || 8080;
const DATA_DIR = process.env.DATA_DIR || "/data";
const DATA_FILE = path.join(DATA_DIR, "tasks.json");
const INDEX_FILE = path.join(__dirname, "index.html");
const MAX_BODY = 1_000_000; // 1 MB cap on writes

// PWA install support ("Add to Home Screen") — inline rather than extra files
// on disk, so the Dockerfile's COPY list doesn't need to grow for two assets.
const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="96" fill="#243528"/>
  <circle cx="256" cy="256" r="180" fill="none" stroke="#F2E7CE" stroke-width="14" opacity="0.35"/>
  <path d="M160 268 L226 334 L360 180" fill="none" stroke="#E0A24B" stroke-width="40" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
const MANIFEST_JSON = JSON.stringify({
  name: "Grophie's To-Do",
  short_name: "To-Do",
  start_url: "/",
  display: "standalone",
  background_color: "#E6E3D9",
  theme_color: "#243528",
  icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
});

// seeded once, on first run, when no data file exists yet
const SEED = {
  categories: [
    { name: "Cats",     color: "var(--riso-pink)"   },
    { name: "Vacation", color: "var(--riso-blue)"   },
    { name: "Work",     color: "var(--riso-purple)" },
    { name: "House",    color: "var(--riso-orange)" },
    { name: "Chores",   color: "var(--riso-green)"  },
    { name: "Life",     color: "var(--riso-yellow)" },
    { name: "Finance",  color: "var(--riso-teal)"   },
  ],
  tasks: [
    { id: "seed-cats",  text: "Buy cat food", category: "Cats",     column: "todo",     createdAt: 1 },
    { id: "seed-work",  text: "Email boss",   category: "Work",     column: "todo",     createdAt: 2 },
    { id: "seed-house", text: "Fix sink",     category: "House",    column: "progress", createdAt: 3 },
    { id: "seed-vacay", text: "Plan trip",    category: "Vacation", column: "review",   createdAt: 4 },
    { id: "seed-groc",  text: "Grocery run",  category: "Chores",   column: "done",     createdAt: 5 },
  ],
};

function ensureData() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    writeTasks(SEED);
    console.log(`Seeded new board at ${DATA_FILE}`);
  }
}

function readTasks() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    if (parsed && Array.isArray(parsed.tasks)) return parsed;
  } catch (e) {
    console.error("Could not read tasks file, returning empty board:", e.message);
  }
  return { tasks: [] };
}

function writeTasks(obj) {
  // write to a temp file then rename — an atomic swap, so a crash mid-write
  // can never leave a half-written tasks.json behind.
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}

// every write bumps the board's revision number. Clients send back the rev
// their edits were based on, so a save made from a stale copy (the other
// phone changed something meanwhile) gets a 409 and is merged client-side
// instead of silently wiping the other person's change.
function revOf(data) { return Number(data && data.rev) || 0; }
function commit(data) {
  data.rev = revOf(data) + 1;
  writeTasks(data);
}

// a recurring task's repeat rule — { amount, unit, mode, day? } or null for a
// one-off task. `day` (1-31) only applies to unit "months", e.g. "the 15th".
function sanitizeRecur(r) {
  if (!r || typeof r !== "object") return null;
  const amount = Math.round(Number(r.amount));
  if (!Number.isFinite(amount) || amount < 1 || amount > 365) return null;
  if (!["days", "weeks", "months"].includes(r.unit)) return null;
  if (!["done", "fixed"].includes(r.mode)) return null;
  const out = { amount, unit: r.unit, mode: r.mode };
  if (r.unit === "months") {
    const day = Math.round(Number(r.day));
    if (Number.isFinite(day) && day >= 1 && day <= 31) out.day = day;
  }
  return out;
}

function sanitize(body) {
  // accept only the shape we expect; ignore anything extra a client sends
  const out = [];
  if (!body || !Array.isArray(body.tasks)) return null;
  for (const t of body.tasks) {
    if (!t || typeof t.id !== "string" || typeof t.text !== "string") continue;
    out.push({
      id: t.id.slice(0, 64),
      text: t.text.slice(0, 2000),
      category: String(t.category || "").slice(0, 40),
      column: String(t.column || "").slice(0, 40),
      who: String(t.who || "").slice(0, 40),
      due: String(t.due || "").slice(0, 20),         // "YYYY-MM-DD" or ""
      createdAt: Number(t.createdAt) || 0,
      notes: String(t.notes || "").slice(0, 20000),
      recur: sanitizeRecur(t.recur),
      starred: t.starred === true,                  // highlighted so it pops on the board
      completedAt: Number(t.completedAt) || 0,       // "done" mode: when it landed in Done
      anchorAt: Number(t.anchorAt) || 0,             // "fixed" mode: last time it fired
      // manual drag-order within a column; fall back to createdAt so an
      // unset order still sorts sensibly instead of tying at 0 — note this
      // must not use `|| ` for the fallback, since a real order of exactly 0
      // (the top item in a reordered column) is falsy and would get
      // silently overwritten by createdAt on every save
      order: Number.isFinite(t.order) ? t.order : (Number(t.createdAt) || 0),
    });
  }
  const result = { tasks: out };

  // user-editable category list (name + color), shared across devices
  if (Array.isArray(body.categories)) {
    const cats = [];
    for (const c of body.categories) {
      if (!c || typeof c.name !== "string" || !c.name.trim()) continue;
      cats.push({
        name: c.name.slice(0, 40),
        color: String(c.color || "").slice(0, 60),
      });
    }
    result.categories = cats;
  }
  return result;
}

// ---- recurring tasks ----
// "done" mode: the clock starts when the task lands in Done, and it pops back
// to To Do once the interval has elapsed since then.
// "fixed" mode: the clock runs on its own schedule from anchorAt regardless of
// column, so it can yank a task back to To Do even mid-progress.
const DAY_MS = 24 * 60 * 60 * 1000;

// step a timestamp forward by calendar months, landing on `day` (clamped to
// the target month's last day) — this is what makes "every month" mean the
// *same date* each time instead of drifting like a flat 30-day add would.
function addCalendarMonths(fromMs, months, day) {
  const d = new Date(fromMs);
  const useDay = day || d.getDate();
  d.setDate(1); // park on the 1st first so setMonth can't skip a month on overflow
  d.setMonth(d.getMonth() + months);
  const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(useDay, daysInMonth));
  return d.getTime();
}

function nextOccurrence(fromMs, recur) {
  if (recur.unit === "months") return addCalendarMonths(fromMs, recur.amount, recur.day);
  const mult = { days: 1, weeks: 7 }[recur.unit];
  return fromMs + recur.amount * mult * DAY_MS;
}

function applyRecurrence(data) {
  const now = Date.now();
  let changed = false;
  for (const t of data.tasks) {
    if (!t.recur) continue;

    if (t.recur.mode === "done") {
      if (t.column === "done" && t.completedAt && now >= nextOccurrence(t.completedAt, t.recur)) {
        t.column = "todo";
        t.completedAt = 0;
        t.createdAt = now; // bump to the top of "date added" sort
        changed = true;
      }
    } else { // "fixed"
      let anchor = t.anchorAt || t.createdAt || now;
      let fired = false;
      let next = nextOccurrence(anchor, t.recur);
      while (now >= next) { anchor = next; next = nextOccurrence(anchor, t.recur); fired = true; }
      if (fired) {
        t.anchorAt = anchor;
        t.column = "todo";
        t.completedAt = 0;
        t.createdAt = now;
        changed = true;
      }
    }
  }
  return changed;
}

function sendJson(res, code, obj) {
  const data = JSON.stringify(obj);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(data);
}

const server = http.createServer((req, res) => {
  const [url, query = ""] = (req.url || "/").split("?");

  // ---- API ----
  if (url === "/api/tasks") {
    if (req.method === "GET") {
      const data = readTasks();
      if (applyRecurrence(data)) commit(data);
      // cheap polling: a client that already has this revision gets a tiny
      // "unchanged" reply instead of the whole board every few seconds
      const have = new URLSearchParams(query).get("rev");
      if (have !== null && Number(have) === revOf(data)) {
        return sendJson(res, 200, { unchanged: true, rev: revOf(data) });
      }
      return sendJson(res, 200, { ...data, rev: revOf(data) });
    }
    if (req.method === "PUT" || req.method === "POST") {
      let body = "";
      let tooBig = false;
      req.on("data", (chunk) => {
        body += chunk;
        if (body.length > MAX_BODY) { tooBig = true; req.destroy(); }
      });
      req.on("end", () => {
        if (tooBig) return sendJson(res, 413, { error: "Board too large" });
        let parsed;
        try { parsed = JSON.parse(body); }
        catch (e) { return sendJson(res, 400, { error: "Invalid JSON" }); }
        const clean = sanitize(parsed);
        if (!clean) return sendJson(res, 400, { error: "Expected { tasks: [...] }" });
        try {
          const cur = readTasks();
          // a recurring task due to flip counts as a change the client hasn't seen
          if (applyRecurrence(cur)) commit(cur);
          // stale base → hand back the current board for the client to merge into.
          // (Clients that don't send baseRev — an old cached page — still get the
          // old last-write-wins behavior rather than being locked out.)
          if (parsed.baseRev !== undefined && Number(parsed.baseRev) !== revOf(cur)) {
            return sendJson(res, 409, { error: "conflict", ...cur, rev: revOf(cur) });
          }
          if (!clean.categories && cur.categories) clean.categories = cur.categories;
          clean.rev = revOf(cur) + 1;
          writeTasks(clean);
          return sendJson(res, 200, { ok: true, rev: clean.rev, count: clean.tasks.length });
        } catch (e) {
          console.error("Write failed:", e.message);
          return sendJson(res, 500, { error: "Could not save" });
        }
      });
      return;
    }
    res.writeHead(405, { "Allow": "GET, PUT" });
    return res.end();
  }

  // ---- static: only the single page ----
  if ((req.method === "GET" || req.method === "HEAD") && (url === "/" || url === "/index.html")) {
    return fs.readFile(INDEX_FILE, (err, buf) => {
      if (err) { res.writeHead(500); return res.end("index.html missing"); }
      // no-cache: always revalidate, so a home-screen copy picks up new versions
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(req.method === "HEAD" ? undefined : buf);
    });
  }

  // ---- PWA install support ----
  if ((req.method === "GET" || req.method === "HEAD") && url === "/icon.svg") {
    res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" });
    return res.end(req.method === "HEAD" ? undefined : ICON_SVG);
  }
  if ((req.method === "GET" || req.method === "HEAD") && url === "/manifest.webmanifest") {
    res.writeHead(200, { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=86400" });
    return res.end(req.method === "HEAD" ? undefined : MANIFEST_JSON);
  }

  // basic health check for container tooling
  if (url === "/healthz") { res.writeHead(200); return res.end(req.method === "HEAD" ? undefined : "ok"); }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

// ---- rolling daily backups ----
// cheap insurance against a bad edit or a wiped volume: one snapshot per
// calendar day, pruned to the last BACKUP_KEEP_DAYS. Piggybacks on the
// recurrence sweep below so it runs even on a day nobody touches the board.
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const BACKUP_KEEP_DAYS = 14;

function backupOnce(data) {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    const file = path.join(BACKUP_DIR, `tasks-${stamp}.json`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(data, null, 2));
    const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith("tasks-")).sort();
    while (files.length > BACKUP_KEEP_DAYS) fs.unlinkSync(path.join(BACKUP_DIR, files.shift()));
  } catch (e) {
    console.error("Backup failed:", e.message);
  }
}

// background sweep so recurring tasks reset even when nobody has the board
// open (a client's own poll also triggers a check, via the GET handler above)
function sweepRecurrence() {
  try {
    const data = readTasks();
    if (applyRecurrence(data)) commit(data);
    backupOnce(data);
  } catch (e) {
    console.error("Recurrence sweep failed:", e.message);
  }
}

ensureData();
sweepRecurrence();
setInterval(sweepRecurrence, 60_000);
server.listen(PORT, () => console.log(`Grophie's To-Do listening on :${PORT}, data in ${DATA_DIR}`));
