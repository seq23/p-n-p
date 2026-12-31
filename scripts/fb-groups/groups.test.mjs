// Tests for the Facebook group posts job: the planner and checks (groups.mjs) and the runner (run.sh)
// with a fake model in place of ai-run. Run: node --test scripts/fb-groups/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { plan, PHOTOS_PER_SLOT, checkDrafts, ingestSurvey, needsSurvey, readPhotos, recordPost, similarity, SAME_TEXT, loadConfig, notedPhoto, playbookFrom } from "./groups.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const config = { ...loadConfig(path.join(HERE, "../../config/fb-groups.json")), mode: "dry", max_posts_per_week: 3 };
const TODAY = "2026-12-11"; // a Friday
const g = (n, extra = {}) => ({ url: `https://www.facebook.com/groups/g${n}/`, name: `Group ${n}`, local: true, business_posts: "yes", promo_weekday: null, min_days: null, audience: "parents", rules: "", ...extra });
const photo = (n, ai = "not marked as AI-edited") => `- /p/photo${n}.jpg | 2026-11-${String(10 + n).padStart(2, "0")} | photo | P&P Studio photo set (checked copy) | ${ai} | set-up ${n}`;
const PHOTOS = readPhotos(["REAL WORK", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => photo(n))].join("\n"));
const post = (n, date, extra = {}) => ({ date, group_url: `https://www.facebook.com/groups/g${n}/`, group_name: `Group ${n}`, angle: "parents", photo: "/p/photo1.jpg", text: `old post ${n} ${date}`, ...extra });

test("the week holds at most max_posts_per_week posts across all groups, rolling 7 days", () => {
  const list = { groups: [1, 2, 3, 4, 5].map((n) => g(n)) };
  assert.equal(plan({ list, posts: [], photos: PHOTOS, today: TODAY, config }).slots.length, 3);
  const one = plan({ list, posts: [post(9, "2026-12-05")], photos: PHOTOS, today: TODAY, config });
  assert.equal(one.slots.length, 2, "a post 6 days ago still counts this week");
  const out = plan({ list, posts: [post(9, "2026-12-04")], photos: PHOTOS, today: TODAY, config });
  assert.equal(out.slots.length, 3, "a post 7 days ago no longer counts");
  const full = plan({ list, posts: [7, 8, 9].map((n) => post(n, "2026-12-10")), photos: PHOTOS, today: TODAY, config });
  assert.equal(full.stop, "WEEK_CAP_REACHED");
});

test("a group rests min days between our posts; its own rules can ask for longer", () => {
  const list = { groups: [g(1), g(2, { min_days: 45 })] };
  const p27 = plan({ list, posts: [post(1, "2026-11-14"), post(2, "2026-11-01")], photos: PHOTOS, today: TODAY, config });
  assert.equal(p27.stop, "NO_GROUP_DUE", "27 days and 40 days are both too soon");
  const p28 = plan({ list, posts: [post(1, "2026-11-13"), post(2, "2026-10-27")], photos: PHOTOS, today: TODAY, config });
  assert.deepEqual(p28.slots.map((s) => s.group_name), ["Group 2", "Group 1"], "28 days and 45 days are due; the longest wait goes first");
});

test("a group still sitting on our last post goes after every group that approves them", () => {
  const list = { groups: [g(1), g(2)] };
  const posts = [post(1, "2026-10-01", { status: "pending" }), post(2, "2026-11-01", { status: "live" })];
  const p = plan({ list, posts, photos: PHOTOS, today: TODAY, config });
  assert.deepEqual(p.slots.map((s) => s.group_name), ["Group 2", "Group 1"], "Group 1 waited longer, but its admins never passed our last post");
  const cleared = plan({ list, posts: [...posts, post(1, "2026-10-20", { status: "live" })], photos: PHOTOS, today: TODAY, config });
  assert.equal(cleared.slots[0].group_name, "Group 1", "a later post that went up clears it");
});

test("only local groups whose rules allow business posts are ever planned", () => {
  const list = { groups: [g(1, { business_posts: "unclear" }), g(2, { business_posts: "no" }), g(3, { local: false }), g(4)] };
  assert.deepEqual(plan({ list, posts: [], photos: PHOTOS, today: TODAY, config }).slots.map((s) => s.group_name), ["Group 4"]);
  assert.equal(plan({ list: { groups: [g(1, { business_posts: "unclear" })] }, posts: [], photos: PHOTOS, today: TODAY, config }).stop, "NO_GROUP_DUE");
  assert.equal(plan({ list: null, posts: [], photos: PHOTOS, today: TODAY, config }).stop, "NO_GROUPS_LISTED");
});

