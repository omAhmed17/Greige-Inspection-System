// Shared code for every page: Supabase client, login, roles, machines, helpers.

// Login is kept per browser TAB (sessionStorage), so each tab can be signed
// in as a different user. Closing the tab signs that tab out.
const sb = window.supabase.createClient(APP_CONFIG.SUPABASE_URL, APP_CONFIG.SUPABASE_KEY, {
  auth: { storage: window.sessionStorage, persistSession: true, autoRefreshToken: true }
});

/* ---------------- Machines (sorted, 10 per row) ---------------- */
const MACHINE_ROWS = [
  [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010],
  [1011, 1012, 1013, 1014, 1015, 1016, 1017, 1018, 1019, 1020],
  [1021, 1022, 1023, 1024, 1025, 1026, 1027, 1028, 1029, 1030],
  [1031, 1032, 1033, 1034, 1035, 1036, 1037, 1038, 1039, 1040],
  [1041, 1042, 1043, 1044, 1045, 1046, 1047, 1048, 1049, 1050],
  [1051, 1052, 1053, 1054, 1055, 1056, 1057, 1058, 1059, 1064],
  [1065, 1066, 1067, 1073, 1074, 1075, 1076, 1077, 1078, 1082],
  [1083, 1084, 1085, 1086, 1117, 1118, 1119, 1120, 1121, 1122],
  [1123, 1124, 1125, 1126, 1127, 1128, 1129, 1130, 1131, 1132],
  [1133, 1136, 1137, 1138, 1139, 1140, 1141, 1142, 1145, 1146],
  [1147, 1148, 1149, 1157, 1158, 1159, 1160, 2060, 2061, 2062],
  [2063, 2068, 2069, 2070, 2071, 2072, 2079, 2080, 2081, 2087],
  [2088, 2089, 2090, 2091, 2092, 2093, 2094, 2095, 2096, 2097],
  [2098, 2099, 2100, 2101, 2102, 2103, 2104, 2105, 2106, 2107],
  [2108, 2109, 2110, 2111, 2112, 2113, 2114, 2115, 2116, 2134],
  [2135, 2143, 2144, 2150, 2151, 2152, 2153, 2154, 2155, 2156]
];

const ALL_MACHINES = MACHINE_ROWS
  .flat().filter(Boolean).map(String);

const SAMPLE_OPTIONS = ["Rejected", "Roll 1/2", "One Roll"];

const COMMON_DEFECTS = [
  "1-SLUBS",
  "2-CONTAMINATION",
  "3-BARRE",
  "4-THICK AND THIN",
  "5-DOUBLE YARN",
  "20-KNOTS",
  "21-HOLE",
  "22-DROP STITCH",
  "23-PRESS OFF",
  "24-MIXING YARN LOT",
  "25-BROKEN NEEDLE",
  "26-BEND NEEDLE",
  "27-SINKER LINE",
  "28-HORIZONTAL LINE",
  "29-MISSING YARN",
  "30-POLYESTER JUMP",
  "31-MISSING LYCRA",
  "32-LYCRA JUMP",
  "33-TWO PART",
  "34-HAIRNESS YARN",
  "35-PIN HOLES",
  "36-NEEDLE LATCH",
  "37-YARN TENSION",
  "38-CENTER LINE",
  "39-CREASES",
  "40-OIL SPOTS",
  "41-VERTICAL OIL LINES",
  "42-HORIZONTAL OIL LINES",
  "43-LOOP JUMPING",
  "61-WRONG STITCH LENGTH",
  "62-MACHINE SETTING",
  "63-HAIRNESS NEEDLE",
  "64-WRONG SPECIFICATION",
  "70-VERTICAL LINES"
];

/* ---------------- Auth & roles ---------------- */
function usernameToEmail(username) {
  username = username.trim().toLowerCase();
  return username.includes("@") ? username : `${username}@${APP_CONFIG.LOGIN_DOMAIN}`;
}

async function signIn(username, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email: usernameToEmail(username), password });
  if (error) throw error;
  return fetchProfile(data.user.id);
}

async function signOut() {
  sessionStorage.removeItem(PROFILE_CACHE);
  await sb.auth.signOut({ scope: "local" });
  window.location.href = "index.html";
}

// The profile (name + role) is cached in the browser so pages open instantly.
// It only decides what the page shows; the database security rules still
// check the real role on every request.
const PROFILE_CACHE = "jad_profile";

