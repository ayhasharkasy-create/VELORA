import { Router } from 'express';
import { db, audit } from './database.js';
import { requireUser, requireAdmin } from './auth.js';

export const ticketsRouter = Router();
const now = () => new Date().toISOString();

ticketsRouter.post('/', requireUser, (req, res) => {
  const { subject, message, category = 'other' } = req.body || {};
  if (typeof subject !== 'string' || subject.trim().length < 3 || subject.length > 100 || typeof message !== 'string' || message.trim().length < 5 || message.length > 3000 || !['order','purchase','billing','other'].includes(category)) return res.status(400).json({ error: 'Invalid ticket fields.' });
  const created = now();
  const result = db.prepare('INSERT INTO tickets(user_id,username,category,subject,message,status,created_at,updated_at) VALUES(?,?,?,?,?,\'open\',?,?)')
    .run(req.session.user.id, req.session.user.username, category, subject.trim(), message.trim(), created, created);
  db.prepare('INSERT INTO ticket_messages(ticket_id,user_id,username,role,body,created_at) VALUES(?,?,?,?,?,?)')
    .run(result.lastInsertRowid, req.session.user.id, req.session.user.username, 'member', message.trim(), created);
  res.status(201).json({ ticket: { id: Number(result.lastInsertRowid), status: 'open' } });
});

ticketsRouter.get('/', requireUser, (req, res) => {
  const tickets = db.prepare('SELECT id,category,subject,status,created_at,updated_at FROM tickets WHERE user_id=? ORDER BY id DESC LIMIT 100').all(req.session.user.id);
  res.json({ tickets });
});

ticketsRouter.get('/:id', requireUser, (req, res) => {
  const id = Number(req.params.id);
  const ticket = db.prepare('SELECT id,user_id,username,category,subject,status,created_at,updated_at FROM tickets WHERE id=? AND user_id=?').get(id, req.session.user.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
  const messages = db.prepare('SELECT username,role,body,created_at FROM ticket_messages WHERE ticket_id=? ORDER BY id').all(id);
  res.json({ ticket, messages });
});

ticketsRouter.post('/:id/replies', requireUser, (req, res) => {
  const id = Number(req.params.id), body = req.body?.body;
  if (typeof body !== 'string' || body.trim().length < 1 || body.length > 3000) return res.status(400).json({ error: 'Reply must be 1-3000 characters.' });
  const ticket = db.prepare('SELECT id,status FROM tickets WHERE id=? AND user_id=?').get(id, req.session.user.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
  if (ticket.status === 'closed') return res.status(409).json({ error: 'This ticket is closed.' });
  const created = now();
  db.prepare('INSERT INTO ticket_messages(ticket_id,user_id,username,role,body,created_at) VALUES(?,?,?,?,?,?)').run(id, req.session.user.id, req.session.user.username, 'member', body.trim(), created);
  db.prepare('UPDATE tickets SET updated_at=? WHERE id=?').run(created, id);
  res.status(201).json({ ok: true });
});

ticketsRouter.get('/admin/list', requireAdmin, (req, res) => {
  const status = ['open','closed','all'].includes(req.query.status) ? req.query.status : 'open';
  const tickets = status === 'all' ? db.prepare('SELECT id,user_id,username,category,subject,status,created_at,updated_at FROM tickets ORDER BY updated_at DESC LIMIT 200').all() : db.prepare('SELECT id,user_id,username,category,subject,status,created_at,updated_at FROM tickets WHERE status=? ORDER BY updated_at DESC LIMIT 200').all(status);
  res.json({ tickets });
});

ticketsRouter.get('/admin/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const ticket = db.prepare('SELECT * FROM tickets WHERE id=?').get(id);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
  const messages = db.prepare('SELECT username,role,body,created_at FROM ticket_messages WHERE ticket_id=? ORDER BY id').all(id);
  res.json({ ticket, messages });
});

ticketsRouter.post('/admin/:id/replies', requireAdmin, (req, res) => {
  const id = Number(req.params.id), body = req.body?.body;
  if (typeof body !== 'string' || body.trim().length < 1 || body.length > 3000) return res.status(400).json({ error: 'Reply must be 1-3000 characters.' });
  const ticket = db.prepare('SELECT id FROM tickets WHERE id=?').get(id);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
  const created = now(), user = req.session.user;
  db.prepare('INSERT INTO ticket_messages(ticket_id,user_id,username,role,body,created_at) VALUES(?,?,?,?,?,?)').run(id, user.id, user.username, req.adminRole, body.trim(), created);
  db.prepare('UPDATE tickets SET updated_at=? WHERE id=?').run(created, id);
  audit(user.id, 'ticket_reply', `ticket=${id}`);
  res.status(201).json({ ok: true });
});

ticketsRouter.patch('/admin/:id/status', requireAdmin, (req, res) => {
  const id = Number(req.params.id), status = req.body?.status;
  if (!Number.isSafeInteger(id) || !['open','closed'].includes(status)) return res.status(400).json({ error: 'Invalid ticket status.' });
  const changed = db.prepare('UPDATE tickets SET status=?,updated_at=? WHERE id=?').run(status, now(), id).changes;
  if (!changed) return res.status(404).json({ error: 'Ticket not found.' });
  audit(req.session.user.id, `ticket_${status}`, `ticket=${id}`);
  res.json({ ok: true, status });
});
