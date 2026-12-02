// Reads the configured tasksFile (default plan/TASKS.md), git facts, and recent modified paths.
// Read-only; git runs via execFile without a shell.
import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_COMMIT_SIGNATURES, DEFAULT_CONFIG } from "./config.mjs";
import { classifyPath } from "./event-model.mjs";

const TASK_ID_RE = /^(#[0-9]+|[A-Za-z][A-Za-z0-9_.-]*-\d+)$/;
const SEP_CELL_RE = /^:?-{2,}:?$/;
const ACTIVE_EDIT_WINDOW_MS = 20_000;

function buildingForTask(taskId, buildings) {
  let best = null;
  for (const b of buildings) {
    for (const prefix of b.taskPrefixes ?? []) {
      if (taskId.startsWith(prefix) && (!best || prefix.length > best.len)) {
        best = { id: b.id, len: prefix.length };
      }
    }
  }
  if (best) return best.id;
  const fallback = buildings.find((b) => b.id === "town_square");
  return fallback ? fallback.id : (buildings[buildings.length - 1]?.id ?? "town_square");
}

function bucket(statusText) {
  const s = statusText.replace(/[*_`]/g, "").trim().toLowerCase();
  if (s.startsWith("done") || s.startsWith("complete") || s.startsWith("closed")) return "done";
  if (s.startsWith("review")) return "review";
  if (/^(in-progress|in progress|claimed|blocked|doing|wip)/.test(s)) return "inProgress";
  if (/^(todo|to do|open|pending|ready)/.test(s)) return "todo";
  return null;
}

function matchesAnyPrefix(idText, buildings) {
  return buildings.some((b) => (b.taskPrefixes ?? []).some((p) => idText.startsWith(p)));
}

export function parseTasks(markdown, config = DEFAULT_CONFIG) {
  const buildings = config?.buildings ?? DEFAULT_CONFIG.buildings;
  const statusColName = (config?.statusColumn ?? DEFAULT_CONFIG.statusColumn).trim().toLowerCase();
  const out = {};
  for (const b of buildings) out[b.id] = { done: 0, review: 0, inProgress: 0, todo: 0 };

  let statusCol = -1;
  let idCol = 0;

  for (const line of String(markdown ?? "").split(/\r?\n/)) {
    if (!line.trim().startsWith("|")) {
      statusCol = -1;
      continue;
    }
    const cells = line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim());

    if (cells.length === 0) continue;
    if (cells.every((c) => !c || SEP_CELL_RE.test(c))) continue;

    const foundStatus = cells.findIndex((c) => c.toLowerCase() === statusColName);
    const firstLower = cells[0].toLowerCase();
    if (firstLower === "id" || firstLower === "task id" || (foundStatus >= 0 && statusCol < 0)) {
      statusCol = foundStatus;
      const foundId = cells.findIndex((c) => /^(id|task id|key)$/i.test(c));
      idCol = foundId >= 0 ? foundId : 0;
      continue;
    }
    if (statusCol < 0) continue;

    const rawId = (cells[idCol] ?? "").replace(/[*`]/g, "").trim();
    if (!rawId) continue;
    const isTaskId = TASK_ID_RE.test(rawId) || matchesAnyPrefix(rawId, buildings);
    if (!isTaskId) continue;

    const b = bucket(cells[statusCol] ?? "");
    if (b) {
      const target = buildingForTask(rawId, buildings);
      if (out[target]) out[target][b] += 1;
    }
  }
  return out;
}

function sigPatterns(sig) {
  return Array.isArray(sig.patterns) && sig.patterns.length ? sig.patterns : [sig.pattern];
}

/**
 * Parse `git log -20 --format=%h%x09%s` using configured commit signatures (or Co-Authored-By clues).
 */
