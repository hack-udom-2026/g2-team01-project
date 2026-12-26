import express from "express";
import { createServer } from "node:http";
import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";

const app = express();
app.use(express.json({ limit: "512kb" }));

const ROLES = ["customer", "courier", "admin"];
const STATUSES = ["รับพัสดุ", "รอแอดมินรับ", "รับออเดอร์แล้ว", "กำลังขนส่ง", "กำลังนำจ่าย", "ส่งสำเร็จ"];
const IMPORT_STATUSES = new Set([...STATUSES, "ปฏิเสธ"]);
const IMPORT_PARCEL_FIELDS = new Set(["id", "code", "customer_id", "courier_id", "item_name", "weight", "price", "shipping", "total", "map_link", "recipient_name", "recipient_phone", "recipient_house", "recipient_address", "status", "created_at", "reject_reason"]);
const IMPORT_SETTING_FIELDS = new Set(["key", "value"]);

function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const PBKDF2_ITERS = 10000;

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(password)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERS }, key, 256);
  return "pbkdf2$" + PBKDF2_ITERS + "$" + hex(salt) + "$" + hex(bits);
}

function isHashed(stored) {
  return String(stored || "").startsWith("pbkdf2$");
}

async function checkPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return String(password) === String(stored);
  const salt = new Uint8Array(parts[2].match(/.{2}/g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(password)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: Number(parts[1]) }, key, 256);
  return hex(bits) === parts[3];
}

function clientKey(req, action) {
  const ip = req.headers["cf-connecting-ip"] || "local";
  return action + ":" + ip;
}

async function tooManyTries(key, max) {
  const row = await env.DB.prepare("SELECT count, reset_at FROM rate_limits WHERE key = ?").bind(key).first();
  return !!(row && row.reset_at > Math.floor(Date.now() / 1000) && row.count >= max);
}

async function addTry(key, windowSec) {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN reset_at <= ? THEN 1 ELSE count + 1 END,
       reset_at = CASE WHEN reset_at <= ? THEN ? ELSE reset_at END`
  ).bind(key, now + windowSec, now, now, now + windowSec).run();
}

async function clearTries(key) {
  await env.DB.prepare("DELETE FROM rate_limits WHERE key = ?").bind(key).run();
}

async function newSession(userId) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare("INSERT INTO sessions (token, user_id) VALUES (?, ?)").bind(token, userId).run();
  return token;
}

async function notifyAdmins(parcel) {
  const { results } = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin'").all();
  for (const admin of results) {
    await env.DB.prepare("INSERT INTO notifications (admin_id, parcel_id, message) VALUES (?, ?, ?)")
      .bind(admin.id, parcel.id,
        "ออเดอร์ใหม่ " + parcel.code + " · " + parcel.item_name + " · ยอดรวม " + parcel.total + " บาท").run();
  }
}

async function notifyAdminsText(message) {
  const { results } = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin'").all();
  for (const admin of results) {
    await env.DB.prepare("INSERT INTO notifications (admin_id, parcel_id, message) VALUES (?, 0, ?)")
      .bind(admin.id, message).run();
  }
}

function publicUser(row) {
  return { id: row.id, name: row.name, phone: row.phone, role: row.role, avatar: row.avatar || null };
}

const AVATAR_MAX_BYTES = 100 * 1024;

function parseAvatarDataUrl(value) {
  const raw = typeof value === "string" ? value : "";
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(raw);
  if (!m) return { error: "รองรับเฉพาะไฟล์ JPG, PNG หรือ WebP" };
  const type = m[1];
  let bin;
  try {
    bin = atob(m[2]);
  } catch {
    return { error: "ไฟล์รูปไม่ถูกต้อง" };
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (!bytes.length) return { error: "ไฟล์รูปไม่ถูกต้อง" };
  if (bytes.length > AVATAR_MAX_BYTES) return { error: "ไฟล์รูปต้องมีขนาดไม่เกิน 100KB" };
  let ok = false;
  if (type === "jpeg") {
    ok = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  } else if (type === "png") {
    ok = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  } else if (type === "webp") {
    ok = bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  }
  if (!ok) return { error: "ไฟล์รูปไม่ถูกต้อง" };
  return { dataUrl: "data:image/" + type + ";base64," + m[2] };
}

async function getRate() {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'rate_per_kg'").first();
  const rate = Number(row?.value);
  return Number.isFinite(rate) && rate > 0 ? rate : 50;
}

async function init() {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'customer',
    avatar TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  )`).run();
  try {
    await env.DB.prepare("ALTER TABLE users RENAME COLUMN password_hash TO password").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE users ADD COLUMN avatar TEXT").run();
  } catch {}
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS parcels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    customer_id INTEGER NOT NULL,
    courier_id INTEGER,
    item_name TEXT NOT NULL DEFAULT '',
    weight REAL NOT NULL DEFAULT 0,
    price REAL NOT NULL DEFAULT 0,
    shipping REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL DEFAULT 0,
    map_link TEXT,
    recipient_name TEXT NOT NULL,
    recipient_phone TEXT NOT NULL,
    recipient_house TEXT NOT NULL,
    recipient_address TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'รับพัสดุ',
    created_at TEXT DEFAULT (datetime('now'))
  )`).run();
  for (const [col, def] of [
    ["item_name", "TEXT NOT NULL DEFAULT ''"],
    ["weight", "REAL NOT NULL DEFAULT 0"],
    ["price", "REAL NOT NULL DEFAULT 0"],
    ["shipping", "REAL NOT NULL DEFAULT 0"],
    ["total", "REAL NOT NULL DEFAULT 0"],
    ["map_link", "TEXT"],
    ["reject_reason", "TEXT"],
  ]) {
    try { await env.DB.prepare(`ALTER TABLE parcels ADD COLUMN ${col} ${def}`).run(); } catch {}
  }
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id INTEGER NOT NULL,
    parcel_id INTEGER NOT NULL,
    message TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL,
    receiver_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`).run();
  await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('rate_per_kg', '50')").run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    reset_at INTEGER NOT NULL
  )`).run();
  await env.DB.prepare("DELETE FROM rate_limits WHERE reset_at <= ?")
    .bind(Math.floor(Date.now() / 1000) - 86400).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS saved_addresses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    recipient_name TEXT NOT NULL,
    recipient_phone TEXT NOT NULL,
    house TEXT NOT NULL,
    address TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS access_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT '',
    event TEXT NOT NULL,
    device TEXT NOT NULL DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  )`).run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_access_logs_created_at ON access_logs(created_at)").run();
  await cleanupAccessLogs();
}

