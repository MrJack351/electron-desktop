'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const net = require('node:net');
const Module = require('node:module');
const test = require('node:test');
const { Server, utils } = require('ssh2');

const load = Module._load;
let SshProxyManager;
let validateSettings;
try {
    Module._load = function (name, ...args) {
        if (name === 'electron') return { app: {}, safeStorage: {} };
        return load.call(this, name, ...args);
    };
    ({ SshProxyManager } = require('../utils/sshProxy'));
    ({ validateSettings } = require('../utils/sshProxySettings'));
} finally {
    Module._load = load;
}

function keys() {
    return crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    });
}

function listen(server) {
    return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
}

function read(socket, length) {
    return new Promise((resolve, reject) => {
        let result = Buffer.alloc(0);
        const onData = (chunk) => {
            result = Buffer.concat([result, chunk]);
            if (result.length >= length) {
                cleanup();
                if (result.length > length) socket.unshift(result.subarray(length));
                resolve(result.subarray(0, length));
            }
        };
        const cleanup = () => {
            socket.removeListener('data', onData);
            socket.removeListener('error', onError);
            socket.removeListener('close', onClose);
        };
        const onError = (error) => { cleanup(); reject(error); };
        const onClose = () => { cleanup(); reject(new Error('socket closed')); };
        socket.on('data', onData);
        socket.once('error', onError);
        socket.once('close', onClose);
    });
}

test('validates SSH configuration and requires an explicit SHA-256 fingerprint', () => {
    const config = { host: 'localhost', port: 22, username: 'test', authType: 'password', password: 'secret' };
    assert.throws(() => validateSettings(config), /指纹/);
    assert.throws(() => validateSettings({ ...config, fingerprint: `SHA256:${'A'.repeat(43)}`, port: 65536 }), /端口/);
    assert.throws(() => validateSettings({ ...config, fingerprint: `SHA256:${'A'.repeat(43)}`, authType: 'privateKey' }), /重新配置密码/);
    assert.throws(() => validateSettings({ ...config, fingerprint: `SHA256:${'A'.repeat(43)}`, password: '' }), /密码/);
});

test('isolated password SSH tunnels pin host keys and fail closed', async (t) => {
    const hostKey = keys();
    const hostHash = crypto.createHash('sha256').update(utils.parseKey(hostKey.privateKey).getPublicSSH()).digest('base64').replace(/=+$/, '');

    const echo = net.createServer((socket) => socket.pipe(socket));
    await listen(echo);
    t.after(() => echo.close());
    const connections = new Set();
    const server = new Server({ hostKeys: [hostKey.privateKey] }, (client) => {
        connections.add(client);
        client.on('close', () => connections.delete(client));
        client.on('error', () => {});
        client.on('authentication', (ctx) => {
            if (ctx.username !== 'test') return ctx.reject();
            if (ctx.method === 'password' && ctx.password === 'local-test-password') return ctx.accept();
            return ctx.reject();
        });
        client.on('ready', () => client.on('tcpip', (accept, reject, info) => {
            if (info.destIP !== '127.0.0.1' || info.destPort !== echo.address().port) return reject();
            const upstream = net.connect(info.destPort, info.destIP);
            const stream = accept();
            upstream.on('error', () => stream.destroy());
            stream.on('error', () => upstream.destroy());
            upstream.pipe(stream).pipe(upstream);
        }));
    });
    await listen(server);
    t.after(() => { for (const connection of connections) connection.end(); server.close(); });
    const disconnected = [];
    const manager = new SshProxyManager({ onDisconnect: (id) => disconnected.push(id) });
    t.after(() => { manager.stop('one'); manager.stop('two'); });
    const base = { host: '127.0.0.1', port: server.address().port, username: 'test', fingerprint: `SHA256:${hostHash}` };
    await assert.rejects(manager.start('bad', { ...base, fingerprint: `SHA256:${'A'.repeat(43)}`, authType: 'password', password: 'local-test-password' }), /指纹不匹配/);
    await assert.rejects(manager.start('bad-password', { ...base, authType: 'password', password: 'wrong-password' }), /拒绝用户名或密码/);
    await assert.rejects(manager.start('legacy', { ...base, authType: 'privateKey', privateKeyPath: 'ignored' }), /重新配置密码/);
    assert.equal(manager.entries.has('legacy'), false);
    const first = await manager.start('one', { ...base, authType: 'password', password: 'local-test-password' });
    const second = await manager.start('two', { ...base, authType: 'password', password: 'local-test-password' });
    assert.notEqual(first, second);

    const socket = net.connect(first, '127.0.0.1');
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject); });
    let response = read(socket, 2);
    socket.write(Buffer.from([5, 1, 0]));
    assert.deepEqual(await response, Buffer.from([5, 0]));
    response = read(socket, 10);
    const port = echo.address().port;
    socket.write(Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, port >> 8, port & 255]));
    assert.equal((await response)[1], 0);
    response = read(socket, 4);
    socket.write('test');
    assert.equal((await response).toString(), 'test');
    socket.destroy();
    manager.stop('one');
    assert.equal(manager.entries.has('one'), false);
    for (const connection of connections) connection.end();
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(disconnected, ['two']);
    const blocked = net.connect(second, '127.0.0.1');
    await new Promise((resolve) => blocked.once('close', resolve));
    const restarted = await manager.start('two', { ...base, authType: 'password', password: 'local-test-password' });
    const again = net.connect(restarted, '127.0.0.1');
    await new Promise((resolve, reject) => { again.once('connect', resolve); again.once('error', reject); });
    response = read(again, 2);
    again.write(Buffer.from([5, 1, 0]));
    assert.deepEqual(await response, Buffer.from([5, 0]));
    again.destroy();
});
