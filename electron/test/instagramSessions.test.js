'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

test('Instagram cards use separate persistent partitions and retain them when reopened', async () => {
    const records = { cards: [], card_config: [] };
    const db = {
        selectOne(table, conditions) {
            return records[table].find((row) => Object.entries(conditions).every(([key, value]) => row[key] === value));
        },
        insert(table, value) { records[table].push({ ...value }); },
        update(table, values, conditions) {
            records[table].filter((row) => Object.entries(conditions).every(([key, value]) => row[key] === value))
                .forEach((row) => Object.assign(row, values));
        },
        select(table, conditions) {
            return records[table].filter((row) => Object.entries(conditions).every(([key, value]) => row[key] === value));
        },
        delete(table, conditions) {
            const before = records[table].length;
            records[table] = records[table].filter((row) =>
                !Object.entries(conditions).every(([key, value]) => row[key] === value));
            return before - records[table].length;
        },
    };
    const app = { sdb: db, viewsMap: new Map(), once() {} };
    let nextId = 0;
    class FakeView {
        constructor(options) {
            this.options = options;
            this.webContents = {
                id: ++nextId,
                isDestroyed: () => false,
                loadURL: async (url) => { this.url = url; },
                session: { getPreloads: () => [], setPreloads: (preloads) => { this.preloads = preloads; } },
            };
        }
    }
    const originalLoad = Module._load;
    let WindowService;
    try {
        Module._load = function (request, ...args) {
            if (request === 'electron') return { app, WebContentsView: FakeView };
            if (request === 'ee-core') return { Service: class {}, Controller: class {} };
            if (request === 'ee-core/log') return { info() {}, warn() {}, error() {} };
            if (request === 'ee-core/addon') return {};
            return originalLoad.call(this, request, ...args);
        };
        WindowService = require('../service/window');
    } finally {
        Module._load = originalLoad;
    }

    const service = new WindowService();
    service._loadConfig = async () => {};
    service._addListener = (view) => { service.visible = view; };
    assert.equal((await service.addCard({ platform: 'Instagram', cardId: 'account-a' })).status, true);
    assert.equal((await service.addCard({ platform: 'Instagram', cardId: 'account-b' })).status, true);
    await service.selectCard({ platform: 'Instagram', cardId: 'account-a' });
    const first = app.viewsMap.get('account-a');
    await service.selectCard({ platform: 'Instagram', cardId: 'account-b' });
    const second = app.viewsMap.get('account-b');

    assert.equal(first.url, 'https://www.instagram.com/');
    assert.equal(second.url, first.url);
    assert.equal(first.options.webPreferences.partition, 'persist:account-a');
    assert.equal(second.options.webPreferences.partition, 'persist:account-b');
    assert.equal(first.options.webPreferences.preload, undefined);
    assert.match(first.preloads[0], /phraseShortcut\.js$/);
    assert.equal(first.options.webPreferences.contextIsolation, true);
    assert.equal(first.options.webPreferences.nodeIntegration, false);
    assert.equal(db.selectOne('cards', { card_id: 'account-a' }).active_status, 'false');
    assert.equal(db.selectOne('cards', { card_id: 'account-b' }).active_status, 'true');
    await service.selectCard({ platform: 'Instagram', cardId: 'account-a' });
    assert.equal(service.visible, first);
    app.viewsMap.delete('account-a');
    await service.selectCard({ platform: 'Instagram', cardId: 'account-a' });
    assert.equal(app.viewsMap.get('account-a').options.webPreferences.partition, 'persist:account-a');
    records.cards.push({ card_id: 'legacy-k', platform: 'TelegramK' });
    records.card_config.push({ card_id: 'legacy-k', proxy_password: 'synthetic' });
    for (const method of ['selectCard', 'initCard', 'refreshCard', 'deleteCard']) {
        assert.equal((await service[method]({ platform: 'TelegramK', cardId: 'legacy-k' })).status, false);
    }
    assert.deepEqual(await service.getCards({ platform: 'TelegramK' }), []);
    assert.equal((await service.deleteCard({ platform: 'Instagram', cardId: 'legacy-k' })).status, false);
    assert.equal(db.selectOne('card_config', { card_id: 'legacy-k' }).proxy_password, 'synthetic');
});
