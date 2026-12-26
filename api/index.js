import express from "express";
import { createServer } from "node:http";
import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";

const app = express();
app.use(express.json());

const ROLES = ["customer", "courier", "admin"];
const STATUSES = ["รับพัสดุ", "รอแอดมินรับ", "รับออเดอร์แล้ว", "กำลังขนส่ง", "กำลังนำจ่าย", "ส่งสำเร็จ"];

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
  return { id: row.id, name: row.name, phone: row.phone, role: row.role };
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
    created_at TEXT DEFAULT (datetime('now'))
  )`).run();
  try {
    await env.DB.prepare("ALTER TABLE users RENAME COLUMN password_hash TO password").run();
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
    `SELECT users.id, users.name, users.phone, users.role, sessions.token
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
    res.status(201).json({
      token: await newSession(r.meta.last_row_id),
      user: { id: r.meta.last_row_id, name: name.trim(), phone, role: "customer" },
    });
  } catch (err) {
    if (String(err).includes("UNIQUE")) return res.status(400).json({ error: "เบอร์โทรนี้ถูกใช้สมัครแล้ว" });
    throw err;
  }
});

app.post("/api/auth/login", async (req, res) => {
  const key = clientKey(req, "login");
  if (await tooManyTries(key, 10)) return res.status(429).json({ error: "พยายามเข้าสู่ระบบบ่อยเกินไป กรุณารอประมาณ 15 นาทีแล้วลองใหม่" });
  const { phone, password } = req.body || {};
  const row = await env.DB.prepare("SELECT * FROM users WHERE phone = ?").bind(phone || "").first();
  if (!row || !(await checkPassword(String(password || ""), row.password))) {
    await addTry(key, 900);
    return res.status(400).json({ error: "เบอร์โทรหรือรหัสผ่านไม่ถูกต้อง" });
  }
  if (!isHashed(row.password)) {
    await env.DB.prepare("UPDATE users SET password = ? WHERE id = ?")
      .bind(await hashPassword(String(password)), row.id).run();
  }
  await clearTries(key);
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

app.post("/api/auth/logout", requireAuth(), async (req, res) => {
  await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(req.user.token).run();
  res.status(204).end();
});

app.get("/api/users", requireAuth(["admin"]), async (req, res) => {
  const { results } = await env.DB.prepare("SELECT id, name, phone, role FROM users ORDER BY id").all();
  res.json(results);
});

app.put("/api/users/:id/role", requireAuth(["admin"]), async (req, res) => {
  const { role } = req.body || {};
  if (!ROLES.includes(role)) return res.status(400).json({ error: "บทบาทไม่ถูกต้อง" });
  const row = await env.DB.prepare("UPDATE users SET role = ? WHERE id = ? RETURNING id, name, phone, role")
    .bind(role, Number(req.params.id)).first();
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
       FROM parcels p JOIN users u ON u.id = p.customer_id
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
       FROM parcels p JOIN users u ON u.id = p.customer_id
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
    `SELECT m.*, u.name AS sender_name FROM messages m JOIN users u ON u.id = m.sender_id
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
    `SELECT m.sender_id, u.name, u.phone, m.text, m.created_at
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