test("a group with a promo weekday is posted in only on that day", () => {
  const list = { groups: [g(1, { promo_weekday: "friday" })] };
  assert.equal(plan({ list, posts: [], photos: PHOTOS, today: "2026-12-11", config }).slots.length, 1);
  assert.equal(plan({ list, posts: [], photos: PHOTOS, today: "2026-12-10", config }).stop, "NO_GROUP_DUE");
  const first = { groups: [g(1, { promo_weekday: "friday", promo_nth: 1 })] };
  assert.equal(plan({ list: first, posts: [], photos: PHOTOS, today: "2026-12-04", config }).slots.length, 1, "4 Dec is the first Friday");
  assert.equal(plan({ list: first, posts: [], photos: PHOTOS, today: "2026-12-11", config }).stop, "NO_GROUP_DUE", "11 Dec is the second Friday");
  assert.equal(plan({ list: first, posts: [], photos: PHOTOS, today: "2027-01-08", config }).stop, "NO_GROUP_DUE", "8 Jan is the second Friday");
  assert.equal(plan({ list: first, posts: [], photos: PHOTOS, today: "2027-01-01", config }).slots.length, 1, "1 Jan is the first Friday");
});

test("photos: real job photos only (none marked touched up with AI, no clips), never one a group has seen, never shared inside a week", () => {
  const listed = readPhotos([photo(1), photo(2, "touched up with AI"), "- /p/clip.mp4 | 2026-11-01 | clip | Studio clip | a Studio clip: carries Studio's Made-with-AI note | x"].join("\n"));
  assert.deepEqual(listed.map((p) => p.file), ["/p/photo1.jpg"]);
  const list = { groups: [g(1), g(2), g(3)] };
  // Six later posts elsewhere push photo2 out of the "last 6 posts" window: only the group's own history can keep it out.
  const later = [7, 8, 10, 11, 12, 13].map((n) => post(n, "2026-10-20", { photo: "/p/photo9.jpg" }));
  const p = plan({ list, posts: [post(1, "2026-09-01", { photo: "/p/photo2.jpg" }), ...later], photos: PHOTOS, today: TODAY, config });
  const all = p.slots.flatMap((s) => s.photos.map((x) => x.file));
  assert.equal(new Set(all).size, all.length, "no photo offered to two slots");
  const solo = plan({ list: { groups: [g(1)] }, posts: [post(1, "2026-09-01", { photo: "/p/photo2.jpg" }), ...later], photos: PHOTOS, today: TODAY, config });
  assert.deepEqual(solo.slots[0].photos.map((x) => x.file), [1, 3, 4, 5, 6, 7, 8].map((n) => `/p/photo${n}.jpg`), "photo2 was already seen in Group 1");
  assert.equal(plan({ list, posts: [], photos: [], today: TODAY, config }).stop, "NO_REAL_PHOTO");
});

test("photos: a slot is offered past the newest three, up to the bound, and no slot is left without", () => {
  const many = readPhotos(Array.from({ length: 30 }, (_, i) => photo(i + 1)).join("\n"));
  const solo = plan({ list: { groups: [g(1)] }, posts: [], photos: many, today: TODAY, config });
  assert.deepEqual(solo.slots[0].photos, many.slice(0, PHOTOS_PER_SLOT), "newest first, and no more than the bound");
  const few = plan({ list: { groups: [g(1), g(2), g(3)] }, posts: [], photos: many.slice(0, 4), today: TODAY, config });
  assert.deepEqual(few.slots.map((s) => s.photos.length), [2, 1, 1]);
  assert.equal(plan({ list: { groups: [g(1), g(2)] }, posts: [], photos: many.slice(0, 1), today: TODAY, config }).stop, "NO_REAL_PHOTO");
});

test("angles: never the one used last in that group; the week spreads across buyer types", () => {
  const list = { groups: [g(1), g(2), g(3)] };
  const p = plan({ list, posts: [post(1, "2026-10-01", { angle: "parents" })], photos: PHOTOS, today: TODAY, config });
  const s1 = p.slots.find((s) => s.group_name === "Group 1");
  assert.ok(!s1.allowed_angles.includes("parents"));
  assert.equal(new Set(p.slots.map((s) => s.suggested_angle)).size, 3);
  assert.deepEqual(config.angles.map((a) => a.buyer).sort(), ["churches", "offices", "parents", "realtors"], "one angle per buyer type on the business map");
});