function cachedProfile(userId) {
  try {
    const p = JSON.parse(sessionStorage.getItem(PROFILE_CACHE));
    return p && p.id === userId ? p : null;
  } catch { return null; }
}

async function getProfile() {
  // getSession reads the saved login from the browser – no network call
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { sessionStorage.removeItem(PROFILE_CACHE); return null; }
  const userId = session.user.id;

  const cached = cachedProfile(userId);
  if (cached) {
    // show the page now, re-check in the background
    sb.from("profiles").select("*").eq("id", userId).maybeSingle().then(({ data, error }) => {
      if (error) return;                       // network hiccup – keep the page
      if (!data) return signOut();             // user was removed
      sessionStorage.setItem(PROFILE_CACHE, JSON.stringify(data));
      if (data.role !== cached.role) location.reload(); // role changed
    });
    return cached;
  }
  return fetchProfile(userId);
}

async function fetchProfile(userId) {
  const { data, error } = await sb.from("profiles").select("*").eq("id", userId).maybeSingle();
  if (error) {
    await sb.auth.signOut();
    throw new Error(error.code === "42501"
      ? "The app has no permission to read the database. Run supabase/fix_permissions.sql in Supabase."
      : "Database error: " + error.message);
  }
  if (!data) {
    await sb.auth.signOut();
    throw new Error("This user has no profile yet. Run supabase/schema.sql in Supabase.");
  }
  sessionStorage.setItem(PROFILE_CACHE, JSON.stringify(data));
  return data;
}

const ROLE_LABEL = { supervisor: "Supervisor", team_leader: "Team Leader" };

// Call at the top of every protected page. `roles` = who is allowed in.
async function requireRole(roles) {
  let profile = null;
  try { profile = await getProfile(); } catch (e) { console.error(e); }
  if (!profile) { window.location.replace("index.html"); return null; }
  if (roles && !roles.includes(profile.role)) { window.location.replace("dashboard.html?denied=1"); return null; }
  renderTopbar(profile);
  document.body.classList.remove("guard"); // page content is hidden until the role check passes
  if (profile.role === "team_leader" && window.startLeaderAlerts) startLeaderAlerts(profile);
  if (new URLSearchParams(location.search).has("denied")) {
    toast("You don't have access to that page.", "error");
    history.replaceState(null, "", location.pathname);
  }
  return profile;
}

