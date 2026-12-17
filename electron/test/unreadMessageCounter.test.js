'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createUnreadMessageCounter } = require('../utils/unreadMessageCounter');

test('counts distinct inbound WhatsApp messages once', () => {
    const counter = createUnreadMessageCounter();
    const event = {
        cardId: 'whatsapp-account-1',
        messageId: 'false_chat-1_message-1',
        direction: 'inbound',
    };

    assert.deepEqual(counter.record(event), { counted: true, unreadCount: 1 });
    assert.deepEqual(counter.record(event), { counted: false, unreadCount: 1 });
    assert.deepEqual(counter.record({ ...event, messageId: 'false_chat-1_message-2' }), {
        counted: true,
        unreadCount: 2,
    });
});

test('ignores outgoing, system, and currently viewed messages', () => {
    const counter = createUnreadMessageCounter();
    const base = {
        cardId: 'whatsapp-account-1',
        direction: 'inbound',
        messageId: 'false_chat-1_message-1',
    };

    assert.equal(counter.record({ ...base, direction: 'outbound' }).counted, false);
    assert.equal(counter.record({ ...base, isSystem: true }).counted, false);
    assert.equal(counter.record({ ...base, messageId: 'true_chat-1_message-1' }).counted, false);
    assert.deepEqual(counter.record({ ...base, isActive: true }), {
        counted: false,
        unreadCount: 0,
    });
    assert.deepEqual(counter.record(base), {
        counted: false,
        unreadCount: 0,
    });
});

test('keeps unread counts isolated per WhatsApp account', () => {
    const counter = createUnreadMessageCounter();
    const message = {
        messageId: 'false_chat-1_message-1',
        direction: 'inbound',
    };

    assert.equal(counter.record({ ...message, cardId: 'account-1' }).unreadCount, 1);
    assert.equal(counter.record({ ...message, cardId: 'account-2' }).unreadCount, 1);
});

test('marking the account conversation read resets the count but keeps deduplication', () => {
    const counter = createUnreadMessageCounter();
    const event = {
        cardId: 'whatsapp-account-1',
        messageId: 'false_chat-1_message-1',
        direction: 'inbound',
    };

    counter.record(event);
    assert.equal(counter.markRead(event.cardId), 0);
    assert.deepEqual(counter.record(event), { counted: false, unreadCount: 0 });
    assert.deepEqual(counter.record({ ...event, messageId: 'false_chat-1_message-2' }), {
        counted: true,
        unreadCount: 1,
    });
});
