// ChoreSync — front-end (gamified)
// supabase-js v2.120.0 is bundled in vendor/supabase.js (global `supabase`), so the app no longer depends on a CDN.
const { createClient } = window.supabase;

const CFG = window.CHORE_CONFIG || {};
const configured =
  CFG.SUPABASE_URL && !CFG.SUPABASE_URL.includes("YOUR_") &&
  CFG.SUPABASE_ANON_KEY && !CFG.SUPABASE_ANON_KEY.includes("YOUR_") &&
  CFG.HOUSEHOLD_ID && !CFG.HOUSEHOLD_ID.includes("YOUR_");
const sb = configured ? createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY) : null;
const HID = CFG.HOUSEHOLD_ID;

// --- Chore data -------------------------------------------------------------
// Bundles are effective-dated: weeks before SWITCH_FROM use the old split, weeks
// from that Monday onward use the new one-zone-each split. Past weeks keep their
// original meaning so history and XP stay correct.
const SWITCH_FROM = "2026-07-20";   // first Monday the new zones apply

const OLD_BUNDLES = [
  { id: "A", title: "Hoover + kitchen surfaces", items: [
    { n: "Hoover carpet (connecting areas)", m: 20 },
    { n: "Kitchen — countertop", m: 5 },
    { n: "Kitchen — microwave", m: 5 } ] },
  { id: "B", title: "Living room + corridor + kitchen scrub", items: [
    { n: "Living room — sweep", m: 8 },
    { n: "Living room — trash", m: 4 },
    { n: "Corridor (landing + LR entrance)", m: 5 },
    { n: "Kitchen — sink", m: 6 },
    { n: "Kitchen — hob", m: 8 } ] },
  { id: "C", title: "Floors & wet", items: [
    { n: "Washroom — sweep", m: 5 },
    { n: "Washroom — mop", m: 8 },
    { n: "Washroom — sink", m: 5 },
    { n: "Kitchen — sweep", m: 6 },
    { n: "Kitchen — mop", m: 8 } ] },
];

const NEW_BUNDLES = [
  { id: "A", title: "Hoover & living areas", items: [
    { n: "Hoover carpet (connecting areas)", m: 20 },
    { n: "Living room — sweep", m: 8 },
    { n: "Living room — trash", m: 4 },
    { n: "Corridor (landing + LR entrance)", m: 5 } ] },
  { id: "B", title: "Upstairs washroom", items: [
    { n: "Washroom — sweep", m: 5 },
    { n: "Washroom — mop", m: 8 },
    { n: "Washroom — sink", m: 5 },
    { n: "Bath / shower tub + wall tiles", m: 13 },
    { n: "Toilet", m: 6 } ] },
  { id: "C", title: "Kitchen", items: [
    { n: "Kitchen — sink", m: 6 },
    { n: "Kitchen — hob", m: 8 },
    { n: "Kitchen — countertop", m: 5 },
    { n: "Kitchen — microwave", m: 5 },
    { n: "Kitchen — sweep", m: 6 },
    { n: "Kitchen — mop", m: 8 } ] },
];
const bundlesFor = (monday) => (ymd(monday) >= SWITCH_FROM ? NEW_BUNDLES : OLD_BUNDLES);
const bundleColor = { A: "var(--A)", B: "var(--B)", C: "var(--C)" };
const PCOL = ["#6366f1", "#f43f5e", "#10b981"];
// Calendar dot LETTER colours, one per person. Deliberately not green, yellow or red,
// which are reserved for cleared / late / missed.
const FONTCOL = ["#ffffff", "#111827", "#1e3a8a"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MISS_WINDOW = 8;   // rolling window for the missed-week tally
const mod = (n, m) => (((n % m) + m) % m);
const bundleMins = (b) => b.items.reduce((s, i) => s + i.m, 0);
const doneCount = (done, b) => b.items.filter((_, i) => done[`${b.id}:${i}`]).length;
const doneMins = (done, b) => b.items.reduce((s, it, i) => s + (done[`${b.id}:${i}`] ? it.m : 0), 0);
const bundleComplete = (done, b) => b.items.every((_, i) => done[`${b.id}:${i}`]);

// --- Dates ------------------------------------------------------------------
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => ymd(new Date());
function mondayOf(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - mod(x.getDay() + 6, 7)); return x; }
function anchorMonday() { return mondayOf(new Date((state.household?.anchor_monday || "2026-07-13") + "T00:00:00")); }
function weekIndexOf(monday) { return Math.round((monday - anchorMonday()) / (7 * 864e5)); }
function mondayFromIndex(wi) { const d = new Date(anchorMonday()); d.setDate(d.getDate() + wi * 7); return d; }
const bundlesForIndex = (wi) => bundlesFor(mondayFromIndex(wi));
function assignmentsFor(wi, members) { const B = bundlesForIndex(wi); return members.map((name, i) => ({ name, i, bundle: B[mod(i + wi, 3)] })); }
function prettyRange(monday) {
  const sun = new Date(monday); sun.setDate(sun.getDate() + 6);
  const f = (d) => d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return `${f(monday)} – ${f(sun)}`;
}
function initials(name) {
  const p = String(name || "?").trim().split(/\s+/);
  return ((p[0]?.[0] || "?") + (p[1]?.[0] || "")).toUpperCase();
}

// --- State ------------------------------------------------------------------
const state = {
  tab: "home", household: null,
  viewMonday: mondayOf(new Date()),
  weekState: { done: {}, bins_out: [], bins_in: [] },
  me: localStorage.getItem("choresync_me") || "",
  stats: null, byIdx: {}, detail: null,
  calMonth: null, calOff: null, showPastAway: false,
  rowWeeks: new Set(),   // week indexes that actually have a saved row (a never-used week isn't a miss)
  pending: 0, saveFailed: false,
};
let writeQueue = Promise.resolve();
const indexOfMember = (name) => Math.max(0, (state.household?.members || []).indexOf(name));
const weekKey = () => ymd(state.viewMonday);
const isCurrentWeek = () => ymd(state.viewMonday) === ymd(mondayOf(new Date()));
const myIndex = () => Math.max(0, (state.household?.members || []).indexOf(state.me));
const myAssignment = () => { const wi = weekIndexOf(state.viewMonday); return bundlesForIndex(wi)[mod(myIndex() + wi, 3)]; };
const weekEndKey = (monday) => { const t = new Date(monday); t.setDate(t.getDate() + 6); return ymd(t); };
function offDutyName(name, monday) {
  // Away for any part of the week (Mon-Sun) -> excused for the whole week,
  // not just if the chore day (Thursday) itself falls in the away range.
  const ranges = (state.household?.away || {})[name] || [];
  const start = ymd(monday), end = weekEndKey(monday);
  // A trip added after the fact only excuses weeks that start AFTER the day it was
  // added, so nobody can book themselves out of a week that's already under way.
  // Older trips have no `added` stamp and are grandfathered.
  return ranges.some((r) => r.from <= end && r.to >= start && (!r.added || start > r.added));
}
const offDutyIdx = (p, wi) => offDutyName((state.household?.members || [])[p], mondayFromIndex(wi));
const viewIsFuture = () => ymd(state.viewMonday) > ymd(mondayOf(new Date()));


