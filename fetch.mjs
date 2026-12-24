// Reads the Blizzam NFL Model's numbers from blizzam.com, writes this week's and last week's files, then the page's tables.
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

const HOME = "https://blizzam.com", SITE = `${HOME}/api/public/model/week/`;
const SEASON = 2026, WEEK_ONE = "2026-09-08"; // Week 1's Tuesday
// The four playoff rounds are the weeks after 18.
const ROUNDS = { 19: "Wild Card", 20: "Divisional", 21: "Conference championships", 22: "Super Bowl" }, LAST_WEEK = 22;
const weekName = (n) => ROUNDS[n] ?? `Week ${n}`;
export const FIRST_POSTED = 16; // the record's first week
const DUE_HOUR = 13; // Tuesday 1 PM Pacific: from then on, a week with no numbers is a fault
const PACIFIC = "America/Los_Angeles", LAST_READ = "last-read.json";
// When the numbers are read, Pacific: a weekday (0 is Sunday), a time, and the column that keeps the number read then.
export const READS_AT = [
  [2, "06:07"], // last week's finals
  [2, "13:37", "tuesday"], // this week's first numbers
  [4, "11:07", "thursday"],
  [6, "09:37", "saturday"],
];
// And by the kickoffs on file: once for each kickoff time, from this long before it, and that morning in case it is missed.
export const CLOSE_MS = 75 * 60_000, GAME_DAY = "08:07";
const LOCK_MS = 10 * 60_000; // a number counts as posted before kickoff only if it is written this long before it
const DAY_MS = 86_400_000;

export const FIELDS = ["home", "away", "kickoff", "predicted_home_margin", "built_at", "home_score", "away_score", "error",
  "straight_up", "note"];
// A week's files carry four more, beside the newest number: what it was at each of those reads and at the one before kickoff.
export const MOMENTS = [...READS_AT.map(([, , name]) => name).filter(Boolean), "close"];
const COLUMNS = FIELDS.flatMap((k) => k === "predicted_home_margin" ? [k, ...MOMENTS] : [k]);
export const LATE = "posted after kickoff";

// The club names ThePredictionTracker uses.
export const TRACKER_NAMES = {
  ARI: "Arizona", ATL: "Atlanta", BAL: "Baltimore", BUF: "Buffalo", CAR: "Carolina", CHI: "Chicago", CIN: "Cincinnati",
  CLE: "Cleveland", DAL: "Dallas", DEN: "Denver", DET: "Detroit", GB: "Green Bay", HOU: "Houston", IND: "Indianapolis",
  JAX: "Jacksonville", KC: "Kansas City", LAC: "LA Chargers", LAR: "LA Rams", LV: "Las Vegas", MIA: "Miami", MIN: "Minnesota",
  NE: "New England", NO: "New Orleans", NYG: "N.Y. Giants", NYJ: "N.Y. Jets", PHI: "Philadelphia", PIT: "Pittsburgh",
  SEA: "Seattle", SF: "San Francisco", TB: "Tampa Bay", TEN: "Tennessee", WAS: "Washington",
};

// A club as the page names it, and the one whose code on the site isn't this record's.
export const NICKNAMES = {
  ARI: "Cardinals", ATL: "Falcons", BAL: "Ravens", BUF: "Bills", CAR: "Panthers", CHI: "Bears", CIN: "Bengals",
  CLE: "Browns", DAL: "Cowboys", DEN: "Broncos", DET: "Lions", GB: "Packers", HOU: "Texans", IND: "Colts",
  JAX: "Jaguars", KC: "Chiefs", LAC: "Chargers", LAR: "Rams", LV: "Raiders", MIA: "Dolphins", MIN: "Vikings",
  NE: "Patriots", NO: "Saints", NYG: "Giants", NYJ: "Jets", PHI: "Eagles", PIT: "Steelers",
  SEA: "Seahawks", SF: "49ers", TB: "Buccaneers", TEN: "Titans", WAS: "Commanders",
};
const siteCode = (c) => c === "LAR" ? "LA" : c;

const id = (g) => `${g.away} at ${g.home}`;
const near = (g, now) => Date.parse(g.kickoff) - LOCK_MS <= now;
const inZone = (t, timeZone, more) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", ...more }).formatToParts(t).map((p) => [p.type, p.value]));

