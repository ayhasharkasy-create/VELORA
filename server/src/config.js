import crypto from 'node:crypto';

const csv = (value = '') => value.split(',').map(x => x.trim()).filter(Boolean);
const required = ['DISCORD_CLIENT_ID','DISCORD_CLIENT_SECRET','DISCORD_REDIRECT_URI','DISCORD_GUILD_ID','DISCORD_OWNER_ID','SESSION_SECRET'];
const isPlaceholder = value => !value || /^(PUT_|REPLACE_)/i.test(value) || /YOUR_/i.test(value);

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  dbPath: process.env.DB_PATH || './data/velora.sqlite',
  dataDir: process.env.DATA_DIR || './data',
  frontendSuccessUrl: process.env.FRONTEND_SUCCESS_URL || '',
  discord: {
    clientId: process.env.DISCORD_CLIENT_ID || '',
    clientSecret: process.env.DISCORD_CLIENT_SECRET || '',
    redirectUri: process.env.DISCORD_REDIRECT_URI || '',
    guildId: process.env.DISCORD_GUILD_ID || '',
    ownerId: process.env.DISCORD_OWNER_ID || '',
    adminRoleIds: csv(process.env.DISCORD_ADMIN_ROLE_IDS || '')
  },
  sessionSecret: process.env.SESSION_SECRET || '',
  corsOrigins: csv(process.env.CORS_ORIGIN || ''),
  payment: {
    phone: process.env.PAYMENT_PHONE || '',
    recipientName: process.env.PAYMENT_RECIPIENT_NAME || 'VELORA',
    currency: process.env.PAYMENT_CURRENCY || 'LYD'
  },
  inventoryEncryptionKey: process.env.INVENTORY_ENCRYPTION_KEY || ''
};

export function validateConfig({ exit = true } = {}) {
  const missing = required.filter(key => isPlaceholder(process.env[key]));
  if (config.sessionSecret.length < 32) missing.push('SESSION_SECRET (minimum 32 characters)');
  if (config.corsOrigins.length === 0 && config.nodeEnv === 'production') missing.push('CORS_ORIGIN');
  if (missing.length) {
    const message = `Missing or invalid environment configuration: ${missing.join(', ')}`;
    if (exit) { console.error(message); process.exit(1); }
    return { ok: false, missing, message };
  }
  return { ok: true, missing: [] };
}

export function inventoryKey() {
  const raw = config.inventoryEncryptionKey;
  if (!raw) throw new Error('INVENTORY_ENCRYPTION_KEY is required before adding or delivering digital codes.');
  let key;
  if (/^[a-f0-9]{64}$/i.test(raw)) key = Buffer.from(raw, 'hex');
  else {
    try { key = Buffer.from(raw, 'base64'); } catch { key = null; }
  }
  if (!key || key.length !== 32) throw new Error('INVENTORY_ENCRYPTION_KEY must be 32 bytes encoded as 64 hex characters or base64.');
  return key;
}

export function newSessionSecret() { return crypto.randomBytes(48).toString('base64url'); }