const TEXT_A = "Planning a first birthday this winter? We set up this balloon column and backdrop for a baby shower last month, then took every piece down after. Memphis, Olive Branch and Southaven. Check your date at porchandparty901.com/request and we reply with a quote.";
const TEXT_B = "Church anniversary coming up? Volunteers have enough on their plates. We bring the decor and the yard games, set them up before service and pack them away after. See what is open at porchandparty901.com/request.";
function planned() {
  return plan({ list: { groups: [g(1), g(2)] }, posts: [], photos: PHOTOS, today: TODAY, config });
}
const draft = (s, text, extra = {}) => `DRAFT ${JSON.stringify({ slot: s.slot, group_url: s.group_url, angle: s.allowed_angles[0], photo: s.photos[0].file, text, ...extra })}`;

test("drafts: two different posts pass; the same text twice never does", () => {
  const p = planned(); const [s1, s2] = p.slots;
  const ok = checkDrafts({ planned: p, text: [draft(s1, TEXT_A), draft(s2, TEXT_B), "RESULT: drafts 2"].join("\n"), posts: [] });
  assert.equal(ok.ok.length, 2); assert.deepEqual(ok.rejected, []);
  const twice = checkDrafts({ planned: p, text: [draft(s1, TEXT_A), draft(s2, TEXT_A)].join("\n"), posts: [] });
  assert.equal(twice.ok.length, 1); assert.match(twice.rejected[0].why, /too close/);
  const again = checkDrafts({ planned: p, text: draft(s1, TEXT_A.replace("last month", "in November")), posts: [{ text: TEXT_A }] });
  assert.equal(again.ok.length, 0, "a lightly reworded old post is still the same post");
  assert.ok(similarity(TEXT_A, TEXT_B) < SAME_TEXT);
});

test("drafts: the safety checks refuse what must never go up", () => {
  const p = planned(); const [s1] = p.slots;
  const why = (text, extra) => checkDrafts({ planned: p, text: draft(s1, text, extra), posts: [] }).rejected[0]?.why || "passed";
  assert.match(why(TEXT_A.replace(" Check your date at porchandparty901.com/request", "")), /request link/);
  assert.match(why(`${TEXT_A} Call 901-555-0123.`), /phone/);
  assert.match(why(`${TEXT_A} From $150.`), /price/);
  assert.match(why(`${TEXT_A} A Spry company.`), /Spry/);
  assert.match(why(TEXT_A, { photo: "/somewhere/stock.jpg" }), /photo/);
  assert.match(why(TEXT_A, { group_url: "https://www.facebook.com/groups/other/" }), /planned group/);
  assert.match(why(TEXT_A, { angle: "nonsense" }), /angle/);
  const none = checkDrafts({ planned: p, text: "RESULT: drafts 0", posts: [] });
  assert.equal(none.rejected.length, 2, "a slot with no draft and no skip is named");
  const skip = checkDrafts({ planned: p, text: `SKIP {"slot":1,"why":"rules: promo only on Saturdays"}`, posts: [] });
  assert.equal(skip.skipped.length, 1);
});

test("survey: only explicit answers count; last post dates survive a re-survey", () => {
  const before = { surveyed: "2026-11-01", groups: [{ ...g(1), last_post: "2026-11-20" }] };
  const text = [
    `GROUP {"url":"https://m.facebook.com/groups/G1/?ref=x","name":"Group 1","local":true,"business_posts":"yes","promo_weekday":"Friday","promo_nth":1,"min_days":30,"audience":"parents","rules":"business posts Fridays"}`,
    `GROUP {"url":"https://www.facebook.com/groups/g5/","name":"Group 5","local":true,"business_posts":"maybe"}`,
    `GROUP {"url":"https://example.com/x","name":"bad"}`,
    "GROUP {not json",
  ].join("\n");
  const { list, bad } = ingestSurvey(before, text, TODAY);
  assert.equal(list.groups.length, 2); assert.equal(bad.length, 2);
  assert.equal(list.groups[0].last_post, "2026-11-20"); assert.equal(list.groups[0].promo_weekday, "friday"); assert.equal(list.groups[0].promo_nth, 1);
  assert.equal(list.groups[1].business_posts, "unclear");
  assert.equal(needsSurvey(null, TODAY, config), true);
  assert.equal(needsSurvey({ surveyed: "2026-11-12", groups: [] }, TODAY, config), false, "29 days old");
  assert.equal(needsSurvey({ surveyed: "2026-11-11", groups: [] }, TODAY, config), true, "30 days old");
});

