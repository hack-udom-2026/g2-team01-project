const $ = (s) => document.querySelector(s);

const ROLE_NAMES = { customer: "ลูกค้า", courier: "คนส่งของ", admin: "แอดมิน" };
const ROLES = ["customer", "courier", "admin"];
const STATUS_CLASS = { "รับพัสดุ": "s1", "รอแอดมินรับ": "s1", "รับออเดอร์แล้ว": "s5", "กำลังขนส่ง": "s2", "กำลังนำจ่าย": "s3", "ส่งสำเร็จ": "s4", "ปฏิเสธ": "s7" };
const NEXT_STATUS = {
  "รับพัสดุ": "กำลังขนส่ง",
  "รับออเดอร์แล้ว": "กำลังขนส่ง",
  "กำลังขนส่ง": "กำลังนำจ่าย",
  "กำลังนำจ่าย": "ส่งสำเร็จ",
};

const ICONS = {
  home: '<svg viewBox="0 0 24 24"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
  boxSend: '<svg viewBox="0 0 24 24"><path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5"/><path d="M12 13v8"/></svg>',
  truck: '<svg viewBox="0 0 24 24"><path d="M1 7h12v9H1z"/><path d="M13 10h4l3 3v3h-7z"/><circle cx="6" cy="17.5" r="2"/><circle cx="16.5" cy="17.5" r="2"/></svg>',
  bell: '<svg viewBox="0 0 24 24"><path d="M18 16H6l1.5-3v-4a4.5 4.5 0 0 1 9 0v4z"/><path d="M10 19a2 2 0 0 0 4 0"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  person: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M5 21c0-4 3.5-6 7-6s7 2 7 6"/></svg>',
  history: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
};

const EVENT_NAMES = {
  register: "สมัครสมาชิก",
  login_success: "เข้าสู่ระบบสำเร็จ",
  login_failed: "เข้าสู่ระบบไม่สำเร็จ",
  logout: "ออกจากระบบ",
};

const PAGES = {
  home: "pageHome", track: "pageTrack", myList: "pageMyList", send: "pageSend",
  jobs: "pageJobs", jobHistory: "pageJobHistory", orders: "pageOrders",
  allParcels: "pageAllParcels", accessLogs: "pageAccessLogs", chat: "pageChat", account: "pageAccount",
};

const NAV = {
  customer: [
    ["home", "หน้าหลัก", "home", 0],
    ["myList", "ของฉัน", "list", 0],
    ["send", "ส่งพัสดุ", "boxSend", 1],
    ["chat", "ข้อความ", "chat", 0],
    ["account", "บัญชี", "person", 0],
  ],
  courier: [
    ["home", "หน้าหลัก", "home", 0],
    ["jobHistory", "ประวัติงาน", "list", 0],
    ["jobs", "งานของฉัน", "truck", 1],
    ["chat", "ข้อความ", "chat", 0],
    ["account", "บัญชี", "person", 0],
  ],
  admin: [
    ["home", "ภาพรวม", "home", 0],
    ["allParcels", "ทั้งหมด", "list", 0],
    ["orders", "คำสั่งใหม่", "bell", 1],
    ["accessLogs", "ประวัติการเข้าใช้", "history", 0],
    ["chat", "ข้อความ", "chat", 0],
    ["account", "บัญชี", "person", 0],
  ],
};

function loadToken() {
  try { return localStorage.getItem("dem_token") || ""; } catch { return ""; }
}
function saveToken(value) {
  try { localStorage.setItem("dem_token", value); } catch {}
}
function clearToken() {
  try { localStorage.removeItem("dem_token"); } catch {}
}

let token = loadToken();
let user = null;
let notifTimer = null;
let chatTimer = null;
let listTimer = null;
let chatWith = 0;
let myListTab = "send";
let savedAddrs = [];
let currentPage = "home";
let firstPoll = true;
const lastNotifIds = new Set();

let audioCtx = null;
let masterGain = null;
let soundOn = false;
let soundVolume = 0.85;
let sirenTimer = null;
let alarmActive = false;
let sirenOscillators = [];

const SIREN_TONES = [660, 990, 660, 990];
const SIREN_STEP = 0.32;
const MAX_GAIN = 0.8;

function ensureAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
  } catch {}
  return audioCtx;
}

function getMaster() {
  const ctx = ensureAudio();
  if (!ctx) return null;
  if (!masterGain) {
    masterGain = ctx.createGain();
    masterGain.gain.value = soundVolume * MAX_GAIN;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.1;
    masterGain.connect(limiter);
    limiter.connect(ctx.destination);
  }
  return masterGain;
}

function setVolume(value) {
  soundVolume = Math.min(1, Math.max(0, value));
  if (masterGain) masterGain.gain.value = soundVolume * MAX_GAIN;
  const slider = $("#volumeSlider");
  if (slider) slider.value = String(Math.round(soundVolume * 100));
  const label = $("#volumeValue");
  if (label) label.textContent = Math.round(soundVolume * 100) + "%";
}

