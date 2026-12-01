import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'velora-test-'));
process.env.DB_PATH = path.join(testRoot, 'velora.sqlite');
process.env.DATA_DIR = testRoot;
process.env.INVENTORY_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const { db, transaction, audit } = await import('../src/database.js');
const { encryptCode, decryptCode } = await import('../src/payments.js');

test('seeds the current VELORA catalog', () => {
  const rows = db.prepare('SELECT id,sku,currency FROM products ORDER BY id').all();
  assert.equal(rows.length, 12);
  assert.equal(rows[0].sku, 'ROBLOX-GIFT');
  assert.equal(rows.every(row => row.currency === 'LYD'), true);
});

test('SQLite transaction rolls back failed work', () => {
  const before = db.prepare('SELECT COUNT(*) AS n FROM audit').get().n;
  assert.throws(() => transaction(() => {
    audit('test-user', 'should_rollback', 'test');
    throw new Error('forced rollback');
  }), /forced rollback/);
  const after = db.prepare('SELECT COUNT(*) AS n FROM audit').get().n;
  assert.equal(after, before);
});

test('digital inventory encryption round-trips with AES-256-GCM', () => {
  const original = 'VELORA-TEST-CODE-123';
  const encrypted = encryptCode(original);
  assert.notEqual(encrypted, original);
  assert.equal(encrypted.includes(original), false);
  assert.equal(decryptCode(encrypted), original);
});

test('foreign keys are enabled for order and inventory records', () => {
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
});

after(() => {
  db.close();
  fs.rmSync(testRoot, { recursive: true, force: true });
});