// --- Carry-over -------------------------------------------------------------
// Unfinished chores follow the PERSON into the next week (not the bundle).
// Stored under a "co:" key namespace so they never collide with the current
// holder's identical chore in the same week.
const catchupDay = () => state.household?.catchup_day ?? 3;
// Last day (inclusive) a carried-over chore can still be cleared: the catch-up
// weekday of the grace week (the week after the chore's own week). After that
// it is a missed chore, full stop.
function carryDeadlineKey(graceWi) {
  const d = new Date(mondayFromIndex(graceWi)); d.setDate(d.getDate() + mod(catchupDay() + 6, 7));
  return ymd(d);
}
// The done-map for a week. For the week on screen this is the live local copy,
// so a tick shows up instantly instead of after the next server round trip.
const doneFor = (wi) => (wi === weekIndexOf(state.viewMonday) ? state.weekState.done : (state.byIdx[wi] || {}));
function carryPure(wi, p, byIdx) {
  const prev = byIdx[wi - 1]; if (!prev) return [];
  if (offDutyIdx(p, wi - 1)) return [];   // away last week -> excused, nothing carries
  const b = bundlesForIndex(wi - 1)[mod(p + wi - 1, 3)];
  const out = [];
  b.items.forEach((it, i) => { if (!prev[`${b.id}:${i}`]) out.push({ n: it.n, m: it.m, key: `co:${b.id}:${i}` }); });
  return out;
}
// A carry-over chore is matched to this week's bundles by NAME (same convention
// as the notes below). If whoever holds that zone THIS week has already done
// it, the original person's grace window closes right then - the physical
// chore only needs doing once, so there's nothing left for them to clear, and
// no more chance to tick it late. Leaving it untouched means loadStats()'s
// existing missed-week check will correctly catch it once the grace week ends.
function matchingCurrentDoneInfo(wi, choreName) {
  const done = doneFor(wi);
  for (const b of bundlesForIndex(wi)) {
    const i = b.items.findIndex((x) => x.n === choreName);
    if (i !== -1 && done[`${b.id}:${i}`] !== undefined) return done[`${b.id}:${i}`]; // a date string, or legacy `true`
  }
  return undefined;
}
const matchingCurrentDone = (wi, choreName) => matchingCurrentDoneInfo(wi, choreName) !== undefined;
// Where one carried-over chore stands, wi = the grace week it is being cleared in:
//   done    - ticked in time
//   locked  - this week's holder already did it, so the window closed right then
//   expired - the catch-up day passed without it being ticked
//   open    - still clearable
// locked and expired both count as MISSED.
function carryState(wi, c) {
  if (doneFor(wi)[c.key]) return "done";
  if (matchingCurrentDone(wi, c.n)) return "locked";
  if (todayStr() > carryDeadlineKey(wi)) return "expired";
  return "open";
}
const carryOpen = (wi, p) => viewIsFuture() ? [] : carryPure(wi, p, state.byIdx)
  .filter((c) => carryState(wi, c) === "open");
// Match by chore NAME, because bundles were restructured and most chores moved.
function holderNotes(wi) {
  if (viewIsFuture()) return {};
  const notes = {}, members = state.household.members || [], B = bundlesForIndex(wi);
  members.forEach((name, p) => carryOpen(wi, p).forEach((c) => {
    B.forEach((b, bi) => {
      if (b.items.some((x) => x.n === c.n)) {
        const q = mod(bi - wi, 3);
        if (q !== p) (notes[q] = notes[q] || []).push({ owner: name, chore: c.n });
      }
    });
  }));
  return notes;
}

