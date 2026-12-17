'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

test('SSH session loads only after its own SOCKS proxy is set, and failed setup never navigates', async () => {
    const calls = [];
    let fail = false;
    let legacy = false;
    let manager;
    let requestGuard;
    const app = {
        viewsMap: new Map(),
        once() {},
        sdb: {
            selectOne(table, condition) {
                if (table === 'cards') return { card_id: condition.card_id, platform: 'Instagram', platform_url: 'https://www.instagram.com/' };
                return { proxy_status: 'true', proxy_type: 'ssh' };
            },
            update() {},
        },
    };
    class View {
        constructor() {
            let destroyed = false;
            this.webContents = {
                id: 1,
                isDestroyed: () => destroyed,
                destroy: () => { destroyed = true; },
                loadURL: async () => calls.push('navigate'),
                setWebRTCIPHandlingPolicy: (policy) => calls.push(`webrtc:${policy}`),
                setWindowOpenHandler: (handler) => { assert.deepEqual(handler(), { action: 'deny' }); },
                session: {
                    getPreloads: () => [], setPreloads: () => {},
                    closeAllConnections: async () => calls.push('close'),
                    setProxy: async (config) => { calls.push(config); },
                    webRequest: { onBeforeRequest: (handler) => { requestGuard = handler; } },
                },
            };
        }
        setVisible() {}
    }
    class Manager {
        constructor(options) { this.entries = new Map(); this.onDisconnect = options.onDisconnect; manager = this; }
        async start(cardId) {
            calls.push(`start:${cardId}`);
            if (fail) throw new Error('SSH 连接失败。');
            return 12345;
        }
        isConnected() { return true; }
        stop(cardId) { calls.push(`stop:${cardId}`); }
    }
    const original = Module._load;
    let WindowService;
    try {
        Module._load = function (name, ...args) {
            if (name === 'electron') return { app, BrowserWindow: { fromId: () => null }, WebContentsView: View };
            if (name === 'ee-core') return { Service: class {}, Controller: class {} };
            if (name === 'ee-core/log') return { info() {}, warn() {}, error() {} };
            if (name === 'ee-core/addon') return { get: () => ({ getMWCid: () => 1 }) };
            if (name === '../utils/sshProxySettings') return { load: () => {
                if (legacy) throw new Error('SSH 旧版私钥认证已停用，请在账号设置中重新配置密码认证。');
                return { configured: true };
            } };
            if (name === '../utils/sshProxy') return { SshProxyManager: Manager };
            return original.call(this, name, ...args);
        };
        WindowService = require('../service/window');
    } finally {
        Module._load = original;
    }
    const service = new WindowService();
    service._addListener = () => {};
    await service.selectCard({ platform: 'Instagram', cardId: 'one' });
    assert.deepEqual(calls, [
        'webrtc:disable_non_proxied_udp', 'close', 'start:one',
        { mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:12345', proxyBypassRules: '<-loopback>' },
        'navigate',
    ]);
    manager.onDisconnect('one');
    let decision;
    requestGuard({}, (result) => { decision = result; });
    assert.deepEqual(decision, { cancel: true });
    assert.equal(service.sshBlockedSessions.has('one'), true);
    await service.refreshCard({ platform: 'Instagram', cardId: 'one' });
    assert.equal(requestGuard, null);
    assert.equal(service.sshBlockedSessions.has('one'), false);
    fail = true;
    calls.length = 0;
    await assert.rejects(service.selectCard({ platform: 'Instagram', cardId: 'two' }), /SSH/);
    assert.deepEqual(calls.slice(0, 3), ['webrtc:disable_non_proxied_udp', 'close', 'start:two']);
    assert.equal(calls.includes('navigate'), false);
    assert.equal(app.viewsMap.has('two'), false);
    legacy = true;
    calls.length = 0;
    await assert.rejects(service.selectCard({ platform: 'Instagram', cardId: 'legacy' }), /重新配置密码/);
    assert.equal(calls.includes('navigate'), false);
    assert.equal(calls.includes('start:legacy'), false);
    assert.equal(app.viewsMap.has('legacy'), false);
    const stuck = new View();
    stuck.webContents.destroy = () => { throw new Error('test failure'); };
    app.viewsMap.set('stuck', stuck);
    manager.entries.set('stuck', {});
    const previousError = console.error;
    try {
        console.error = () => {};
        service._destroyView('stuck');
    } finally {
        console.error = previousError;
    }
    requestGuard({}, (result) => { decision = result; });
    assert.deepEqual(decision, { cancel: true });
});