function updateSoundBtn() {
  const btn = $("#soundBtn");
  btn.classList.toggle("on", soundOn);
  btn.textContent = soundOn ? "เสียงเปิดอยู่" : "เปิดเสียงแจ้งเตือน";
}

async function unlockSound(testSiren) {
  ensureAudio();
  if (!audioCtx) return;
  try {
    await audioCtx.resume();
  } catch {}
  soundOn = audioCtx.state === "running";
  updateSoundBtn();
  if (testSiren && soundOn) playSirenCycle();
}

function vibrateForAlarm() {
  if (!/Android/i.test(navigator.userAgent)) return;
  try {
    if (navigator.vibrate) navigator.vibrate([400, 200, 400, 200, 400]);
  } catch {}
}

function playSirenCycle() {
  const ctx = ensureAudio();
  const master = getMaster();
  if (!ctx || !master || ctx.state !== "running") return;
  const start = ctx.currentTime + 0.02;
  for (let i = 0; i < SIREN_TONES.length; i++) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t = start + i * SIREN_STEP;
    osc.type = "square";
    osc.frequency.setValueAtTime(SIREN_TONES[i], t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(1, t + 0.03);
    gain.gain.setValueAtTime(1, t + SIREN_STEP - 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + SIREN_STEP - 0.01);
    osc.connect(gain);
    gain.connect(master);
    osc.start(t);
    osc.stop(t + SIREN_STEP);
    sirenOscillators.push(osc);
    osc.onended = () => {
      sirenOscillators = sirenOscillators.filter((o) => o !== osc);
      try { gain.disconnect(); } catch {}
    };
  }
}

function startAlarm() {
  if (!soundOn || alarmActive) return;
  const ctx = ensureAudio();
  if (!ctx || ctx.state !== "running") return;
  alarmActive = true;
  $("#stopSoundBtn").classList.remove("hidden");
  playSirenCycle();
  vibrateForAlarm();
  clearInterval(sirenTimer);
  sirenTimer = setInterval(() => {
    if (!alarmActive) return;
    if (audioCtx && audioCtx.state === "running") playSirenCycle();
    vibrateForAlarm();
  }, 3000);
}

function stopAlarm() {
  alarmActive = false;
  clearInterval(sirenTimer);
  sirenTimer = null;
  const btn = $("#stopSoundBtn");
  if (btn) btn.classList.add("hidden");
  for (const osc of sirenOscillators.slice()) {
    try { osc.stop(); } catch {}
  }
  sirenOscillators = [];
  try { if (navigator.vibrate) navigator.vibrate(0); } catch {}
}

function toast(text) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = text;
  el.addEventListener("click", () => {
    el.remove();
    showPage(text.startsWith("แชท") ? "chat" : "orders");
  });
  $("#toasts").append(el);
  setTimeout(() => el.remove(), 6000);
}

async function pollAdmin() {
  const list = await api("/notifications");
  const fresh = list.filter((n) => !lastNotifIds.has(n.id));
  for (const n of fresh) lastNotifIds.add(n.id);
  const count = list.length;
  $("#notifCount").textContent = count ? String(count) : "";
  $("#topNotif").textContent = count ? String(count) : "";
  $("#topNotif").classList.toggle("hidden", !count);
  if (!firstPoll && fresh.length) {
    startAlarm();
    for (const n of fresh) toast(n.message);
  }
  firstPoll = false;
  if (currentPage === "orders") await loadOrders();
}

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch("/api" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "เกิดข้อผิดพลาด กรุณาลองอีกครั้ง");
  return data;
}

function showMsg(el, text, ok) {
  el.textContent = text;
  el.className = "msg " + (ok ? "success" : "error");
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function toUtcDate(utc) {
  return new Date(String(utc || "").replace(" ", "T") + "Z");
}

function thaiTime(utc) {
  const d = toUtcDate(utc);
  if (!utc || Number.isNaN(d.getTime())) return utc || "-";
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(d);
}

function bkkDay(utc) {
  const d = toUtcDate(utc);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(d);
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b === btn));
    ["login", "register", "forgot"].forEach((name) => {
      $("#" + name + "Form").classList.toggle("hidden", name !== btn.dataset.tab);
    });
    $("#authMsg").textContent = "";
  });
});

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const data = await api("/auth/login", { method: "POST", body: formData(e.target) });
    startApp(data.token, data.user);
  } catch (err) {
    showMsg($("#authMsg"), err.message, false);
  }
});

$("#registerForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const data = await api("/auth/register", { method: "POST", body: formData(e.target) });
    startApp(data.token, data.user);
  } catch (err) {
    showMsg($("#authMsg"), err.message, false);
  }
});

$("#forgotForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api("/auth/forgot", { method: "POST", body: formData(e.target) });
    showMsg($("#authMsg"), "ตั้งรหัสผ่านใหม่สำเร็จ กลับไปเข้าสู่ระบบได้เลย", true);
  } catch (err) {
    showMsg($("#authMsg"), err.message, false);
  }
});

function buildNav() {
  const nav = $("#bottomNav");
  nav.innerHTML = "";
  for (const [key, label, icon, center] of NAV[user.role]) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "nav-item" + (center ? " center" : "");
    btn.dataset.page = key;
    btn.innerHTML = ICONS[icon] + "<span>" + label + "</span>";
    btn.addEventListener("click", () => showPage(key));
    nav.append(btn);
  }
}

