import { Router } from 'express';
import { db, audit, transaction } from './database.js';
import { config, inventoryKey } from './config.js';
import { requireUser, requireAdmin } from './auth.js';
import crypto from 'node:crypto';

export const paymentsRouter = Router();
const now = () => new Date().toISOString();

export function encryptCode(plain) {
  const key = inventoryKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return [iv.toString('base64'), cipher.getAuthTag().toString('base64'), encrypted.toString('base64')].join('.');
}
export function decryptCode(payload) {
  const [ivB64, tagB64, dataB64] = payload.split('.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', inventoryKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

paymentsRouter.get('/payment-info', (_req, res) => {
  if (!config.payment.phone) return res.status(503).json({ error: 'Payment recipient is not configured.' });
  res.json({ method: 'manual_phone_transfer', phone: config.payment.phone, recipientName: config.payment.recipientName, currency: config.payment.currency,
    instructions: 'حوّل المبلغ ثم أرسل رقم الطلب ومرجع التحويل. يبقى الدفع قيد المراجعة حتى تؤكده الإدارة.' });
});

paymentsRouter.post('/payments', requireUser, (req, res) => {
  const { orderId, senderPhone, transferReference } = req.body || {};
  if (typeof orderId !== 'string' || !/^VL[A-F0-9]{16,18}$/.test(orderId) || typeof senderPhone !== 'string' || senderPhone.trim().length < 5 || senderPhone.trim().length > 40 || typeof transferReference !== 'string' || transferReference.trim().length < 2 || transferReference.trim().length > 120) {
    return res.status(400).json({ error: 'Invalid payment details.' });
  }
  const order = db.prepare('SELECT id,user_id,total_minor,currency,status FROM orders WHERE id=? AND user_id=?').get(orderId, req.session.user.id);
  if (!order) return res.status(404).json({ error: 'Order not found for this account.' });
  if (order.status !== 'awaiting_payment') return res.status(409).json({ error: 'This order is not awaiting payment.' });
  try {
    const pending = db.prepare("SELECT id FROM payments WHERE order_id=? AND status='pending'").get(order.id);
    if (pending) return res.status(409).json({ error: 'A pending payment already exists for this order.' });
    const reusedReference = db.prepare("SELECT id FROM payments WHERE transfer_reference=? AND status IN ('pending','confirmed')").get(transferReference.trim());
    if (reusedReference) return res.status(409).json({ error: 'This transfer reference has already been submitted.' });
    const info = db.prepare(`INSERT INTO payments(user_id,username,order_id,sender_phone,transfer_reference,amount_minor,amount,currency,status,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(req.session.user.id, req.session.user.username, order.id, senderPhone.trim(), transferReference.trim(), order.total_minor, order.total_minor / 100, order.currency, 'pending', now());
    res.status(201).json({ payment: { id: Number(info.lastInsertRowid), status: 'pending', amount: order.total_minor / 100, currency: order.currency }, message: 'Payment evidence submitted for review.' });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return res.status(409).json({ error: 'A pending payment already exists for this order.' });
    console.error('Payment submission failed:', error.message);
    res.status(500).json({ error: 'Could not submit payment.' });
  }
});

paymentsRouter.get('/payments', requireUser, (req, res) => {
  const payments = db.prepare(`SELECT id,order_id,amount_minor,currency,status,created_at,reviewed_at FROM payments
    WHERE user_id=? ORDER BY id DESC LIMIT 100`).all(req.session.user.id);
  res.json({ payments: payments.map(p => ({ ...p, amount: p.amount_minor / 100 })) });
});

paymentsRouter.get('/admin/payments', requireAdmin, (req, res) => {
  const status = ['pending','confirmed','rejected','all'].includes(req.query.status) ? req.query.status : 'pending';
  const rows = status === 'all'
    ? db.prepare(`SELECT id,user_id,username,order_id,sender_phone,transfer_reference,amount_minor,currency,status,created_at,reviewed_at,reviewed_by FROM payments ORDER BY id DESC LIMIT 200`).all()
    : db.prepare(`SELECT id,user_id,username,order_id,sender_phone,transfer_reference,amount_minor,currency,status,created_at,reviewed_at,reviewed_by FROM payments WHERE status=? ORDER BY id DESC LIMIT 200`).all(status);
  res.json({ payments: rows.map(p => ({ ...p, amount: p.amount_minor / 100 })) });
});

paymentsRouter.patch('/admin/payments/:id/status', requireAdmin, (req, res) => {
  const status = req.body?.status;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1 || !['confirmed','rejected'].includes(status)) return res.status(400).json({ error: 'Invalid payment review request.' });
  try {
    const result = transaction(() => {
      const payment = db.prepare('SELECT * FROM payments WHERE id=?').get(id);
      if (!payment || payment.status !== 'pending') throw Object.assign(new Error('Pending payment not found.'), { statusCode: 404 });
      const order = db.prepare('SELECT * FROM orders WHERE id=?').get(payment.order_id);
      if (!order || order.user_id !== payment.user_id || order.status !== 'awaiting_payment') throw Object.assign(new Error('Order is not eligible for payment confirmation.'), { statusCode: 409 });
      if (payment.amount_minor !== order.total_minor || payment.currency !== order.currency) throw Object.assign(new Error('Payment amount does not match the order total.'), { statusCode: 409 });
      if (status === 'confirmed') {
        const items = db.prepare('SELECT product_id,SUM(quantity) AS quantity,MIN(digital) AS digital FROM order_items WHERE order_id=? GROUP BY product_id').all(order.id);
        for (const item of items) {
          if (!item.digital) continue;
          const stock = db.prepare("SELECT COUNT(*) AS n FROM inventory_codes WHERE product_id=? AND status='available'").get(item.product_id).n;
          if (stock < item.quantity) throw Object.assign(new Error(`Insufficient digital stock for product ${item.product_id}.`), { statusCode: 409 });
        }
        const selectCodes = db.prepare("SELECT id FROM inventory_codes WHERE product_id=? AND status='available' ORDER BY id LIMIT ?");
        const deliver = db.prepare("UPDATE inventory_codes SET status='delivered',delivered_at=?,order_id=? WHERE id=? AND status='available'");
        for (const item of items) {
          if (!item.digital) continue;
          const codes = selectCodes.all(item.product_id, item.quantity);
          for (const code of codes) {
            const changed = deliver.run(now(), order.id, code.id).changes;
            if (!changed) throw Object.assign(new Error('Inventory changed during confirmation; retry review.'), { statusCode: 409 });
          }
        }
        db.prepare("UPDATE orders SET status='paid',paid_at=? WHERE id=?").run(now(), order.id);
        const remaining = db.prepare("SELECT COUNT(*) AS n FROM (SELECT product_id,SUM(quantity) AS quantity FROM order_items WHERE order_id=? AND digital=1 GROUP BY product_id) oi WHERE (SELECT COUNT(*) FROM inventory_codes ic WHERE ic.order_id=? AND ic.product_id=oi.product_id AND ic.status='delivered') < oi.quantity").get(order.id,order.id).n;
        const hasPhysical = items.some(item => !item.digital);
        if (!remaining && !hasPhysical) db.prepare("UPDATE orders SET status='delivered',delivered_at=? WHERE id=?").run(now(), order.id);
      } else {
        db.prepare("UPDATE orders SET status='payment_rejected' WHERE id=?").run(order.id);
      }
      db.prepare('UPDATE payments SET status=?,reviewed_at=?,reviewed_by=? WHERE id=? AND status=\'pending\'').run(status, now(), req.session.user.id, id);
      audit(req.session.user.id, `payment_${status}`, `payment=${id};order=${order.id}`);
      const finalOrder = db.prepare('SELECT status FROM orders WHERE id=?').get(order.id);
      return { id, orderId: order.id, status, orderStatus: finalOrder.status };
    });
    res.json({ ok: true, ...result });
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Could not review payment.' });
  }
});

paymentsRouter.get('/orders/:orderId/delivery', requireUser, (req, res) => {
  const order = db.prepare('SELECT id,status FROM orders WHERE id=? AND user_id=?').get(req.params.orderId, req.session.user.id);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (!['paid','delivered','fulfilled'].includes(order.status)) return res.status(403).json({ error: 'Digital delivery is available only after confirmed payment.' });
  try {
    const codes = db.prepare("SELECT product_id,code_cipher FROM inventory_codes WHERE order_id=? AND status='delivered' ORDER BY id").all(order.id);
    res.json({ orderId: order.id, codes: codes.map(row => ({ productId: row.product_id, code: decryptCode(row.code_cipher) })) });
  } catch (error) {
    console.error('Digital delivery decryption failed:', error.message);
    res.status(503).json({ error: 'Delivery key is unavailable. Contact support; do not recreate the order.' });
  }
});
