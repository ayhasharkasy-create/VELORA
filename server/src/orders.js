import { Router } from 'express';
import crypto from 'node:crypto';
import { db } from './database.js';
import { requireUser } from './auth.js';

export const ordersRouter = Router();
const now = () => new Date().toISOString();

ordersRouter.post('/', requireUser, (req, res) => {
  try {
    const items = req.body?.items;
    if (!Array.isArray(items) || items.length < 1 || items.length > 30) return res.status(400).json({ error: 'Select between 1 and 30 product lines.' });
    const clean = [];
    let total = 0;
    let currency = null;
    for (const item of items) {
      const productId = Number(item?.productId);
      const quantity = Number(item?.quantity);
      if (!Number.isSafeInteger(productId) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 20) return res.status(400).json({ error: 'Invalid product or quantity.' });
      const product = db.prepare('SELECT id,name,name_ar,price_minor,currency,digital FROM products WHERE id=? AND active=1').get(productId);
      if (!product) return res.status(400).json({ error: `Product ${productId} is unavailable.` });
      if (currency && currency !== product.currency) return res.status(400).json({ error: 'Products with different currencies cannot be combined.' });
      currency = product.currency;
      total += product.price_minor * quantity;
      if (!Number.isSafeInteger(total)) return res.status(400).json({ error: 'Order total is too large.' });
      clean.push({ productId, name: product.name, nameAr: product.name_ar, quantity, unitPriceMinor: product.price_minor, digital: Boolean(product.digital) });
    }
    if (total <= 0) return res.status(400).json({ error: 'Order total must be greater than zero.' });
    const id = `VL${crypto.randomBytes(9).toString('hex').toUpperCase()}`;
    const created = now();
    db.prepare('INSERT INTO orders(id,user_id,username,total_minor,total,items_json,currency,status,customer_name,note,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, req.session.user.id, req.session.user.username, total, total / 100, JSON.stringify(clean), currency || 'LYD', 'awaiting_payment', String(req.body.customerName || '').trim().slice(0,80), String(req.body.note || '').trim().slice(0,500), created);
    const addItem = db.prepare('INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price_minor,digital) VALUES(?,?,?,?,?,?)');
    for (const item of clean) addItem.run(id, item.productId, item.name, item.quantity, item.unitPriceMinor, item.digital ? 1 : 0);
    res.status(201).json({ order: { id, totalMinor: total, total: total / 100, currency: currency || 'LYD', status: 'awaiting_payment', items: clean } });
  } catch (error) {
    console.error('Create order failed:', error.message);
    res.status(500).json({ error: 'Could not create order.' });
  }
});

ordersRouter.get('/', requireUser, (req, res) => {
  const orders = db.prepare(`SELECT id,total_minor,currency,status,created_at,paid_at,delivered_at,
    (SELECT COUNT(*) FROM inventory_codes ic WHERE ic.order_id=orders.id AND ic.status='delivered') AS delivered_count
    FROM orders WHERE user_id=? ORDER BY created_at DESC LIMIT 100`).all(req.session.user.id);
  res.json({ orders: orders.map(o => ({ ...o, total: o.total_minor / 100 })) });
});

ordersRouter.get('/:id', requireUser, (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?').get(req.params.id, req.session.user.id);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  const items = db.prepare('SELECT product_id,product_name,quantity,unit_price_minor,digital FROM order_items WHERE order_id=?').all(order.id);
  const delivered = db.prepare(`SELECT i.id,i.product_id,i.code_cipher FROM inventory_codes i
    WHERE i.order_id=? AND i.status='delivered' ORDER BY i.id`).all(order.id);
  // Ciphertext is intentionally not returned by this route. Delivery is exposed only by the protected fulfillment endpoint.
  res.json({ order: { ...order, total: order.total_minor / 100 }, items, deliveredCount: delivered.length });
});
