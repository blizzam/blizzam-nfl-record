// Reads the Blizzam NFL Model's numbers from blizzam.com and writes this week's and last week's files.
//
//   node fetch.mjs
//
// It writes only a whole, good answer. A read that failed, an answer with no numbers when they are due, a field this
// record does not carry, or a game or a number gone missing stops that week with its files left as they were, and the run
// ends red. Once a game is near its kickoff, its number on file never changes: only the score and the grade are added.
//
// GitHub can start a scheduled run hours late, or not at all. So the job comes twice an hour and makes the read that is owed,
// once: last-read.json says which one was made last and when the next is due. A run by hand always reads.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SITE = "https://blizzam.com/api/public/model/week/";
const SEASON = 2026, WEEK_ONE = "2026-09-08"; // Week 1's Tuesday
// The four playoff rounds are the weeks after 18.
const ROUNDS = { 19: "Wild Card", 20: "Divisional", 21: "Conference championships", 22: "Super Bowl" }, LAST_WEEK = 22;
const weekName = (n) => ROUNDS[n] ?? `Week ${n}`;
export const FIRST_POSTED = 16; // the weeks before it went in together, from stored builds
const DUE_HOUR = 13; // Tuesday 1 PM Pacific: from then on, a week with no numbers is a fault
const PACIFIC = "America/Los_Angeles", LAST_READ = "last-read.json";
// When the numbers are read, Pacific: a weekday (0 is Sunday) and a time.
export const READS_AT = [
  [2, "06:07"], [2, "13:37"], // last week's finals; this week's first numbers, and Monday night's final
  [3, "09:07"],
  [4, "09:07"], [4, "11:07"], [4, "15:37"], // the last one before Thursday night
  [6, "03:07"], [6, "08:07"], // before the day's first kickoff
  [0, "03:07"], [0, "08:07"],
];
const LOCK_MS = 10 * 60_000; // a number counts as posted before kickoff only if it is written this long before it

export const FIELDS = ["home", "away", "kickoff", "predicted_home_margin", "built_at", "home_score", "away_score", "error",
  "straight_up", "note"];
export const LATE = "posted after kickoff";

// The club names ThePredictionTracker uses.
export const TRACKER_NAMES = {
  ARI: "Arizona", ATL: "Atlanta", BAL: "Baltimore", BUF: "Buffalo", CAR: "Carolina", CHI: "Chicago", CIN: "Cincinnati",
  CLE: "Cleveland", DAL: "Dallas", DEN: "Denver", DET: "Detroit", GB: "Green Bay", HOU: "Houston", IND: "Indianapolis",
  JAX: "Jacksonville", KC: "Kansas City", LAC: "LA Chargers", LAR: "LA Rams", LV: "Las Vegas", MIA: "Miami", MIN: "Minnesota",
  NE: "New England", NO: "New Orleans", NYG: "N.Y. Giants", NYJ: "N.Y. Jets", PHI: "Philadelphia", PIT: "Pittsburgh",
  SEA: "Seattle", SF: "San Francisco", TB: "Tampa Bay", TEN: "Tennessee", WAS: "Washington",
};

const id = (g) => `${g.away} at ${g.home}`;
const near = (g, now) => Date.parse(g.kickoff) - LOCK_MS <= now;
const inZone = (t, timeZone, more) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", ...more }).formatToParts(t).map((p) => [p.type, p.value]));

const stamp = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
/** A Pacific day and time as a moment: 8 hours behind UTC, 7 in summer. */
const momentOf = (day, time) => {
  const at = Date.parse(`${day}T${time}:00Z`) + 8 * 3_600_000;
  return inZone(at, PACIFIC).hour === time.slice(0, 2) ? at : at - 3_600_000;
};

/** The weeks this run reads, last week's (for its finals) and this one's, and whether each one's numbers are due. */
export function weeksAt(now) {
  const p = inZone(now, PACIFIC);
  const days = Math.round((Date.parse(`${p.year}-${p.month}-${p.day}`) - Date.parse(WEEK_ONE)) / 86_400_000);
  const n = Math.floor(days / 7) + 1, week = Math.min(n, LAST_WEEK);
  if (n > LAST_WEEK + 2) return []; // the Super Bowl is played in the second week after its Tuesday, and graded in the third
  return [week - 1, week].filter((w) => w >= FIRST_POSTED)
    .map((w) => ({ week: w, due: w < n || days % 7 > 0 || Number(p.hour) >= DUE_HOUR }));
}

/** The newest of those times at or before now: "2026-12-24 09:07". */
export function lastOf(now) {
  const p = inZone(now, PACIFIC), today = Date.parse(`${p.year}-${p.month}-${p.day}`), clock = `${p.hour}:${p.minute}`;
  for (let back = 0; ; back++) {
    const day = new Date(today - back * 86_400_000);
    const at = READS_AT.filter(([d, t]) => d === day.getUTCDay() && (back || t <= clock)).map(([, t]) => t).sort().at(-1);
    if (at) return `${day.toISOString().slice(0, 10)} ${at}`;
  }
}

