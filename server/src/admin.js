import { Router } from 'express';
import { db, audit, transaction } from './database.js';
import { requireAdmin, requireOwner } from './auth.js';
import { encryptCode } from './payments.js';

export const adminRouter = Router();
adminRouter.use(requireAdmin);

adminRouter.get('/overview', (_req, res) => {
  const products = db.prepare('SELECT COUNT(*) AS n FROM products WHERE active=1').get().n;
  const users = db.prepare('SELECT COUNT(DISTINCT user_id) AS n FROM orders').get().n;
  const orders = db.prepare('SELECT COUNT(*) AS n FROM orders').get().n;
  const pendingPayments = db.prepare("SELECT COUNT(*) AS n FROM payments WHERE status='pending'").get().n;
  const openTickets = db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE status='open'").get().n;
  const availableCodes = db.prepare("SELECT COUNT(*) AS n FROM inventory_codes WHERE status='available'").get().n;
  res.json({ role: _req.adminRole, products, users, orders, pendingPayments, openTickets, availableCodes });
});

adminRouter.get('/products', (_req, res) => {
  const products = db.prepare(`SELECT p.id,p.sku,p.name,p.name_ar,p.category,p.description,p.description_ar,p.price_minor,p.currency,p.digital,p.active,
    (SELECT COUNT(*) FROM inventory_codes i WHERE i.product_id=p.id AND i.status='available') AS stock
    FROM products p ORDER BY p.id`).all();
  res.json({ products });
});