test("posting: a clear skip is not a post; no confirmation is unsure; the wrong group is logged and stopped", () => {
  const p = planned(); const d = checkDrafts({ planned: p, text: draft(p.slots[0], TEXT_A), posts: [] }).ok;
  assert.ok(recordPost({ planned: p, checkedOk: d, slot: 1, today: TODAY, text: `SKIP {"slot":1,"why":"attach refused"}\nRESULT: posted 0` }).skipped);
  assert.equal(recordPost({ planned: p, checkedOk: d, slot: 1, today: TODAY, text: "RESULT: posted 1" }).stop, "POST_NOT_CONFIRMED");
  const wrong = recordPost({ planned: p, checkedOk: d, slot: 1, today: TODAY, text: `POSTED {"slot":1,"group_url":"https://www.facebook.com/groups/zzz/","link":"https://www.facebook.com/groups/zzz/posts/1"}` });
  assert.equal(wrong.stop, "POST_OUTSIDE_PLAN"); assert.ok(wrong.entry.outside_plan);
  const good = recordPost({ planned: p, checkedOk: d, slot: 1, today: TODAY, text: `POSTED {"slot":1,"group_url":"${p.slots[0].group_url}","link":"https://www.facebook.com/groups/g1/posts/9","as":"page","status":"pending"}` });
  assert.equal(good.entry.status, "pending"); assert.equal(good.entry.text, TEXT_A, "the log holds the checked text");
});

// ── The runner, end to end, with a fake model ───────────────────────────────────────────────────────
const FAKE = `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2); const out = args[args.indexOf("--out") + 1];
const prompt = fs.readFileSync(0, "utf8"); const dir = process.env.FAKE_DIR;
const n = Number(fs.existsSync(dir + "/calls") ? fs.readFileSync(dir + "/calls", "utf8") : 0) + 1; fs.writeFileSync(dir + "/calls", String(n));
const phase = prompt.includes("the group survey") ? "survey" : prompt.includes("write this week") ? "write" : "post";
fs.appendFileSync(dir + "/phases", phase + "\\n");
const script = JSON.parse(process.env.FAKE_SCRIPT || "{}");
const say = (t) => fs.appendFileSync(out, t + "\\n");
const step = (script[phase] || [])[Number(fs.existsSync(dir + "/" + phase) ? fs.readFileSync(dir + "/" + phase, "utf8") : 0)];
fs.writeFileSync(dir + "/" + phase, String(Number(fs.existsSync(dir + "/" + phase) ? fs.readFileSync(dir + "/" + phase, "utf8") : 0) + 1));
if (step === "silent") process.exit(1);
if (step && step.startsWith("STOP")) { say(step); process.exit(0); }
if (phase === "survey") { say('GROUP {"url":"https://www.facebook.com/groups/moms901/","name":"Memphis Moms","local":true,"business_posts":"yes","audience":"parents"}'); say('GROUP {"url":"https://www.facebook.com/groups/church/","name":"Cordova Church Folks","local":true,"business_posts":"yes","audience":"church"}'); say("RESULT: surveyed 2"); }
if (phase === "write" && step === "refused") { say('DRAFT {"slot":1,"text":"no link"}'); say("RESULT: drafts 1"); process.exit(0); }
if (phase === "write") {
  const plan = JSON.parse(prompt.slice(prompt.indexOf("{", prompt.lastIndexOf("WEEK PLAN ("))));
  const texts = ${JSON.stringify([TEXT_A, TEXT_B])};
  const rejects = JSON.parse(process.env.FAKE_REJECT || "[]"); let drafted = 0; // photos this writer will not pass
  plan.slots.forEach((s, i) => {
    const pick = s.photos.find((p) => !rejects.includes(p.file));
    if (!pick) return say("SKIP " + JSON.stringify({ slot: s.slot, why: "no photo passed" }));
    drafted++;
    say("DRAFT " + JSON.stringify({ slot: s.slot, group_url: s.group_url, angle: s.suggested_angle, photo: pick.file, text: texts[i] }));
  });
  say("RESULT: drafts " + drafted);
}
if (phase === "post") {
  fs.appendFileSync(dir + "/postprompts", prompt + "\\u0000");
  const d = JSON.parse(prompt.slice(prompt.indexOf("{", prompt.lastIndexOf("THE ONE POST"))));
  if (step === "unconfirmed") { say("RESULT: posted 1"); process.exit(0); }
  say("POSTED " + JSON.stringify({ slot: d.slot, group_url: d.group_url, link: d.group_url + "posts/1", as: "page", status: "live" })); say("RESULT: posted 1");
}
`;

