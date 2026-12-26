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
    ["home", "หน้าแรก", "home", 0],
    ["myList", "ของฉัน", "list", 0],
    ["send", "ส่งพัสดุ", "boxSend", 1],
    ["chat", "ข้อความ", "chat", 0],
    ["account", "บัญชี", "person", 0],
  ],
  courier: [
    ["home", "หน้าแรก", "home", 0],
    ["jobHistory", "ประวัติ", "list", 0],
    ["jobs", "งานของฉัน", "truck", 1],
    ["chat", "ข้อความ", "chat", 0],
    ["account", "บัญชี", "person", 0],
  ],
  admin: [
    ["home", "หน้าแรก", "home", 0],
    ["allParcels", "ทั้งหมด", "list", 0],
    ["orders", "คำสั่งใหม่", "bell", 1],
    ["accessLogs", "ประวัติ", "history", 0],
    ["chat", "ข้อความ", "chat", 0],
    ["account", "บัญชี", "person", 0],
  ],
};

const NAV_TONE = {
  home: "blue",
  myList: "purple",
  allParcels: "purple",
  send: "orange",
  jobs: "orange",
  orders: "orange",
  jobHistory: "green",
  accessLogs: "green",
  chat: "sky",
  account: "pink",
};

const QR_EXP = new Array(512);
const QR_LOG = new Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    QR_EXP[i] = x;
    QR_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) QR_EXP[i] = QR_EXP[i - 255];
}

const QR_ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

function qrMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return QR_EXP[QR_LOG[a] + QR_LOG[b]];
}

function qrRsEncode(data, ecLen) {
  let gen = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(gen.length + 1).fill(0);
    const root = QR_EXP[i];
    for (let k = 0; k < gen.length; k++) {
      next[k] ^= qrMul(gen[k], root);
      next[k + 1] ^= gen[k];
    }
    gen = next;
  }
  const genHigh = [];
  for (let k = 0; k < ecLen; k++) genHigh.push(gen[ecLen - 1 - k]);
  const rem = new Array(ecLen).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.shift();
    rem.push(0);
    for (let k = 0; k < ecLen; k++) rem[k] ^= qrMul(genHigh[k], factor);
  }
  return rem;
}

function qrBits(text, dataCodewords) {
  const bits = [];
  const push = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  push(0b0010, 4);
  push(text.length, 9);
  for (let i = 0; i < text.length; i += 2) {
    if (i + 1 < text.length) push(QR_ALNUM.indexOf(text[i]) * 45 + QR_ALNUM.indexOf(text[i + 1]), 11);
    else push(QR_ALNUM.indexOf(text[i]), 6);
  }
  const cap = dataCodewords * 8;
  for (let i = 0; i < 4 && bits.length < cap; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const pads = [0xec, 0x11];
  let pi = 0;
  while (bits.length < cap) push(pads[pi++ % 2], 8);
  const bytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    bytes.push(b);
  }
  return bytes;
}

function qrFormatBits(eclBits, mask) {
  const data = (eclBits << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function qrMatrix(text) {
  const upper = String(text || "").toUpperCase();
  if (!upper.length) throw new Error("empty");
  for (const ch of upper) {
    if (QR_ALNUM.indexOf(ch) < 0) throw new Error("unsupported");
  }
  if (upper.length > 20) throw new Error("too long");
  const version = upper.length <= 10 ? 1 : 2;
  const size = 21 + 4 * (version - 1);
  const dataCodewords = version === 1 ? 9 : 16;
  const ecLen = version === 1 ? 17 : 28;
  const data = qrBits(upper, dataCodewords);
  const all = data.concat(qrRsEncode(data, ecLen));
  const matrix = Array.from({ length: size }, () => new Array(size).fill(false));
  const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const setFn = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    matrix[y][x] = dark;
    fn[y][x] = true;
  };
  for (let i = 0; i < size; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFn(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  if (version === 2) {
    const cx = size - 7;
    const cy = size - 7;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        setFn(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
  const mask = 0;
  const fbits = qrFormatBits(2, mask);
  const getBit = (v, i) => ((v >>> i) & 1) !== 0;
  for (let i = 0; i <= 5; i++) setFn(8, i, getBit(fbits, i));
  setFn(8, 7, getBit(fbits, 6));
  setFn(8, 8, getBit(fbits, 7));
  setFn(7, 8, getBit(fbits, 8));
  for (let i = 9; i < 15; i++) setFn(14 - i, 8, getBit(fbits, i));
  for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, getBit(fbits, i));
  for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, getBit(fbits, i));
  setFn(8, size - 8, true);
  const dataBits = [];
  for (const b of all) {
    for (let i = 7; i >= 0; i--) dataBits.push((b >>> i) & 1);
  }
  let bi = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!fn[y][x]) {
          let bit = bi < dataBits.length ? dataBits[bi] : 0;
          bi++;
          if (mask === 0 && (x + y) % 2 === 0) bit ^= 1;
          matrix[y][x] = bit === 1;
        }
      }
    }
  }
  return matrix;
}

