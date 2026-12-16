'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { buildDashboardStats } = require('../service/dashboardStats');

test('counts distinct observed customers by account and local day without legacy profiles', () => {
    const now = new Date(2026, 11, 16, 12);
    const first = new Date(2026, 11, 15, 23, 55).toISOString();
    const today = new Date(2026, 11, 16, 0, 5).toISOString();
    const make = (platform, card_id, customer_id, first_seen_at) => ({ platform, card_id, customer_id, first_seen_at });
    const stats = buildDashboardStats([
        make('WhatsApp', 'a', '12345', first),
        make('WhatsApp', 'a', '12345', first),
        make('WhatsApp', 'b', '12345', today),
        make('Telegram', 'c', '12345', today),
        make('Instagram', 'missing', '99999', today),
        make('TelegramK', 'k', '55555', today),
        { created_at: today },
    ], [{ platform: 'WhatsApp', card_id: 'a', card_name: '销售', online_status: 'true' }], now);
    assert.equal(stats.totalCustomers, 4);
    assert.equal(stats.recentAcquisitions, 4);
    assert.equal(stats.dailyAcquisitions.at(-2).count, 1);
    assert.equal(stats.dailyAcquisitions.at(-1).count, 3);
    assert.equal(stats.customers.find((item) => item.cardId === 'a').accountLabel, '销售 (a)');
    assert.match(stats.customers.find((item) => item.cardId === 'missing').accountLabel, /未知账号/);
    assert.equal(stats.activeAccounts, 1);
});

test('returns 30 zero-filled local dates without inventing history', () => {
    const stats = buildDashboardStats([], [], new Date(2026, 0, 30, 12));
    assert.equal(stats.totalCustomers, 0);
    assert.equal(stats.dailyAcquisitions.length, 30);
    assert.equal(stats.dailyAcquisitions[0].date, '2026-01-01');
    assert.ok(stats.dailyAcquisitions.every((day) => day.count === 0));
});