export function parseGitLog(text, commitSignatures = DEFAULT_COMMIT_SIGNATURES) {
  const sigs = commitSignatures?.length ? commitSignatures : DEFAULT_COMMIT_SIGNATURES;
  const rows = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const i = line.indexOf("\t");
    if (i < 0) continue;
    const subject = line.slice(i + 1).trim();
    const hit = sigs.find((s) => sigPatterns(s).some((p) => subject.includes(p)));
    rows.push({
      hash: line.slice(0, i).trim(),
      subject,
      by: hit ? hit.id : "other",
    });
  }
  return rows;
}

function git(repoRoot, args) {
  return new Promise((resolve) => {
    execFile("git", args, { cwd: repoRoot, timeout: 3000, windowsHide: true }, (err, stdout) =>
      resolve(err ? null : String(stdout)),
    );
  });
}

async function readTasksText(repoRoot, tasksFile) {
  try {
    return await readFile(path.join(repoRoot, tasksFile), "utf8");
  } catch {
    if (tasksFile === DEFAULT_CONFIG.tasksFile) {
      try {
        return await readFile(path.join(repoRoot, "TASKS.md"), "utf8");
      } catch {
        return "";
      }
    }
    return "";
  }
}

async function detectActiveBuildings(repoRoot, statusOut, buildings) {
  if (!statusOut) return [];
  const now = Date.now();
  const active = new Set();
  const lines = statusOut.split(/\r?\n/).slice(0, 20);
  await Promise.all(
    lines.map(async (line) => {
      if (line.length < 4) return;
      const rawPath = line.slice(3).trim().split(" -> ").pop()?.replace(/^"|"$/g, "");
      if (!rawPath) return;
      try {
        const st = await stat(path.join(repoRoot, rawPath));
        if (now - st.mtimeMs <= ACTIVE_EDIT_WINDOW_MS) {
          active.add(classifyPath(rawPath, buildings));
        }
      } catch {
        /* ignore deleted or inaccessible path */
      }
    }),
  );
  return [...active];
}

/** Scan tasks file, git status/history, and active modified files in `repoRoot`. */
export async function scanRepo(repoRoot, config = DEFAULT_CONFIG) {
  const tasksFile = config?.tasksFile ?? DEFAULT_CONFIG.tasksFile;
  const sigs = config?.commitSignatures ?? DEFAULT_COMMIT_SIGNATURES;
  const md = await readTasksText(repoRoot, tasksFile);
  const tasks = parseTasks(md, config);

  const [branchOut, countOut, logOut, sigOut, statusOut] = await Promise.all([
    git(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]),
    git(repoRoot, ["rev-list", "--left-right", "--count", "HEAD...@{u}"]),
    git(repoRoot, ["log", "-20", "--format=%h%x09%s"]),
    git(repoRoot, ["log", "-20", "--format=%cI%x09%s"]),
    git(repoRoot, ["status", "--porcelain"]),
  ]);

  const branch = branchOut ? branchOut.trim() || null : null;
  let ahead = 0;
  let behind = 0;
  const cm = countOut ? /^(\d+)\s+(\d+)/.exec(countOut.trim()) : null;
  if (cm) {
    ahead = Number(cm[1]);
    behind = Number(cm[2]);
  }
  const recent = logOut ? parseGitLog(logOut, sigs) : [];
  const sigLines = sigOut ? sigOut.split(/\r?\n/) : [];
  const newestBySignature = {};
  for (const s of sigs) {
    if (!s.villager) continue;
    const match = sigLines.find((l) => sigPatterns(s).some((p) => l.includes(p)));
    newestBySignature[s.id] = match ? match.split("\t")[0] : null;
  }
  const activeBuildings = await detectActiveBuildings(
    repoRoot,
    statusOut,
    config?.buildings ?? DEFAULT_CONFIG.buildings,
  );

  return {
    tasks,
    branch,
    ahead,
    behind,
    recent,
    newestBySignature,
    newestAntigravityAt: newestBySignature.antigravity ?? null,
    activeBuildings,
  };
}