function showPage(key) {
  clearInterval(chatTimer);
  chatTimer = null;
  clearInterval(listTimer);
  listTimer = null;
  currentPage = key;
  document.querySelectorAll(".page").forEach((s) => s.classList.add("hidden"));
  $("#" + PAGES[key]).classList.remove("hidden");
  document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.page === key));
  if (key === "home") {
    renderRecent().catch(() => {});
    if (user.role === "admin") renderAdminHome().catch(() => {});
  }
  if (key === "myList") renderMyList().catch(() => {});
  if (key === "send") loadAddrSelect().catch(() => {});
  if (key === "jobs") renderJobs().catch(() => {});
  if (key === "jobHistory") renderJobHistory().catch(() => {});
  if (key === "orders") loadOrders().catch(() => {});
  if (key === "allParcels") renderAllParcels().catch(() => {});
  if (key === "accessLogs") loadAccessLogs().catch(() => {});
  if (key === "account") renderAddresses().catch(() => {});
  if (key === "chat") {
    openChat().catch(() => {});
    chatTimer = setInterval(() => {
      if (!user) return;
      if (user.role === "admin" && !chatWith) renderThreads().catch(() => {});
      else renderThread().catch(() => {});
    }, 5000);
  }
  if (user.role === "customer" && (key === "home" || key === "myList")) {
    listTimer = setInterval(() => {
      if (!user) return;
      if (currentPage === "home") renderRecent().catch(() => {});
      if (currentPage === "myList") renderMyList().catch(() => {});
    }, 5000);
  }
}

function startApp(newToken, newUser) {
  token = newToken;
  user = newUser;
  saveToken(token);
  stopAlarm();
  clearInterval(notifTimer);
  notifTimer = null;
  clearInterval(chatTimer);
  chatTimer = null;
  $("#authScreen").classList.add("hidden");
  $("#appScreen").classList.remove("hidden");
  $("#userBadge").textContent = user.name;
  $("#accName").textContent = user.name;
  $("#accPhone").textContent = "เบอร์โทร: " + user.phone;
  $("#accRole").textContent = "บทบาท: " + (ROLE_NAMES[user.role] || user.role);
  $("#goSendBtn").classList.toggle("hidden", user.role !== "customer");
  $("#adminHome").classList.toggle("hidden", user.role !== "admin");
  $("#soundBtn").classList.toggle("hidden", user.role !== "admin");
  $("#topNotif").classList.add("hidden");
  $("#recentTitle").textContent = user.role === "courier" ? "งานล่าสุด" : "พัสดุล่าสุด";
  firstPoll = true;
  lastNotifIds.clear();
  if (user.role === "admin") {
    notifTimer = setInterval(() => pollAdmin().catch(() => {}), 5000);
    pollAdmin().catch(() => {});
  }
  buildNav();
  showPage("home");
  refreshData();
}

function backToLogin() {
  token = "";
  user = null;
  stopAlarm();
  clearInterval(notifTimer);
  notifTimer = null;
  clearInterval(chatTimer);
  chatTimer = null;
  clearInterval(listTimer);
  listTimer = null;
  clearToken();
  $("#appScreen").classList.add("hidden");
  $("#authScreen").classList.remove("hidden");
  $("#soundBtn").classList.add("hidden");
  $("#topNotif").classList.add("hidden");
  $("#toasts").innerHTML = "";
  firstPoll = true;
  lastNotifIds.clear();
}

$("#logoutBtn").addEventListener("click", async () => {
  try {
    await api("/auth/logout", { method: "POST" });
  } catch {}
  backToLogin();
});

async function refreshData() {
  try {
    await renderRecent();
    if (user.role === "admin") await renderAdminHome();
  } catch (err) {
    alert(err.message);
  }
}

async function renderRecent() {
  const parcels = await api("/parcels");
  renderParcelList("#recentList", parcels.slice(0, 5), "ยังไม่มีรายการ");
}

document.querySelectorAll(".pill").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".pill").forEach((b) => b.classList.toggle("active", b === btn));
    myListTab = btn.dataset.tab;
    renderMyList().catch(() => {});
  });
});

async function renderMyList() {
  const parcels = myListTab === "send" ? await api("/parcels") : await api("/parcels/received");
  renderParcelList("#myList2", parcels,
    myListTab === "send" ? "ยังไม่มีพัสดุที่คุณส่ง" : "ยังไม่มีพัสดุที่ส่งถึงคุณ",
    { forceSender: myListTab === "recv" });
}

async function renderJobs() {
  const parcels = await api("/parcels");
  renderParcelList("#myJobs", parcels, "ยังไม่มีงานที่แอดมินมอบหมายให้คุณ", { jobBtns: true });
}

async function renderJobHistory() {
  const parcels = await api("/parcels");
  renderParcelList("#jobHistoryList", parcels.filter((p) => p.status === "ส่งสำเร็จ"), "ยังไม่มีงานที่ส่งสำเร็จ");
}