/** When the next of them is due, after now. */
export function nextOf(now) {
  const p = inZone(now, PACIFIC), today = Date.parse(`${p.year}-${p.month}-${p.day}`);
  for (let on = 0; ; on++) {
    const day = new Date(today + on * 86_400_000);
    const at = READS_AT.filter(([d]) => d === day.getUTCDay()).map(([, t]) => momentOf(day.toISOString().slice(0, 10), t)).filter((m) => m > now).sort((a, b) => a - b)[0];
    if (at) return at;
  }
}

async function read(url, waitMs) {
  let why = "";
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, waitMs));
    try {
      const r = await fetch(url, { headers: { "user-agent": "blizzam-nfl-record" }, signal: AbortSignal.timeout(30_000) });
      const text = await r.text();
      if (r.ok) return JSON.parse(text);
      why = `it answered ${r.status}`;
    } catch (e) {
      why = e.message;
    }
  }
  throw new Error(`the site could not be read: ${why}`);
}

/** Stops on an answer that is not this week's, or whose games carry any field but this record's own. */
export function hold(answer, season, week) {
  const same = (o, want) => JSON.stringify(Object.keys(o ?? {}).sort()) === JSON.stringify([...want].sort());
  if (!same(answer, ["season", "week", "note", "games"]) || !Array.isArray(answer.games)) throw new Error("the answer is not a week of games");
  if (answer.season !== season || answer.week !== week) throw new Error(`the answer is ${answer.season} ${weekName(answer.week)}'s`);
  for (const g of answer.games) {
    if (!same(g, FIELDS)) throw new Error(`a game's fields are ${Object.keys(g ?? {}).join(", ")}`);
    if (!TRACKER_NAMES[g.home] || !TRACKER_NAMES[g.away] || !Number.isFinite(Date.parse(g.kickoff))) throw new Error("a game has no clubs or no kickoff");
    const m = g.predicted_home_margin;
    if (m === null ? !g.note : !Number.isFinite(m) || !(Date.parse(g.built_at) < Date.parse(g.kickoff))) throw new Error(`${id(g)} has no good number, and nothing says why`);
  }
}

/** A final graded on a predicted margin: the points it missed by, and whether it had the winner. */
export function graded(g) {
  const m = g.predicted_home_margin, won = g.home_score === null ? null : g.home_score - g.away_score;
  if (m === null || won === null) return { ...g, error: null, straight_up: null };
  return { ...g, error: Math.round(Math.abs(m - won) * 100) / 100,
    straight_up: won === 0 ? "tie" : m === 0 ? "no pick" : m > 0 === won > 0 ? "right" : "wrong" };
}

/** The week's file after this answer. Null: no numbers yet, and none due. Throws rather than lose anything on file. */
export function merge(file, answer, now, due) {
  const next = new Map(answer.games.map((g) => [id(g), g]));
  for (const old of file?.games ?? []) {
    const g = next.get(id(old));
    if (!g) throw new Error(`${id(old)} is on file and not in the answer`);
    if (old.predicted_home_margin !== null && g.predicted_home_margin === null && !near(g, now)) throw new Error(`${id(old)} has a number on file and none in the answer`);
    if (old.home_score !== null && g.home_score === null) throw new Error(`${id(old)} has a final score on file and none in the answer`);
  }
  if (!answer.games.some((g) => g.predicted_home_margin !== null)) {
    if (file || due) throw new Error(`the answer has no numbers${answer.note ? ` ("${answer.note}")` : ""}`);
    return null;
  }
  const was = new Map((file?.games ?? []).map((g) => [id(g), g]));
  return { ...answer, games: answer.games.map((g) => {
    if (!near(g, now)) return g;
    const old = was.get(id(g));
    if (old && old.predicted_home_margin !== null) return graded({ ...g, predicted_home_margin: old.predicted_home_margin, built_at: old.built_at, note: old.note });
    return g.predicted_home_margin === null ? g : { ...g, note: LATE };
  }) };
}

const cell = (v) => v === null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v);
const csvOf = (games) => [FIELDS, ...games.map((g) => FIELDS.map((k) => g[k]))].map((r) => r.map(cell).join(",") + "\n").join("");

/** To one decimal, a half away from zero, never "-0.0". */
export function tenth(margin) {
  const n = Math.floor((Math.abs(Math.round(margin * 100)) + 5) / 10);
  return `${margin < 0 && n ? "-" : ""}${Math.floor(n / 10)}.${n % 10}`;
}