function getQrMatrix(code) {
  const key = normalizeParcelCode(code);
  if (!qrCache.has(key)) qrCache.set(key, qrMatrix(key));
  return qrCache.get(key);
}

function normalizeParcelCode(value) {
  const raw = String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!raw) return "";
  if (/^\d{6}$/.test(raw)) return "DEM" + raw;
  return raw;
}

function rememberParcel(p) {
  if (p && p.code) parcelCache.set(p.code, p);
}

function codeLineHtml(code) {
  const safe = escapeHtml(code);
  return (
    '<div class="code-line">' +
    '<span class="code-label">เลขพัสดุ:</span>' +
    '<span class="code">' + safe + "</span>" +
    '<button type="button" class="copy-code-btn" data-code="' + safe + '">คัดลอก</button>' +
    "</div>"
  );
}

function detailHtml(p, opts = {}) {
  const safeCode = escapeHtml(p.code);
  const hasRecipient = !!(p.recipient_name || p.recipient_address || p.recipient_phone);
  let meta = "";
  if (hasRecipient) {
    const addr = [p.recipient_house, p.recipient_address].filter(Boolean).map(escapeHtml).join(" · ");
    meta =
      '<div class="meta">' +
      "ผู้รับ: " + escapeHtml(p.recipient_name || "-") + " (" + escapeHtml(p.recipient_phone || "-") + ")<br>" +
      (addr ? addr + "<br>" : "") +
      (p.map_link ? '<br>หมุดแผนที่: <a href="' + escapeHtml(p.map_link) + '" target="_blank" rel="noopener">เปิดแผนที่</a>' : "") +
      (p.created_at ? "<br>เวลา: " + escapeHtml(thaiTime(p.created_at)) : "") +
      "</div>";
  } else if (opts.showLoginNote) {
    meta =
      '<div class="meta">' +
      (p.created_at ? "เวลา: " + escapeHtml(thaiTime(p.created_at)) + "<br>" : "") +
      '<span class="note-inline">เข้าสู่ระบบเพื่อดูที่อยู่และเบอร์ผู้รับ</span>' +
      "</div>";
  } else if (p.created_at) {
    meta = '<div class="meta">เวลา: ' + escapeHtml(thaiTime(p.created_at)) + "</div>";
  }
  const itemLine =
    "สินค้า: " + escapeHtml(p.item_name || "-") +
    (p.weight != null && p.weight !== "" ? " · " + escapeHtml(p.weight) + " กก." : "") +
    (p.total != null && p.total !== "" ? " · ยอดรวม " + escapeHtml(p.total) + " บาท" : "");
  return (
    '<div class="parcel detail-card">' +
    '<div class="head">' +
    codeLineHtml(p.code) +
    '<span class="status ' + (STATUS_CLASS[p.status] || "s1") + '">' + escapeHtml(p.status || "-") + "</span>" +
    "</div>" +
    '<div class="item">' + itemLine + "</div>" +
    meta +
    '<div class="qr-panel">' +
    '<div class="qr-box"><canvas class="qr-canvas" data-code="' + safeCode + '"></canvas></div>' +
    '<div class="qr-actions">' +
    '<p class="qr-title">QR เลขพัสดุ</p>' +
    '<button type="button" class="btn save-slip-btn" data-code="' + safeCode + '">บันทึกใบพัสดุเป็นรูป</button>' +
    "</div>" +
    "</div>" +
    "</div>"
  );
}

function drawQrCanvas(canvas, code) {
  let matrix;
  try {
    matrix = getQrMatrix(code);
  } catch {
    return;
  }
  const margin = 4;
  const total = matrix.length + margin * 2;
  const scale = Math.max(4, Math.floor(220 / total));
  const px = total * scale;
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = "#0F172A";
  for (let y = 0; y < matrix.length; y++) {
    for (let x = 0; x < matrix.length; x++) {
      if (matrix[y][x]) ctx.fillRect((x + margin) * scale, (y + margin) * scale, scale, scale);
    }
  }
}