async function renderAllParcels() {
  const parcels = await api("/parcels");
  renderParcelList("#allParcels", parcels, "ยังไม่มีพัสดุในระบบ", { showCourier: true });
}

async function loadAccessLogs() {
  const params = new URLSearchParams();
  const q = $("#logSearch").value.trim();
  const date = $("#logDate").value;
  if (q) params.set("q", q);
  if (date) params.set("date", date);
  const data = await api("/access-logs" + (params.toString() ? "?" + params.toString() : ""));
  $("#logUsersToday").textContent = data.summary?.usersToday ?? 0;
  $("#logNewToday").textContent = data.summary?.newMembersToday ?? 0;
  const box = $("#accessLogList");
  box.innerHTML = "";
  const logs = data.logs || [];
  if (!logs.length) {
    box.innerHTML = '<p class="empty">ไม่พบประวัติการเข้าใช้</p>';
    return;
  }
  for (const log of logs) {
    const el = document.createElement("div");
    el.className = "parcel";
    el.innerHTML =
      '<div class="head">' +
      '<span class="code">' + escapeHtml(EVENT_NAMES[log.event] || log.event) + "</span>" +
      '<span class="status ' + (log.event === "login_failed" ? "s7" : "s1") + '">' +
      escapeHtml(ROLE_NAMES[log.role] || log.role || "-") + "</span>" +
      "</div>" +
      '<div class="item">ชื่อ: ' + escapeHtml(log.name || "-") + " · เบอร์: " + escapeHtml(log.phone || "-") + "</div>" +
      '<div class="meta">บทบาท: ' + escapeHtml(ROLE_NAMES[log.role] || log.role || "-") +
      "<br>อุปกรณ์: " + escapeHtml(log.device || "-") +
      "<br>เวลา: " + escapeHtml(thaiTime(log.created_at)) + "</div>";
    box.append(el);
  }
}

$("#logFilterForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#logMsg").textContent = "";
  try {
    await loadAccessLogs();
  } catch (err) {
    showMsg($("#logMsg"), err.message, false);
  }
});

$("#logClearBtn").addEventListener("click", async () => {
  $("#logSearch").value = "";
  $("#logDate").value = "";
  $("#logMsg").textContent = "";
  try {
    await loadAccessLogs();
  } catch (err) {
    showMsg($("#logMsg"), err.message, false);
  }
});

function renderParcelList(selector, parcels, emptyText, opts = {}) {
  const box = $(selector);
  box.innerHTML = "";
  if (!parcels.length) {
    box.innerHTML = '<p class="empty">' + escapeHtml(emptyText) + "</p>";
    return;
  }
  for (const p of parcels) box.append(parcelCard(p, opts));
}

function parcelCard(p, opts = {}) {
  const showSender = (opts.forceSender || (user && user.role !== "customer")) && p.customer_name;
  const el = document.createElement("div");
  el.className = "parcel";
  let html =
    '<div class="head">' +
    '<span class="code">' + escapeHtml(p.code) + "</span>" +
    '<span class="status ' + (STATUS_CLASS[p.status] || "s1") + '">' + escapeHtml(p.status) + "</span>" +
    "</div>" +
    '<div class="item">สินค้า: ' + escapeHtml(p.item_name || "-") + (p.weight ? " · " + p.weight + " กก." : "") +
    (p.total ? " · ยอดรวม " + p.total + " บาท" : "") + "</div>" +
    '<div class="meta">' +
    "ผู้รับ: " + escapeHtml(p.recipient_name) + " (" + escapeHtml(p.recipient_phone) + ")<br>" +
    escapeHtml(p.recipient_house) + " · " + escapeHtml(p.recipient_address) +
    (showSender ? "<br>ผู้ส่ง: " + escapeHtml(p.customer_name) : "") +
    (opts.showCourier ? "<br>คนส่ง: " + (p.courier_name ? escapeHtml(p.courier_name) : "ยังไม่ได้มอบหมาย") : "") +
    (p.map_link ? '<br>หมุดแผนที่: <a href="' + escapeHtml(p.map_link) + '" target="_blank" rel="noopener">เปิดแผนที่</a>' : "") +
    (p.status === "ปฏิเสธ" && p.reject_reason ? '<br>เหตุผลที่ปฏิเสธ: ' + escapeHtml(p.reject_reason) : "") +
    "<br>เวลา: " + escapeHtml(thaiTime(p.created_at)) +
    "</div>";
  if (opts.jobBtns) {
    const mapsUrl = p.map_link || "https://www.google.com/maps/search/?api=1&query=" +
      encodeURIComponent(p.recipient_house + " " + p.recipient_address);
    const next = NEXT_STATUS[p.status];
    const statusBtn = p.status === "ส่งสำเร็จ"
      ? '<button class="mini-btn done" disabled>ส่งสำเร็จแล้ว</button>'
      : next
        ? '<button class="mini-btn status-btn" data-id="' + p.id + '" data-status="' + next + '">อัปเดตเป็น ' + next + "</button>"
        : '<button class="mini-btn done" disabled>' + escapeHtml(p.status) + "</button>";
    html +=
      '<div class="job-actions">' +
      '<a class="mini-btn call" href="tel:' + escapeHtml(p.recipient_phone) + '">โทร</a>' +
      '<a class="mini-btn nav" href="' + escapeHtml(mapsUrl) + '" target="_blank" rel="noopener">นำทาง</a>' +
      statusBtn +
      "</div>";
  }
  el.innerHTML = html;
  return el;
}