const pacific = (t) => { const p = inZone(t, PACIFIC); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; };
/** Days since Week 1's Tuesday, Pacific. */
const dayOf = (t) => Math.round((Date.parse(pacific(t).slice(0, 10)) - Date.parse(WEEK_ONE)) / DAY_MS);
const stamp = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
/** A Pacific day and time as a moment: 8 hours behind UTC, 7 in summer. */
const momentOf = (day, time) => {
  const at = Date.parse(`${day}T${time}:00Z`) + 8 * 3_600_000;
  return inZone(at, PACIFIC).hour === time.slice(0, 2) ? at : at - 3_600_000;
};

/** The weeks this run reads, last week's (for its finals) and this one's, and whether each one's numbers are due. */
export function weeksAt(now) {
  const days = dayOf(now), hour = Number(pacific(now).slice(11, 13));
  const n = Math.floor(days / 7) + 1, week = Math.min(n, LAST_WEEK);
  if (n > LAST_WEEK + 2) return []; // the Super Bowl is played in the second week after its Tuesday, and graded in the third
  return [week - 1, week].filter((w) => w >= FIRST_POSTED)
    .map((w) => ({ week: w, due: w < n || days % 7 > 0 || hour >= DUE_HOUR }));
}

/** Every read due from one moment to another, oldest first, for the kickoffs on file. */
function dueTimes(from, to, kickoffs) {
  const day = (t) => pacific(t).slice(0, 10), games = new Set(kickoffs.map(day)), out = kickoffs.map((k) => k - CLOSE_MS);
  for (let t = Date.parse(day(from)); t <= Date.parse(day(to)); t += DAY_MS) {
    const d = new Date(t).toISOString().slice(0, 10);
    for (const [weekday, time] of READS_AT) if (weekday === new Date(t).getUTCDay()) out.push(momentOf(d, time));
    if (games.has(d)) out.push(momentOf(d, GAME_DAY));
  }
  return out.filter((t) => t >= from && t <= to).sort((a, b) => a - b);
}
/** The newest read due by now, Pacific: "2026-12-24 16:00". */
export const lastOf = (now, kickoffs = []) => pacific(dueTimes(now - 7 * DAY_MS, now, kickoffs).at(-1));
/** When the next one is due, after now. */
export const nextOf = (now, kickoffs = []) => dueTimes(now + 1, now + 7 * DAY_MS, kickoffs)[0];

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

/**
 * The columns a read at `now` fills for a game: its week's own Tuesday, Thursday or Saturday, from that day's time to midnight,
 * and the close, from 75 minutes before its kickoff. Each is filled once; a read never made leaves its own empty.
 */
const momentsAt = (g, week, now) => [
  ...READS_AT.filter(([weekday, time, name]) => name && dayOf(now) === (week - 1) * 7 + weekday - 2 && pacific(now).slice(11) >= time).map(([, , name]) => name),
  ...(Date.parse(g.kickoff) - CLOSE_MS <= now ? ["close"] : []),
];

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
  return { ...answer, games: answer.games.map((game) => {
    const old = was.get(id(game));
    const g = Object.fromEntries(COLUMNS.map((k) => [k, MOMENTS.includes(k) ? old?.[k] ?? null : game[k]]));
    if (!near(g, now)) {
      for (const k of momentsAt(g, answer.week, now)) g[k] ??= g.predicted_home_margin;
      return g;
    }
    if (old && old.predicted_home_margin !== null) return graded({ ...g, predicted_home_margin: old.predicted_home_margin, built_at: old.built_at, note: old.note });
    return g.predicted_home_margin === null ? g : { ...g, note: LATE };
  }) };
}

const cell = (v) => v === null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v);
const csvOf = (games) => [COLUMNS, ...games.map((g) => COLUMNS.map((k) => g[k]))].map((r) => r.map(cell).join(",") + "\n").join("");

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

const two = (n) => String(n).padStart(2, "0");
const pathOf = (root, season, week) => join(root, String(season), `week-${two(week)}`);
const onFile = (root, week) => readFile(`${pathOf(root, SEASON, week)}.json`, "utf8").then(JSON.parse, absent);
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
  const file = await onFile(root, n);
  const answer = await read(`${site}${n}`, waitMs);
  hold(answer, SEASON, n);
  const doc = merge(file, answer, now, due);
  if (!doc) return "its numbers are not posted yet, so nothing was written";
  // The tracker's file is for a week not yet begun, so it stops at the first kickoff.
  const wrote = await save(root, doc, doc.games.some((g) => near(g, now)) ? null : trackerOf(doc));
  const has = (k) => doc.games.filter((g) => g[k] !== null).length;
  return `${doc.games.length} games, ${has("predicted_home_margin")} with a number, ${has("home_score")} final; ${wrote ? `${wrote} files written` : "no change"}`;
}

