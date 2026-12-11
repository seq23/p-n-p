#!/usr/bin/env node
// Porch & Party 901 Facebook group posts: the code half (her ruling 11 Dec 2026, porch-and-party brain:
// "Facebook group posts are fully automatic", posted by Camille in her signed-in Chrome at a human pace,
// only in groups that allow business posts and within each group's rules).
//
// The model reads meaning (each group's rules, each photo, what to say); this file holds structure and
// the safety stops: which groups are due, the weekly cap, which photo, never the same text twice, and the
// log of every post. run.sh calls it between the model steps. Nothing here touches Facebook.
//
//   node groups.mjs needs-survey            exit 0 = the group list is missing or older than survey_every_days
//   node groups.mjs ingest-survey <out>     merge the survey's GROUP lines into groups.json
//   node groups.mjs plan                    write plan.json (the week's slots) or print a NAMED STOP
//   node groups.mjs check-drafts <out>      validate the writer's DRAFT lines; write drafts/<date>.{json,md}
//   node groups.mjs record-post <out> <slot> append the poster's POSTED line to posts.jsonl
//
// Env: PNP_GROUPS_STATE (default ~/.boss-os/pnp-groups), PNP_GROUPS_CONFIG, PNP_GROUPS_PHOTOS (the
// real-work list the Marketplace job keeps), PNP_GROUPS_TODAY (YYYY-MM-DD, Central; run.sh sets it).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export function loadConfig(file = process.env.PNP_GROUPS_CONFIG || path.join(HERE, "../../config/fb-groups.json")) {
  const c = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const k of ["mode", "max_posts_per_week", "min_days_between_posts_in_group", "survey_every_days", "angles"]) {
    if (c[k] === undefined) throw new Error(`config ${file} has no ${k}`);
  }
  if (!["dry", "live"].includes(c.mode)) throw new Error(`config mode must be dry or live, got ${c.mode}`);
  return c;
}

export function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
}
export function weekdayOf(day) {
  return WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()];
}