// --- Data -------------------------------------------------------------------
async function loadHousehold() {
  const { data } = await sb.from("household").select("*").eq("id", HID).single();
  state.household = data;
  const m = data?.members || [];
  if (!m.includes(state.me) && m.length) state.me = m[0];
}
async function loadWeek() {
  const { data } = await sb.from("week_state").select("*")
    .eq("household_id", HID).eq("week_key", weekKey()).maybeSingle();
  state.weekState = data
    ? { done: data.done || {}, bins_out: data.bins_out || [], bins_in: data.bins_in || [] }
    : { done: {}, bins_out: [], bins_in: [] };
}
// Every write is serialized and merged onto the freshest DB row, so two quick
// taps (or a tap racing a realtime update) can never overwrite each other.
function queueWeekWrite(wkey, mutate) {
  state.pending++;
  writeQueue = writeQueue.then(async () => {
    try {
      const { data: row, error: readErr } = await sb.from("week_state").select("*")
        .eq("household_id", HID).eq("week_key", wkey).maybeSingle();
      if (readErr) throw readErr;
      const cur = { done: row?.done || {}, bins_out: row?.bins_out || [], bins_in: row?.bins_in || [] };
      const next = mutate(cur);
      const { error } = await sb.from("week_state").upsert(
        { household_id: HID, week_key: wkey, ...next, updated_at: new Date().toISOString() },
        { onConflict: "household_id,week_key" });
      if (error) throw error;
      if (state.pending === 1 && wkey === weekKey()) state.weekState = next;
    } catch (e) { console.error("save failed", e); state.saveFailed = true; }
    finally { state.pending--; }
  });
  return writeQueue;
}
async function afterWrite() {
  if (!state.pending && state.saveFailed) {
    state.saveFailed = false;
    await loadWeek();
    alert("That change didn't save. Check your connection and try again.");
  }
  if (!state.pending) { await loadStats(); render(); }
}
async function loadStats() {
  const members = state.household?.members || [];
  const { data } = await sb.from("week_state").select("week_key,done").eq("household_id", HID);
  const byIdx = {}, rowWeeks = new Set();
  for (const r of data || []) {
    const wi = weekIndexOf(mondayOf(new Date(r.week_key + "T00:00:00")));
    byIdx[wi] = r.done || {}; rowWeeks.add(wi);
  }
  byIdx[weekIndexOf(state.viewMonday)] = state.weekState.done;   // live overlay
  state.byIdx = byIdx; state.rowWeeks = rowWeeks;

  const xp = members.map(() => 0), weeks = members.map(() => 0), streak = members.map(() => 0);
  for (const [k, done] of Object.entries(byIdx)) {
    const wi = +k;
    members.forEach((_, p) => {
      const b = bundlesForIndex(wi)[mod(p + wi, 3)];
      xp[p] += doneMins(done, b);
      if (bundleComplete(done, b)) weeks[p] += 1;
      carryPure(wi, p, byIdx).forEach((c) => { if (done[c.key]) xp[p] += Math.floor(c.m / 2); }); // half XP, late
    });
  }
  const completedAt = (wi, p) => byIdx[wi] && bundleComplete(byIdx[wi], bundlesForIndex(wi)[mod(p + wi, 3)]);
  const cur = weekIndexOf(mondayOf(new Date()));
  members.forEach((_, p) => {
    let wi = cur, s = 0;
    if (!completedAt(cur, p) && !offDutyIdx(p, cur)) wi = cur - 1;   // current incomplete (and present) -> start from last week
    while (true) {
      if (byIdx[wi] === undefined && !offDutyIdx(p, wi)) break;      // no data and not away -> stop
      if (offDutyIdx(p, wi)) { wi--; continue; }                     // away week -> bridge, neither count nor break
      if (completedAt(wi, p)) { s++; wi--; } else break;
    }
    streak[p] = s;
  });

  // A chore is missed once it wasn't done in its own week AND its carry-over is
  // locked (this week's holder already did it) or expired (catch-up day passed).
  const missed = members.map((_, p) => {
    const res = [];
    for (let wi = cur - MISS_WINDOW; wi <= cur - 1; wi++) {
      if (!rowWeeks.has(wi)) continue;                       // week never used -> not a miss
      if (offDutyIdx(p, wi)) continue;                       // away -> excused, not missed
      const src = byIdx[wi];
      const b = bundlesForIndex(wi)[mod(p + wi, 3)], un = [];
      b.items.forEach((it, i) => {
        if (src[`${b.id}:${i}`]) return;
        const st = carryState(wi + 1, { key: `co:${b.id}:${i}`, n: it.n });
        if (st === "locked" || st === "expired") un.push(it.n);
      });
      if (un.length) res.push({ weekKey: ymd(mondayFromIndex(wi)), chores: un });
    }
    return res;
  });
  const atRisk = members.map((_, p) => carryPure(cur, p, byIdx).filter((c) => carryState(cur, c) === "open").length);
  state.stats = { xp, weeks, streak, level: xp.map((v) => Math.floor(v / 100) + 1), missed, atRisk };
}
// Coming back to the app after Monday has rolled over: jump to the new week.
let lastMonday = ymd(mondayOf(new Date()));
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible" || !state.household) return;
  const nowM = ymd(mondayOf(new Date()));
  if (nowM === lastMonday) return;
  if (ymd(state.viewMonday) === lastMonday) state.viewMonday = mondayOf(new Date());
  lastMonday = nowM;
  await loadWeek(); await loadStats(); render();
});
function subscribeRealtime() {
  sb.channel("choresync")
    .on("postgres_changes", { event: "*", schema: "public", table: "household", filter: `id=eq.${HID}` },
      (p) => { state.household = p.new; render(); })
    .on("postgres_changes", { event: "*", schema: "public", table: "week_state", filter: `household_id=eq.${HID}` },
      async (p) => { if (state.pending) return; if (p.new?.week_key === weekKey()) { state.weekState = { done: p.new.done || {}, bins_out: p.new.bins_out || [], bins_in: p.new.bins_in || [] }; } await loadStats(); render(); })
    .subscribe();
}

// --- Actions ----------------------------------------------------------------
async function toggleDone(bId, idx) {
  if (!isCurrentWeek()) return;
  const key = `${bId}:${idx}`;
  const wasComplete = bundleComplete(state.weekState.done, myAssignment());
  const wk = weekKey(), had = !!state.weekState.done[key];
  const done = { ...state.weekState.done };
  if (had) delete done[key]; else done[key] = todayStr();
  state.weekState = { ...state.weekState, done };
  render();
  if (!wasComplete && bundleComplete(done, myAssignment())) burstConfetti();
  await queueWeekWrite(wk, (c) => {
    const d = { ...c.done };
    if (had) delete d[key]; else d[key] = d[key] || todayStr();
    return { ...c, done: d };
  });
  await afterWrite();
}
async function toggleCarry(key) {
  if (!isCurrentWeek()) return;
  const wi = weekIndexOf(state.viewMonday), wk = weekKey(), had = !!state.weekState.done[key];
  if (had && todayStr() > carryDeadlineKey(wi)) return;   // locked in once the deadline has passed
  const item = carryPure(wi, myIndex(), state.byIdx).find((c) => c.key === key);
  if (!had && (!item || carryState(wi, item) !== "open")) { await loadStats(); render(); return; } // locked or expired
  const done = { ...state.weekState.done };
  if (had) delete done[key]; else done[key] = todayStr();
  state.weekState = { ...state.weekState, done };
  render();
  if (!had && !carryOpen(wi, myIndex()).length) burstConfetti();
  await queueWeekWrite(wk, (c) => {
    const d = { ...c.done };
    if (had) delete d[key]; else d[key] = d[key] || todayStr();
    return { ...c, done: d };
  });
  await afterWrite();
}
async function toggleVolunteer(kind, name) {
  if (!isCurrentWeek()) return;
  const wk = weekKey(), has = (state.weekState[kind] || []).includes(name);
  const arr = [...(state.weekState[kind] || [])];
  if (has) arr.splice(arr.indexOf(name), 1); else arr.push(name);
  state.weekState = { ...state.weekState, [kind]: arr };
  render();
  await queueWeekWrite(wk, (c) => {
    const a = (c[kind] || []).filter((x) => x !== name);
    if (!has) a.push(name);
    return { ...c, [kind]: a };
  });
  await afterWrite();
}
async function saveSettings(f) {
  const tz = f.tz.value.trim() || "UTC";
  try { new Intl.DateTimeFormat("en-GB", { timeZone: tz }); }
  catch { alert(`"${tz}" isn't a valid timezone. Use a name like Europe/London.`); return; }
  const patch = {
    name: f.name.value.trim() || "Our House",
    timezone: tz,
    anchor_monday: ymd(mondayOf(new Date((f.anchor.value || state.household.anchor_monday) + "T00:00:00"))),   // always a Monday
    reminder_day: +f.rday.value, reminder_time: f.rtime.value,
    bins_out_day: +f.boday.value, bins_out_time: f.botime.value,
    bins_in_day: +f.biday.value, bins_in_time: f.bitime.value,
    catchup_day: +f.cday.value, nudge_day: +f.nday.value, nudge_time: f.ntime.value,
    pin: f.pin.value.trim(), updated_at: new Date().toISOString(),
  };
  await sb.from("household").update(patch).eq("id", HID);
  state.household = { ...state.household, ...patch };
  if (patch.pin) localStorage.setItem("choresync_pin", patch.pin); else localStorage.removeItem("choresync_pin");
  await loadStats();
  const s = document.getElementById("saved"); if (s) { s.textContent = "Saved ✓"; setTimeout(() => (s.textContent = ""), 2000); }
  render();
}