function initDetailWidgets(root) {
  root.querySelectorAll(".qr-canvas").forEach((canvas) => {
    drawQrCanvas(canvas, canvas.dataset.code);
  });
}

function wrapCanvasText(ctx, text, maxWidth) {
  const lines = [];
  let line = "";
  for (const ch of String(text)) {
    if (line && ctx.measureText(line + ch).width > maxWidth) {
      lines.push(line);
      line = ch;
    } else {
      line += ch;
    }
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}

function buildSlipCanvas(p) {
  const matrix = getQrMatrix(p.code);
  const W = 720;
  const pad = 48;
  const rows = [];
  rows.push(["สินค้า", p.item_name || "-"]);
  if (p.weight != null && p.weight !== "") rows.push(["น้ำหนัก", p.weight + " กก."]);
  if (p.total != null && p.total !== "") rows.push(["ยอดรวม", p.total + " บาท"]);
  rows.push(["สถานะ", p.status || "-"]);
  if (p.recipient_name) rows.push(["ผู้รับ", p.recipient_name + (p.recipient_phone ? " (" + p.recipient_phone + ")" : "")]);
  const addr = [p.recipient_house, p.recipient_address].filter(Boolean).join(" ");
  if (addr) rows.push(["ที่อยู่", addr]);
  if (p.created_at) rows.push(["วันที่สร้าง", thaiTime(p.created_at)]);

  const canvas = document.createElement("canvas");
  const measure = canvas.getContext("2d");
  measure.font = '600 23px "Sarabun", sans-serif';
  const valueX = pad + 150;
  const maxValueWidth = W - valueX - pad;
  const wrapped = rows.map(([label, value]) => ({
    label,
    lines: wrapCanvasText(measure, value, maxValueWidth),
  }));
  const lineH = 34;
  let bodyH = 0;
  for (const r of wrapped) bodyH += r.lines.length * lineH + 10;

  const moduleSize = 8;
  const qrTotal = matrix.length + 8;
  const qrPx = qrTotal * moduleSize;
  const framePad = 16;
  const frameSize = qrPx + framePad * 2;
  const qrTop = 112 + 30 + 26 + 60 + 24;
  const dividerY = qrTop + frameSize + 24;
  const detailsTop = dividerY + 36;
  const H = detailsTop + bodyH + 46;

  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = "#3730A3";
  ctx.fillRect(0, 0, W, 112);
  ctx.fillStyle = "#ffffff";
  ctx.font = '700 34px "Prompt", "Sarabun", sans-serif';
  ctx.fillText("Dem Transport", pad, 56);
  ctx.fillStyle = "rgba(255,255,255,0.88)";
  ctx.font = '500 20px "Sarabun", sans-serif';
  ctx.fillText("ใบพัสดุ / Parcel Slip", pad, 88);

  ctx.fillStyle = "#64748B";
  ctx.font = '500 20px "Sarabun", sans-serif';
  ctx.fillText("เลขพัสดุ:", pad, 172);
  ctx.fillStyle = "#3730A3";
  ctx.font = '700 48px "Prompt", "Sarabun", sans-serif';
  ctx.fillText(String(p.code || ""), pad, 232);

  const qrX = Math.round((W - frameSize) / 2);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(qrX, qrTop, frameSize, frameSize);
  ctx.strokeStyle = "#E2E8F0";
  ctx.lineWidth = 2;
  ctx.strokeRect(qrX, qrTop, frameSize, frameSize);
  ctx.fillStyle = "#0F172A";
  for (let y = 0; y < matrix.length; y++) {
    for (let x = 0; x < matrix.length; x++) {
      if (matrix[y][x]) {
        ctx.fillRect(
          qrX + framePad + (x + 4) * moduleSize,
          qrTop + framePad + (y + 4) * moduleSize,
          moduleSize,
          moduleSize
        );
      }
    }
  }

  ctx.strokeStyle = "#E2E8F0";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, dividerY);
  ctx.lineTo(W - pad, dividerY);
  ctx.stroke();

  let y = detailsTop;
  for (const r of wrapped) {
    ctx.fillStyle = "#64748B";
    ctx.font = '500 20px "Sarabun", sans-serif';
    ctx.fillText(r.label, pad, y);
    ctx.fillStyle = "#0F172A";
    ctx.font = '600 23px "Sarabun", sans-serif';
    for (const line of r.lines) {
      ctx.fillText(line, valueX, y);
      y += lineH;
    }
    y += 10;
  }

  ctx.fillStyle = "#94A3B8";
  ctx.font = '400 18px "Sarabun", sans-serif';
  ctx.fillText("ติดตามสถานะได้ที่ Dem Transport ด้วยเลขพัสดุนี้", pad, H - 24);

  return canvas;
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.append(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function saveSlipImage(code) {
  const key = normalizeParcelCode(code);
  const p = parcelCache.get(key) || parcelCache.get(code);
  if (!p) return Promise.reject(new Error("ไม่พบข้อมูลพัสดุ"));
  let canvas;
  try {
    canvas = buildSlipCanvas(p);
  } catch {
    return Promise.reject(new Error("สร้างรูปไม่สำเร็จ"));
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("สร้างรูปไม่สำเร็จ"));
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "parcel-" + key + ".png";
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      resolve(true);
    }, "image/png");
  });
}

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
const parcelCache = new Map();
const qrCache = new Map();
let qrScanner = null;
let qrLibPromise = null;
let qrScanTargetBtn = null;
let qrScanHandling = false;
let pendingAvatar = null;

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
  const navBadge = document.querySelector('.nav-item[data-page="orders"] .nav-badge');
  if (navBadge) {
    navBadge.textContent = count ? String(count) : "";
    navBadge.classList.toggle("hidden", !count);
  }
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