function getDevice(req) {
  const ua = String(req.headers["user-agent"] || "");
  return /Mobi|Android|iPhone|iPad|iPod|Windows Phone/i.test(ua) ? "มือถือ" : "คอมพิวเตอร์";
}

async function cleanupAccessLogs() {
  await env.DB.prepare("DELETE FROM access_logs WHERE created_at < datetime('now', '-90 days')").run();
}

async function recordAccessLog({ userId = null, name = "", phone = "", role = "", event, device }) {
  try {
    await cleanupAccessLogs();
    await env.DB.prepare(
      "INSERT INTO access_logs (user_id, name, phone, role, event, device) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(userId, name, phone, role, event, device).run();
  } catch (err) {
    console.error(err);
  }
}

async function recordLoginFailure(req, phone, user = null) {
  const row = user || (phone
    ? await env.DB.prepare("SELECT id, name, phone, role FROM users WHERE phone = ?").bind(String(phone)).first()
    : null);
  await recordAccessLog({
    userId: row?.id ?? null,
    name: row?.name || "",
    phone: String(phone || ""),
    role: row?.role || "",
    event: "login_failed",
    device: getDevice(req),
  });
}

let readyPromise = null;
app.use((req, res, next) => {
  readyPromise ??= init();
  readyPromise.then(() => next(), (err) => {
    readyPromise = null;
    next(err);
  });
});

async function authUser(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return null;
  return env.DB.prepare(
    `SELECT users.id, users.name, users.phone, users.role, users.avatar, sessions.token
       FROM sessions JOIN users ON users.id = sessions.user_id
      WHERE sessions.token = ?`
  ).bind(header.slice(7)).first();
}

function requireAuth(roles) {
  return async (req, res, next) => {
    try {
      const user = await authUser(req);
      if (!user) return res.status(401).json({ error: "กรุณาเข้าสู่ระบบก่อนใช้งาน" });
      if (roles && !roles.includes(user.role)) return res.status(403).json({ error: "บัญชีของคุณไม่มีสิทธิ์ใช้งานส่วนนี้" });
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

app.post("/api/auth/register", async (req, res) => {
  const key = clientKey(req, "register");
  if (await tooManyTries(key, 10)) return res.status(429).json({ error: "สมัครบัญชีบ่อยเกินไปจากเครื่องนี้ ลองอีกครั้งใน 1 ชั่วโมง" });
  await addTry(key, 3600);
  const { name, phone, password } = req.body || {};
  if (!name?.trim() || !phone || !password) return res.status(400).json({ error: "กรุณากรอกชื่อ เบอร์โทร และรหัสผ่านให้ครบ" });
  if (!/^\d{9,10}$/.test(phone)) return res.status(400).json({ error: "รูปแบบเบอร์โทรไม่ถูกต้อง" });
  if (String(password).length < 6) return res.status(400).json({ error: "รหัสผ่านต้องยาวอย่างน้อย 6 ตัว" });
  try {
    const r = await env.DB.prepare("INSERT INTO users (name, phone, password, role) VALUES (?, ?, ?, 'customer')")
      .bind(name.trim(), phone, await hashPassword(String(password))).run();
    const created = { id: r.meta.last_row_id, name: name.trim(), phone, role: "customer", avatar: null };
    await recordAccessLog({
      userId: created.id, name: created.name, phone: created.phone, role: created.role,
      event: "register", device: getDevice(req),
    });
    res.status(201).json({ token: await newSession(created.id), user: created });
  } catch (err) {
    if (String(err).includes("UNIQUE")) return res.status(400).json({ error: "เบอร์โทรนี้ถูกใช้สมัครแล้ว" });
    throw err;
  }
});

app.post("/api/auth/login", async (req, res) => {
  const key = clientKey(req, "login");
  const { phone, password } = req.body || {};
  if (await tooManyTries(key, 10)) {
    await recordLoginFailure(req, phone);
    return res.status(429).json({ error: "พยายามเข้าสู่ระบบบ่อยเกินไป กรุณารอประมาณ 15 นาทีแล้วลองใหม่" });
  }
  const row = await env.DB.prepare("SELECT * FROM users WHERE phone = ?").bind(phone || "").first();
  if (!row || !(await checkPassword(String(password || ""), row.password))) {
    await addTry(key, 900);
    await recordLoginFailure(req, phone, row);
    return res.status(400).json({ error: "เบอร์โทรหรือรหัสผ่านไม่ถูกต้อง" });
  }
  if (!isHashed(row.password)) {
    await env.DB.prepare("UPDATE users SET password = ? WHERE id = ?")
      .bind(await hashPassword(String(password)), row.id).run();
  }
  await clearTries(key);
  await recordAccessLog({
    userId: row.id, name: row.name, phone: row.phone, role: row.role,
    event: "login_success", device: getDevice(req),
  });
  res.json({ token: await newSession(row.id), user: publicUser(row) });
});

app.post("/api/auth/forgot", async (req, res) => {
  const key = clientKey(req, "forgot");
  if (await tooManyTries(key, 5)) return res.status(429).json({ error: "ตั้งรหัสผ่านใหม่บ่อยเกินไป กรุณารอประมาณ 15 นาที" });
  await addTry(key, 900);
  const { phone, name, newPassword } = req.body || {};
  const row = await env.DB.prepare("SELECT id, name FROM users WHERE phone = ?").bind(phone || "").first();
  if (!row || row.name !== String(name || "").trim()) return res.status(404).json({ error: "ไม่พบเบอร์โทรหรือชื่อที่สมัครไว้" });
  if (!newPassword || String(newPassword).length < 6) return res.status(400).json({ error: "รหัสผ่านใหม่ต้องยาวอย่างน้อย 6 ตัว" });
  await env.DB.prepare("UPDATE users SET password = ? WHERE id = ?")
    .bind(await hashPassword(String(newPassword)), row.id).run();
  res.json({ ok: true });
});

app.get("/api/me", requireAuth(), (req, res) => res.json({ user: publicUser(req.user) }));

app.put("/api/me/avatar", requireAuth(), async (req, res) => {
  const parsed = parseAvatarDataUrl(req.body?.avatar);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const row = await env.DB.prepare(
    "UPDATE users SET avatar = ? WHERE id = ? RETURNING id, name, phone, role, avatar"
  ).bind(parsed.dataUrl, req.user.id).first();
  res.json({ user: publicUser(row) });
});

app.delete("/api/me/avatar", requireAuth(), async (req, res) => {
  const row = await env.DB.prepare(
    "UPDATE users SET avatar = NULL WHERE id = ? RETURNING id, name, phone, role, avatar"
  ).bind(req.user.id).first();
  res.json({ user: publicUser(row) });
});

app.post("/api/auth/logout", requireAuth(), async (req, res) => {
  await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(req.user.token).run();
  await recordAccessLog({
    userId: req.user.id, name: req.user.name, phone: req.user.phone, role: req.user.role,
    event: "logout", device: getDevice(req),
  });
  res.status(204).end();
});

app.get("/api/users", requireAuth(["admin"]), async (req, res) => {
  const { results } = await env.DB.prepare("SELECT id, name, phone, role, avatar FROM users ORDER BY id").all();
  res.json(results);
});

app.put("/api/users/:id/role", requireAuth(["admin"]), async (req, res) => {
  const { role } = req.body || {};
  if (!ROLES.includes(role)) return res.status(400).json({ error: "บทบาทไม่ถูกต้อง" });
  const userId = Number(req.params.id);
  const target = await env.DB.prepare("SELECT id, role FROM users WHERE id = ?").bind(userId).first();
  if (!target) return res.status(404).json({ error: "ไม่พบผู้ใช้นี้" });
  if (target.id === req.user.id && role !== "admin") {
    return res.status(400).json({ error: "แอดมินไม่สามารถลดสิทธิ์ของตัวเองได้" });
  }
  if (target.role === "admin" && role !== "admin") {
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").first();
    if ((row?.n || 0) <= 1) return res.status(400).json({ error: "ต้องมีแอดมินอย่างน้อย 1 คนในระบบ" });
  }
  const row = await env.DB.prepare("UPDATE users SET role = ? WHERE id = ? RETURNING id, name, phone, role, avatar")
    .bind(role, userId).first();
  if (!row) return res.status(404).json({ error: "ไม่พบผู้ใช้นี้" });
  res.json(row);
});

app.get("/api/quote", async (req, res) => {
  const weight = Number(req.query.weight);
  const price = Number(req.query.price);
  if (!Number.isFinite(weight) || weight <= 0) return res.status(400).json({ error: "น้ำหนักต้องมากกว่า 0" });
  if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: "ราคาสินค้าไม่ถูกต้อง" });
  const rate = await getRate();
  const shipping = Math.ceil(weight) * rate;
  res.json({ rate, shipping, total: price + shipping });
});

app.get("/api/rate", async (req, res) => {
  res.json({ rate: await getRate() });
});

app.put("/api/rate", requireAuth(["admin"]), async (req, res) => {
  const rate = Number(req.body?.rate);
  if (!Number.isFinite(rate) || rate <= 0) return res.status(400).json({ error: "ค่าส่งต้องมากกว่า 0" });
  await env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('rate_per_kg', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).bind(String(rate)).run();
  res.json({ rate });
});

app.post("/api/parcels", requireAuth(["customer"]), async (req, res) => {
  const { itemName, weight, price, mapLink, recipientName, recipientPhone, houseNumber, address } = req.body || {};
  const w = Number(weight);
  const p = Number(price);
  if (!itemName?.trim() || !recipientName?.trim() || !recipientPhone?.trim() || !houseNumber?.trim() || !address?.trim()) {
    return res.status(400).json({ error: "กรอกข้อมูลให้ครบทุกช่อง" });
  }
  if (!/^\d{9,10}$/.test(recipientPhone.trim())) return res.status(400).json({ error: "รูปแบบเบอร์โทรผู้รับไม่ถูกต้อง" });
  if (!Number.isFinite(w) || w <= 0) return res.status(400).json({ error: "น้ำหนักต้องมากกว่า 0" });
  if (!Number.isFinite(p) || p < 0) return res.status(400).json({ error: "ราคาสินค้าไม่ถูกต้อง" });
  const rate = await getRate();
  const shipping = Math.ceil(w) * rate;
  const total = p + shipping;
  const dup = await env.DB.prepare(
    "SELECT id FROM parcels WHERE customer_id = ? AND item_name = ? AND recipient_phone = ? AND status = 'รอแอดมินรับ'"
  ).bind(req.user.id, itemName.trim(), recipientPhone.trim()).first();
  if (dup) return res.status(400).json({ error: "มีคำสั่งซื้อแบบนี้รอแอดมินรับอยู่แล้ว รอสักครู่นะ" });
  for (let i = 0; i < 5; i++) {
    const code = "DEM" + Math.floor(100000 + Math.random() * 900000);
    try {
      const row = await env.DB.prepare(
        `INSERT INTO parcels (code, customer_id, item_name, weight, price, shipping, total, map_link, recipient_name, recipient_phone, recipient_house, recipient_address, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'รอแอดมินรับ') RETURNING *`
      ).bind(code, req.user.id, itemName.trim(), w, p, shipping, total, mapLink?.trim() || null,
        recipientName.trim(), recipientPhone.trim(), houseNumber.trim(), address.trim()).first();
      await notifyAdmins(row);
      return res.status(201).json(row);
    } catch (err) {
      if (!String(err).includes("UNIQUE")) throw err;
    }
  }
  res.status(500).json({ error: "สร้างเลขพัสดุไม่สำเร็จ กรุณาลองอีกครั้ง" });
});

app.put("/api/parcels/:id/accept", requireAuth(["admin"]), async (req, res) => {
  const parcel = await env.DB.prepare("SELECT id, status FROM parcels WHERE id = ?")
    .bind(Number(req.params.id)).first();
  if (!parcel) return res.status(404).json({ error: "ไม่พบพัสดุนี้" });
  if (parcel.status === "ปฏิเสธ") return res.status(400).json({ error: "ออเดอร์นี้ถูกปฏิเสธไปแล้ว" });
  if (parcel.status !== "รอแอดมินรับ") return res.status(400).json({ error: "ออเดอร์นี้รับไปแล้ว" });
  const row = await env.DB.prepare("UPDATE parcels SET status = 'รับออเดอร์แล้ว' WHERE id = ? RETURNING *")
    .bind(parcel.id).first();
  res.json(row);
});

app.put("/api/parcels/:id/reject", requireAuth(["admin"]), async (req, res) => {
  const reason = String(req.body?.reason || "").trim();
  if (!reason) return res.status(400).json({ error: "กรุณาใส่เหตุผลที่ปฏิเสธ" });
  const parcel = await env.DB.prepare("SELECT id, status FROM parcels WHERE id = ?")
    .bind(Number(req.params.id)).first();
  if (!parcel) return res.status(404).json({ error: "ไม่พบพัสดุนี้" });
  if (parcel.status === "ปฏิเสธ") return res.status(400).json({ error: "ออเดอร์นี้ปฏิเสธไปแล้ว" });
  if (parcel.status !== "รอแอดมินรับ") return res.status(400).json({ error: "ปฏิเสธได้เฉพาะคำสั่งใหม่ที่ยังไม่ได้รับเท่านั้น" });
  const row = await env.DB.prepare("UPDATE parcels SET status = 'ปฏิเสธ', reject_reason = ? WHERE id = ? RETURNING *")
    .bind(reason, parcel.id).first();
  res.json(row);
});

app.get("/api/parcels", requireAuth(), async (req, res) => {
  let where = "";
  const bind = [];
  if (req.user.role === "customer") {
    where = " WHERE p.customer_id = ?";
    bind.push(req.user.id);
  }
  if (req.user.role === "courier") {
    where = " WHERE p.courier_id = ?";
    bind.push(req.user.id);
  }
  const { results } = await env.DB.prepare(
    `SELECT p.*, u.name AS customer_name, c.name AS courier_name
       FROM parcels p LEFT JOIN users u ON u.id = p.customer_id
       LEFT JOIN users c ON c.id = p.courier_id${where} ORDER BY p.id DESC`
  ).bind(...bind).all();
  res.json(results);
});

app.put("/api/parcels/:id/courier", requireAuth(["admin"]), async (req, res) => {
  const { courierId } = req.body || {};
  const courier = await env.DB.prepare("SELECT id FROM users WHERE id = ? AND role = 'courier'")
    .bind(Number(courierId)).first();
  if (!courier) return res.status(400).json({ error: "ไม่พบคนส่งของนี้ในระบบ" });
  const row = await env.DB.prepare("UPDATE parcels SET courier_id = ? WHERE id = ? RETURNING *")
    .bind(Number(courierId), Number(req.params.id)).first();
  if (!row) return res.status(404).json({ error: "ไม่พบพัสดุนี้" });
  res.json(row);
});

app.put("/api/parcels/:id/status", requireAuth(["courier", "admin"]), async (req, res) => {
  const { status } = req.body || {};
  if (!STATUSES.includes(status)) return res.status(400).json({ error: "สถานะไม่ถูกต้อง" });
  const parcel = await env.DB.prepare("SELECT id, courier_id FROM parcels WHERE id = ?")
    .bind(Number(req.params.id)).first();
  if (!parcel) return res.status(404).json({ error: "ไม่พบพัสดุนี้" });
  if (req.user.role === "courier" && parcel.courier_id !== req.user.id) {
    return res.status(403).json({ error: "งานนี้ไม่ได้มอบหมายให้คุณ" });
  }
  const row = await env.DB.prepare("UPDATE parcels SET status = ? WHERE id = ? RETURNING *")
    .bind(status, parcel.id).first();
  res.json(row);
});

app.get("/api/parcels/received", requireAuth(["customer"]), async (req, res) => {
  const { results } = await env.DB.prepare(
    `SELECT p.*, u.name AS customer_name, c.name AS courier_name
       FROM parcels p LEFT JOIN users u ON u.id = p.customer_id
       LEFT JOIN users c ON c.id = p.courier_id
      WHERE p.recipient_phone = ? ORDER BY p.id DESC`
  ).bind(req.user.phone).all();
  res.json(results);
});

app.get("/api/addresses", requireAuth(), async (req, res) => {
  const { results } = await env.DB.prepare("SELECT * FROM saved_addresses WHERE user_id = ? ORDER BY id DESC")
    .bind(req.user.id).all();
  res.json(results);
});

app.post("/api/addresses", requireAuth(), async (req, res) => {
  const { recipientName, recipientPhone, houseNumber, address } = req.body || {};
  if (!recipientName?.trim() || !recipientPhone?.trim() || !houseNumber?.trim() || !address?.trim()) {
    return res.status(400).json({ error: "กรอกที่อยู่ให้ครบทุกช่อง" });
  }
  const row = await env.DB.prepare(
    `INSERT INTO saved_addresses (user_id, recipient_name, recipient_phone, house, address)
     VALUES (?, ?, ?, ?, ?) RETURNING *`
  ).bind(req.user.id, recipientName.trim(), recipientPhone.trim(), houseNumber.trim(), address.trim()).first();
  res.status(201).json(row);
});

app.delete("/api/addresses/:id", requireAuth(), async (req, res) => {
  const row = await env.DB.prepare("DELETE FROM saved_addresses WHERE id = ? AND user_id = ? RETURNING id")
    .bind(Number(req.params.id), req.user.id).first();
  if (!row) return res.status(404).json({ error: "ไม่พบที่อยู่นี้" });
  res.status(204).end();
});

app.get("/api/track/:code", async (req, res) => {
  const parcel = await env.DB.prepare("SELECT * FROM parcels WHERE code = ?").bind(req.params.code).first();
  if (!parcel) return res.status(404).json({ error: "ไม่พบเลขพัสดุนี้" });
  const me = await authUser(req).catch(() => null);
  if (me && (me.role === "admin" || me.id === parcel.customer_id || me.id === parcel.courier_id)) {
    return res.json(parcel);
  }
  res.json({
    code: parcel.code,
    item_name: parcel.item_name,
    weight: parcel.weight,
    status: parcel.status,
    created_at: parcel.created_at,
  });
});

app.get("/api/notifications", requireAuth(["admin"]), async (req, res) => {
  const { results } = await env.DB.prepare(
    "SELECT n.*, p.code AS parcel_code FROM notifications n LEFT JOIN parcels p ON p.id = n.parcel_id WHERE n.admin_id = ? AND n.is_read = 0 ORDER BY n.id DESC"
  ).bind(req.user.id).all();
  res.json(results);
});

app.post("/api/notifications/read", requireAuth(["admin"]), async (req, res) => {
  await env.DB.prepare("UPDATE notifications SET is_read = 1 WHERE admin_id = ?").bind(req.user.id).run();
  res.status(204).end();
});

app.post("/api/messages", requireAuth(), async (req, res) => {
  const { text, to } = req.body || {};
  const body = String(text || "").trim();
  if (!body) return res.status(400).json({ error: "พิมพ์ข้อความก่อนส่ง" });
  if (body.length > 500) return res.status(400).json({ error: "ข้อความยาวเกินไป" });
  let receiver = 0;
  if (req.user.role === "admin") {
    receiver = Number(to);
    const target = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(receiver).first();
    if (!target) return res.status(404).json({ error: "ไม่พบผู้ใช้นี้" });
  }
  const row = await env.DB.prepare("INSERT INTO messages (sender_id, receiver_id, text) VALUES (?, ?, ?) RETURNING *")
    .bind(req.user.id, receiver, body).first();
  if (req.user.role !== "admin") {
    await notifyAdminsText("แชทใหม่จาก " + req.user.name + ": " + (body.length > 60 ? body.slice(0, 60) + "..." : body));
  }
  res.status(201).json(row);
});

app.get("/api/messages", requireAuth(), async (req, res) => {
  const withId = req.user.role === "admin" ? Number(req.query.with || 0) : req.user.id;
  if (req.user.role === "admin" && !withId) return res.status(400).json({ error: "ระบุผู้ที่คุยด้วย" });
  const { results } = await env.DB.prepare(
    `SELECT m.*, u.name AS sender_name, u.avatar AS sender_avatar FROM messages m JOIN users u ON u.id = m.sender_id
      WHERE (m.sender_id = ? AND m.receiver_id = 0) OR m.receiver_id = ? ORDER BY m.id`
  ).bind(withId, withId).all();
  if (req.user.role === "admin") {
    await env.DB.prepare("UPDATE messages SET is_read = 1 WHERE sender_id = ? AND receiver_id = 0").bind(withId).run();
  } else {
    await env.DB.prepare("UPDATE messages SET is_read = 1 WHERE receiver_id = ?").bind(req.user.id).run();
  }
  res.json(results);
});

app.get("/api/messages/threads", requireAuth(["admin"]), async (req, res) => {
  const { results } = await env.DB.prepare(
    `SELECT m.sender_id, u.name, u.phone, u.avatar, m.text, m.created_at
       FROM messages m JOIN users u ON u.id = m.sender_id
      WHERE m.id IN (SELECT MAX(id) FROM messages WHERE receiver_id = 0 GROUP BY sender_id)
      ORDER BY m.id DESC`
  ).all();
  const { results: unread } = await env.DB.prepare(
    "SELECT sender_id, COUNT(*) AS n FROM messages WHERE receiver_id = 0 AND is_read = 0 GROUP BY sender_id"
  ).all();
  const counts = Object.fromEntries(unread.map((r) => [r.sender_id, r.n]));
  res.json(results.map((r) => ({ ...r, unread: counts[r.sender_id] || 0 })));
});

function parseImportPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "ส่งข้อมูลเป็น JSON object" };
  const extraTop = Object.keys(body).filter((k) => !["parcels", "settings", "confirm"].includes(k));
  if (extraTop.length) return { error: "นำเข้าได้เฉพาะ parcels และ settings เท่านั้น" };
  const rawParcels = body.parcels ?? [];
  const rawSettings = body.settings ?? [];
  if (!Array.isArray(rawParcels) || !Array.isArray(rawSettings)) return { error: "parcels และ settings ต้องเป็น array" };
  if (!rawParcels.length && !rawSettings.length) return { error: "ไม่มีข้อมูลที่จะนำเข้า" };
  const parcels = [];
  for (let i = 0; i < rawParcels.length; i++) {
    const item = rawParcels[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) return { error: `parcels[${i}] ไม่ถูกต้อง` };
    if ("password" in item || "role" in item) return { error: `parcels[${i}] ห้ามมี password หรือ role` };
    const badFields = Object.keys(item).filter((k) => !IMPORT_PARCEL_FIELDS.has(k));
    if (badFields.length) return { error: `parcels[${i}] มีฟิลด์ที่ไม่อนุญาต: ${badFields.join(", ")}` };
    const code = String(item.code ?? "").trim();
    const customerId = Number(item.customer_id);
    const courierId = item.courier_id == null || item.courier_id === "" ? null : Number(item.courier_id);
    const itemName = String(item.item_name ?? "").trim();
    const weight = Number(item.weight ?? 0);
    const price = Number(item.price ?? 0);
    const shipping = Number(item.shipping ?? 0);
    const total = Number(item.total ?? 0);
    const recipientName = String(item.recipient_name ?? "").trim();
    const recipientPhone = String(item.recipient_phone ?? "").trim();
    const recipientHouse = String(item.recipient_house ?? "").trim();
    const recipientAddress = String(item.recipient_address ?? "").trim();
    const status = String(item.status ?? "รับพัสดุ").trim();
    if (!code) return { error: `parcels[${i}] ต้องมี code` };
    if (!Number.isInteger(customerId) || customerId <= 0) return { error: `parcels[${i}] customer_id ไม่ถูกต้อง` };
    if (courierId !== null && (!Number.isInteger(courierId) || courierId <= 0)) return { error: `parcels[${i}] courier_id ไม่ถูกต้อง` };
    if (!recipientName || !recipientPhone || !recipientHouse || !recipientAddress) return { error: `parcels[${i}] ต้องมีข้อมูลผู้รับครบ` };
    if (![weight, price, shipping, total].every((n) => Number.isFinite(n) && n >= 0)) return { error: `parcels[${i}] ตัวเลขไม่ถูกต้อง` };
    if (!IMPORT_STATUSES.has(status)) return { error: `parcels[${i}] สถานะไม่ถูกต้อง` };
    parcels.push({
      code, customerId, courierId, itemName, weight, price, shipping, total,
      mapLink: item.map_link == null || item.map_link === "" ? null : String(item.map_link).trim(),
      recipientName, recipientPhone, recipientHouse, recipientAddress, status,
      createdAt: item.created_at == null || item.created_at === "" ? null : String(item.created_at),
      rejectReason: item.reject_reason == null || item.reject_reason === "" ? null : String(item.reject_reason),
    });
  }
  const settings = [];
  for (let i = 0; i < rawSettings.length; i++) {
    const item = rawSettings[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) return { error: `settings[${i}] ไม่ถูกต้อง` };
    if ("password" in item || "role" in item) return { error: `settings[${i}] ห้ามมี password หรือ role` };
    const badFields = Object.keys(item).filter((k) => !IMPORT_SETTING_FIELDS.has(k));
    if (badFields.length) return { error: `settings[${i}] มีฟิลด์ที่ไม่อนุญาต: ${badFields.join(", ")}` };
    const key = String(item.key ?? "").trim();
    const value = String(item.value ?? "").trim();
    if (!key || !value) return { error: `settings[${i}] ต้องมี key และ value` };
    settings.push({ key, value });
  }
  return { parcels, settings };
}