// Stands in for ~/bin/pov-gates.mjs with its real contract: send-gates writes a record and exits 0/1/75; the check passes
// only the exact post the record was made for. GATES_SCRIPT says what each call to send-gates does (default: pass).
const FAKE_GATES = `
const fs = require("fs"); const [cmd, ...a] = process.argv.slice(2); const opt = (k) => a[a.indexOf(k) + 1];
const post = JSON.parse(fs.readFileSync(opt("--file"), "utf8")); const hash = JSON.stringify([post.text, post.photo, post.dest]);
if (cmd === "send-gates-check") {
  const rec = JSON.parse(fs.readFileSync(opt("--record"), "utf8"));
  if (rec.verdict === "PASS" && rec.hash === hash) process.exit(0);
  console.log("SEND GATES: HELD — the text, photo or place changed after the gates passed"); process.exit(1);
}
const log = process.env.FAKE_DIR + "/gated"; const n = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\\n").length : 0;
fs.appendFileSync(log, JSON.stringify(post) + "\\n");
const step = JSON.parse(process.env.GATES_SCRIPT || "[]")[n];
if (step === "crash") { console.error("boom"); process.exit(1); }
const out = (r) => fs.writeFileSync(opt("--out"), JSON.stringify({ hash, at: "2026-12-11T17:00:00Z", ...r }));
if (step === "hold") { out({ verdict: "HELD", why: "legal: it guarantees a result", gates: [{ gate: "legal", verdict: "hold", why: "it guarantees a result" }] }); process.exit(1); }
if (step === "unknown") { out({ verdict: "UNKNOWN", why: "buyer: the model did not answer", gates: [] }); process.exit(75); }
out({ verdict: "PASS", why: "all", gates: ["expert", "quality", "buyer", "legal"].map((gate) => ({ gate, verdict: "pass", why: "fine" })) });
if (step === "pass-then-fail") process.exit(1);
`;

const BRAIN = "# brain\n## Voice\nneighbourly\n## Open questions\nPRIVATE-LINE\n## Settled decisions\nGROUP-POSTS-SPARINGLY\n## Growth\nfacebook-groups: 1 or 2 a week\n";

function runJob({ brain = BRAIN, note = "ok", gates, script = {}, rejects = [], mode = "dry", account = "her-account@example.com", photos = PHOTOS.map((p) => `- ${p.file} | 2026-11-01 | photo | owner | see notes | x`).join("\n"), state } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fbg-"));
  state ||= path.join(dir, "state");
  fs.writeFileSync(path.join(dir, "ai-run"), FAKE, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "notify"), `#!/bin/bash\necho "$1" >> "${dir}/emails"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "fixjob"), `#!/bin/bash\necho "$1" >> "${dir}/fixjobs"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "photos.txt"), `REAL WORK\n${photos}\n`);
  fs.writeFileSync(path.join(dir, "gates.cjs"), FAKE_GATES);
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ ...config, mode: "live" }));
  fs.writeFileSync(path.join(dir, "brain.md"), brain || "");
  fs.writeFileSync(path.join(dir, "brain"), `#!/bin/bash\n${brain === null ? "exit 1" : `cat "${dir}/brain.md"`}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "note"), `#!/bin/bash\n${note === "ok" ? `echo "$3" > "$2"` : "echo no picture >&2; exit 1"}\n`, { mode: 0o755 });
  const env = {
    ...process.env, PNP_GROUPS_CONFIG: path.join(dir, "config.json"), PNP_GROUPS_BRAIN_CMD: path.join(dir, "brain"), PNP_GROUPS_NOTE_CMD: path.join(dir, "note"), PNP_GROUPS_GATES: gates === "missing" ? path.join(dir, "not-installed.mjs") : path.join(dir, "gates.cjs"), GATES_SCRIPT: JSON.stringify(Array.isArray(gates) ? gates : []), FAKE_DIR: dir, FAKE_SCRIPT: JSON.stringify(script), FAKE_REJECT: JSON.stringify(rejects), PNP_GROUPS_STATE: state, PNP_GROUPS_LOGDIR: path.join(dir, "logs"),
    PNP_GROUPS_TODAY: TODAY, PNP_GROUPS_AI_RUN: path.join(dir, "ai-run"), PNP_GROUPS_NOTIFY_CMD: path.join(dir, "notify"),
    PNP_GROUPS_FIXJOB_CMD: path.join(dir, "fixjob"), PNP_GROUPS_PHOTOS: path.join(dir, "photos.txt"), PNP_GROUPS_MODE: mode,
    PNP_GROUPS_RETRY_SECONDS: "0", PNP_GROUPS_RETRY_SHORT: "0", PNP_GROUPS_PACE_SECONDS: "0", PNP_GROUPS_NO_OPEN: "1", PNP_GROUPS_ACCOUNT: account,
  };
  const r = spawnSync("bash", [path.join(HERE, "run.sh")], { env, encoding: "utf8" });
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), "utf8"); } catch { return ""; } };
  const posts = (() => { try { return fs.readFileSync(path.join(state, "posts.jsonl"), "utf8").trim().split("\n").filter(Boolean); } catch { return []; } })();
  return { code: r.status, out: r.stdout + r.stderr, emails: read("emails").trim().split("\n").filter(Boolean), fixjobs: read("fixjobs"), gated: read("gated").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)), postPrompts: read("postprompts").split("\u0000").filter(Boolean), phases: read("phases").trim().split("\n").filter(Boolean), posts, state };
}

