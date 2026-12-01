import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import session from 'express-session';
import { config } from './config.js';

fs.mkdirSync(path.dirname(path.resolve(config.dbPath)), { recursive: true });
fs.mkdirSync(path.resolve(config.dataDir), { recursive: true });
export const db = new DatabaseSync(config.dbPath);
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expire INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_expire ON sessions(expire);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  name_ar TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  description_ar TEXT NOT NULL DEFAULT '',
  price_minor INTEGER NOT NULL CHECK(price_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'LYD',
  digital INTEGER NOT NULL DEFAULT 1 CHECK(digital IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  total_minor INTEGER NOT NULL DEFAULT 0 CHECK(total_minor >= 0),
  total REAL NOT NULL DEFAULT 0,
  items_json TEXT NOT NULL DEFAULT '[]',
  currency TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'awaiting_payment',
  customer_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  paid_at TEXT,
  delivered_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor >= 0),
  digital INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE TABLE IF NOT EXISTS inventory_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  code_cipher TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available','delivered','disabled')),
  added_at TEXT NOT NULL,
  delivered_at TEXT,
  order_id TEXT REFERENCES orders(id)
);
CREATE INDEX IF NOT EXISTS idx_inventory_available ON inventory_codes(product_id,status,id);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders(id),
  sender_phone TEXT NOT NULL,
  transfer_reference TEXT NOT NULL,
  amount_minor INTEGER NOT NULL DEFAULT 0 CHECK(amount_minor >= 0),
  amount REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','rejected')),
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  reviewed_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  category TEXT NOT NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id,created_at DESC);
CREATE TABLE IF NOT EXISTS ticket_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  role TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT,
  action TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
