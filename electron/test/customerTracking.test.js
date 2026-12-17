'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Database = require('better-sqlite3');
const { recordCustomer, customerFromEvent } = require('../utils/customerTracking');
const { parseInboundTimestamp } = require('../scripts/whatsappAutoTranslation');
const { migrateTelegramK } = require('../utils/telegramKMigration');

test('records only fresh verifiable direct incoming events and deduplicates per account', () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE customer_first_seen (platform TEXT, card_id TEXT, customer_id TEXT,
        first_seen_at TEXT, PRIMARY KEY (platform, card_id, customer_id))`);
    const now = Date.now();
    const event = { platform: 'WhatsApp', direction: 'inbound', isSystem: false,
        messageId: 'false_15551234567@c.us_ABCD', messageTimestamp: now - 1000 };
    const card = { platform: 'WhatsApp', card_id: 'a' };
    assert.equal(recordCustomer(db, card, event, now - 3000, now), true);
    assert.equal(recordCustomer(db, card, event, now - 3000, now), false);
    assert.equal(recordCustomer(db, { ...card, card_id: 'b' }, event, now - 3000, now), true);
    assert.equal(customerFromEvent(card, { ...event, messageId: 'false_123@g.us_A' }, now - 3000, now), null);
    assert.equal(customerFromEvent(card, { ...event, direction: 'outbound' }, now - 3000, now), null);
    assert.equal(customerFromEvent(card, { ...event, messageTimestamp: now - 5000 }, now - 3000, now), null);
    assert.equal(customerFromEvent(card, { ...event, messageTimestamp: now + 1 }, now - 3000, now), null);
    assert.equal(customerFromEvent({ ...card, platform: 'Instagram' }, { ...event, platform: 'Instagram' }, now - 3000, now), null);
    assert.equal(db.prepare('SELECT count(*) AS n FROM customer_first_seen').get().n, 2);
    db.close();
});

test('rejects ambiguous and invalid message dates', () => {
    const now = new Date(2026, 5, 5, 8, 13).getTime();
    assert.equal(parseInboundTimestamp('[08:12, 05/06/2026] sender:', now), new Date(2026, 5, 5, 8, 12).getTime());
    assert.equal(parseInboundTimestamp('[08:12, 31/02/2026] sender:', now), null);
    assert.equal(parseInboundTimestamp('[08:12, 04/06/2026] sender:', now), null);
    assert.equal(parseInboundTimestamp('[08:14, 05/06/2026] sender:', now), null);
});

function migrationDb(cards, rows) {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE cards (card_id TEXT, platform TEXT); CREATE TABLE card_config (card_id TEXT, proxy_password TEXT);
        CREATE TABLE number_record (card_id TEXT, platform TEXT, phone_number TEXT);
        CREATE TABLE user_portrait (card_id TEXT, platform TEXT, phone_number TEXT);
        CREATE TABLE follow_up_record (card_id TEXT, platform TEXT, phone_number TEXT);`);
    for (const card of cards) db.prepare('INSERT INTO cards VALUES (?, ?)').run(...card);
    for (const [table, ...row] of rows) db.prepare(`INSERT INTO ${table} VALUES (?, ?, ?)`).run(...row);
    return db;
}

test('retains TelegramK history when past account sharing cannot be excluded', () => {
    const db = migrationDb([['k', 'TelegramK'], ['w', 'WhatsApp']], [
        ['number_record', 'k', 'TelegramK', 'independent'],
        ['user_portrait', 'k', 'TelegramK', 'shared'],
        ['user_portrait', 'w', 'WhatsApp', 'shared'],
        ['follow_up_record', 'k', 'TelegramK', ''],
        ['number_record', 'orphan', 'TelegramK', 'orphaned'],
    ]);
    db.prepare('INSERT INTO card_config VALUES (?, ?)').run('k', 'synthetic');
    assert.deepEqual(migrateTelegramK(db), { removed: 0, retainedCards: 1, retainedHistory: 4 });
    assert.equal(db.prepare('SELECT count(*) AS n FROM user_portrait').get().n, 2);
    assert.equal(db.prepare('SELECT count(*) AS n FROM card_config').get().n, 1);
    assert.deepEqual(migrateTelegramK(db), { removed: 0, retainedCards: 1, retainedHistory: 4 });
    db.close();
});

test('retains all potentially shared histories for multiple K accounts or conflicting ownership', () => {
    const multiple = migrationDb([['k1', 'TelegramK'], ['k2', 'TelegramK']], [
        ['user_portrait', 'k1', 'TelegramK', '12345'],
    ]);
    assert.equal(migrateTelegramK(multiple).removed, 0);
    multiple.close();
    const conflict = migrationDb([['k', 'TelegramK']], [
        ['number_record', 'k', 'TelegramK', '12345'],
        ['user_portrait', 'k', 'WhatsApp', 'different'],
    ]);
    assert.equal(migrateTelegramK(conflict).removed, 0);
    conflict.close();
});