function avatarHtml(name, avatar) {
  if (avatar) return '<img src="' + escapeHtml(avatar) + '" alt="">';
  const initial = String(name || "").trim().charAt(0).toUpperCase();
  return "<span>" + escapeHtml(initial || "?") + "</span>";
}

function renderAvatarEl(el, name, avatar) {
  if (!el) return;
  el.innerHTML = avatarHtml(name, avatar);
  el.classList.toggle("has-img", !!avatar);
}

function refreshAvatarUI() {
  if (!user) return;
  renderAvatarEl($("#userAvatar"), user.name, user.avatar);
  renderAvatarEl($("#profileAvatar"), user.name, user.avatar);
  const removeBtn = $("#removeAvatarBtn");
  if (removeBtn) removeBtn.classList.toggle("hidden", !user.avatar);
}

function setAvatarMsg(text, ok) {
  const el = $("#avatarMsg");
  if (!el) return;
  el.textContent = text || "";
  el.className = "msg" + (text ? (ok ? " success" : " error") : "");
}

function resetAvatarUI() {
  pendingAvatar = null;
  const previewBox = $("#avatarPreviewBox");
  if (previewBox) previewBox.classList.add("hidden");
  const actions = $("#avatarActions");
  if (actions) actions.classList.remove("hidden");
  const menu = $("#avatarSourceMenu");
  if (menu) menu.classList.add("hidden");
  const preview = $("#avatarPreview");
  if (preview) preview.innerHTML = "";
  const input = $("#avatarInput");
  if (input) input.value = "";
  const cam = $("#avatarCameraInput");
  if (cam) cam.value = "";
}

function renderProfile() {
  if (!user) return;
  resetAvatarUI();
  refreshAvatarUI();
  setAvatarMsg("", true);
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("อ่านไฟล์รูปไม่สำเร็จ"));
    };
    img.src = url;
  });
}

async function processAvatarFile(file) {
  if (!file) throw new Error("ไม่พบไฟล์รูป");
  const allowed = ["image/jpeg", "image/png", "image/webp"];
  if (!allowed.includes(file.type)) throw new Error("รองรับเฉพาะไฟล์ JPG, PNG หรือ WebP");
  if (file.size > 15 * 1024 * 1024) throw new Error("ไฟล์รูปใหญ่เกินไป กรุณาเลือกรูปอื่น");
  const img = await loadImageFile(file);
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) throw new Error("อ่านไฟล์รูปไม่สำเร็จ");
  const side = Math.min(iw, ih);
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 256, 256);
  ctx.drawImage(img, (iw - side) / 2, (ih - side) / 2, side, side, 0, 0, 256, 256);
  for (const quality of [0.85, 0.72, 0.6, 0.45]) {
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const b64 = dataUrl.split(",")[1] || "";
    const bytes = Math.floor((b64.length * 3) / 4);
    if (bytes <= 100 * 1024) return dataUrl;
  }
  throw new Error("รูปมีขนาดเกิน 100KB กรุณาเลือกรูปอื่น");
}