// --- Web push ---------------------------------------------------------------
function urlB64ToUint8Array(b64) {
  const p = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + p).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
async function enableNotifications() {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      alert("This browser can't do push. On iPhone, add the app to your Home Screen first, then try again."); return; }
    if (await Notification.requestPermission() !== "granted") { alert("Notifications not allowed."); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(CFG.VAPID_PUBLIC_KEY) });
    const j = sub.toJSON();
    await sb.from("push_subscriptions").upsert({ endpoint: j.endpoint, household_id: HID, person: state.me, subscription: j }, { onConflict: "endpoint" });
    alert("Reminders on for this device ✓");
  } catch (e) { alert("Couldn't enable notifications: " + (e?.message || e)); }
}

// --- PIN gate ---------------------------------------------------------------
function pinPasses() { const p = state.household?.pin; return !p || localStorage.getItem("choresync_pin") === p; }
function renderPinGate() {
  document.getElementById("weekpill").innerHTML = "";
  document.getElementById("houseName").textContent = state.household?.name || "ChoreSync";
  view.innerHTML = `<form id="pinForm"><div class="card">
    <div class="section-title">Enter house PIN</div>
    <div class="field"><input type="text" inputmode="numeric" name="pin" placeholder="Shared PIN" autocomplete="off"></div>
    <button class="btn">Unlock</button><div id="pinErr" class="saved" style="color:#b91c1c"></div></div></form>`;
  document.getElementById("pinForm").onsubmit = (e) => {
    e.preventDefault();
    if (e.target.pin.value.trim() === state.household.pin) { localStorage.setItem("choresync_pin", state.household.pin); afterUnlock(); }
    else document.getElementById("pinErr").textContent = "Wrong PIN";
  };
}
async function afterUnlock() { await loadWeek(); await loadStats(); subscribeRealtime(); render(); }

// --- Rendering --------------------------------------------------------------
const view = document.getElementById("view");
const ring = (pct, color) => {
  const c = 2 * Math.PI * 24, off = c * (1 - pct);
  return `<div class="ring"><svg width="56" height="56">
    <circle cx="28" cy="28" r="24" stroke="#eef2f7" stroke-width="7" fill="none"/>
    <circle cx="28" cy="28" r="24" stroke="${color}" stroke-width="7" fill="none" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${off}"/></svg>
    <div class="pct">${Math.round(pct * 100)}%</div></div>`;
};

function renderHero() {
  document.getElementById("houseName").textContent = state.household?.name || "ChoreSync";
  const sel = document.getElementById("meSelect");
  const m = state.household?.members || [];
  sel.innerHTML = m.map((x) => `<option${x === state.me ? " selected" : ""}>${esc(x)}</option>`).join("");
  sel.onchange = () => { state.me = sel.value; localStorage.setItem("choresync_me", state.me); render(); };
  const isThis = weekKey() === ymd(mondayOf(new Date()));
  document.getElementById("weekpill").innerHTML =
    `<button id="pw">‹</button><div class="lbl">${isThis ? "This week" : "Week of"}<small>${prettyRange(state.viewMonday)}</small></div><button id="nw">›</button>`;
  document.getElementById("pw").onclick = () => shiftWeek(-7);
  document.getElementById("nw").onclick = () => shiftWeek(7);
}
async function shiftWeek(d) { const x = new Date(state.viewMonday); x.setDate(x.getDate() + d); state.viewMonday = mondayOf(x); await loadWeek(); render(); }