/** The Model's number in words: "Texans by 7", to one decimal at most. */
export function says(g) {
  const m = g.predicted_home_margin;
  if (m === null) return "No number";
  const n = tenth(Math.abs(m)).replace(/\.0$/, "");
  return `${n === "0" ? "Even" : `${NICKNAMES[m > 0 ? g.home : g.away]} by ${n}`}${g.note === LATE ? ` (${LATE})` : ""}`;
}

/** A week's finals against the numbers posted in time: the winners it had, of how many, and its average miss. Null before the first. */
export function resultOf(doc) {
  const done = doc.games.filter((g) => g.error !== null && g.note !== LATE), had = (v) => done.filter((g) => g.straight_up === v).length;
  return done.length ? { picked: `${had("right")} of ${had("right") + had("wrong")}`, miss: tenth(done.reduce((s, g) => s + g.error, 0) / done.length) } : null;
}

const PAGE = "README.md", FROM = "<!-- fetch.mjs writes from here -->", TO = "<!-- to here -->";
const table = (heads, rows) => [heads, heads.map(() => "---"), ...rows].map((r) => `| ${r.join(" | ")} |`);
/** The page's own part: the newest week's numbers, the results and where to check them. Nothing outside its two marks changes. */
export async function page(root, now) {
  const weeks = [];
  for (let n = FIRST_POSTED; n <= LAST_WEEK; n++) weeks.push(await onFile(root, n));
  const docs = weeks.filter(Boolean), doc = docs.at(-1), path = join(root, PAGE);
  if (!doc) return 0; // before the season's first numbers
  const [before, ours, ...more] = (await readFile(path, "utf8")).split(FROM), [, after, ...rest] = (ours ?? "").split(TO);
  if (after === undefined || more.length || rest.length) throw new Error(`${PAGE} has lost the marks its tables go between`);
  const et = (t, how) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", ...how }).format(t).replace(/\u202f/g, " ");
  const clock = { hour: "numeric", minute: "2-digit" }, day = et(now, { weekday: "short", month: "short", day: "numeric" }).replace(",", "");
  const games = doc.games.map((g) => ({ ...g, at: Date.parse(g.kickoff) })).sort((a, b) => a.at - b.at || (a.home < b.home ? -1 : 1));
  const results = docs.map((d) => [d, resultOf(d)]).filter(([, r]) => r);
  return put(path, [`${before}${FROM}`, "", `## ${weekName(doc.week)}`, "",
    ...table(["Kickoff (ET)", "Game", "The Model says"], games.map((g) => [et(g.at, { weekday: "short", ...clock }),
      `[${NICKNAMES[g.away]} at ${NICKNAMES[g.home]}](${HOME}/h2h/${doc.season}_${two(doc.week)}_${siteCode(g.away)}_${siteCode(g.home)})`, says(g)])), "",
    `Updated ${day}, ${et(now, clock)} ET. A number can change until 10 minutes before kickoff. The last one posted is the one we score.`, "",
    "## Results", "",
    ...(results.length ? table(["Week", "Picked the winner", "Average miss (points)"], results.map(([d, r]) => [weekName(d.week), r.picked, r.miss]))
      : ["The first results go up after tonight's game."]), "",
    "## Check us", "",
    `Open [this week's file](${doc.season}/week-${two(doc.week)}.csv) and click **History** to see when each number was posted. We post on`,
    "Tuesday, Thursday and Saturday, and once more about an hour before each kickoff.", "",
    `${TO}${after}`].join("\n"));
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
  // The kickoffs on file, for the reads that go by them. A file that can't be read is its own week's fault, said below.
  const kickoffs = async () => (await Promise.all(weeks.map((w) => onFile(root, w.week).catch(() => null)))).flatMap((d) => d?.games ?? []).map((g) => Date.parse(g.kickoff));
  const at = lastOf(now, await kickoffs()), path = join(root, LAST_READ);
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
  if (failed) return failed;
  await put(path, `${JSON.stringify({ read_for: at, zone: PACIFIC, made_at: stamp(now), next_read: stamp(nextOf(now, await kickoffs())) }, null, 1)}\n`);
  // The page is last: one that can't be written ends the run red, with the week's files and the mark in place.
  try {
    await page(root, now);
  } catch (e) {
    failed++;
    say(`::error::the page was not written: ${e.message}`);
  }
  return failed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = (await run({ scheduled: process.env.GITHUB_EVENT_NAME === "schedule" })) ? 1 : 0;