async function handleAvatarFile(file) {
  setAvatarMsg("กำลังเตรียมรูป...", true);
  try {
    const dataUrl = await processAvatarFile(file);
    pendingAvatar = dataUrl;
    renderAvatarEl($("#avatarPreview"), user.name, dataUrl);
    $("#avatarPreviewBox").classList.remove("hidden");
    $("#avatarActions").classList.add("hidden");
    $("#avatarSourceMenu").classList.add("hidden");
    setAvatarMsg("ตรวจสอบตัวอย่างรูปแล้วกดบันทึก", true);
  } catch (err) {
    pendingAvatar = null;
    setAvatarMsg(err.message, false);
  }
}

async function saveAvatar() {
  if (!pendingAvatar) return;
  const btn = $("#saveAvatarBtn");
  btn.disabled = true;
  try {
    const data = await api("/me/avatar", { method: "PUT", body: { avatar: pendingAvatar } });
    user = { ...user, ...data.user };
    resetAvatarUI();
    refreshAvatarUI();
    setAvatarMsg("บันทึกรูปโปรไฟล์แล้ว", true);
  } catch (err) {
    setAvatarMsg(err.message, false);
  } finally {
    btn.disabled = false;
  }
}

async function deleteAvatar() {
  if (!user || !user.avatar) return;
  const btn = $("#removeAvatarBtn");
  if (btn) btn.disabled = true;
  try {
    const data = await api("/me/avatar", { method: "DELETE" });
    user = { ...user, ...data.user };
    resetAvatarUI();
    refreshAvatarUI();
    setAvatarMsg("ลบรูปโปรไฟล์แล้ว", true);
  } catch (err) {
    setAvatarMsg(err.message, false);
  } finally {
    if (btn) btn.disabled = false;
  }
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
  for (const [key, label, icon] of NAV[user.role]) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "nav-item tone-" + (NAV_TONE[key] || "blue");
    btn.dataset.page = key;
    btn.innerHTML =
      '<span class="nav-icon">' + ICONS[icon] +
      (key === "orders" ? '<span class="nav-badge hidden"></span>' : "") +
      '</span><span class="nav-label">' + label + "</span>";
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
  if (key === "send") {
    const os = $("#orderSuccess");
    if (os) {
      os.classList.add("hidden");
      os.innerHTML = "";
    }
    loadAddrSelect().catch(() => {});
  }
  if (key === "jobs") renderJobs().catch(() => {});
  if (key === "jobHistory") renderJobHistory().catch(() => {});
  if (key === "orders") loadOrders().catch(() => {});
  if (key === "allParcels") renderAllParcels().catch(() => {});
  if (key === "accessLogs") loadAccessLogs().catch(() => {});
  if (key === "account") {
    renderProfile();
    renderAddresses().catch(() => {});
  }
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
  refreshAvatarUI();
  resetAvatarUI();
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
  resetAvatarUI();
  setAvatarMsg("", true);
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
  rememberParcel(p);
  const showSender = (opts.forceSender || (user && user.role !== "customer")) && p.customer_name;
  const el = document.createElement("div");
  el.className = "parcel";
  let html =
    '<div class="head">' +
    codeLineHtml(p.code) +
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
    "</div>" +
    '<div class="parcel-tools"><button type="button" class="detail-open-btn" data-code="' + escapeHtml(p.code) + '">QR / บันทึกใบพัสดุ</button></div>';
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
    rememberParcel(p);
    const el = document.createElement("div");
    el.className = "parcel";
    el.innerHTML =
      '<div class="head">' +
      codeLineHtml(p.code) +
      '<span class="status ' + (STATUS_CLASS[p.status] || "s1") + '">' + escapeHtml(p.status) + "</span>" +
      "</div>" +
      '<div class="item">สินค้า: ' + escapeHtml(p.item_name || "-") + (p.weight ? " · " + p.weight + " กก." : "") +
      " · ยอดรวม " + p.total + " บาท</div>" +
      '<div class="meta">' +
      "ผู้รับ: " + escapeHtml(p.recipient_name) + " (" + escapeHtml(p.recipient_phone) + ")<br>" +
      escapeHtml(p.recipient_house) + " · " + escapeHtml(p.recipient_address) +
      "<br>เวลา: " + escapeHtml(thaiTime(p.created_at)) +
      "</div>" +
      '<div class="parcel-tools"><button type="button" class="detail-open-btn" data-code="' + escapeHtml(p.code) + '">QR / บันทึกใบพัสดุ</button></div>' +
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
    rememberParcel(p);
    const el = document.createElement("div");
    el.className = "parcel";
    el.innerHTML =
      '<div class="head">' +
      codeLineHtml(p.code) +
      '<span class="status ' + (STATUS_CLASS[p.status] || "s1") + '">' + escapeHtml(p.status) + "</span>" +
      "</div>" +
      '<div class="item">สินค้า: ' + escapeHtml(p.item_name || "-") + " · ยอดรวม " + p.total + " บาท</div>" +
      '<div class="meta">' +
      "ผู้ส่ง: " + escapeHtml(p.customer_name || "-") + "<br>" +
      "ผู้รับ: " + escapeHtml(p.recipient_name) + " (" + escapeHtml(p.recipient_phone) + ")<br>" +
      escapeHtml(p.recipient_house) + " · " + escapeHtml(p.recipient_address) +
      "<br>เวลา: " + escapeHtml(thaiTime(p.created_at)) +
      "</div>" +
      '<div class="parcel-tools"><button type="button" class="detail-open-btn" data-code="' + escapeHtml(p.code) + '">QR / บันทึกใบพัสดุ</button></div>' +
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
      '<span class="avatar avatar-sm">' + avatarHtml(u.name, u.avatar) + "</span>" +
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
  const successBox = $("#orderSuccess");
  successBox.classList.add("hidden");
  successBox.innerHTML = "";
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
    showMsg($("#parcelMsg"), "", true);
    rememberParcel(p);
    successBox.innerHTML = "<h2>ส่งคำสั่งซื้อสำเร็จ</h2>" + detailHtml(p);
    successBox.classList.remove("hidden");
    initDetailWidgets(successBox);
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
    const p = await api("/track/" + encodeURIComponent(normalizeParcelCode(code)));
    rememberParcel(p);
    box.innerHTML = detailHtml(p, { showLoginNote: true });
    initDetailWidgets(box);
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

function qrScanContext(btn) {
  const form = btn && btn.closest("form");
  if (!form) return null;
  if (form.id === "publicTrackForm") {
    return { input: form.querySelector('input[name="code"]'), result: "#publicTrackResult", msg: "#publicTrackMsg" };
  }
  if (form.id === "trackForm") {
    return { input: form.querySelector('input[name="code"]'), result: "#trackResult", msg: "#trackMsg" };
  }
  if (form.id === "homeSearchForm") {
    return {
      input: document.querySelector('#trackForm input[name="code"]'),
      result: "#trackResult",
      msg: "#trackMsg",
      openTrack: true,
    };
  }
  return null;
}

const QR_LIB_URLS = [
  "https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js",
  "https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js",
];

function loadQrScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.onload = () => {
      if (window.Html5Qrcode) resolve(window.Html5Qrcode);
      else reject(new Error("load failed"));
    };
    script.onerror = () => reject(new Error("load failed"));
    document.head.append(script);
  });
}