function carryCard(wi) {
  if (viewIsFuture()) return "";
  const p = myIndex();
  const all = carryPure(wi, p, state.byIdx).map((c) => {
    const st = carryState(wi, c);
    return { ...c, on: st === "done", locked: st === "locked" || st === "expired", st };
  });
  if (!all.length) return "";
  const open = all.filter((c) => c.st === "open");
  const lockedN = all.filter((c) => c.locked).length;
  const rows = all.map((c) => {
    if (c.locked) {
      const why = c.st === "locked" ? "this week's holder already redid it" : `the ${DAYS[catchupDay()]} deadline passed`;
      return `<div class="task locked">
        <div class="box">✕</div><div class="t">${esc(c.n)}<div class="lockednote">Missed — ${why}</div></div>
        <div class="xp">0</div></div>`;
    }
    return `<div class="task ${c.on ? "done" : ""}" data-co="${esc(c.key)}">
      <div class="box">${c.on ? "✓" : ""}</div><div class="t">${esc(c.n)}</div>
      <div class="xp">+${Math.floor(c.m / 2)}</div></div>`;
  }).join("");
  const cleared = open.length === 0 && lockedN === 0;
  const allSettled = open.length === 0;
  const headline = cleared ? "Carry-over cleared"
    : !open.length ? `Carry-over closed · ${lockedN} missed`
    : `Carried over from last week · ${open.length} left${lockedN ? ` · ${lockedN} missed` : ""}`;
  const sub = cleared ? "Nothing goes on your record."
    : !open.length ? "Those are locked in as missed now - the window to clear them has closed."
    : `Clear by ${DAYS[catchupDay()]} · half XP`;
  return `<div class="card carry ${cleared ? "ok" : allSettled ? "shut" : ""}">
    <div class="carryhead"><span class="ci">${cleared ? "✅" : allSettled ? "✕" : "⚠️"}</span>
      <div><div class="ct">${headline}</div>
      <div class="cw">${sub}</div></div></div>
    <div class="tasks">${rows}</div></div>`;
}
function noteLines(notes, i) {
  return (notes[i] || []).map((n) =>
    `<div class="note">${esc(n.owner)} is clearing last week's <b>${esc(n.chore)}</b> by ${DAYS[catchupDay()]}</div>`).join("");
}
function missionCard(a, notes) {
  const done = state.weekState.done, color = PCOL[a.i];
  const away = offDutyName(a.name, state.viewMonday);
  const anyTicked = a.bundle.items.some((_, i) => done[`${a.bundle.id}:${i}`]);
  if (away && !anyTicked) {
    return `<div class="card mission me" style="--accent:${color}">
      <div class="flag">AWAY</div>
      <div class="phead"><div class="avatar" style="background:${color}">${esc(initials(a.name))}</div>
        <div><div class="pname">${esc(a.name)}</div>
          <div class="pbundle" style="color:var(--muted)">✈️ Away this week — no chores</div></div></div>
      <div class="awaynote">Bundle ${a.bundle.id} (${esc(a.bundle.title)}) is unassigned this week. It'll be cleaned next week as the rotation moves on.</div>
      ${noteLines(notes, a.i)}</div>`;
  }
  const pct = doneCount(done, a.bundle) / a.bundle.items.length;
  const st = state.stats?.streak[a.i] || 0;
  const items = a.bundle.items.map((it, idx) => {
    const on = !!done[`${a.bundle.id}:${idx}`];
    return `<div class="task ${on ? "done" : ""}" data-b="${a.bundle.id}" data-i="${idx}">
      <div class="box">${on ? "✓" : ""}</div><div class="t">${esc(it.n)}</div><div class="xp">+${it.m}</div></div>`;
  }).join("");
  const complete = bundleComplete(done, a.bundle);
  const awayOpt = away ? `<div class="awaynote">You're marked away this week — these are optional and nothing's owed.</div>` : "";
  return `<div class="card mission me" style="--accent:${color}">
    <div class="flag">YOUR MISSION</div>
    <div class="phead">
      <div class="avatar" style="background:${color}">${esc(initials(a.name))}</div>
      <div><div class="pname">${esc(a.name)}</div>
        <div class="pbundle" style="color:${color}"><span class="dot" style="background:${bundleColor[a.bundle.id]}"></span>${esc(a.bundle.title)}</div>
        ${st ? `<div class="streak">🔥 ${st}-week streak</div>` : ""}</div>
      ${ring(pct, color)}
    </div>
    ${awayOpt}<div class="tasks">${items}</div>
    ${complete ? `<div class="donebanner">🎉 All done — +${bundleMins(a.bundle)} XP earned!</div>` : ""}
    ${noteLines(notes, a.i)}
  </div>`;
}
function miniCard(a, notes) {
  const done = state.weekState.done, color = PCOL[a.i];
  if (offDutyName(a.name, state.viewMonday) && !a.bundle.items.some((_, i) => done[`${a.bundle.id}:${i}`])) {
    return `<div class="mini"><div class="avatar" style="background:${color};opacity:.6">${esc(initials(a.name))}</div>
      <div class="info"><div class="n">${esc(a.name)} <span class="awaytag">✈️ Away</span></div>
        <div class="b">Bundle ${a.bundle.id} · unassigned this week</div></div>
      <div class="mp">—</div></div>`;
  }
  const c = doneCount(done, a.bundle), tot = a.bundle.items.length, pct = Math.round((c / tot) * 100);
  return `<div class="mini">
    <div class="avatar" style="background:${color}">${esc(initials(a.name))}</div>
    <div class="info"><div class="n">${esc(a.name)}${(() => { const od = carryOpen(weekIndexOf(state.viewMonday), a.i).length; return od ? `<span class="od">⚠️ ${od} overdue</span>` : ""; })()}</div>
      <div class="b"><span class="dot" style="background:${bundleColor[a.bundle.id]}"></span> Bundle ${a.bundle.id} · ${a.bundle.title}</div>
      <div class="bar"><span style="width:${pct}%;background:${color}"></span></div>
      ${noteLines(notes, a.i)}</div>
    <div class="mp">${c}/${tot}</div></div>`;
}
function binBlock(kind, label, day, time) {
  const chosen = state.weekState[kind] || [];
  const avail = (state.household.members || []).filter((m) => !offDutyName(m, state.viewMonday));
  const chips = avail.map((m) =>
    `<button class="chip ${chosen.includes(m) ? "on" : ""}" data-kind="${kind}" data-m="${esc(m)}">${chosen.includes(m) ? "⭐ " : ""}${esc(m)}</button>`).join("")
    + (avail.length < (state.household.members || []).length ? `<span class="binaway">✈️ away hidden</span>` : "");
  return `<div class="binrow"><div class="ico">🗑️</div><div class="bmeta">
    <div class="bt">${label}</div><div class="bwhen">${DAYS[day]} · ${time}</div>
    <div class="chips">${chips}</div>
    ${chosen.length ? "" : `<div class="emptyvol">No one yet — tap your name to volunteer.</div>`}
  </div></div>`;
}
function renderHome() {
  const h = state.household, wi = weekIndexOf(state.viewMonday);
  const all = assignmentsFor(wi, h.members);
  const mine = all.find((a) => a.i === myIndex()) || all[0];
  const others = all.filter((a) => a !== mine);
  const notes = holderNotes(wi);
  const ro = !isCurrentWeek();
  const banner = ro ? `<div class="robar">👁️ ${state.viewMonday > mondayOf(new Date()) ? "Future" : "Past"} week — view only. You can only tick chores during their own week.</div>` : "";
  view.innerHTML = banner +
    carryCard(wi) +
    missionCard(mine, notes) +
    `<div class="section-title">Housemates</div><div class="card">${others.map((o) => miniCard(o, notes)).join("")}</div>` +
    `<div class="section-title">Bins</div><div class="card">
      ${binBlock("bins_out", "Take the bins out", h.bins_out_day, h.bins_out_time)}
      ${binBlock("bins_in", "Bring the bins in", h.bins_in_day, h.bins_in_time)}</div>`;
  if (ro) { view.classList.add("ro"); return; }
  view.classList.remove("ro");
  view.querySelectorAll(".task[data-b]").forEach((t) => t.onclick = () => toggleDone(t.dataset.b, +t.dataset.i));
  view.querySelectorAll(".task[data-co]").forEach((t) => t.onclick = () => toggleCarry(t.dataset.co));
  view.querySelectorAll(".chip").forEach((c) => c.onclick = () => {
    if (c.dataset.m !== state.me) { state.me = c.dataset.m; localStorage.setItem("choresync_me", state.me); renderHero(); }
    toggleVolunteer(c.dataset.kind, c.dataset.m);
  });
}