$("#myJobs").addEventListener("click", async (e) => {
  const btn = e.target.closest(".status-btn");
  if (!btn) return;
  try {
    await api("/parcels/" + btn.dataset.id + "/status", { method: "PUT", body: { status: btn.dataset.status } });
    await renderJobs();
  } catch (err) {
    alert(err.message);
  }
});

async function loadOrders() {
  const [parcels, users] = await Promise.all([api("/parcels"), api("/users")]);
  renderPending(parcels.filter((p) => p.status === "รอแอดมินรับ"));
  const couriers = users.filter((u) => u.role === "courier");
  renderNewOrders(
    parcels.filter((p) => !p.courier_id && (p.status === "รับออเดอร์แล้ว" || p.status === "รับพัสดุ")),
    couriers
  );
}

function renderPending(orders) {
  const box = $("#pendingOrders");
  box.innerHTML = "";
  if (!orders.length) {
    box.innerHTML = '<p class="empty">ไม่มีคำสั่งซื้อใหม่รอรับ</p>';
    return;
  }
  for (const p of orders) {
    const el = document.createElement("div");
    el.className = "parcel";
    el.innerHTML =
      '<div class="head">' +
      '<span class="code">' + escapeHtml(p.code) + "</span>" +
      '<span class="status ' + (STATUS_CLASS[p.status] || "s1") + '">' + escapeHtml(p.status) + "</span>" +
      "</div>" +
      '<div class="item">สินค้า: ' + escapeHtml(p.item_name || "-") + (p.weight ? " · " + p.weight + " กก." : "") +
      " · ยอดรวม " + p.total + " บาท</div>" +
      '<div class="meta">' +
      "ผู้รับ: " + escapeHtml(p.recipient_name) + " (" + escapeHtml(p.recipient_phone) + ")<br>" +
      escapeHtml(p.recipient_house) + " · " + escapeHtml(p.recipient_address) +
      "<br>เวลา: " + escapeHtml(thaiTime(p.created_at)) +
      "</div>" +
      '<div class="order-actions">' +
      '<button type="button" class="btn accept-btn" data-id="' + p.id + '">รับ</button>' +
      '<button type="button" class="btn reject-btn" data-id="' + p.id + '">ปฏิเสธ</button>' +
      "</div>";
    box.append(el);
  }
}

$("#pendingOrders").addEventListener("click", async (e) => {
  const acceptBtn = e.target.closest(".accept-btn");
  const rejectBtn = e.target.closest(".reject-btn");
  if (!acceptBtn && !rejectBtn) return;
  stopAlarm();
  try {
    if (acceptBtn) {
      await api("/parcels/" + acceptBtn.dataset.id + "/accept", { method: "PUT" });
    } else {
      const reason = prompt("เหตุผลที่ปฏิเสธ (ลูกค้าจะเห็นเหตุผลนี้):");
      if (reason === null) return;
      if (!reason.trim()) {
        alert("ต้องใส่เหตุผลก่อนถึงจะปฏิเสธได้");
        return;
      }
      await api("/parcels/" + rejectBtn.dataset.id + "/reject", { method: "PUT", body: { reason: reason.trim() } });
    }
    await loadOrders();
  } catch (err) {
    alert(err.message);
  }
});

function renderNewOrders(orders, couriers) {
  const box = $("#newOrders");
  box.innerHTML = "";
  if (!orders.length) {
    box.innerHTML = '<p class="empty">ไม่มีคำสั่งใหม่รอมอบหมาย</p>';
    return;
  }
  for (const p of orders) {
    const el = document.createElement("div");
    el.className = "parcel";
    el.innerHTML =
      '<div class="head">' +
      '<span class="code">' + escapeHtml(p.code) + "</span>" +
      '<span class="status ' + (STATUS_CLASS[p.status] || "s1") + '">' + escapeHtml(p.status) + "</span>" +
      "</div>" +
      '<div class="item">สินค้า: ' + escapeHtml(p.item_name || "-") + " · ยอดรวม " + p.total + " บาท</div>" +
      '<div class="meta">' +
      "ผู้ส่ง: " + escapeHtml(p.customer_name || "-") + "<br>" +
      "ผู้รับ: " + escapeHtml(p.recipient_name) + " (" + escapeHtml(p.recipient_phone) + ")<br>" +
      escapeHtml(p.recipient_house) + " · " + escapeHtml(p.recipient_address) +
      "<br>เวลา: " + escapeHtml(thaiTime(p.created_at)) +
      "</div>" +
      (couriers.length
        ? '<div class="assign-row"><select class="assign-select" data-id="' + p.id + '">' +
          couriers.map((c) => '<option value="' + c.id + '">' + escapeHtml(c.name) + " (" + escapeHtml(c.phone) + ")</option>").join("") +
          '</select><button type="button" class="btn small assign-btn" data-id="' + p.id + '">มอบหมาย</button></div>'
        : '<p class="note">ยังไม่มีคนส่งในระบบ เปลี่ยนบทบาทผู้ใช้เป็น "คนส่งของ" ก่อน</p>');
    box.append(el);
  }
}