`);

// Remove expired persistent sessions after the sessions table exists.
db.prepare('DELETE FROM sessions WHERE expire<=?').run(Date.now());

// Safe additive migrations for older VELORA databases.
const ensureColumn = (table, column, definition) => {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name);
  if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
};
ensureColumn('tickets', 'updated_at', "TEXT NOT NULL DEFAULT ''");
ensureColumn('tickets', 'message', "TEXT NOT NULL DEFAULT ''");
db.exec("UPDATE tickets SET updated_at=created_at WHERE updated_at=''");
ensureColumn('audit', 'details', "TEXT NOT NULL DEFAULT ''");
ensureColumn('orders', 'total_minor', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('orders', 'total', 'REAL NOT NULL DEFAULT 0');
ensureColumn('orders', 'items_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('orders', 'paid_at', 'TEXT');
ensureColumn('orders', 'delivered_at', 'TEXT');
ensureColumn('payments', 'amount_minor', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('payments', 'amount', 'REAL NOT NULL DEFAULT 0');

export class SQLiteSessionStore extends session.Store {
  get(sid, callback) {
    try {
      const row = db.prepare('SELECT sess,expire FROM sessions WHERE sid=?').get(sid);
      if (!row) return callback(null, null);
      if (row.expire <= Date.now()) { db.prepare('DELETE FROM sessions WHERE sid=?').run(sid); return callback(null, null); }
      callback(null, JSON.parse(row.sess));
    } catch (error) { callback(error); }
  }
  set(sid, sess, callback) {
    try {
      const expiry = sess.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 259200000;
      db.prepare(`INSERT INTO sessions(sid,sess,expire) VALUES(?,?,?)
        ON CONFLICT(sid) DO UPDATE SET sess=excluded.sess,expire=excluded.expire`)
        .run(sid, JSON.stringify(sess), expiry);
      callback?.(null);
    } catch (error) { callback?.(error); }
  }
  destroy(sid, callback) {
    try { db.prepare('DELETE FROM sessions WHERE sid=?').run(sid); callback?.(null); }
    catch (error) { callback?.(error); }
  }
  touch(sid, sess, callback) { this.set(sid, sess, callback); }
}

export function audit(actorId, action, details = '') {
  db.prepare('INSERT INTO audit(actor_id,action,details,created_at) VALUES(?,?,?,?)')
    .run(actorId || null, action, String(details).slice(0, 1000), new Date().toISOString());
}

export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = fn(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

const seedProducts = [
  ['ROBLOX-GIFT','Roblox Gift Card','بطاقة هدايا Roblox','Roblox','بطاقات هدايا Roblox الرقمية.','بطاقات هدايا رقمية للعبة Roblox.',1000],
  ['ROBUX','Robux','روبوكس','Roblox','منتجات Robux حسب التوفر.','منتجات Robux حسب التوفر.',500],
  ['DISCORD-NITRO','Discord Nitro','ديسكورد نيترو','Discord','اشتراك Discord Nitro.','اشتراك Discord Nitro.',999],
  ['DISCORD-GIFT','Discord Gift','هدية Discord','Discord','بطاقات وخدمات Discord الرقمية.','بطاقات وخدمات Discord الرقمية.',500],
  ['PS-STORE','PlayStation Store','بطاقة PlayStation Store','Gaming','بطاقات رصيد PlayStation حسب المنطقة.','بطاقات رصيد PlayStation حسب المنطقة.',1000],
  ['XBOX-GIFT','Xbox Gift Card','بطاقة Xbox','Gaming','بطاقات ألعاب ورصيد Xbox.','بطاقات ألعاب ورصيد Xbox.',1000],
  ['STEAM-WALLET','Steam Wallet','رصيد Steam','Gaming','بطاقات Steam Wallet الرقمية.','بطاقات Steam Wallet الرقمية.',1000],
  ['DIGITAL-GIFT','Digital Gift Cards','بطاقات رقمية','Gift Cards','بطاقات هدايا رقمية متعددة.','بطاقات هدايا رقمية متعددة.',1000],
  ['STREAMING','Streaming Services','اشتراكات بث','Subscriptions','اشتراكات ترفيهية حسب التوفر.','اشتراكات ترفيهية حسب التوفر.',799],
  ['DIGITAL-TOOLS','Digital Tools','أدوات رقمية','Services','أدوات وخدمات رقمية متنوعة.','أدوات وخدمات رقمية متنوعة.',499],
  ['MOBILE-TOPUP','Mobile Top-up','شحن رصيد الهاتف','Services','شحن الهاتف حسب البلد والمزوّد.','شحن الهاتف حسب البلد والمزوّد.',500],
  ['CUSTOM-SERVICE','Custom Digital Service','خدمة رقمية مخصصة','Services','خدمة رقمية مخصصة بعد تأكيد توفرها.','خدمة رقمية مخصصة بعد تأكيد توفرها.',1200]
];
const insertProduct = db.prepare(`INSERT OR IGNORE INTO products
  (sku,name,name_ar,category,description,description_ar,price_minor,currency,digital,active,created_at,updated_at)
  VALUES(?,?,?,?,?,?,?,'LYD',1,1,?,?)`);
const now = new Date().toISOString();
for (const item of seedProducts) insertProduct.run(...item, now, now);

// Preserve legacy orders by importing their JSON line items into the normalized table.
const legacyOrders = db.prepare("SELECT id,items_json,total FROM orders WHERE NOT EXISTS (SELECT 1 FROM order_items WHERE order_items.order_id=orders.id)").all();
const legacyInsert = db.prepare('INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price_minor,digital) VALUES(?,?,?,?,?,1)');
for (const order of legacyOrders) {
  try {
    const rows = JSON.parse(order.items_json || '[]');
    for (const row of rows) {
      const productId = Number(row.productId);
      const product = db.prepare('SELECT id,name,price_minor FROM products WHERE id=?').get(productId);
      const quantity = Number(row.quantity);
      if (product && Number.isSafeInteger(quantity) && quantity > 0) legacyInsert.run(order.id, productId, String(row.name || product.name), quantity, Math.round(Number(row.unitPrice ?? product.price_minor/100)*100));
    }
    db.prepare('UPDATE orders SET total_minor=CASE WHEN total_minor=0 THEN CAST(ROUND(total*100) AS INTEGER) ELSE total_minor END WHERE id=?').run(order.id);
  } catch (error) { console.warn(`Could not migrate legacy order ${order.id}:`, error.message); }
}
// Backfill legacy payment minor units without changing their historical status.
db.exec('UPDATE payments SET amount_minor=CAST(ROUND(amount*100) AS INTEGER) WHERE amount_minor=0 AND amount>0;');