function renderRanks() {
  const h = state.household, s = state.stats;
  if (state.detail !== null) return renderMissedDetail(state.detail);
  const rows = (h.members || []).map((name, i) => ({
    name, i, xp: s.xp[i], lvl: s.level[i], weeks: s.weeks[i], streak: s.streak[i],
    missed: (s.missed[i] || []).length, risk: s.atRisk[i] || 0,
  })).sort((a, b) => b.xp - a.xp);
  const medal = ["🥇", "🥈", "🥉"];
  const body = rows.map((r, rank) => `<div class="lb">
      <div class="rank">${medal[rank] || rank + 1}</div>
      <div class="info"><div class="n">${esc(r.name)} <span class="lvl" style="background:${PCOL[r.i]}">Lv ${r.lvl}</span></div>
        <div class="meta">${r.weeks} week${r.weeks === 1 ? "" : "s"} completed${r.streak ? ` · 🔥 ${r.streak}` : ""}</div>
        <div class="flags">${(() => {
          const f = [];
          if (r.risk) f.push(`<span class="flag risk">⚠️ ${r.risk} overdue — at risk</span>`);
          if (r.missed) f.push(`<span class="flag miss" data-p="${r.i}">⚠️ ${r.missed} missed week${r.missed === 1 ? "" : "s"} ›</span>`);
          if (!r.risk && !r.missed) f.push(`<span class="flag clean">clean record</span>`);
          return f.join("");
        })()}</div>
        <div class="xpbar"><span style="width:${r.xp % 100}%"></span></div></div>
      <div class="total">${r.xp}<small>XP</small></div></div>`).join("");
  view.innerHTML = `<div class="section-title">Leaderboard — this season</div><div class="card">${body}</div>
    <div class="card" style="color:var(--muted);font-size:14px">
      Earn <b>XP</b> by ticking off chores — 1 minute = 1 XP, half for late catch-up.
      Finish your bundle to keep your 🔥 streak. Unfinished chores carry into next week;
      clear them by ${DAYS[catchupDay()]} (and before this week's holder does them) or they're logged as missed (last ${MISS_WINDOW} weeks shown).</div>`;
  view.querySelectorAll(".flag.miss").forEach((f) => f.onclick = () => { state.detail = +f.dataset.p; render(); });
}
function renderMissedDetail(p) {
  const name = (state.household.members || [])[p] || "";
  const list = state.stats.missed[p] || [];
  const body = list.length ? list.map((w) => {
    const d = new Date(w.weekKey + "T00:00:00");
    return `<div class="mw"><div class="mwk">Week of ${d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</div>
      <ul class="mwl">${w.chores.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></div>`;
  }).join("") : `<div style="color:var(--muted)">No missed weeks — spotless. ✨</div>`;
  view.innerHTML = `<button class="btn secondary" id="back">‹ Back to leaderboard</button>
    <div class="section-title" style="margin-top:14px">${esc(name)} — missed weeks</div>
    <div class="card">${body}</div>`;
  document.getElementById("back").onclick = () => { state.detail = null; render(); };
}