function loadQrScannerLib() {
  if (window.Html5Qrcode) return Promise.resolve(window.Html5Qrcode);
  if (!qrLibPromise) {
    qrLibPromise = (async () => {
      for (const url of QR_LIB_URLS) {
        try {
          return await loadQrScript(url);
        } catch {}
      }
      throw new Error("โหลดไลบรารีสแกนไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ต");
    })().catch((err) => {
      qrLibPromise = null;
      throw err;
    });
  }
  return qrLibPromise;
}

async function stopQrScanner() {
  if (!qrScanner) return;
  const scanner = qrScanner;
  qrScanner = null;
  try {
    await scanner.stop();
  } catch {}
  try {
    await scanner.clear();
  } catch {}
}

async function closeQrScanner() {
  await stopQrScanner();
  const overlay = $("#qrScannerOverlay");
  if (overlay) overlay.classList.add("hidden");
  const reader = $("#qrReader");
  if (reader) reader.innerHTML = "";
  const fileInput = $("#qrFileInput");
  if (fileInput) fileInput.value = "";
}

function qrCameraErrorMessage(err) {
  const text = String(err && (err.name || err.message) || err || "");
  if (/NotAllowed|Permission|denied/i.test(text)) {
    return "ไม่ได้รับอนุญาตให้ใช้กล้อง กรุณาอนุญาตกล้อง (Camera) ในการตั้งค่าเบราว์เซอร์ แล้วลองอีกครั้ง หรือเปิดใน Chrome / Safari";
  }
  if (/NotFound|DevicesNotFound|device not found|no camera/i.test(text)) {
    return "ไม่พบกล้องหลังบนอุปกรณ์นี้ ลองใช้ปุ่ม 'เลือกรูป QR จากเครื่อง' หรือเปิดใน Chrome / Safari";
  }
  if (/NotSupported|SecurityError|insecure|getUserMedia/i.test(text)) {
    return "เบราว์เซอร์นี้เปิดกล้องไม่ได้ กรุณาเปิดผ่าน HTTPS ใน Chrome / Safari หรือใช้ปุ่ม 'เลือกรูป QR จากเครื่อง'";
  }
  return "เปิดกล้องไม่ได้ กรุณาอนุญาตกล้องในเบราว์เซอร์ หรือเปิดใน Chrome / Safari (หรือใช้ปุ่ม 'เลือกรูป QR จากเครื่อง')";
}