async function analyzeImport(parsed) {
  const parcelCounts = new Map();
  for (const p of parsed.parcels) parcelCounts.set(p.code, (parcelCounts.get(p.code) || 0) + 1);
  let parcelExisting = 0;
  let parcelDuplicate = 0;
  for (const [code, count] of parcelCounts) {
    if (count > 1) parcelDuplicate += count - 1;
    const row = await env.DB.prepare("SELECT 1 AS x FROM parcels WHERE code = ?").bind(code).first();
    if (row) parcelExisting++;
  }
  const settingCounts = new Map();
  for (const s of parsed.settings) settingCounts.set(s.key, (settingCounts.get(s.key) || 0) + 1);
  let settingExisting = 0;
  let settingDuplicate = 0;
  for (const [key, count] of settingCounts) {
    if (count > 1) settingDuplicate += count - 1;
    const row = await env.DB.prepare("SELECT 1 AS x FROM settings WHERE key = ?").bind(key).first();
    if (row) settingExisting++;
  }
  const parcelsToAdd = parcelCounts.size - parcelExisting;
  const settingsToAdd = settingCounts.size - settingExisting;
  return {
    parcels: { received: parsed.parcels.length, toAdd: parcelsToAdd, existing: parcelExisting, duplicateInPayload: parcelDuplicate },
    settings: { received: parsed.settings.length, toAdd: settingsToAdd, existing: settingExisting, duplicateInPayload: settingDuplicate },
    toAddTotal: parcelsToAdd + settingsToAdd,
  };
}