function renderTopbar(profile) {
  const bar = document.getElementById("topbar");
  if (!bar) return;
  const links = profile.role === "team_leader"
    ? [["dashboard.html", "Home"], ["approvals.html", "Approvals"], ["analytics.html", "Analytics"]]
    : [["dashboard.html", "Home"], ["entry.html?type=samples", "Samples"], ["entry.html?type=defects", "Defects"]];
  if (profile.can_delete) links.push(["replies.html", "Replies report"], ["users.html", "Users"]);
  links.push(["profile.html", "Profile"]);
  const here = location.pathname.split("/").pop() + location.search;
  bar.innerHTML = `
    <div class="brand"><a href="dashboard.html">Greige Inspection System</a></div>
    <nav class="nav">${links.map(([href, text]) =>
      `<a href="${href}" class="${here === href || (here === "" && href === "dashboard.html") ? "active" : ""}">${text}</a>`).join("")}</nav>
    <div class="user">
      ${profile.role === "team_leader" ? `
        <button class="btn ghost small" id="enableAlertsBtn" title="Enable alerts" hidden>&#128276;<span class="lbl"> Enable alerts</span></button>
        <a class="bell" id="bellBtn" href="approvals.html" title="Pending approvals">&#128276;<span class="bell-count">0</span></a>` : ""}
      <a class="me" href="profile.html" title="My profile"><strong>${escapeHtml(profile.full_name || profile.username)}</strong>
        <span class="role-tag">${escapeHtml(profile.job_description || ROLE_LABEL[profile.role])}</span></a>
      <button class="btn ghost small" id="logoutBtn">Logout</button>
    </div>`;
  document.getElementById("logoutBtn").onclick = signOut;
}

// Eye buttons next to password fields: <button class="pw-eye" data-for="inputId">
const EYE_ICON = `<svg class="eye-open" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>
  <svg class="eye-closed" viewBox="0 0 24 24" aria-hidden="true"><path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c6.4 0 10 7 10 7a17.6 17.6 0 0 1-2.16 3.19M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="M2 2l20 20"/></svg>`;

function setupPasswordEyes(root) {
  root.querySelectorAll(".pw-eye").forEach(b => {
    b.innerHTML = EYE_ICON;
    b.title = "Show password";
    b.addEventListener("click", () => {
      const input = document.getElementById(b.dataset.for);
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      b.classList.toggle("showing", show);
      b.title = show ? "Hide password" : "Show password";
      b.setAttribute("aria-label", b.title);
    });
  });
}

/* ---------------- Machine picker ---------------- */
// Renders the floor-map grid inside `el`; calls onSelect(machineNo) on click.
function renderMachinePicker(el, onSelect) {
  let selected = null;
  const grid = rows => `<div class="mgrid" style="grid-template-columns:repeat(${rows[0].length},1fr)">
    ${rows.flat().map(n => n
      ? `<button type="button" class="mcell" data-m="${n}">${n}</button>`
      : `<span class="mcell empty"></span>`).join("")}</div>`;

  el.innerHTML = `
    <div class="picker-search">
      <input type="text" id="machineSearch" placeholder="Type machine number..." list="machineList" inputmode="numeric">
      <datalist id="machineList">${ALL_MACHINES.map(m => `<option value="${m}">`).join("")}</datalist>
      <div class="picked">Selected: <strong id="pickedLabel">none</strong></div>
    </div>
    <div class="maps">${grid(MACHINE_ROWS)}</div>`;

  const select = m => {
    selected = m;
    el.querySelectorAll(".mcell.selected").forEach(c => c.classList.remove("selected"));
    if (m) el.querySelector(`.mcell[data-m="${m}"]`)?.classList.add("selected");
    el.querySelector("#pickedLabel").textContent = m || "none";
    onSelect(m);
  };

  el.addEventListener("click", e => {
    const cell = e.target.closest(".mcell[data-m]");
    if (cell) { el.querySelector("#machineSearch").value = cell.dataset.m; select(cell.dataset.m); }
  });
  el.querySelector("#machineSearch").addEventListener("input", e => {
    const v = e.target.value.trim();
    select(ALL_MACHINES.includes(v) ? v : null);
  });

  return { reset: () => { el.querySelector("#machineSearch").value = ""; select(null); }, get: () => selected };
}

/* ---------------- Helpers ---------------- */
function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str == null ? "" : String(str);
  return div.innerHTML;
}

function fmtDate(iso) {
  return iso ? new Date(iso).toLocaleString() : "";
}

const statusLabel = status => status === "rejected" ? "Refused Discussion" : status;

function statusBadge(status) {
  const icon = { pending: "&#9203;", approved: "&#10003;", rejected: "&#10007;" }[status];
  return `<span class="status ${status}">${icon} ${statusLabel(status)}</span>`;
}

function toast(msg, type = "ok") {
  let t = document.getElementById("toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
  t.className = "show " + type;
  t.textContent = msg;
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.className = ""), 3000);
}

// rows = array of objects, columns = [[header, fn(row)], ...]
function downloadCsv(filename, columns, rows) {
  const cell = v => {
    const s = v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map(c => cell(c[0])).join(",")]
    .concat(rows.map(r => columns.map(c => cell(c[1](r))).join(",")));
  // BOM so Excel opens Arabic/UTF-8 text correctly
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// Loads submissions joined with the names of who created / reviewed them.
const SUBMISSION_SELECT = "*, creator:profiles!submissions_created_by_fkey(username, full_name), reviewer:profiles!submissions_reviewed_by_fkey(username, full_name)";

async function fetchSubmissions(filters = {}) {
  const rows = await fetchSubmissionRows(filters);
  await addSentTo(rows);
  return rows;
}

// Names of the team leaders each submission was sent to -> r.sentTo ("Knitting Production, Knitting Engineering")
// and the departments it waits on -> r.departments (["production", "engineering"])
let leaderNames = null, leaderDept = null;
async function addSentTo(rows) {
  if (!leaderNames) {
    const { data } = await sb.from("profiles").select("*");
    leaderNames = Object.fromEntries((data || []).map(p => [p.id, p.job_description || personName(p)]));
    leaderDept = Object.fromEntries((data || []).map(p => [p.id, departmentOf(p)]));
  }
  rows.forEach(r => {
    const ids = r.recipients && r.recipients.length ? r.recipients : (r.assigned_to ? [r.assigned_to] : []);
    if (!r.departments || !r.departments.length) {
      const d = [...new Set(ids.map(id => leaderDept[id]).filter(Boolean))];
      r.departments = d.length ? d : DEPARTMENTS.map(x => x.key);
    }
    r.departments = DEPARTMENTS.map(x => x.key).filter(k => r.departments.includes(k));
    r.sentTo = r.departments.map(k => DEPT[k].job).join(", ") || ids.map(id => leaderNames[id] || "?").join(", ");
    r.replies = r.replies || [];
  });
}

const ASSIGNEE_SELECT = ", assignee:profiles!submissions_assigned_to_fkey(username, full_name, job_description)";
const REPLIES_SELECT = ", replies:submission_replies(id, department, decision, note, replied_at, replied_by, replier:profiles!submission_replies_replied_by_fkey(username, full_name))";

async function fetchSubmissionRows(filters) {
  // Newest database first; fall back if an update SQL has not been run yet
  for (const extra of [ASSIGNEE_SELECT + REPLIES_SELECT, ASSIGNEE_SELECT, ""]) {
    try {
      return await querySubmissions(filters, SUBMISSION_SELECT + extra);
    } catch (e) {
      if (e.code !== "PGRST200" || !extra) throw e;
      console.warn("Database update missing (run supabase/department_replies.sql):", e.message);
    }
  }
}

async function querySubmissions(filters, select) {
  let q = sb.from("submissions")
    .select(select)
    .order("created_at", { ascending: false });
  if (filters.kind) q = q.eq("kind", filters.kind);
  if (filters.status) q = q.eq("status", filters.status);
  if (filters.from) q = q.gte("created_at", filters.from);
  if (filters.to) q = q.lt("created_at", filters.to);
  if (filters.mine) q = q.eq("created_by", filters.mine);
  if (filters.limit) q = q.limit(filters.limit);
  const { data, error } = await q;
  if (error) throw error;
  return data;
}

const personName = p => (p ? p.full_name || p.username : "");

// "Roll 1/2 · 21-HOLE" for a sample with a defect type, otherwise just one of them
const submissionLabel = r => [r.sample_option, r.defect].filter(Boolean).join(" · ");

// Several defects are saved as "21-HOLE, 22-DROP STITCH"
const DEFECT_SEPARATOR = ", ";
const splitDefects = text => (text || "").split(",").map(x => x.trim()).filter(Boolean);

/* ---------------- Departments & replies ---------------- */
// Each sample/defect is sent to one or both departments; every department replies Accept / Reject.
const DEPARTMENTS = [
  { key: "production",  name: "Production",  job: "Knitting Production" },
  { key: "engineering", name: "Engineering", job: "Knitting Engineering" }
];
const DEPT = Object.fromEntries(DEPARTMENTS.map(d => [d.key, d]));
const RECIPIENT_JOBS = DEPARTMENTS.map(d => d.job);

// profile -> "production" | "engineering" | null
const departmentOf = p => p && p.role === "team_leader"
  ? (p.department || (DEPARTMENTS.find(d => d.job === p.job_description) || {}).key || null) : null;

// Departments that can be chosen in "Send to", with the user ids in each
async function fetchDepartments() {
  const { data, error } = await sb.from("profiles").select("*").eq("role", "team_leader");
  if (error) throw error;
  return DEPARTMENTS
    .map(d => ({ ...d, ids: data.filter(p => departmentOf(p) === d.key).map(p => p.id) }))
    .filter(d => d.ids.length);
}

// The reply of one department to a submission (or undefined)
const replyOf = (r, dept) => (r.replies || []).find(x => x.department === dept);

// Departments that still did not reply
const missingReplies = r => (r.departments || []).filter(d => !replyOf(r, d));

// "Production: ✓ Accepted by Ali · Engineering: ⌛ Did not reply"
function replyBadges(r) {
  if (!r.departments || !r.departments.length) return "";
  return `<div class="replies">${r.departments.map(d => {
    const x = replyOf(r, d);
    if (!x) return `<div class="reply none"><span class="reply-dept">${DEPT[d].name}</span>
      <span class="reply-state">&#8987; Did not reply</span></div>`;
    return `<div class="reply ${x.decision}"><span class="reply-dept">${DEPT[d].name}</span>
      <span class="reply-state">${x.decision === "accepted" ? "&#10003; Accepted" : "&#10007; Refused Discussion"}</span>
      <span class="reply-by">by ${escapeHtml(personName(x.replier) || "—")} · ${fmtDate(x.replied_at)}</span>
      ${x.note ? `<div class="reply-note">${escapeHtml(x.note)}</div>` : ""}</div>`;
  }).join("")}</div>`;
}
