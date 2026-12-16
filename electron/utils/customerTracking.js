'use strict';

const TRACKED_PLATFORMS = new Set(['WhatsApp']);
const MAX_EVENT_AGE = 2 * 60 * 1000;

function customerFromEvent(card, event, startedAt, now = Date.now()) {
    if (!card || !TRACKED_PLATFORMS.has(card.platform) || event?.platform !== card.platform
        || event.direction !== 'inbound' || event.isSystem !== false
        || typeof card.card_id !== 'string' || !card.card_id
        || !Number.isFinite(startedAt) || !Number.isFinite(event.messageTimestamp)
        || event.messageTimestamp <= startedAt || event.messageTimestamp > now
        || now - event.messageTimestamp > MAX_EVENT_AGE) return null;
    const match = /^false_([0-9]{5,20})@c\.us_[A-Za-z0-9-]+$/i.exec(event.messageId || '');
    if (!match) return null;
    return { platform: card.platform, card_id: card.card_id, customer_id: match[1],
        first_seen_at: new Date(now).toISOString() };
}

function recordCustomer(db, card, event, startedAt, now = Date.now()) {
    const customer = customerFromEvent(card, event, startedAt, now);
    if (!customer) return false;
    return db.prepare(`INSERT OR IGNORE INTO customer_first_seen
        (platform, card_id, customer_id, first_seen_at) VALUES (?, ?, ?, ?)`)
        .run(customer.platform, customer.card_id, customer.customer_id, customer.first_seen_at).changes === 1;
}

module.exports = { customerFromEvent, recordCustomer };