async function runImport(parsed) {
  const seenCodes = new Set();
  let parcelsInserted = 0;
  let parcelsSkipped = 0;
  for (const p of parsed.parcels) {
    if (seenCodes.has(p.code)) {
      parcelsSkipped++;
      continue;
    }
    seenCodes.add(p.code);
    const r = await env.DB.prepare(
      `INSERT OR IGNORE INTO parcels (code, customer_id, courier_id, item_name, weight, price, shipping, total, map_link, recipient_name, recipient_phone, recipient_house, recipient_address, status, created_at, reject_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), ?)`
    ).bind(
      p.code, p.customerId, p.courierId, p.itemName, p.weight, p.price, p.shipping, p.total, p.mapLink,
      p.recipientName, p.recipientPhone, p.recipientHouse, p.recipientAddress, p.status, p.createdAt, p.rejectReason
    ).run();
    if (r.meta.changes > 0) parcelsInserted++;
    else parcelsSkipped++;
  }
  const seenKeys = new Set();
  let settingsInserted = 0;
  let settingsSkipped = 0;
  for (const s of parsed.settings) {
    if (seenKeys.has(s.key)) {
      settingsSkipped++;
      continue;
    }
    seenKeys.add(s.key);
    const r = await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)").bind(s.key, s.value).run();
    if (r.meta.changes > 0) settingsInserted++;
    else settingsSkipped++;
  }
  return {
    imported: { parcels: parcelsInserted, settings: settingsInserted },
    skipped: { parcels: parcelsSkipped, settings: settingsSkipped },
    importedTotal: parcelsInserted + settingsInserted,
  };
}

