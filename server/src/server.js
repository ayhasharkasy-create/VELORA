import 'dotenv/config';
import express from 'express';
import session from 'express-session';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cors from 'cors';
import { config, validateConfig } from './config.js';
import { db, SQLiteSessionStore } from './database.js';
import { authRouter } from './auth.js';
import { ordersRouter } from './orders.js';
import { paymentsRouter } from './payments.js';
import { ticketsRouter } from './tickets.js';
import { adminRouter } from './admin.js';

validateConfig();
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(express.json({ limit: '512kb' }));

const allowedOrigins = new Set(config.corsOrigins);
const corsOptions = {
  credentials: true,
  methods: ['GET','POST','PATCH','PUT','DELETE','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization','X-Requested-With'],
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    if (allowedOrigins.has(origin)) return callback(null, true);
    if (config.nodeEnv !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return callback(null, true);
    return callback(new Error('Origin is not allowed by CORS'));
  }
};
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

app.use(session({
  name: 'velora.sid',
  store: new SQLiteSessionStore(),
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    secure: config.nodeEnv === 'production',
    sameSite: config.nodeEnv === 'production' ? 'none' : 'lax',
    maxAge: 1000 * 60 * 60 * 24 * 3,
    path: '/'
  }
}));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false }));

app.use((req, res, next) => {
  if (!['POST','PATCH','PUT','DELETE'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin && !allowedOrigins.has(origin) && !(config.nodeEnv !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
    return res.status(403).json({ error: 'Request origin is not allowed.' });
  }
  next();
});

app.get('/health', (_req, res) => res.json({ ok: true, service: 'VELORA API', version: '2.0.0' }));
app.get('/', (_req, res) => res.json({ service: 'VELORA API', health: '/health', api: '/api' }));

app.get('/api/products', (req, res) => {
  const params = [];
  let where = 'active=1';
  if (typeof req.query.category === 'string' && req.query.category !== 'all') { where += ' AND category=?'; params.push(req.query.category); }
  const products = db.prepare(`SELECT p.id,p.sku,p.name,p.name_ar,p.category,p.description,p.description_ar,p.price_minor,p.currency,p.digital,
    (SELECT COUNT(*) FROM inventory_codes i WHERE i.product_id=p.id AND i.status='available') AS stock
    FROM products p WHERE ${where} ORDER BY p.id`).all(...params);
  res.json({ products: products.map(p => ({ ...p, price: p.price_minor / 100, digital: Boolean(p.digital), inStock: !p.digital || p.stock > 0 })) });
});
app.get('/api/categories', (_req, res) => {
  res.json({ categories: db.prepare('SELECT DISTINCT category FROM products WHERE active=1 ORDER BY category').all().map(x => x.category) });
});

app.use('/auth', authRouter);
app.use('/api/orders', ordersRouter);
app.use('/api', paymentsRouter);
app.use('/api/tickets', ticketsRouter);
app.use('/api/admin', adminRouter);

app.use((req, res) => res.status(404).json({ error: 'Endpoint not found.' }));
app.use((error, _req, res, _next) => {
  if (error.message === 'Origin is not allowed by CORS') return res.status(403).json({ error: error.message });
  console.error('Unhandled API error:', error.message);
  res.status(500).json({ error: 'Internal server error.' });
});

const server = app.listen(config.port, '0.0.0.0', () => console.log(`VELORA API listening on port ${config.port}`));
const shutdown = () => server.close(() => { db.close(); process.exit(0); });
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