function applyScannedCode(code, btn) {
  const ctx = qrScanContext(btn);
  if (!ctx) return;
  if (ctx.openTrack) showPage("track");
  if (ctx.input) ctx.input.value = code;
  doTrack(code, ctx.result, ctx.msg);
  setTimeout(() => {
    const result = document.querySelector(ctx.result);
    if (result) result.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, 400);
}

async function handleScannedParcelCode(decodedText) {
  if (qrScanHandling) return;
  qrScanHandling = true;
  try {
    const code = normalizeParcelCode(decodedText);
    if (!/^DEM\d{6}$/.test(code)) {
      const msg = $("#qrScanMsg");
      if (msg) {
        msg.className = "msg error";
        msg.textContent = "QR นี้ไม่ใช่เลขพัสดุ DEM ของ Dem Transport";
      }
      return;
    }
    const btn = qrScanTargetBtn;
    await closeQrScanner();
    applyScannedCode(code, btn);
  } finally {
    qrScanHandling = false;
  }
}

async function openQrScanner(btn) {
  qrScanTargetBtn = btn;
  const overlay = $("#qrScannerOverlay");
  const msg = $("#qrScanMsg");
  overlay.classList.remove("hidden");
  msg.className = "note";
  msg.textContent = "กำลังเปิดกล้องหลัง...";
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    msg.className = "msg error";
    msg.textContent = "เบราว์เซอร์นี้เปิดกล้องไม่ได้ กรุณาใช้ Chrome / Safari (ผ่าน HTTPS) หรือกด 'เลือกรูป QR จากเครื่อง'";
    return;
  }
  try {
    await stopQrScanner();
    const Html5Qrcode = await loadQrScannerLib();
    msg.textContent = "กำลังเปิดกล้องหลัง... โปรดอนุญาตการใช้กล้อง";
    const config = {
      fps: 10,
      qrbox: (w, h) => {
        const size = Math.max(120, Math.floor(Math.min(w, h) * 0.7));
        return { width: size, height: size };
      },
      aspectRatio: 1.0,
    };
    const onScan = (text) => handleScannedParcelCode(text);
    const skip = () => {};
    qrScanner = new Html5Qrcode("qrReader", { verbose: false });
    try {
      await qrScanner.start({ facingMode: "environment" }, config, onScan, skip);
    } catch (firstErr) {
      const errText = String(firstErr && (firstErr.name || firstErr.message) || firstErr);
      if (/NotAllowed|Permission|denied/i.test(errText)) throw firstErr;
      await stopQrScanner();
      const cameras = await Html5Qrcode.getCameras().catch(() => []);
      const rear = cameras.find((c) => /back|rear|environment|หลัง/i.test(c.label || "")) || cameras[cameras.length - 1];
      if (!rear) throw firstErr;
      qrScanner = new Html5Qrcode("qrReader", { verbose: false });
      await qrScanner.start(rear.id, config, onScan, skip);
    }
    msg.className = "note";
    msg.textContent = "เล็ง QR เลขพัสดุให้อยู่ในกรอบ ระบบจะเปิดรายละเอียดให้ทันที";
  } catch (err) {
    await stopQrScanner();
    msg.className = "msg error";
    msg.textContent = err && /โหลด/.test(err.message || "") ? err.message : qrCameraErrorMessage(err);
  }
}

async function scanQrFile(file) {
  const msg = $("#qrScanMsg");
  msg.className = "note";
  msg.textContent = "กำลังอ่าน QR จากรูป...";
  try {
    await stopQrScanner();
    const Html5Qrcode = await loadQrScannerLib();
    qrScanner = new Html5Qrcode("qrReader", { verbose: false });
    const text = await qrScanner.scanFile(file, false);
    await handleScannedParcelCode(text);
  } catch (err) {
    await stopQrScanner();
    const raw = String(err && err.message || "");
    msg.className = "msg error";
    msg.textContent = /โหลด/.test(raw)
      ? raw
      : "อ่าน QR จากรูปไม่สำเร็จ ลองเลือกรูป QR ที่ชัดขึ้น";
  }
}

