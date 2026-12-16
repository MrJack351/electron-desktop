'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('SSH credentials are encrypted and never returned in settings status', (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'seatoolbox-ssh-settings-'));
    const safeStorage = {
        isEncryptionAvailable: () => true,
        encryptString: (value) => Buffer.from(value).map((byte) => byte ^ 0xaa),
        decryptString: (value) => Buffer.from(value).map((byte) => byte ^ 0xaa).toString(),
    };
    const original = Module._load;
    let settings;
    try {
        Module._load = function (name, ...args) {
            if (name === 'electron') return { app: { getPath: () => directory }, safeStorage };
            return original.call(this, name, ...args);
        };
        settings = require('../utils/sshProxySettings');
    } finally {
        Module._load = original;
    }
    const input = {
        host: 'example.invalid', port: 22, username: 'test', authType: 'password',
        fingerprint: `SHA256:${'A'.repeat(43)}`, password: 'local-test-secret',
    };
    const mainFrame = {};
    const mainContents = { mainFrame };
    const mainWindow = { webContents: mainContents };
    settings.assertTrustedSender({ sender: mainContents, senderFrame: mainFrame }, mainWindow);
    assert.throws(() => settings.assertTrustedSender({ sender: {}, senderFrame: mainFrame }, mainWindow), /主页面/);
    assert.throws(() => settings.assertTrustedSender({ sender: mainContents, senderFrame: {} }, mainWindow), /主页面/);
    settings.save('account', input);
    const folder = path.join(directory, 'ssh-proxies');
    const file = path.join(folder, fs.readdirSync(folder)[0]);
    t.after(() => { if (fs.existsSync(file)) fs.unlinkSync(file); fs.rmdirSync(folder); fs.rmdirSync(directory); });
    assert.equal(fs.readFileSync(file).includes(Buffer.from(input.password)), false);
    assert.equal(settings.load('account').password, input.password);
    assert.equal(Object.hasOwn(settings.status('account'), 'password'), false);
    settings.save('account', { ...input, password: 'updated-test-secret' });
    assert.equal(settings.load('account').password, 'updated-test-secret');
    const legacy = { ...input, authType: 'privateKey', privateKeyPath: 'old-path', passphrase: 'old-secret' };
    const legacyBytes = safeStorage.encryptString(JSON.stringify(legacy));
    fs.writeFileSync(file, legacyBytes);
    assert.throws(() => settings.load('account'), /重新配置密码/);
    assert.deepEqual(settings.status('account'), {
        configured: true, requiresPassword: true, fingerprint: input.fingerprint,
    });
    assert.throws(() => settings.save('account', legacy), /重新配置密码/);
    assert.deepEqual(fs.readFileSync(file), legacyBytes);
    settings.save('account', input);
    assert.equal(settings.status('account').requiresPassword, false);
    assert.equal(settings.load('account').password, input.password);
    safeStorage.isEncryptionAvailable = () => false;
    assert.throws(() => settings.load('account'), /安全存储不可用/);
});