/** The week in ThePredictionTracker's layout, as CSV and as text: home, visitor, kickoff (ET), prediction. */
export function trackerOf(doc) {
  const games = doc.games.filter((g) => g.predicted_home_margin !== null);
  const rows = games.map((g) => {
    const e = inZone(Date.parse(g.kickoff), "America/New_York");
    return [TRACKER_NAMES[g.home], TRACKER_NAMES[g.away], `${e.year}-${e.month}-${e.day} ${e.hour}:${e.minute}`, tenth(g.predicted_home_margin)];
  }).sort((a, b) => a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : a[0] < b[0] ? -1 : 1);
  const heads = ["Home", "Visitor", "Kickoff (ET)", "Prediction"];
  const w = heads.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r) => r.map((c, i) => i === 3 ? c.padStart(w[i]) : c.padEnd(w[i])).join(" | ");
  const b = inZone(Math.max(...games.map((g) => Date.parse(g.built_at))), "America/New_York", { weekday: "short", month: "short", day: "numeric" });
  return {
    csv: ["home,visitor,kickoff_et,predicted_home_margin", ...rows.map((r) => r.join(","))].join("\n") + "\n",
    text: [`Blizzam NFL Model, ${doc.season} ${weekName(doc.week)}: predicted home margin`,
      `Built ${b.weekday} ${b.month} ${b.day}, ${b.year} ${b.hour}:${b.minute} ET. Positive: the home team wins by that many points.`, "",
      line(heads), w.map((n) => "-".repeat(n)).join("-+-"), ...rows.map(line)].join("\n") + "\n",
  };
}

const absent = (e) => { if (e.code === "ENOENT") return null; throw e; };
/** Writes a file whole or not at all; 0 where it already says this. */
async function put(path, text) {
  if (await readFile(path, "utf8").catch(absent) === text) return 0;
  await writeFile(`${path}.new`, text);
  await rename(`${path}.new`, path);
  return 1;
}

const pathOf = (root, season, week) => join(root, String(season), `week-${String(week).padStart(2, "0")}`);
/** A week's table as CSV and JSON and, given, the tracker's two files beside them. How many of them changed. */
export async function save(root, doc, tracker = null) {
  const base = pathOf(root, doc.season, doc.week);
  await mkdir(join(root, String(doc.season)), { recursive: true });
  let wrote = await put(`${base}.csv`, csvOf(doc.games)) + await put(`${base}.json`, JSON.stringify(doc, null, 1) + "\n");
  if (tracker) wrote += await put(`${base}-tracker.csv`, tracker.csv) + await put(`${base}-tracker.txt`, tracker.text);
  return wrote;
}

/** One week read, held and written. Says what it did, or throws with every file as it was. */
export async function week(n, { due = true, now = Date.now(), site = SITE, root = ".", waitMs = 20_000 } = {}) {
  const file = await readFile(`${pathOf(root, SEASON, n)}.json`, "utf8").then(JSON.parse, absent);
  const answer = await read(`${site}${n}`, waitMs);
  hold(answer, SEASON, n);
  const doc = merge(file, answer, now, due);
  if (!doc) return "its numbers are not posted yet, so nothing was written";
  // The tracker's file is for a week not yet begun, so it stops at the first kickoff.
  const wrote = await save(root, doc, doc.games.some((g) => near(g, now)) ? null : trackerOf(doc));
  const has = (k) => doc.games.filter((g) => g[k] !== null).length;
  return `${doc.games.length} games, ${has("predicted_home_margin")} with a number, ${has("home_score")} final; ${wrote ? `${wrote} files written` : "no change"}`;
}

/**
 * This run's weeks; how many of them failed. On its schedule it reads only where a read is owed.
 * @param {{ now?: number, say?: (line: string) => void, scheduled?: boolean, site?: string, root?: string, waitMs?: number }} [options]
 */
export async function run({ now = Date.now(), say = console.log, scheduled = false, root = ".", ...more } = {}) {
  const weeks = weeksAt(now);
  if (!weeks.length) {
    say("No week of the season to read.");
    return 0;
  }
  const at = lastOf(now), path = join(root, LAST_READ);
  const had = await readFile(path, "utf8").then(JSON.parse).catch(() => null); // one that can't be read owes the read
  if (scheduled && had?.read_for >= at) {
    say(`Nothing is owed: the ${at} Pacific read was made at ${had.made_at}.`);
    return 0;
  }
  let failed = 0;
  for (const { week: n, due } of weeks) {
    try {
      say(`${weekName(n)}: ${await week(n, { ...more, root, now, due })}`);
    } catch (e) {
      failed++;
      say(`::error::${weekName(n)} was not written: ${e.message}`);
    }
  }
  // Only a whole read counts as made: after a red one the next run tries again.
  if (!failed) await put(path, `${JSON.stringify({ read_for: at, zone: PACIFIC, made_at: stamp(now), next_read: stamp(nextOf(now)) }, null, 1)}\n`);
  return failed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = (await run({ scheduled: process.env.GITHUB_EVENT_NAME === "schedule" })) ? 1 : 0;
