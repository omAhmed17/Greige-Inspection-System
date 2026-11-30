// Team Leader alerts: alarm sound + popup + desktop notification whenever a
// supervisor submits a sample or defect. Runs on every Team Leader page.
// Anything submitted while the laptop was asleep/closed is shown as soon as
// the page is back (wake-up, tab focus, internet back, or the 30 s check).

(function () {
  let SEEN_KEY = "gis_alerts_seen_at";    // newest submission time the leader has acknowledged (per user)
  const CHECK_EVERY_MS = 30000;
  const ALARM_REPEAT_MS = 2500;
  const ALARM_MAX_MS = 60000;

  let audioCtx = null;
  let alarmTimer = null;
  let alarmStopTimer = null;
  let checking = false;
  let lastTick = Date.now();
  let shownIds = new Set();
  let myDept = null;          // "production" / "engineering" – alerts only for what my department did not reply to
  let withReplies = true;

  /* ---------- sound (generated, no audio file needed) ---------- */
  function unlockAudio() {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
    } catch (e) { /* no audio support */ }
  }
  // Browsers only allow sound after the user has clicked/typed on the page once
  ["click", "keydown", "touchstart"].forEach(ev => document.addEventListener(ev, unlockAudio, { passive: true }));

  function beepPattern() {
    if (!audioCtx) unlockAudio();
    if (!audioCtx) return;
    if (audioCtx.state === "suspended") audioCtx.resume();
    const t0 = audioCtx.currentTime;
    [[880, 0], [660, 0.22], [880, 0.44], [660, 0.66]].forEach(([freq, at]) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "square";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(0.25, t0 + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.2);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0 + at);
      osc.stop(t0 + at + 0.21);
    });
  }

  function startAlarm() {
    stopAlarm();
    beepPattern();
    alarmTimer = setInterval(beepPattern, ALARM_REPEAT_MS);
    alarmStopTimer = setTimeout(stopAlarm, ALARM_MAX_MS);
  }

  function stopAlarm() {
    clearInterval(alarmTimer);
    clearTimeout(alarmStopTimer);
    alarmTimer = alarmStopTimer = null;
  }

  /* ---------- desktop notification ---------- */
  function desktopNotify(items) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    if (document.visibilityState === "visible" && document.hasFocus()) return; // popup is enough
    const first = items[0];
    const title = items.length === 1 ? `New ${first.kind} – Machine ${first.machine_no}` : `${items.length} new submissions`;
    const body = items.length === 1
      ? `${submissionLabel(first)} · by ${personName(first.creator)}`
      : items.slice(0, 3).map(r => `${r.kind} · ${r.machine_no}`).join("\n");
    try {
      const n = new Notification(title, { body, tag: "gis-new-submissions", renotify: true, requireInteraction: true });
      n.onclick = () => { window.focus(); location.href = "approvals.html"; n.close(); };
    } catch (e) { /* some browsers only allow notifications from a service worker */ }
  }

  /* ---------- popup ---------- */
  function seenAt() { return localStorage.getItem(SEEN_KEY) || "1970-01-01T00:00:00Z"; }

  function acknowledge(items) {
    stopAlarm();
    const newest = items.reduce((m, r) => (r.created_at > m ? r.created_at : m), seenAt());
    localStorage.setItem(SEEN_KEY, newest);
    document.getElementById("alertModal")?.remove();
    shownIds = new Set();
  }

  function showPopup(items) {
    let modal = document.getElementById("alertModal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "alertModal";
      document.body.appendChild(modal);
    }
    const list = items.slice(0, 6).map(r => `
      <li class="${r.kind}">
        <span class="kind-tag ${r.kind}">${r.kind}</span>
        <strong>Machine ${escapeHtml(r.machine_no)}</strong> · ${escapeHtml(submissionLabel(r))}
        <div class="item-meta">by ${escapeHtml(personName(r.creator))} · ${fmtDate(r.created_at)}</div>
      </li>`).join("");
    modal.innerHTML = `
      <div class="alert-card" role="alertdialog" aria-labelledby="alertTitle">
        <div class="alert-bell">&#128276;</div>
        <h2 id="alertTitle">${items.length === 1 ? "New submission waiting for approval" : `${items.length} new submissions waiting for approval`}</h2>
        <ul>${list}</ul>
        ${items.length > 6 ? `<div class="item-meta">+ ${items.length - 6} more</div>` : ""}
        <div class="alert-actions-row">
          <button class="btn ghost" id="alertDismiss">Dismiss</button>
          <button class="btn" id="alertOpen">Open Approvals</button>
        </div>
      </div>`;
    modal.querySelector("#alertDismiss").onclick = () => acknowledge(items);
    modal.querySelector("#alertOpen").onclick = () => {
      acknowledge(items);
      if (!location.pathname.endsWith("approvals.html")) location.href = "approvals.html";
    };
  }

  /* ---------- top bar bell ---------- */
  function updateBell(count) {
    const bell = document.getElementById("bellBtn");
    if (!bell) return;
    bell.querySelector(".bell-count").textContent = count;
    bell.classList.toggle("has", count > 0);
    bell.title = `${count} waiting for ${myDept ? "your department's" : "a"} reply`;
  }

  function setupEnableButton() {
    const btn = document.getElementById("enableAlertsBtn");
    if (!btn) return;
    const needs = "Notification" in window && Notification.permission === "default";
    btn.hidden = !needs;
    btn.onclick = async () => {
      unlockAudio();
      beepPattern(); // test sound
      if ("Notification" in window) await Notification.requestPermission();
      btn.hidden = true;
      toast(Notification.permission === "granted" ? "Alerts are on" : "Sound alerts on (desktop notifications blocked)");
    };
  }

  /* ---------- check the database ---------- */
  async function check() {
    if (checking) return;
    checking = true;
    try {
      const base = "id, kind, machine_no, sample_option, defect, created_at, departments, creator:profiles!submissions_created_by_fkey(username, full_name)";
      let { data, error } = await sb.from("submissions")
        .select(withReplies ? base + ", replies:submission_replies(department)" : "id, kind, machine_no, sample_option, defect, created_at, creator:profiles!submissions_created_by_fkey(username, full_name)")
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(200);
      if (error && withReplies && (error.code === "PGRST200" || error.code === "42703")) { withReplies = false; checking = false; return check(); }
      if (error) return;
      if (myDept && withReplies) {
        data = data.filter(r => (!r.departments || r.departments.includes(myDept))
                             && !(r.replies || []).some(x => x.department === myDept));
      }

      updateBell(data.length);
      const unseen = data.filter(r => r.created_at > seenAt());
      const fresh = unseen.filter(r => !shownIds.has(r.id));
      if (!unseen.length) { document.getElementById("alertModal")?.remove(); stopAlarm(); return; }
      if (!fresh.length) return; // already showing these

      unseen.forEach(r => shownIds.add(r.id));
      showPopup(unseen);
      startAlarm();
      desktopNotify(fresh);
    } finally {
      checking = false;
    }
  }

  /* ---------- start ---------- */
  window.startLeaderAlerts = function (profile) {
    if (profile && profile.id) SEEN_KEY = "gis_alerts_seen_at_" + profile.id;
    myDept = typeof departmentOf === "function" ? departmentOf(profile) : null;
    setupEnableButton();
    check();

    // live: new submission or one approved somewhere else
    sb.channel("leader-alerts")
      .on("postgres_changes", { event: "*", schema: "public", table: "submissions" }, () => check())
      .on("postgres_changes", { event: "*", schema: "public", table: "submission_replies" }, () => check())
      .subscribe();

    // laptop opened / tab shown / internet back
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
    window.addEventListener("focus", check);
    window.addEventListener("online", check);

    // backup check, also notices when the laptop wakes from sleep
    setInterval(() => {
      const now = Date.now();
      if (now - lastTick > CHECK_EVERY_MS * 2) check(); // woke from sleep
      lastTick = now;
    }, 5000);
    setInterval(check, CHECK_EVERY_MS);
  };
})();