// The lines the daily work check reads from a run's stdout.
const account = (out) => out.split("\n").filter((l) => /^(OWED|OUTPUT|NOTHING OWED) /.test(l));

test("runner, dry: surveys, writes two different posts, posts nothing", () => {
  const r = runJob();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /groups: OUTPUT 0 group posts, 2 drafts written \(DRY RUN/);
  assert.deepEqual(account(r.out), ["NOTHING OWED because this is a dry run and posts nothing"]);
  assert.deepEqual(r.phases, ["survey", "write"], "no post step in a dry run");
  assert.equal(r.posts.length, 0);
  const md = fs.readFileSync(path.join(r.state, "drafts", `${TODAY}.md`), "utf8");
  assert.match(md, /DRY RUN: nothing was posted/); assert.match(md, /Memphis Moms/);
});

test("runner: a closed browser emails her and tries again by itself, at most 3 more times", () => {
  const twice = runJob({ script: { survey: ["STOP [BROWSER] no browser connected", "STOP [BROWSER] no browser connected"] } });
  assert.equal(twice.code, 0, twice.out);
  assert.equal(twice.emails.length, 2); assert.match(twice.emails[0], /open Chrome/);
  const never = runJob({ script: { survey: Array(9).fill("STOP [SIGNIN] Facebook shows its log-in form") } });
  assert.equal(never.code, 3); assert.match(never.out, /NAMED STOP \[SURVEY_NOT_DONE\]/);
  assert.equal(never.phases.length, 4, "first try plus 3 retries");
  assert.equal(never.emails.length, 4, "one email per retry plus the not-done-today line");
  assert.match(never.emails[3], /not done today/);
  assert.equal(never.fixjobs, "", "her sign-in is never sent to the team as a repair");
});

test("runner: a model that says nothing ends in a named stop and a repair job, never an OUTPUT", () => {
  const r = runJob({ script: { survey: ["silent", "silent"] } });
  assert.equal(r.code, 3); assert.doesNotMatch(r.out, /OUTPUT/); assert.match(r.out, /NAMED STOP \[SURVEY_NOT_DONE\]/);
  assert.deepEqual(account(r.out), ["OWED unknown posts in groups"]);
  assert.match(r.fixjobs, /SURVEY_NOT_DONE/); assert.equal(r.emails.length, 0);
});

test("runner: no account set means nothing runs", () => {
  const r = runJob({ account: "" });
  assert.equal(r.code, 3); assert.match(r.out, /NO_ACCOUNT_SET/); assert.deepEqual(r.phases, []);
});

test("runner, live: posts each checked draft once, logs it, and the same week does not post again", () => {
  const r = runJob({ mode: "live" });
  assert.equal(r.code, 0, r.out); assert.match(r.out, /groups: OUTPUT 2 group posts \(live\)/);
  assert.deepEqual(account(r.out), ["OWED 2 posts in groups", "OUTPUT 2 posts in groups"]);
  assert.equal(r.posts.length, 2); assert.ok(JSON.parse(r.posts[0]).link.startsWith("https://www.facebook.com/groups/"));
  const again = runJob({ mode: "live", state: r.state });
  assert.equal(again.code, 0); assert.match(again.out, /NAMED STOP \[NO_GROUP_DUE\]/); assert.match(again.out, /OUTPUT 0 group posts/);
  assert.deepEqual(account(again.out), ["NOTHING OWED because no group is due a post this week"]);
  assert.ok(!again.phases.includes("post"));
});