$("#newOrders").addEventListener("click", async (e) => {
  const btn = e.target.closest(".assign-btn");
  if (!btn) return;
  const select = btn.parentElement.querySelector(".assign-select");
  try {
    await api("/parcels/" + btn.dataset.id + "/courier", { method: "PUT", body: { courierId: Number(select.value) } });
    await loadOrders();
  } catch (err) {
    alert(err.message);
  }
});

$("#readNotifBtn").addEventListener("click", async () => {
  try {
    await api("/notifications/read", { method: "POST" });
    await pollAdmin();
  } catch (err) {
    alert(err.message);
  }
});

async function renderAdminHome() {
  $("#adminHome").classList.remove("hidden");
  const parcels = await api("/parcels");
  const todayStr = bkkDay(new Date().toISOString().slice(0, 19));
  const today = parcels.filter((p) => bkkDay(p.created_at) === todayStr);
  $("#statOrders").textContent = today.length;
  $("#statActive").textContent = parcels.filter((p) => p.status === "กำลังขนส่ง" || p.status === "กำลังนำจ่าย").length;
  $("#statDone").textContent = today.filter((p) => p.status === "ส่งสำเร็จ").length;
  $("#statRevenue").textContent = today.reduce((s, p) => s + (p.total || 0), 0);
  const { rate } = await api("/rate");
  $("#rateInput").value = rate;
  renderUsers(await api("/users"), "#homeUserList");
}

$("#saveRateBtn").addEventListener("click", async () => {
  try {
    await api("/rate", { method: "PUT", body: { rate: Number($("#rateInput").value) } });
    alert("บันทึกค่าส่งแล้ว");
  } catch (err) {
    alert(err.message);
  }
});

let pendingRoleChange = null;

function renderUsers(users, selector) {
  const box = $(selector);
  box.innerHTML = "";
  for (const u of users) {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML =
      '<span class="name">' + escapeHtml(u.name) + "</span>" +
      '<span class="phone">' + escapeHtml(u.phone) + "</span>" +
      "<select>" +
      ROLES.map((r) => '<option value="' + r + '"' + (r === u.role ? " selected" : "") + ">" + ROLE_NAMES[r] + "</option>").join("") +
      "</select>";
    const select = row.querySelector("select");
    select.addEventListener("change", () => {
      const newRole = select.value;
      select.value = u.role;
      if (newRole === u.role) return;
      pendingRoleChange = { userId: u.id, fromRole: u.role, toRole: newRole, selector };
      $("#roleConfirmText").textContent =
        "เปลี่ยนบทบาทของ " + u.name + " จาก " + ROLE_NAMES[u.role] + " เป็น " + ROLE_NAMES[newRole] + " ใช่ไหม";
      $("#roleConfirmOverlay").classList.remove("hidden");
    });
    box.append(row);
  }
}

$("#roleCancelBtn").addEventListener("click", () => {
  pendingRoleChange = null;
  $("#roleConfirmOverlay").classList.add("hidden");
});

$("#roleConfirmBtn").addEventListener("click", async () => {
  if (!pendingRoleChange) return;
  const change = pendingRoleChange;
  pendingRoleChange = null;
  $("#roleConfirmOverlay").classList.add("hidden");
  try {
    await api("/users/" + change.userId + "/role", { method: "PUT", body: { role: change.toRole } });
    renderUsers(await api("/users"), change.selector);
  } catch (err) {
    alert(err.message);
    renderUsers(await api("/users"), change.selector);
  }
});

async function loadAddrSelect() {
  savedAddrs = await api("/addresses");
  const sel = $("#addrSelect");
  sel.innerHTML = '<option value="">เลือกที่อยู่ที่บันทึกไว้</option>' +
    savedAddrs.map((a) => '<option value="' + a.id + '">' + escapeHtml(a.recipient_name + " · " + a.house) + "</option>").join("");
}

$("#addrSelect").addEventListener("change", (e) => {
  const a = savedAddrs.find((x) => String(x.id) === e.target.value);
  if (!a) return;
  const form = $("#parcelForm");
  form.querySelector('[name="recipientName"]').value = a.recipient_name;
  form.querySelector('[name="recipientPhone"]').value = a.recipient_phone;
  form.querySelector('[name="houseNumber"]').value = a.house;
  form.querySelector('[name="address"]').value = a.address;
});

let quoteTimer = null;
$("#parcelForm").addEventListener("input", (e) => {
  if (e.target.name !== "weight" && e.target.name !== "price") return;
  clearTimeout(quoteTimer);
  quoteTimer = setTimeout(async () => {
    const f = formData($("#parcelForm"));
    const w = Number(f.weight);
    const p = Number(f.price);
    if (!(w > 0) || !Number.isFinite(p) || p < 0) { $("#quoteTotal").textContent = ""; return; }
    try {
      const q = await api("/quote?weight=" + encodeURIComponent(f.weight) + "&price=" + encodeURIComponent(f.price));
      $("#quoteTotal").textContent = "ค่าส่ง " + q.shipping + " บาท · ยอดรวม " + q.total + " บาท";
    } catch {}
  }, 400);
});