// ── Lines the model prints: TAG {json} ───────────────────────────────────────────────────────────────
export function taggedLines(text, tag) {
  const out = [];
  for (const raw of String(text).split("\n")) {
    const line = raw.replace(/^[\s`*>-]+/, "");
    if (!line.startsWith(`${tag} `)) continue;
    try { out.push(JSON.parse(line.slice(tag.length + 1).trim())); } catch { out.push({ __bad: line.slice(0, 200) }); }
  }
  return out;
}

export function groupKey(url) {
  const m = /^https:\/\/(?:www\.|m\.)?facebook\.com\/groups\/([^/?#]+)/i.exec(String(url || "").trim());
  return m ? m[1].toLowerCase() : null;
}
const canonicalUrl = (url) => `https://www.facebook.com/groups/${groupKey(url)}/`;

// ── The group list ───────────────────────────────────────────────────────────────────────────────────
export function needsSurvey(list, today, config) {
  if (!list || !Array.isArray(list.groups) || !list.surveyed) return true;
  return daysBetween(list.surveyed, today) >= config.survey_every_days;
}

export function ingestSurvey(list, text, today) {
  const old = new Map((list?.groups || []).map((g) => [groupKey(g.url), g]));
  const groups = []; const bad = [];
  for (const g of taggedLines(text, "GROUP")) {
    const key = groupKey(g.url);
    if (g.__bad || !key || !g.name) { bad.push(g.__bad || JSON.stringify(g).slice(0, 120)); continue; }
    if (groups.some((x) => groupKey(x.url) === key)) continue;
    const weekday = g.promo_weekday ? String(g.promo_weekday).toLowerCase() : null;
    groups.push({
      url: canonicalUrl(g.url),
      name: String(g.name).slice(0, 140),
      local: g.local === true,
      // Only an explicit yes from the model's read of the rules makes a group postable.
      business_posts: ["yes", "no", "unclear"].includes(g.business_posts) ? g.business_posts : "unclear",
      promo_weekday: WEEKDAYS.includes(weekday) ? weekday : null,
      // "the FIRST Friday of each month" = promo_weekday friday + promo_nth 1 (a group in the first survey said exactly this).
      promo_nth: WEEKDAYS.includes(weekday) && [1, 2, 3, 4, 5].includes(g.promo_nth) ? g.promo_nth : null,
      min_days: Number.isFinite(g.min_days) && g.min_days > 0 ? Math.round(g.min_days) : null,
      audience: String(g.audience || "mixed").slice(0, 40),
      rules: String(g.rules || "").slice(0, 300),
      read: today,
      last_post: old.get(key)?.last_post || null,
    });
  }
  return { list: { surveyed: today, groups }, bad };
}

// ── Photos: real work only (the list ~/bin/pnp-real-work.mjs writes for the Marketplace job) ────────
// Line shape: "- <path> | <date> | <photo|clip> | <source> | <ai note> | <caption>". Clips and anything
// marked as touched up with AI are left out. (Her 24 Nov 2026 photo check found most real-job photos
// touched up, including some this list does not mark; the writer never claims a photo is unedited.)
export function readPhotos(text) {
  const out = [];
  for (const line of String(text || "").split("\n")) {
    if (!line.startsWith("- ")) continue;
    const [file, date, kind, source, ai, caption] = line.slice(2).split(" | ").map((s) => (s || "").trim());
    if (kind !== "photo" || !file) continue;
    if (/touched up with ai|made-with-ai/i.test(ai)) continue;
    out.push({ file, date, caption: caption || "" });
  }
  return out;
}

// ── The week's plan ──────────────────────────────────────────────────────────────────────────────────
export function readPosts(text) {
  return String(text || "").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

export function plan({ list, posts, photos, today, config }) {
  const groups = list?.groups || [];
  const lastIn = new Map();
  for (const p of posts) {
    const k = groupKey(p.group_url);
    if (!lastIn.get(k) || p.date > lastIn.get(k)) lastIn.set(k, p.date);
  }
  const weekPosts = posts.filter((p) => daysBetween(p.date, today) < 7).length;
  const room = Math.max(0, config.max_posts_per_week - weekPosts);
  const counts = { groups: groups.length, allow: 0, cooling: 0, other_day: 0, due: 0, week_posts: weekPosts };
  const due = [];
  for (const g of groups) {
    if (g.business_posts !== "yes" || g.local !== true) continue;
    counts.allow++;
    const last = lastIn.get(groupKey(g.url)) || null;
    const gap = Math.max(config.min_days_between_posts_in_group, g.min_days || 0);
    if (last && daysBetween(last, today) < gap) { counts.cooling++; continue; }
    if (g.promo_weekday && g.promo_weekday !== weekdayOf(today)) { counts.other_day++; continue; }
    if (g.promo_nth && Math.ceil(Number(today.slice(8, 10)) / 7) !== g.promo_nth) { counts.other_day++; continue; }
    due.push({ g, last });
  }
  counts.due = due.length;
  if (room === 0) return { stop: "WEEK_CAP_REACHED", counts };
  if (due.length === 0) return { stop: groups.length ? "NO_GROUP_DUE" : "NO_GROUPS_LISTED", counts };
  // Never posted first, then the longest wait; name breaks ties so a rerun picks the same groups.
  due.sort((a, b) => (a.last || "") .localeCompare(b.last || "") || a.g.name.localeCompare(b.g.name));
  const chosen = due.slice(0, room);

  const recentPhotos = new Set(posts.slice(-6).map((p) => p.photo));
  const usedAngles = new Set(); const usedPhotos = new Set(); const slots = [];
  for (const [i, { g }] of chosen.entries()) {
    const mine = posts.filter((p) => groupKey(p.group_url) === groupKey(g.url));
    const lastAngle = mine.length ? mine[mine.length - 1].angle : null;
    const angles = config.angles.map((a) => a.id).filter((id) => id !== lastAngle);
    const byUse = (id) => mine.filter((p) => p.angle === id).length;
    const suggested = [...angles].sort((a, b) => byUse(a) - byUse(b) || Number(usedAngles.has(a)) - Number(usedAngles.has(b)))[0];
    usedAngles.add(suggested);
    const inGroup = new Set(mine.map((p) => p.photo));
    const candidates = photos.filter((p) => !inGroup.has(p.file) && !recentPhotos.has(p.file) && !usedPhotos.has(p.file)).slice(0, 3);
    if (candidates.length === 0) return { stop: "NO_REAL_PHOTO", counts: { ...counts, photos: photos.length } };
    candidates.forEach((p) => usedPhotos.add(p.file));
    slots.push({
      slot: i + 1, group_url: g.url, group_name: g.name, audience: g.audience, rules: g.rules,
      suggested_angle: suggested, allowed_angles: angles, photos: candidates,
      earlier_texts: mine.slice(-3).map((p) => p.text),
    });
  }
  return { today, mode: config.mode, slots, recent_texts: posts.slice(-10).map((p) => p.text), counts };
}

// ── Draft checks: structure and safety only; the meaning is the writer's ─────────────────────────────
const norm = (t) => String(t).toLowerCase().replace(/https?:\/\/\S+/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
function shingles(t) {
  const w = norm(t).split(" "); const s = new Set();
  for (let i = 0; i + 3 <= w.length; i++) s.add(w.slice(i, i + 3).join(" "));
  return s;
}
export function similarity(a, b) {
  const x = shingles(a); const y = shingles(b);
  if (!x.size || !y.size) return norm(a) === norm(b) ? 1 : 0;
  let both = 0; for (const s of x) if (y.has(s)) both++;
  return both / (x.size + y.size - both);
}
export const SAME_TEXT = 0.5;

export function checkDrafts({ planned, text, posts }) {
  const bySlot = new Map(planned.slots.map((s) => [s.slot, s]));
  const ok = []; const rejected = []; const skipped = [];
  for (const s of taggedLines(text, "SKIP")) skipped.push({ slot: s.slot, why: String(s.why || "no reason given").slice(0, 200) });
  const seen = new Set();
  for (const d of taggedLines(text, "DRAFT")) {
    const s = bySlot.get(d.slot);
    const no = (why) => rejected.push({ slot: d.slot ?? null, why });
    if (d.__bad) { no(`unreadable DRAFT line: ${d.__bad}`); continue; }
    if (!s) { no("slot not in this week's plan"); continue; }
    if (seen.has(d.slot)) { no("second draft for the same slot"); continue; }
    if (groupKey(d.group_url) !== groupKey(s.group_url)) { no("group is not the planned group"); continue; }
    if (!s.photos.some((p) => p.file === d.photo)) { no("photo is not one of the slot's real-work candidates"); continue; }
    if (!s.allowed_angles.includes(d.angle)) { no(`angle ${d.angle} not allowed here`); continue; }
    const body = String(d.text || "").trim();
    if (!body) { no("empty text"); continue; }
    if (!/porchandparty901\.com\/request/i.test(body)) { no("no porchandparty901.com/request link"); continue; }
    if (/\(?\b\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}\b/.test(body)) { no("contains a phone number"); continue; }
    if (/\$\s?\d/.test(body)) { no("contains a price"); continue; }
    if (/\bspry\b/i.test(body)) { no("names Spry (the Facebook side never mentions Spry)"); continue; }
    const earlier = [...posts.map((p) => p.text), ...ok.map((o) => o.text)];
    const twin = earlier.find((t) => similarity(t, body) >= SAME_TEXT);
    if (twin !== undefined) { no(`too close to an earlier post ("${String(twin).slice(0, 60)}...")`); continue; }
    seen.add(d.slot);
    ok.push({ slot: s.slot, group_url: s.group_url, group_name: s.group_name, angle: d.angle, photo: d.photo, text: body });
  }
  for (const s of planned.slots) {
    if (!seen.has(s.slot) && !skipped.some((k) => k.slot === s.slot) && !rejected.some((r) => r.slot === s.slot)) {
      rejected.push({ slot: s.slot, why: "the writer returned no DRAFT or SKIP for this slot" });
    }
  }
  return { ok, rejected, skipped };
}

export function draftsMarkdown({ today, mode, checked }) {
  const lines = [`# Facebook group posts, ${today} (${mode === "dry" ? "DRY RUN: nothing was posted" : "live"})`, ""];
  for (const d of checked.ok) {
    lines.push(`## Slot ${d.slot}: ${d.group_name}`, `Group: ${d.group_url}`, `Angle: ${d.angle}`, `Photo: ${d.photo}`, "", ...d.text.split("\n").map((l) => `> ${l}`), "");
  }
  for (const s of checked.skipped) lines.push(`- Slot ${s.slot} skipped by the writer: ${s.why}`);
  for (const r of checked.rejected) lines.push(`- Slot ${r.slot} refused by the checks: ${r.why}`);
  return lines.join("\n") + "\n";
}

export function recordPost({ planned, checkedOk, text, slot, today }) {
  const d = checkedOk.find((x) => x.slot === slot);
  if (!d) return { stop: "POST_NOT_PLANNED", why: `slot ${slot} has no checked draft` };
  const p = taggedLines(text, "POSTED").find((x) => !x.__bad && x.slot === slot);
  if (!p) {
    const skip = taggedLines(text, "SKIP").find((x) => !x.__bad && x.slot === slot);
    // A clear SKIP (rules changed, photo would not attach) is not a post; anything else is unsure.
    if (skip) return { skipped: String(skip.why || "no reason given").slice(0, 200) };
    return { stop: "POST_NOT_CONFIRMED", why: "no POSTED or SKIP line for this slot: it may or may not be up" };
  }
  if (groupKey(p.group_url) !== groupKey(d.group_url)) {
    return { stop: "POST_OUTSIDE_PLAN", why: `posted to ${p.group_url}, planned ${d.group_url}`,
      entry: { date: today, group_url: String(p.group_url || ""), group_name: "(outside the plan)", angle: d.angle, photo: d.photo, text: d.text, link: p.link || null, outside_plan: true } };
  }
  const link = /^https:\/\/(www\.|m\.)?facebook\.com\//.test(String(p.link || "")) ? p.link : null;
  return {
    entry: {
      date: today, group_url: d.group_url, group_name: d.group_name, angle: d.angle, photo: d.photo,
      text: d.text, link, as: p.as === "page" ? "page" : "profile", status: p.status === "pending" ? "pending" : "live",
    },
  };
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────────────
function main(argv) {
  const state = process.env.PNP_GROUPS_STATE || path.join(os.homedir(), ".boss-os/pnp-groups");
  const today = process.env.PNP_GROUPS_TODAY;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today || "")) { console.log("NAMED STOP [NO_DATE] PNP_GROUPS_TODAY is not set"); return 2; }
  const config = loadConfig();
  fs.mkdirSync(path.join(state, "drafts"), { recursive: true });
  const read = (f, d = "") => { try { return fs.readFileSync(f, "utf8"); } catch { return d; } };
  const listFile = path.join(state, "groups.json"); const postsFile = path.join(state, "posts.jsonl");
  const planFile = path.join(state, "plan.json"); const draftsFile = path.join(state, "drafts", `${today}.json`);
  const list = (() => { try { return JSON.parse(read(listFile)); } catch { return null; } })();
  const posts = readPosts(read(postsFile));
  const [cmd, a, b] = argv;
  if (cmd === "needs-survey") return needsSurvey(list, today, config) ? 0 : 1;
  if (cmd === "mode") { console.log(process.env.PNP_GROUPS_MODE || config.mode); return 0; }
  if (cmd === "ingest-survey") {
    const { list: next, bad } = ingestSurvey(list, read(a), today);
    for (const x of bad) console.log(`NOTE [BAD_GROUP_LINE] ${x}`);
    if (next.groups.length === 0) { console.log("NAMED STOP [SURVEY_EMPTY] the survey listed no groups; the old list is kept"); return 3; }
    fs.writeFileSync(listFile, JSON.stringify(next, null, 2) + "\n");
    const yes = next.groups.filter((g) => g.business_posts === "yes" && g.local).length;
    console.log(`groups: OUTPUT ${next.groups.length} groups read, ${yes} local and allow business posts`);
    return 0;
  }
  if (cmd === "plan") {
    const photos = readPhotos(read(process.env.PNP_GROUPS_PHOTOS || path.join(os.homedir(), ".boss-os/pnp-listings/real-work/list.txt")));
    const p = plan({ list, posts, photos, today, config: { ...config, mode: process.env.PNP_GROUPS_MODE || config.mode } });
    if (p.stop) { console.log(`NAMED STOP [${p.stop}] ${JSON.stringify(p.counts)}`); return p.stop === "NO_REAL_PHOTO" || p.stop === "NO_GROUPS_LISTED" ? 3 : 4; }
    fs.writeFileSync(planFile, JSON.stringify(p, null, 2) + "\n");
    console.log(`plan: ${p.slots.length} slots (${p.slots.map((s) => s.group_name).join("; ")})`);
    return 0;
  }
  if (cmd === "check-drafts") {
    const planned = JSON.parse(read(planFile));
    const checked = checkDrafts({ planned, text: read(a), posts });
    fs.writeFileSync(draftsFile, JSON.stringify({ today, mode: planned.mode, ...checked }, null, 2) + "\n");
    fs.writeFileSync(draftsFile.replace(/\.json$/, ".md"), draftsMarkdown({ today, mode: planned.mode, checked }));
    for (const r of checked.rejected) console.log(`NOTE [DRAFT_REFUSED] slot ${r.slot}: ${r.why}`);
    for (const s of checked.skipped) console.log(`NOTE [SLOT_SKIPPED] slot ${s.slot}: ${s.why}`);
    console.log(`drafts: OUTPUT ${checked.ok.length} drafts passed the checks (${draftsFile.replace(/\.json$/, ".md")})`);
    if (checked.ok.length === 0) { console.log(`NAMED STOP [NO_DRAFT_PASSED] ${checked.rejected.length} refused, ${checked.skipped.length} skipped`); return 3; }
    return 0;
  }
  if (cmd === "record-post") {
    const planned = JSON.parse(read(planFile));
    const { ok } = JSON.parse(read(draftsFile));
    const r = recordPost({ planned, checkedOk: ok, text: read(a), slot: Number(b), today });
    if (r.skipped) { console.log(`NOTE [POST_SKIPPED] slot ${b}: ${r.skipped}`); return 5; }
    if (r.entry) {
      // Every post that went up is logged, a wrong one too, so the weekly cap and the no-twice check see it.
      fs.appendFileSync(postsFile, JSON.stringify(r.entry) + "\n");
      if (list) {
        const g = list.groups.find((x) => groupKey(x.url) === groupKey(r.entry.group_url));
        if (g) { g.last_post = today; fs.writeFileSync(listFile, JSON.stringify(list, null, 2) + "\n"); }
      }
    }
    if (r.stop) { console.log(`NAMED STOP [${r.stop}] ${r.why}`); return 3; }
    console.log(`posted: slot ${b} ${r.entry.group_name} ${r.entry.link || "(no link read)"} ${r.entry.status}`);
    return 0;
  }
  console.log("usage: groups.mjs needs-survey|mode|ingest-survey <out>|plan|check-drafts <out>|record-post <out> <slot>");
  return 64;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main(process.argv.slice(2)));