app.post("/api/import/preview", requireAuth(["admin"]), async (req, res) => {
  const parsed = parseImportPayload(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const summary = await analyzeImport(parsed);
  res.json({ ...summary, message: "ยังไม่มีการเพิ่มข้อมูล ตรวจจำนวนแล้วส่ง confirm: true ไปที่ POST /api/import" });
});

app.post("/api/import", requireAuth(["admin"]), async (req, res) => {
  const parsed = parseImportPayload(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  if (req.body.confirm !== true) {
    const summary = await analyzeImport(parsed);
    return res.status(400).json({ error: "ต้องยืนยันก่อนนำเข้า", summary });
  }
  const result = await runImport(parsed);
  res.status(201).json(result);
});

app.get("/api/access-logs", requireAuth(["admin"]), async (req, res) => {
  await cleanupAccessLogs();
  const q = String(req.query.q || "").trim();
  const date = String(req.query.date || "").trim();
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: "รูปแบบวันที่ไม่ถูกต้อง" });
  const conds = [];
  const binds = [];
  if (q) {
    conds.push("(name LIKE ? OR phone LIKE ?)");
    const like = "%" + q + "%";
    binds.push(like, like);
  }
  if (date) {
    conds.push("date(created_at, '+7 hours') = ?");
    binds.push(date);
  }
  const where = conds.length ? " WHERE " + conds.join(" AND ") : "";
  const { results } = await env.DB.prepare(
    `SELECT id, name, phone, role, event, device, created_at FROM access_logs${where} ORDER BY id DESC LIMIT 500`
  ).bind(...binds).all();
  const today = await env.DB.prepare(
    `SELECT
       COUNT(DISTINCT CASE WHEN event IN ('login_success', 'register') THEN COALESCE(CAST(user_id AS TEXT), phone) END) AS usersToday,
       COALESCE(SUM(CASE WHEN event = 'register' THEN 1 ELSE 0 END), 0) AS newMembersToday
     FROM access_logs
     WHERE date(created_at, '+7 hours') = date('now', '+7 hours')`
  ).first();
  res.json({
    logs: results,
    summary: {
      usersToday: today?.usersToday || 0,
      newMembersToday: today?.newMembersToday || 0,
    },
  });
});

app.use(async (req, res) => {
  if (req.method === "GET" && !req.path.startsWith("/api") && env.ASSETS) {
    try {
      const asset = await env.ASSETS.fetch(new Request(new URL(req.originalUrl, "http://localhost")));
      if (asset.status !== 404) {
        res.status(asset.status);
        asset.headers.forEach((value, key) => {
          const k = key.toLowerCase();
          if (k !== "transfer-encoding" && k !== "content-encoding" && k !== "content-length") {
            res.setHeader(key, value);
          }
        });
        res.end(Buffer.from(await asset.arrayBuffer()));
        return;
      }
    } catch {}
  }
  res.status(404).json({ error: "ไม่พบ API นี้" });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || err.statusCode || 500).json({ error: "เกิดข้อผิดพลาดในระบบ กรุณาลองอีกครั้ง" });
});

createServer(app).listen(8080);
export default httpServerHandler({ port: 8080 });