$("#parcelForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  try {
    const f = formData(e.target);
    const p = await api("/parcels", { method: "POST", body: f });
    if (e.target.querySelector('[name="saveAddr"]').checked) {
      try {
        await api("/addresses", { method: "POST", body: {
          recipientName: f.recipientName,
          recipientPhone: f.recipientPhone,
          houseNumber: f.houseNumber,
          address: f.address,
        } });
      } catch {}
    }
    e.target.reset();
    $("#quoteTotal").textContent = "";
    showMsg($("#parcelMsg"), "ส่งคำสั่งซื้อแล้ว เลขพัสดุ " + p.code + " ยอดรวม " + p.total + " บาท สถานะ: รอแอดมินรับ", true);
    await renderRecent();
    await loadAddrSelect();
  } catch (err) {
    showMsg($("#parcelMsg"), err.message, false);
  } finally {
    submitBtn.disabled = false;
  }
});

$("#goSendBtn").addEventListener("click", () => showPage("send"));
$("#calcToggleBtn").addEventListener("click", () => {
  $("#calcBox").classList.toggle("hidden");
  $("#calcResult").textContent = "";
});

let calcTimer = null;
$("#calcBox").addEventListener("input", () => {
  clearTimeout(calcTimer);
  calcTimer = setTimeout(async () => {
    const w = Number($("#calcWeight").value);
    const p = Number($("#calcPrice").value);
    if (!(w > 0) || !Number.isFinite(p) || p < 0) { $("#calcResult").textContent = ""; return; }
    try {
      const q = await api("/quote?weight=" + encodeURIComponent(w) + "&price=" + encodeURIComponent(p));
      $("#calcResult").textContent = "ค่าส่ง " + q.shipping + " บาท · ยอดรวม " + q.total + " บาท";
    } catch {}
  }, 400);
});

async function renderAddresses() {
  savedAddrs = await api("/addresses");
  const box = $("#addrList");
  box.innerHTML = "";
  if (!savedAddrs.length) {
    box.innerHTML = '<p class="empty">ยังไม่มีที่อยู่ที่บันทึกไว้</p>';
    return;
  }
  for (const a of savedAddrs) {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML =
      "<span><b>" + escapeHtml(a.recipient_name) + "</b> · " + escapeHtml(a.recipient_phone) +
      "<br><small>" + escapeHtml(a.house) + " · " + escapeHtml(a.address) + "</small></span>" +
      '<button type="button" class="mini-btn del addr-del" data-id="' + a.id + '">ลบ</button>';
    box.append(row);
  }
}

$("#addrList").addEventListener("click", async (e) => {
  const btn = e.target.closest(".addr-del");
  if (!btn) return;
  try {
    await api("/addresses/" + btn.dataset.id, { method: "DELETE" });
    await renderAddresses();
    await loadAddrSelect();
  } catch (err) {
    alert(err.message);
  }
});

async function doTrack(code, resultSel, msgSel) {
  const box = $(resultSel);
  box.innerHTML = "";
  showMsg($(msgSel), "", true);
  try {
    const p = await api("/track/" + encodeURIComponent(code));
    box.innerHTML =
      '<div class="parcel">' +
      '<div class="head"><span class="code">' + escapeHtml(p.code) + "</span>" +
      '<span class="status ' + (STATUS_CLASS[p.status] || "s1") + '">' + escapeHtml(p.status) + "</span></div>" +
      '<div class="item">สินค้า: ' + escapeHtml(p.item_name || "-") + (p.weight ? " · " + p.weight + " กก." : "") + "</div>" +
      (p.recipient_address
        ? '<div class="meta">ผู้รับ: ' + escapeHtml(p.recipient_name) + " (" + escapeHtml(p.recipient_phone) + ")<br>" +
          escapeHtml(p.recipient_house) + " · " + escapeHtml(p.recipient_address) +
          (p.map_link ? '<br>หมุดแผนที่: <a href="' + escapeHtml(p.map_link) + '" target="_blank" rel="noopener">เปิดแผนที่</a>' : "") +
          "</div>"
        : '<p class="note">เข้าสู่ระบบเพื่อดูที่อยู่และเบอร์ผู้รับ</p>') +
      "</div>";
  } catch (err) {
    showMsg($(msgSel), err.message, false);
  }
}

$("#publicTrackForm").addEventListener("submit", (e) => {
  e.preventDefault();
  doTrack(formData(e.target).code.trim(), "#publicTrackResult", "#publicTrackMsg");
});

$("#trackForm").addEventListener("submit", (e) => {
  e.preventDefault();
  doTrack(formData(e.target).code.trim(), "#trackResult", "#trackMsg");
});

