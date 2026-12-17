'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

test('accounts apply validated proxy before navigation and invalid settings fail closed', async () => {
    const calls = [];
    const records = new Map([
        ['a', { proxy_status: 'true', proxy_type: 'http', proxy_host: 'proxy.example', proxy_port: '8080', proxy_username: 'user', proxy_password: 'secret' }],
        ['b', { proxy_status: 'true', proxy_type: 'socks5', proxy_host: 'other.example', proxy_port: '1080' }],
        ['invalid', { proxy_status: 'true', proxy_type: 'http', proxy_host: '', proxy_port: '' }],
        ['injected', { proxy_status: 'true', proxy_type: 'http', proxy_host: 'x;direct://', proxy_port: '80' }],
        ['direct', { proxy_status: 'true', proxy_type: 'noProxy' }],
    ]);
    const app = {
        viewsMap: new Map(), once() {},
        sdb: {
            selectOne(table, condition) {
                if (table === 'cards') return { card_id: condition.card_id, platform_url: 'https://example.invalid/' };
                return records.get(condition.card_id);
            },
            update() { return 1; },
        },
    };
    class View {
        constructor(options) {
            this.options = options;
            let destroyed = false;
            this.webContents = {
                id: 1, isDestroyed: () => destroyed, destroy: () => { destroyed = true; },
                loadURL: async () => calls.push(['navigate', options.webPreferences.partition]),
                setWebRTCIPHandlingPolicy: (policy) => calls.push(['webrtc', policy]),
                setWindowOpenHandler: (fn) => assert.deepEqual(fn(), { action: 'deny' }),
                on: (name, fn) => { if (name === 'login') this.login = fn; },
                session: {
                    getPreloads: () => [], setPreloads: () => {},
                    closeAllConnections: async () => calls.push(['close']),
                    setProxy: async (config) => calls.push(['proxy', config]),
                },
            };
        }
    }
    const original = Module._load;
    let WindowService;
    try {
        Module._load = function (name, ...args) {
            if (name === 'electron') return { app, BrowserWindow: { fromId: () => null }, WebContentsView: View };
            if (name === 'ee-core') return { Service: class {}, Controller: class {} };
            if (name === 'ee-core/log') return { info() {}, warn() {}, error() {} };
            if (name === 'ee-core/addon') return { get: () => ({ getMWCid: () => 1 }) };
            return original.call(this, name, ...args);
        };
        WindowService = require('../service/window');
    } finally { Module._load = original; }
    const service = new WindowService();
    service._addListener = () => {};
    await service.selectCard({ platform: 'Instagram', cardId: 'a' });
    assert.deepEqual(calls, [
        ['close'], ['webrtc', 'disable_non_proxied_udp'],
        ['proxy', { mode: 'fixed_servers', proxyRules: 'http://proxy.example:8080', proxyBypassRules: '<-loopback>' }],
        ['navigate', 'persist:a'],
    ]);
    const login = app.viewsMap.get('a').login;
    let prevented = false;
    let credentials;
    const event = { preventDefault: () => { prevented = true; } };
    login(event, {}, { isProxy: false, host: 'proxy.example', port: 8080 }, () => { throw new Error('unexpected'); });
    assert.equal(prevented, false);
    login(event, {}, { isProxy: true, host: 'other.example', port: 8080 }, () => { throw new Error('unexpected'); });
    assert.equal(prevented, false);
    login(event, {}, { isProxy: true, host: 'proxy.example', port: 8080 }, (...args) => { credentials = args; });
    assert.equal(prevented, true);
    assert.deepEqual(credentials, ['user', 'secret']);
    calls.length = 0;
    await service.selectCard({ platform: 'Instagram', cardId: 'b' });
    assert.equal(calls.find(([kind]) => kind === 'proxy')[1].proxyRules, 'socks5://other.example:1080');
    assert.deepEqual(calls.at(-1), ['navigate', 'persist:b']);
    for (const cardId of ['invalid', 'injected']) {
        calls.length = 0;
        await assert.rejects(service.selectCard({ platform: 'Instagram', cardId }), /代理主机/);
        assert.equal(calls.some(([kind]) => kind === 'navigate' || kind === 'proxy'), false);
        assert.equal(app.viewsMap.has(cardId), false);
    }
    calls.length = 0;
    await service.selectCard({ platform: 'Instagram', cardId: 'direct' });
    assert.deepEqual(calls.find(([kind]) => kind === 'proxy')[1], { mode: 'direct' });
    await assert.rejects(service.saveCardConfig({ card_id: 'a', proxy_status: 'true', proxy_type: 'http', proxy_host: '' }), /代理主机/);
});