adminRouter.post('/products', requireOwner, (req, res) => {
  const { sku, name, nameAr = '', category, description = '', descriptionAr = '', price, currency = 'LYD', digital = true, active = true } = req.body || {};
  const priceMinor = Math.round(Number(price) * 100);
  if (typeof sku !== 'string' || !/^[A-Za-z0-9_-]{2,50}$/.test(sku) || typeof name !== 'string' || name.trim().length < 2 || name.length > 100 || typeof category !== 'string' || !category.trim() || !Number.isSafeInteger(priceMinor) || priceMinor <= 0 || priceMinor > 100000000 || !/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ error: 'Invalid product fields.' });
  try {
    const time = new Date().toISOString();
    const result = db.prepare(`INSERT INTO products(sku,name,name_ar,category,description,description_ar,price_minor,currency,digital,active,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(sku.trim(),name.trim(),String(nameAr).slice(0,100),category.trim(),String(description).slice(0,1000),String(descriptionAr).slice(0,1000),priceMinor,currency,digital?1:0,active?1:0,time,time);
    audit(req.session.user.id,'product_created',`product=${result.lastInsertRowid}`);
    res.status(201).json({ id: Number(result.lastInsertRowid) });
  } catch (error) { res.status(409).json({ error: 'SKU already exists or product could not be created.' }); }
});

adminRouter.patch('/products/:id', requireOwner, (req, res) => {
  const id = Number(req.params.id), body = req.body || {};
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid product ID.' });
  const current = db.prepare('SELECT * FROM products WHERE id=?').get(id);
  if (!current) return res.status(404).json({ error: 'Product not found.' });
  const fields = {
    name: typeof body.name === 'string' ? body.name.trim().slice(0,100) : current.name,
    name_ar: typeof body.nameAr === 'string' ? body.nameAr.slice(0,100) : current.name_ar,
    category: typeof body.category === 'string' ? body.category.trim().slice(0,60) : current.category,
    description: typeof body.description === 'string' ? body.description.slice(0,1000) : current.description,
    description_ar: typeof body.descriptionAr === 'string' ? body.descriptionAr.slice(0,1000) : current.description_ar,
    price_minor: body.price !== undefined ? Math.round(Number(body.price)*100) : current.price_minor,
    active: body.active === undefined ? current.active : (body.active ? 1 : 0),
    digital: body.digital === undefined ? current.digital : (body.digital ? 1 : 0)
  };
  if (!fields.name || !fields.category || !Number.isSafeInteger(fields.price_minor) || fields.price_minor <= 0) return res.status(400).json({ error: 'Invalid product update.' });
  db.prepare(`UPDATE products SET name=?,name_ar=?,category=?,description=?,description_ar=?,price_minor=?,active=?,digital=?,updated_at=? WHERE id=?`)
    .run(fields.name,fields.name_ar,fields.category,fields.description,fields.description_ar,fields.price_minor,fields.active,fields.digital,new Date().toISOString(),id);
  audit(req.session.user.id,'product_updated',`product=${id}`);
  res.json({ ok: true });
});

adminRouter.post('/products/:id/inventory', requireOwner, (req, res) => {
  const productId = Number(req.params.id), codes = req.body?.codes;
  if (!Number.isSafeInteger(productId) || !Array.isArray(codes) || codes.length < 1 || codes.length > 500 || codes.some(c => typeof c !== 'string' || c.trim().length < 3 || c.length > 500)) return res.status(400).json({ error: 'Provide 1-500 valid codes.' });
  const product = db.prepare('SELECT id,digital FROM products WHERE id=?').get(productId);
  if (!product) return res.status(404).json({ error: 'Product not found.' });
  if (!product.digital) return res.status(409).json({ error: 'Inventory codes are only for digital products.' });
  try {
    const encrypted = codes.map(code => encryptCode(code.trim()));
    const insert = db.prepare('INSERT INTO inventory_codes(product_id,code_cipher,status,added_at) VALUES(?,? ,\'available\',?)');
    const time = new Date().toISOString();
    transaction(() => { for (const code of encrypted) insert.run(productId,code,time); });
    audit(req.session.user.id,'inventory_added',`product=${productId};count=${codes.length}`);
    res.status(201).json({ ok: true, added: codes.length });
  } catch (error) { res.status(400).json({ error: error.message || 'Could not add inventory.' }); }
});

adminRouter.get('/orders', (_req, res) => {
  const orders = db.prepare(`SELECT o.id,o.user_id,o.username,o.total_minor,o.currency,o.status,o.created_at,o.paid_at,o.delivered_at,
    (SELECT COUNT(*) FROM order_items i WHERE i.order_id=o.id) AS lines
    FROM orders o ORDER BY o.created_at DESC LIMIT 250`).all();
  res.json({ orders: orders.map(o => ({ ...o, total: o.total_minor/100 })) });
});

adminRouter.get('/users', requireOwner, (_req, res) => {
  const users = db.prepare(`SELECT user_id,MAX(username) username,COUNT(*) order_count,MAX(created_at) last_order
    FROM orders GROUP BY user_id ORDER BY last_order DESC LIMIT 250`).all();
  res.json({ users });
});

adminRouter.get('/audit', requireOwner, (_req, res) => {
  const events = db.prepare('SELECT actor_id,action,details,created_at FROM audit ORDER BY id DESC LIMIT 200').all();
  res.json({ events });
});


adminRouter.get('/tickets', (_req, res) => {
  const status = ['open','closed','all'].includes(_req.query.status) ? _req.query.status : 'open';
  const tickets = status === 'all'
    ? db.prepare('SELECT id,user_id,username,category,subject,status,created_at,updated_at FROM tickets ORDER BY updated_at DESC LIMIT 200').all()
    : db.prepare('SELECT id,user_id,username,category,subject,status,created_at,updated_at FROM tickets WHERE status=? ORDER BY updated_at DESC LIMIT 200').all(status);
  res.json({ tickets });
});
adminRouter.get('/tickets/:id', (req, res) => {
  const id = Number(req.params.id), ticket = db.prepare('SELECT * FROM tickets WHERE id=?').get(id);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
  const messages = db.prepare('SELECT username,role,body,created_at FROM ticket_messages WHERE ticket_id=? ORDER BY id').all(id);
  res.json({ ticket, messages });
});
adminRouter.post('/tickets/:id/replies', (req, res) => {
  const id = Number(req.params.id), body = req.body?.body;
  if (typeof body !== 'string' || !body.trim() || body.length > 3000) return res.status(400).json({ error: 'Reply must be 1-3000 characters.' });
  const ticket = db.prepare('SELECT id FROM tickets WHERE id=?').get(id);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
  const user = req.session.user, created = new Date().toISOString();
  db.prepare('INSERT INTO ticket_messages(ticket_id,user_id,username,role,body,created_at) VALUES(?,?,?,?,?,?)').run(id,user.id,user.username,req.adminRole,body.trim(),created);
  db.prepare('UPDATE tickets SET updated_at=? WHERE id=?').run(created,id);
  audit(user.id,'ticket_reply',`ticket=${id}`);
  res.status(201).json({ ok: true });
});
adminRouter.patch('/tickets/:id/status', (req, res) => {
  const id = Number(req.params.id), status = req.body?.status;
  if (!Number.isSafeInteger(id) || !['open','closed'].includes(status)) return res.status(400).json({ error: 'Invalid ticket status.' });
  const changed = db.prepare('UPDATE tickets SET status=?,updated_at=? WHERE id=?').run(status,new Date().toISOString(),id).changes;
  if (!changed) return res.status(404).json({ error: 'Ticket not found.' });
  audit(req.session.user.id,`ticket_${status}`,`ticket=${id}`);
  res.json({ ok: true,status });
});

adminRouter.patch('/orders/:id/fulfill', (req, res) => {
  const orderId = String(req.params.id || '');
  const order = db.prepare('SELECT id,status FROM orders WHERE id=?').get(orderId);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (order.status !== 'paid') return res.status(409).json({ error: 'Only paid orders awaiting manual fulfilment can be marked fulfilled.' });
  const physical = db.prepare('SELECT COUNT(*) AS n FROM order_items WHERE order_id=? AND digital=0').get(orderId).n;
  if (!physical) return res.status(409).json({ error: 'This order does not contain manual-fulfilment items.' });
  db.prepare("UPDATE orders SET status='fulfilled',delivered_at=? WHERE id=?").run(new Date().toISOString(),orderId);
  audit(req.session.user.id,'order_fulfilled',`order=${orderId}`);
  res.json({ ok: true, status: 'fulfilled' });
});