// --- Clearance calendar ------------------------------------------------------
// Mirrors how the app already scores chores, so the calendar and leaderboard
// never disagree: ticked at any point during the chore's OWN week = cleared
// (green, full XP); ticked via the carry-over checkbox the following week =
// cleared late (yellow, half XP); never ticked by the end of that following
// (grace) week, or locked out early because this week's holder already redid
// it = not cleared (red). There is no weekday cutoff inside the own week.
// A legacy tick (recorded before dates were tracked, so it's a plain `true`
// rather than a date string) can't be placed on a specific day - we only know
// IT happened, not WHEN - so it's pinned to the start of the week it belongs to.
function weekBounds(monday) {
  const graceEnd = new Date(monday); graceEnd.setDate(graceEnd.getDate() + 7 + mod(catchupDay() + 6, 7)); // catch-up deadline day
  const graceStart = new Date(monday); graceStart.setDate(graceStart.getDate() + 7);
  return { mondayKey: ymd(monday), graceStartKey: ymd(graceStart), graceKey: ymd(graceEnd) };
}
// Resolves one bundle item's real status, checking both where it could have
// been ticked: directly in its own week, or via the carry-up checkbox the
// following week (a separate "co:" key in the NEXT week's done map).
function resolveItem(wi, p, bundleId, idx, choreName) {
  const monday = mondayFromIndex(wi), { mondayKey, graceStartKey, graceKey } = weekBounds(monday);
  const ownVal = (state.byIdx[wi] || {})[`${bundleId}:${idx}`];
  if (ownVal !== undefined) {
    if (ownVal === true) return { status: "legacy", pinDate: mondayKey };
    return { status: "good", date: ownVal }; // ticked during its own week, any day
  }
  const carryVal = (state.byIdx[wi + 1] || {})[`co:${bundleId}:${idx}`];
  if (carryVal !== undefined) {
    if (carryVal === true) return { status: "legacy", pinDate: graceStartKey };
    return { status: "warn", date: carryVal }; // a carry-up tick is always late by definition
  }
  // Never ticked either way - but if this week's holder already redid the same
  // -named chore, the grace window closed the moment THEY finished, not at the
  // end of the week. Show it as missed right on that day, not at grace-end.
  const lockVal = matchingCurrentDoneInfo(wi + 1, choreName);
  if (lockVal !== undefined) return { status: "crit", date: lockVal === true || lockVal > graceKey ? graceKey : lockVal };
  const today = todayStr();
  if (today > graceKey) return { status: "crit", date: graceKey };
  return { status: "pending" }; // still open, nothing to plot yet
}
// Builds { dateStr: { personName: [{status,count}] } } for every day in
// [fromKey, toKey], scanning a slightly wider week window so a late tick
// landing in the grace week still gets picked up at the right cell.
function buildCalEvents(fromKey, toKey) {
  const events = {}, members = state.household.members || [];
  const add = (dateStr, person, status) => {
    if (!dateStr || dateStr < fromKey || dateStr > toKey) return;
    const day = (events[dateStr] = events[dateStr] || {});
    const list = (day[person] = day[person] || []);
    const existing = list.find((e) => e.status === status);
    if (existing) existing.count++; else list.push({ status, count: 1 });
  };
  const wiStart = weekIndexOf(mondayOf(new Date(fromKey + "T00:00:00"))) - 1;
  const wiEnd = weekIndexOf(mondayOf(new Date(toKey + "T00:00:00"))) + 1;
  for (let wi = Math.max(0, wiStart); wi <= wiEnd; wi++) {
    const B = bundlesForIndex(wi);
    members.forEach((name, p) => {
      if (!state.rowWeeks.has(wi)) return;   // week never used -> nothing to plot
      if (offDutyIdx(p, wi)) return; // away week -> excused, nothing to plot
      const b = B[mod(p + wi, 3)];
      b.items.forEach((it, i) => {
        const r = resolveItem(wi, p, b.id, i, it.n);
        if (r.status === "good" || r.status === "warn" || r.status === "crit") add(r.date, name, r.status);
        else if (r.status === "legacy") add(r.pinDate, name, "legacy");
      });
    });
  }
  return events;
}
function awayPeopleOn(dateStr) {
  const wi = weekIndexOf(mondayOf(new Date(dateStr + "T00:00:00")));
  return (state.household.members || []).filter((_, p) => offDutyIdx(p, wi));
}
const CAL_LABEL = { good: "cleared", warn: "cleared late", crit: "not cleared", legacy: "cleared — day not recorded" };
function renderCalendar() {
  const h = state.household, members = h.members || [];
  if (!state.calMonth) state.calMonth = new Date();
  if (!state.calOff) state.calOff = members.filter((m) => m !== state.me); // default: just my own profile
  const view0 = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth(), 1);
  const startOffset = (view0.getDay() + 6) % 7; // Monday-start grid
  const gridStart = new Date(view0); gridStart.setDate(1 - startOffset);
  const days = Array.from({ length: 42 }, (_, i) => { const d = new Date(gridStart); d.setDate(gridStart.getDate() + i); return d; });
  const fromKey = ymd(days[0]), toKey = ymd(days[41]), todayKey = todayStr();
  const events = buildCalEvents(fromKey, toKey);
  const active = (m) => !state.calOff.includes(m);
  const DOWLABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, c) => [d, (c + 1) % 7 === catchupDay() ? "catch-up ends" : ""]);

  const dow = DOWLABELS.map(([d, tag]) => `<div class="dow ${tag === "due" ? "due" : tag ? "grace" : ""}">${d}${tag ? `<span class="mk">${tag}</span>` : ""}</div>`).join("");
  const cells = days.map((d) => {
    const dateStr = ymd(d), out = d.getMonth() !== view0.getMonth(), isToday = dateStr === todayKey;
    const away = awayPeopleOn(dateStr).filter(active);
    const dayEvents = events[dateStr] || {};
    const dots = members.filter(active).flatMap((m) => (dayEvents[m] || []).map((e) =>
      `<span class="pdot ${e.status === "legacy" ? "legacy" : e.status}" style="${e.status === "legacy" ? "" : `color:${FONTCOL[indexOfMember(m)] || "#fff"}`}" title="${esc(m)} — ${CAL_LABEL[e.status]}${e.count > 1 ? ` (×${e.count})` : ""}">${e.status === "legacy" ? "~" + e.count : m[0]}</span>`
    )).join("");
    return `<div class="cell ${out ? "out" : ""} ${isToday ? "today" : ""} ${away.length ? "away-day" : ""}">
      <span class="datenum">${d.getDate()}</span>
      <div class="dots">${dots}</div>
      ${away.length ? `<span class="away-tag">✈️ ${away.map(esc).join(", ")}</span>` : ""}
    </div>`;
  }).join("");

  view.innerHTML = `<div class="section-title">Clearance calendar</div>
    <div class="panel-note">
      Green = cleared during its own week. Yellow = cleared late, via carry-over by ${DAYS[catchupDay()]} of the week after. Red = not cleared:
      either the ${DAYS[catchupDay()]} deadline passed, or this week's holder already did it, which closes the window early. A dashed
      marker means it was cleared before dates were tracked here, so the exact day isn't known.
    </div>
    <div class="caltoolbar">
      <div class="calnav"><button id="calPrev">‹</button><div class="calmonth">${view0.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</div><button id="calNext">›</button></div>
      <div class="people">${members.map((m) => `<button class="pchip ${active(m) ? "" : "off"}" data-m="${esc(m)}"><span class="d" style="color:${FONTCOL[indexOfMember(m)] || "#fff"}">${esc(m[0])}</span>${esc(m)}</button>`).join("")}</div>
    </div>
    <div class="calgrid">${dow}${cells}</div>`;

  document.getElementById("calPrev").onclick = () => { state.calMonth = new Date(view0.getFullYear(), view0.getMonth() - 1, 1); render(); };
  document.getElementById("calNext").onclick = () => { state.calMonth = new Date(view0.getFullYear(), view0.getMonth() + 1, 1); render(); };
  view.querySelectorAll(".pchip").forEach((b) => (b.onclick = () => {
    const m = b.dataset.m;
    state.calOff = active(m) ? [...state.calOff, m] : state.calOff.filter((x) => x !== m);
    render();
  }));
}

function daySel(id, v) { return `<select class="inp" name="${id}">${DAYS.map((d, i) => `<option value="${i}"${i === v ? " selected" : ""}>${d}</option>`).join("")}</select>`; }
function awayWhoSelect(h) {
  return `<select class="inp" id="awayWho">${(h.members || []).map((m, i) => `<option value="${i}"${m === state.me ? " selected" : ""}>${esc(m)}</option>`).join("")}</select>`;
}
function fmtD(s) { return new Date(s + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); }
function awayListHTML(h) {
  const away = h.away || {}, today = todayStr(), rows = [];
  let pastCount = 0;
  (h.members || []).forEach((m) => (away[m] || []).forEach((r, i) => {
    const isPast = r.to < today;
    if (isPast) { pastCount++; if (!state.showPastAway) return; }
    const tag = isPast ? `<span class="awaytag past">past</span>` : r.from <= today ? `<span class="awaytag">ongoing</span>` : "";
    const ongoing = !isPast && r.from <= today;
    const minEnd = r.from > today ? r.from : today;
    const ctl = isPast ? "" : `<div class="awayctl">
        <input type="date" class="inp endinp" value="${r.to}" min="${minEnd}" data-m="${esc(m)}" data-i="${i}" aria-label="New end date">
        <button type="button" class="btn secondary endsave" data-m="${esc(m)}" data-i="${i}">Set end</button>
        ${ongoing ? "" : `<button type="button" class="rm" data-m="${esc(m)}" data-i="${i}">✕</button>`}</div>`;
    rows.push(`<div class="awayrow ${isPast ? "past" : ""}"><span>✈️ <b>${esc(m)}</b> · ${fmtD(r.from)} → ${fmtD(r.to)} ${tag}</span>${ctl}</div>`);
  }));
  const list = rows.length ? rows.join("") : `<div class="hint" style="margin-bottom:10px">No upcoming away periods.</div>`;
  const toggle = pastCount ? `<button type="button" class="showpast" id="showPastAway">${state.showPastAway ? "Hide" : "Show"} ${pastCount} past period${pastCount === 1 ? "" : "s"}</button>` : "";
  return list + toggle;
}
async function saveAway(away) {
  const prev = state.household;
  state.household = { ...prev, away };
  const { error } = await sb.from("household").update({ away, updated_at: new Date().toISOString() }).eq("id", HID);
  if (error) { state.household = prev; alert("Couldn't save the away change. Try again."); }
  await loadStats(); render();
}
function wireAway() {
  const pastBtn = document.getElementById("showPastAway");
  if (pastBtn) pastBtn.onclick = () => { state.showPastAway = !state.showPastAway; render(); };
  const add = document.getElementById("addAway");
  if (add) add.onclick = async () => {
    const who = (state.household.members || [])[+document.getElementById("awayWho").value];
    const from = document.getElementById("awayFrom").value, to = document.getElementById("awayTo").value;
    if (!from || !to) { alert("Pick both a From and a To date."); return; }
    if (to < from) { alert("The To date can't be before the From date."); return; }
    if (from < todayStr()) { alert("Away periods can only start today or later. Past dates can't be added after the fact."); return; }
    const away = JSON.parse(JSON.stringify(state.household.away || {}));
    (away[who] = away[who] || []).push({ from, to, added: todayStr() });
    away[who].sort((x, y) => x.from.localeCompare(y.from));
    saveAway(away);
  };
  document.querySelectorAll("#awayList .rm").forEach((b) => b.onclick = () => {
    const away = JSON.parse(JSON.stringify(state.household.away || {}));
    const r = (away[b.dataset.m] || [])[+b.dataset.i];
    if (!r || r.from <= todayStr()) return;   // only trips that haven't started can be removed
    away[b.dataset.m].splice(+b.dataset.i, 1);
    if (!away[b.dataset.m].length) delete away[b.dataset.m];
    saveAway(away);
  });
  document.querySelectorAll("#awayList .endsave").forEach((b) => b.onclick = () => {
    const inp = b.parentElement.querySelector(".endinp"), today = todayStr();
    const away = JSON.parse(JSON.stringify(state.household.away || {}));
    const r = (away[b.dataset.m] || [])[+b.dataset.i];
    if (!r || r.to < today) return;           // finished trips are locked
    if (!inp.value || inp.value < today || inp.value < r.from) { alert("The end date can't be in the past or before the trip starts."); return; }
    r.to = inp.value;
    saveAway(away);
  });
}
function renderSettings() {
  const h = state.household, m = h.members || [];
  view.innerHTML = `<form id="settings">
    <div class="section-title">House &amp; people</div>
    <div class="card">
      <div class="field"><label>House name</label><input type="text" name="name" value="${esc(h.name)}"></div>
      <div class="field"><label>Person 1</label><input type="text" name="m0" value="${esc(m[0] || "")}" readonly></div>
      <div class="field"><label>Person 2</label><input type="text" name="m1" value="${esc(m[1] || "")}" readonly></div>
      <div class="field"><label>Person 3</label><input type="text" name="m2" value="${esc(m[2] || "")}" readonly></div>
      <div class="field"><label>Shared PIN (blank = off)</label><input type="text" inputmode="numeric" name="pin" value="${esc(h.pin || "")}"></div>
    </div>
    <div class="section-title">Away from home</div>
    <div class="card">
      <div class="hint" style="margin-bottom:10px">Enter the dates you're <b>not home</b> — the first and last day away, not your travel days (you're home on those). Any week you're away for <b>any part of it</b> is skipped for you — no chores, no penalty. Dates can only be added from today onward. Past trips are locked; an ongoing or upcoming trip's end date can be changed to today or later.</div>
      <div id="awayList">${awayListHTML(h)}</div>
      <div class="field"><label>Who</label>${awayWhoSelect(h)}</div>
      <div class="row2">
        <div class="field"><label>From</label><input type="date" id="awayFrom"></div>
        <div class="field"><label>To</label><input type="date" id="awayTo"></div>
      </div>
      <button type="button" id="addAway" class="btn secondary">＋ Add away period</button>
    </div>
    <div class="section-title">Rotation</div>
    <div class="card">
      <div class="field"><label>Week 1 starts (a Monday)</label><input type="date" name="anchor" value="${h.anchor_monday}"></div>
      <div class="field"><label>Timezone (e.g. Europe/London)</label><input type="text" name="tz" value="${esc(h.timezone)}"></div>
    </div>
    <div class="section-title">Reminders</div>
    <div class="card">
      <div class="field"><label>Chore day &amp; time</label><div class="row2">${daySel("rday", h.reminder_day)}<input type="time" name="rtime" value="${h.reminder_time}"></div></div>
      <div class="field"><label>Bins out</label><div class="row2">${daySel("boday", h.bins_out_day)}<input type="time" name="botime" value="${h.bins_out_time}"></div></div>
      <div class="field"><label>Bins in</label><div class="row2">${daySel("biday", h.bins_in_day)}<input type="time" name="bitime" value="${h.bins_in_time}"></div></div>
      <div class="field"><label>Catch-up deadline (carried-over chores)</label>${daySel("cday", h.catchup_day ?? 3)}</div>
      <div class="field"><label>Overdue nudge (only to those who owe)</label><div class="row2">${daySel("nday", h.nudge_day ?? 1)}<input type="time" name="ntime" value="${h.nudge_time || "18:00"}"></div></div>
    </div>
    <button type="submit" class="btn">Save settings</button>
    <button type="button" id="notifyBtn" class="btn secondary">🔔 Turn on reminders for this device</button>
    <div id="saved" class="saved"></div>
  </form>`;
  const f = document.getElementById("settings");
  f.onsubmit = (e) => { e.preventDefault(); saveSettings(f); };
  document.getElementById("notifyBtn").onclick = enableNotifications;
  wireAway();
}

function render() {
  if (!configured) { view.innerHTML = `<div class="notice">Not set up yet — fill in <b>config.js</b> (see README).</div>`; return; }
  if (!state.household) { view.innerHTML = `<div class="loading">Loading…</div>`; return; }
  renderHero();
  if (state.tab === "home") renderHome();
  else if (state.tab === "ranks") renderRanks();
  else if (state.tab === "calendar") renderCalendar();
  else renderSettings();
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === state.tab));
}
function esc(s) { return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

// --- Confetti ---------------------------------------------------------------
function burstConfetti() {
  const cv = document.getElementById("confetti"), ctx = cv.getContext("2d");
  cv.width = innerWidth; cv.height = innerHeight;
  const cols = ["#6366f1", "#f43f5e", "#10b981", "#f59e0b", "#0ea5e9"];
  const P = Array.from({ length: 130 }, () => ({
    x: innerWidth / 2, y: innerHeight / 3, r: 4 + Math.random() * 6,
    a: Math.random() * 6.28, v: 4 + Math.random() * 7,
    vy: -6 - Math.random() * 6, c: cols[(Math.random() * cols.length) | 0], rot: Math.random() * 6.28,
  }));
  let t = 0;
  (function frame() {
    ctx.clearRect(0, 0, cv.width, cv.height);
    P.forEach((p) => {
      p.x += Math.cos(p.a) * p.v; p.vy += 0.35; p.y += p.vy; p.rot += 0.2;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c;
      ctx.fillRect(-p.r / 2, -p.r / 2, p.r, p.r * 1.6); ctx.restore();
    });
    if (++t < 110) requestAnimationFrame(frame); else ctx.clearRect(0, 0, cv.width, cv.height);
  })();
}

// --- Boot -------------------------------------------------------------------
document.querySelectorAll(".tab").forEach((t) => t.onclick = () => { state.tab = t.dataset.tab; state.detail = null; render(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
(async () => {
  if (!configured) { render(); return; }
  await loadHousehold();
  if (!pinPasses()) { renderPinGate(); return; }
  await afterUnlock();
})();