test("runner, live: a post it cannot confirm stops the run before any further post", () => {
  const r = runJob({ mode: "live", script: { post: ["unconfirmed"] } });
  assert.equal(r.code, 3); assert.match(r.out, /NAMED STOP \[POST_UNSURE\]/);
  assert.equal(r.phases.filter((p) => p === "post").length, 1, "the second post is never tried blind");
  assert.equal(r.posts.length, 0);
});

// ── The send gates: no post goes out that expert, quality, buyer and legal did not pass, exactly as written ──
const drafts = (r) => JSON.parse(fs.readFileSync(path.join(r.state, "drafts", `${TODAY}.json`), "utf8"));
const postsTried = (r) => r.phases.filter((p) => p === "post").length;

test("gates: every draft is read before it is posted, with its group's rules, its photo and who it is for", () => {
  const r = runJob({ mode: "live" });
  assert.equal(r.gated.length, 2); assert.equal(r.posts.length, 2);
  for (const [i, g] of r.gated.entries()) {
    const posted = JSON.parse(r.posts[i]);
    assert.equal(g.text, posted.text); assert.equal(g.dest, posted.group_url);
    assert.match(g.playbook, /GROUP-POSTS-SPARINGLY/); assert.match(g.playbook, /1 or 2 a week/); assert.doesNotMatch(g.playbook, /PRIVATE-LINE/, "only the sections it is judged by");
    assert.ok(g.buyer && g.expert && g.expert_card && g.facts.length > 100);
    assert.equal(g.business_key, "porch-and-party", "its name on the business map, so the shared checks know whose post it is");
    assert.deepEqual(posted.gates.passed, ["expert", "quality", "buyer", "legal"], "the post log says which reads it passed");
  }
});

test("gates: a held post never reaches the poster, keeps its reason, and the other one still goes out", () => {
  const r = runJob({ mode: "live", gates: ["hold"] });
  assert.equal(r.code, 0, r.out); assert.equal(r.posts.length, 1); assert.equal(postsTried(r), 1);
  assert.equal(drafts(r).held.length, 1); assert.match(drafts(r).held[0].gate.why, /guarantees/);
  assert.notEqual(JSON.parse(r.posts[0]).text, drafts(r).held[0].text);
  assert.match(fs.readFileSync(path.join(r.state, "drafts", `${TODAY}.md`), "utf8"), /HELD, not posted/);
});

for (const gates of [["hold", "hold"], ["unknown", "unknown"], ["crash", "crash"], ["pass-then-fail", "pass-then-fail"], "missing"]) {
  test(`gates: ${JSON.stringify(gates)} means nothing is posted, a named stop and one repair job`, () => {
    const r = runJob({ mode: "live", gates });
    assert.equal(r.code, 3, r.out); assert.match(r.out, /NAMED STOP \[NO_POST_PASSED_THE_GATES\]/); assert.doesNotMatch(r.out, /OUTPUT \d+ group posts/);
    assert.deepEqual(account(r.out), ["OWED 2 posts in groups", "OUTPUT 0 posts in groups"]);
    assert.equal(postsTried(r), 0); assert.equal(r.posts.length, 0);
    assert.match(r.fixjobs, /NO_POST_PASSED_THE_GATES/); assert.equal(drafts(r).held.length, 2);
  });
}

test("gates: text edited after it passed is not handed to the poster; unedited it is", () => {
  const r = runJob(); // dry: both drafts gated and passed
  const run = (edit) => {
    const f = path.join(r.state, "drafts", `${TODAY}.json`); const d = drafts(r);
    if (edit) { edit(d.ok[0]); fs.writeFileSync(f, JSON.stringify(d)); }
    return spawnSync(process.execPath, [path.join(HERE, "groups.mjs"), "post-ctx", String(d.ok[0].slot)], { encoding: "utf8",
      env: { ...process.env, PNP_GROUPS_STATE: r.state, PNP_GROUPS_TODAY: TODAY, PNP_GROUPS_GATES: path.join(r.state, "../gates.cjs") } });
  };
  const same = run(); assert.equal(same.status, 0, same.stdout); assert.match(same.stdout, /THE ONE POST FOR THIS RUN/);
  const edited = run((d) => { d.text += " Guaranteed."; }); assert.equal(edited.status, 6); assert.doesNotMatch(edited.stdout, /THE ONE POST/); assert.match(edited.stdout, /changed after/);
  const bare = run((d) => { delete d.gate; }); assert.equal(bare.status, 6); assert.match(bare.stdout, /have not run/);
});

test("runner: when the checks refuse every draft the run stops by name", () => {
  const r = runJob({ script: { write: ["refused"] } });
  assert.equal(r.code, 3); assert.match(r.out, /NAMED STOP \[NO_DRAFT_PASSED\]/); assert.equal(r.gated.length, 0); assert.match(r.fixjobs, /NO_DRAFT_PASSED/);
});