$("#homeSearchForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = formData(e.target).code.trim();
  showPage("track");
  $("#trackForm input[name=code]").value = code;
  doTrack(code, "#trackResult", "#trackMsg");
});

async function openChat() {
  chatWith = 0;
  if (user.role === "admin") await renderThreads();
  else await renderThread();
}

async function renderThreads() {
  $("#chatTitle").textContent = "ข้อความ";
  $("#chatThreads").classList.remove("hidden");
  $("#chatBox").classList.add("hidden");
  $("#chatForm").classList.add("hidden");
  $("#chatBackBtn").classList.add("hidden");
  const threads = await api("/messages/threads");
  const box = $("#chatThreads");
  box.innerHTML = "";
  if (!threads.length) {
    box.innerHTML = '<p class="empty">ยังไม่มีข้อความจากผู้ใช้</p>';
    return;
  }
  for (const t of threads) {
    const row = document.createElement("div");
    row.className = "row thread-row";
    row.innerHTML =
      "<span><b>" + escapeHtml(t.name) + "</b> (" + escapeHtml(t.phone) + ")<br>" +
      "<small>" + escapeHtml((t.text || "").slice(0, 40)) + " · " + escapeHtml(thaiTime(t.created_at)) + "</small></span>" +
      (t.unread ? '<span class="notif-count">' + t.unread + "</span>" : "");
    row.addEventListener("click", () => openThread(t.sender_id, t.name));
    box.append(row);
  }
}

async function openThread(id, name) {
  chatWith = id;
  $("#chatTitle").textContent = "แชทกับ " + name;
  $("#chatThreads").classList.add("hidden");
  $("#chatBox").classList.remove("hidden");
  $("#chatForm").classList.remove("hidden");
  $("#chatBackBtn").classList.remove("hidden");
  await renderThread();
}

async function renderThread() {
  $("#chatBox").classList.remove("hidden");
  $("#chatForm").classList.remove("hidden");
  $("#chatBackBtn").classList.toggle("hidden", user.role !== "admin");
  $("#chatTitle").textContent = user.role === "admin" ? $("#chatTitle").textContent : "ข้อความถึงทีมงาน";
  const msgs = await api("/messages" + (user.role === "admin" ? "?with=" + chatWith : ""));
  const box = $("#chatBox");
  box.innerHTML = "";
  if (!msgs.length) {
    box.innerHTML = '<p class="empty">ยังไม่มีข้อความ เริ่มพิมพ์ได้เลย</p>';
    return;
  }
  for (const m of msgs) box.append(bubble(m));
}

function bubble(m) {
  const mine = m.sender_id === user.id;
  const el = document.createElement("div");
  el.className = "bubble " + (mine ? "mine" : "their");
  el.innerHTML = escapeHtml(m.text) + '<span class="bubble-time">' + escapeHtml(thaiTime(m.created_at)) + "</span>";
  return el;
}

$("#chatForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = e.target.text;
  const text = input.value.trim();
  if (!text) return;
  try {
    const body = user.role === "admin" ? { text, to: chatWith } : { text };
    await api("/messages", { method: "POST", body });
    input.value = "";
    await renderThread();
  } catch (err) {
    alert(err.message);
  }
});

$("#chatBackBtn").addEventListener("click", () => renderThreads().catch(() => {}));

$("#soundBtn").addEventListener("click", async () => {
  if (soundOn) {
    soundOn = false;
    updateSoundBtn();
    stopAlarm();
    return;
  }
  await unlockSound(true);
});
$("#stopSoundBtn").addEventListener("click", () => stopAlarm());
$("#testSoundBtn").addEventListener("click", async () => {
  ensureAudio();
  if (!audioCtx) return;
  try {
    await audioCtx.resume();
  } catch {}
  soundOn = audioCtx.state === "running";
  updateSoundBtn();
  if (soundOn) {
    playSirenCycle();
    vibrateForAlarm();
  }
});
$("#volumeSlider").addEventListener("input", (e) => setVolume(Number(e.target.value) / 100));
setVolume(soundVolume);
$("#topNotif").addEventListener("click", () => showPage("orders"));
document.addEventListener("pointerdown", () => {
  ensureAudio();
  if (audioCtx) unlockSound(false);
}, { once: true });

let deferredInstall = null;

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstall = e;
  $("#installBtn").classList.remove("hidden");
});

window.addEventListener("appinstalled", () => {
  deferredInstall = null;
  $("#installBtn").classList.add("hidden");
});

$("#installBtn").addEventListener("click", async () => {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  const { outcome } = await deferredInstall.userChoice;
  deferredInstall = null;
  if (outcome !== "accepted") $("#installBtn").classList.add("hidden");
});

document.querySelectorAll(".privacy-open").forEach((btn) => {
  btn.addEventListener("click", () => $("#privacyOverlay").classList.remove("hidden"));
});

$("#privacyClose").addEventListener("click", () => $("#privacyOverlay").classList.add("hidden"));

$("#privacyOverlay").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) $("#privacyOverlay").classList.add("hidden");
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

(async () => {
  if (!token) return;
  try {
    const data = await api("/me");
    startApp(token, data.user);
  } catch {
    backToLogin();
  }
})();
