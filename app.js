// Shared code for every page: Supabase client, login, roles, machines, helpers.

const sb = window.supabase.createClient(APP_CONFIG.SUPABASE_URL, APP_CONFIG.SUPABASE_KEY);

/* ---------------- Machines (layout copied from the floor map) ---------------- */
// Each inner array is one row of the map, null = empty cell.
const MACHINE_LAYOUT = {
  main: [
    [1145, 1146, 1147, 1148, 1149, 1086, 1085, 1084, 1083, 1082, 2135, 2061],
    [1009, 1018, 1027, 1036, 1045, 1054, 1125, 2063, 2072, 2081, 2134, 2144],
    [1008, 1017, 1026, 1035, 1044, 1053, 1124, 2062, 2071, 2080, 1133, 2143],
    [1007, 1016, 1025, 1034, 1043, 1052, 1123, 2150, 2070, 2079, 1132, 2151],
    [1006, 1015, 1024, 1033, 1042, 1051, 1122, 2060, 2069, 1078, 1131, 2152],
    [1005, 1014, 1023, 1032, 1041, 1050, 1121, 1059, 2068, 1077, 1130, 2153],
    [1004, 1013, 1022, 1031, 1040, 1049, 1120, 1058, 1067, 1076, 1129, 2154],
    [1139, 1140, 1141, 1142, 1138, 1157, 1158, 1159, 1160, null, null, 2155],
    [1003, 1012, 1021, 1030, 1039, 1048, 1119, 1057, 1066, 1075, 1128, 2156],
    [1002, 1011, 1020, 1029, 1038, 1047, 1118, 1056, 1065, 1074, 1127, 1137],
    [1001, 1010, 1019, 1028, 1037, 1046, 1117, 1055, 1064, 1073, 1126, 1136]
  ],
  extra: [
    [null, null, 2096, 2099],
    [2091, 2093, 2095, 2098],
    [2090, 2092, 2094, 2097],
    [null, null, 2087, null],
    [null, null, 2108, null],
    [null, null, 2107, 2116],
    [null, null, 2106, 2115],
    [null, null, 2105, 2114],
    [null, null, 2104, 2113],
    [null, null, 2103, 2112],
    [null, null, 2102, 2111],
    [null, null, 2101, 2110],
    [null, null, 2100, 2109],
    [null, null, 2089, 2088]
  ]
};

const ALL_MACHINES = [...MACHINE_LAYOUT.main, ...MACHINE_LAYOUT.extra]
  .flat().filter(Boolean).map(String);

const SAMPLE_OPTIONS = ["Rejected", "Roll 1/2", "One Roll"];

const COMMON_DEFECTS = [
  "Yarn break", "Hole", "Oil stain", "Needle line", "Missing yarn",
  "Barre", "Dirty spot", "Wrong count", "Drop stitch", "Tension problem"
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
  localStorage.removeItem(PROFILE_CACHE);
  await sb.auth.signOut({ scope: "local" });
  window.location.href = "index.html";
}

// The profile (name + role) is cached in the browser so pages open instantly.
// It only decides what the page shows; the database security rules still
// check the real role on every request.
const PROFILE_CACHE = "jad_profile";

function cachedProfile(userId) {
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_CACHE));
    return p && p.id === userId ? p : null;
  } catch { return null; }
}

async function getProfile() {
  // getSession reads the saved login from the browser – no network call
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { localStorage.removeItem(PROFILE_CACHE); return null; }
  const userId = session.user.id;

  const cached = cachedProfile(userId);
  if (cached) {
    // show the page now, re-check in the background
    sb.from("profiles").select("*").eq("id", userId).maybeSingle().then(({ data, error }) => {
      if (error) return;                       // network hiccup – keep the page
      if (!data) return signOut();             // user was removed
      localStorage.setItem(PROFILE_CACHE, JSON.stringify(data));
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
  localStorage.setItem(PROFILE_CACHE, JSON.stringify(data));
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
  const here = location.pathname.split("/").pop() + location.search;
  bar.innerHTML = `
    <div class="brand"><a href="dashboard.html">Greige Inspection System</a></div>
    <nav class="nav">${links.map(([href, text]) =>
      `<a href="${href}" class="${here === href || (here === "" && href === "dashboard.html") ? "active" : ""}">${text}</a>`).join("")}</nav>
    <div class="user">
      ${profile.role === "team_leader" ? `
        <button class="btn ghost small" id="enableAlertsBtn" hidden>&#128276; Enable alerts</button>
        <a class="bell" id="bellBtn" href="approvals.html" title="Pending approvals">&#128276;<span class="bell-count">0</span></a>` : ""}
      <span><strong>${escapeHtml(profile.full_name || profile.username)}</strong>
        <span class="role-tag">${ROLE_LABEL[profile.role]}</span></span>
      <button class="btn ghost small" id="logoutBtn">Logout</button>
    </div>`;
  document.getElementById("logoutBtn").onclick = signOut;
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
    <div class="maps">${grid(MACHINE_LAYOUT.main)}${grid(MACHINE_LAYOUT.extra)}</div>`;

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

function statusBadge(status) {
  const icon = { pending: "&#9203;", approved: "&#10003;", rejected: "&#10007;" }[status];
  return `<span class="status ${status}">${icon} ${status}</span>`;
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
async function fetchSubmissions(filters = {}) {
  let q = sb.from("submissions")
    .select("*, creator:profiles!submissions_created_by_fkey(username, full_name), reviewer:profiles!submissions_reviewed_by_fkey(username, full_name)")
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