async function openParcelDetail(code) {
  const key = normalizeParcelCode(code);
  let p = parcelCache.get(code) || parcelCache.get(key);
  if (!p) {
    try {
      p = await api("/track/" + encodeURIComponent(key));
      rememberParcel(p);
    } catch (err) {
      alert(err.message);
      return;
    }
  }
  const body = $("#parcelDetailBody");
  body.innerHTML = detailHtml(p);
  initDetailWidgets(body);
  $("#parcelDetailOverlay").classList.remove("hidden");
}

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
      '<span class="avatar avatar-sm thread-avatar">' + avatarHtml(t.name, t.avatar) + "</span>" +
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
  for (const m of msgs) box.append(messageRow(m));
}

function messageRow(m) {
  const mine = m.sender_id === user.id;
  const row = document.createElement("div");
  row.className = "msg-row " + (mine ? "mine" : "their");
  const av = document.createElement("span");
  av.className = "avatar avatar-sm msg-avatar";
  if (mine) renderAvatarEl(av, user.name, user.avatar);
  else renderAvatarEl(av, m.sender_name || "แอดมิน", m.sender_avatar);
  row.append(av, bubble(m));
  return row;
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

$("#changeAvatarBtn").addEventListener("click", () => {
  const menu = $("#avatarSourceMenu");
  menu.classList.toggle("hidden");
  $("#avatarActions").classList.toggle("hidden", !menu.classList.contains("hidden"));
  setAvatarMsg("", true);
});
$("#pickAvatarBtn").addEventListener("click", () => $("#avatarInput").click());
$("#cameraAvatarBtn").addEventListener("click", () => $("#avatarCameraInput").click());
$("#avatarSourceCancelBtn").addEventListener("click", () => {
  $("#avatarSourceMenu").classList.add("hidden");
  $("#avatarActions").classList.remove("hidden");
});
$("#avatarInput").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";
  if (file) handleAvatarFile(file);
});
$("#avatarCameraInput").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";
  if (file) handleAvatarFile(file);
});
$("#saveAvatarBtn").addEventListener("click", saveAvatar);
$("#cancelAvatarBtn").addEventListener("click", () => {
  resetAvatarUI();
  setAvatarMsg("", true);
});
$("#removeAvatarBtn").addEventListener("click", deleteAvatar);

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

document.addEventListener("click", async (e) => {
  const detailBtn = e.target.closest(".detail-open-btn");
  if (detailBtn) {
    await openParcelDetail(detailBtn.dataset.code || "");
    return;
  }
  const scanBtn = e.target.closest(".scan-qr-btn");
  if (scanBtn) {
    openQrScanner(scanBtn);
    return;
  }
  const copyBtn = e.target.closest(".copy-code-btn");
  if (copyBtn) {
    const code = copyBtn.dataset.code || "";
    const ok = await copyTextToClipboard(code);
    copyBtn.textContent = ok ? "คัดลอกแล้ว" : "คัดลอก";
    if (ok) {
      copyBtn.classList.add("copied");
      clearTimeout(copyBtn._timer);
      copyBtn._timer = setTimeout(() => {
        copyBtn.textContent = "คัดลอก";
        copyBtn.classList.remove("copied");
      }, 1600);
    }
    return;
  }
  const saveBtn = e.target.closest(".save-slip-btn");
  if (saveBtn) {
    const code = saveBtn.dataset.code || "";
    const original = "บันทึกใบพัสดุเป็นรูป";
    saveBtn.disabled = true;
    try {
      await saveSlipImage(code);
      saveBtn.textContent = "บันทึกแล้ว";
      clearTimeout(saveBtn._timer);
      saveBtn._timer = setTimeout(() => {
        saveBtn.textContent = original;
        saveBtn.disabled = false;
      }, 1800);
    } catch (err) {
      saveBtn.textContent = original;
      saveBtn.disabled = false;
      alert(err.message || "บันทึกไม่สำเร็จ");
    }
  }
});

$("#qrCloseBtn").addEventListener("click", closeQrScanner);
$("#qrScannerOverlay").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) closeQrScanner();
});
$("#qrFileBtn").addEventListener("click", () => $("#qrFileInput").click());
$("#qrFileInput").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";
  if (file) scanQrFile(file);
});
$("#detailCloseBtn").addEventListener("click", () => $("#parcelDetailOverlay").classList.add("hidden"));
$("#parcelDetailOverlay").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) e.currentTarget.classList.add("hidden");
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