test("runner: when the writer rejects the three newest photos it takes the next one, in the same write call", () => {
  const r = runJob({ mode: "live", rejects: [1, 2, 3, 4, 5, 6].map((n) => `/p/photo${n}.jpg`) });
  assert.equal(r.code, 0, r.out); assert.doesNotMatch(r.out, /NO_DRAFT_PASSED/);
  assert.deepEqual(r.posts.map((p) => JSON.parse(p).photo), ["/p/photo7.jpg", "/p/photo8.jpg"]);
  assert.equal(r.phases.filter((p) => p === "write").length, 1);
});

test("playbook: confidential spans never leave with it, and one left open is no playbook", () => {
  const brain = (voice) => `# P&P\n## Voice\n${voice}\n## Settled decisions\n- keep this\n## Growth\n- and this\n`;
  const cut = playbookFrom(brain("warm <!-- confidential -->SECRET\n## People\nNAME<!-- /confidential --> and short"));
  assert.match(cut, /warm {2}and short/); assert.match(cut, /keep this/); assert.doesNotMatch(cut, /SECRET|NAME|confidential/);
  assert.equal(playbookFrom(brain("warm <!-- confidential -->SECRET")), null);
});

test("playbook: the live brain unreadable, empty or missing a section means nothing is written or posted", () => {
  for (const brain of [null, "", "# brain\n## Voice\nx\n## Growth\ny\n", "# brain\n## Voice\nx\n## Settled decisions\n## Growth\ny\n"]) {
    const r = runJob({ mode: "live", brain });
    assert.equal(r.code, 3, r.out); assert.match(r.out, /PLAYBOOK_UNREADABLE/); assert.match(r.fixjobs, /PLAYBOOK_UNREADABLE/);
    assert.equal(postsTried(r), 0); assert.equal(r.gated.length, 0); assert.ok(!r.phases.includes("write"));
  }
});

test("playbook: yesterday's copy never judges today's post", () => {
  const r = runJob(); const f = path.join(r.state, "playbook.json");
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), today: "2026-12-10" }));
  const again = spawnSync(process.execPath, [path.join(HERE, "groups.mjs"), "gate-drafts"], { encoding: "utf8",
    env: { ...process.env, PNP_GROUPS_STATE: r.state, PNP_GROUPS_TODAY: TODAY, PNP_GROUPS_GATES: path.join(r.state, "../gates.cjs"), PNP_GROUPS_NOTE_CMD: path.join(r.state, "../note") } });
  assert.equal(again.status, 3, again.stdout); assert.match(again.stdout, /playbook could not be read/);
});

test("photo note: the copy that carries her note is what is read and what is posted; the post log keeps the original", () => {
  const r = runJob({ mode: "live" });
  for (const g of r.gated) assert.equal(fs.readFileSync(g.photo, "utf8").trim(), "Some photos are touched up or made with AI");
  for (const p of r.postPrompts) assert.match(p, /"photo": "[^"]*\/noted\//);
  for (const p of r.posts) assert.match(JSON.parse(p).photo, /^\/p\/photo\d\.jpg$/, "the plan still knows which photo a group has seen");
});

test("photo note: a picture that cannot be marked is held, never posted bare", () => {
  const r = runJob({ mode: "live", note: "fails" });
  assert.equal(r.code, 3); assert.equal(postsTried(r), 0); assert.equal(r.gated.length, 0); assert.match(r.out, /photo note could not be put on/);
});

test("photo note: the real note is drawn on a copy, and the original is unchanged", { skip: process.platform !== "darwin" && "macOS only (the job runs on her Mac)" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "note-")); const src = path.join(dir, "p.jpg");
  fs.copyFileSync(path.join(HERE, "../../assets/img/celebrations/birthday-entry-celebration.jpg"), src); const before = fs.readFileSync(src);
  const out = notedPhoto(src, config.photo_note, dir, TODAY);
  assert.deepEqual(fs.readFileSync(src), before); assert.ok(fs.statSync(out).size > 1000); assert.notDeepEqual(fs.readFileSync(out), before);
  const draw = (note) => fs.readFileSync(notedPhoto(src, note, dir, TODAY));
  assert.notDeepEqual(draw("HNHN"), draw("NHNH"), "the words themselves are on the picture, not just a box the same size");
  fs.writeFileSync(src, "not a picture"); assert.throws(() => notedPhoto(src, config.photo_note, dir, TODAY));
});
