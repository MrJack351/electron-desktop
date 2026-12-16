'use strict';

const crypto = require('node:crypto');
const net = require('node:net');
const { Client } = require('ssh2');
const { validateSettings } = require('./sshProxySettings');

function matchesFingerprint(hexHash, fingerprint) {
    const actual = Buffer.from(hexHash, 'hex');
    const expected = Buffer.from(fingerprint.slice('SHA256:'.length), 'base64');
    return actual.length === 32 && expected.length === 32 && crypto.timingSafeEqual(actual, expected);
}

function serveSocks(socket, client) {
    let state = 'greeting';
    let buffer = Buffer.alloc(0);
    const fail = () => socket.destroy();
    socket.on('error', () => {});
    socket.on('data', function onData(chunk) {
        buffer = Buffer.concat([buffer, chunk]);
        if (buffer.length > 8192) return fail();
        if (state === 'greeting') {
            if (buffer.length < 2) return;
            const length = 2 + buffer[1];
            if (buffer.length < length) return;
            if (buffer[0] !== 5 || !buffer.subarray(2, length).includes(0)) return fail();
            socket.write(Buffer.from([5, 0]));
            buffer = buffer.subarray(length);
            state = 'request';
        }
        if (state !== 'request' || buffer.length < 4) return;
        if (buffer[0] !== 5 || buffer[1] !== 1 || buffer[2] !== 0) return fail();
        let host;
        let end;
        if (buffer[3] === 1) {
            end = 10;
            if (buffer.length < end) return;
            host = Array.from(buffer.subarray(4, 8)).join('.');
        } else if (buffer[3] === 3) {
            if (buffer.length < 5) return;
            end = 7 + buffer[4];
            if (!buffer[4]) return fail();
            if (buffer.length < end) return;
            host = buffer.subarray(5, end - 2).toString('ascii');
        } else if (buffer[3] === 4) {
            end = 22;
            if (buffer.length < end) return;
            const segments = [];
            for (let i = 4; i < 20; i += 2) segments.push(buffer.readUInt16BE(i).toString(16));
            host = segments.join(':');
        } else return fail();
        const port = buffer.readUInt16BE(end - 2);
        if (!port) return fail();
        const remaining = buffer.subarray(end);
        state = 'connecting';
        socket.pause();
        socket.removeListener('data', onData);
        client.forwardOut('127.0.0.1', socket.remotePort || 0, host, port, (error, upstream) => {
            if (error || !upstream || socket.destroyed) {
                if (upstream) upstream.destroy();
                return fail();
            }
            upstream.on('error', fail);
            socket.on('close', () => upstream.destroy());
            upstream.on('close', () => socket.destroy());
            socket.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
            if (remaining.length) upstream.write(remaining);
            socket.pipe(upstream).pipe(socket);
            socket.resume();
        });
    });
}

class SshProxyManager {
    constructor({ createClient = () => new Client(), onDisconnect = () => {} } = {}) {
        this.createClient = createClient;
        this.onDisconnect = onDisconnect;
        this.entries = new Map();
    }

    async start(cardId, input) {
        this.stop(cardId);
        const config = validateSettings(input);
        const client = this.createClient();
        let fingerprintMismatch = false;
        const entry = { client, server: null, sockets: new Set(), stopped: false, ready: false, disconnected: false };
        this.entries.set(cardId, entry);
        const disconnected = () => {
            if (!entry.ready || entry.stopped || entry.disconnected || this.entries.get(cardId) !== entry) return;
            entry.disconnected = true;
            for (const socket of entry.sockets) socket.destroy();
            this.onDisconnect(cardId);
        };
        client.on('error', disconnected);
        try {
            await new Promise((resolve, reject) => {
                client.once('ready', resolve);
                client.once('error', reject);
                client.once('close', () => {
                    if (!entry.ready) {
                        entry.disconnected = true;
                        reject(new Error('SSH 连接已关闭。'));
                    }
                });
                client.connect({
                    host: config.host, port: config.port, username: config.username, password: config.password,
                    hostHash: 'sha256',
                    hostVerifier: (hash) => {
                        const matches = matchesFingerprint(hash, config.fingerprint);
                        if (!matches) fingerprintMismatch = true;
                        return matches;
                    },
                    readyTimeout: 15000,
                });
            });
            if (entry.stopped || entry.disconnected) throw new Error('SSH 连接已关闭。');
            entry.server = net.createServer((socket) => {
                if (entry.disconnected || entry.stopped) return socket.destroy();
                entry.sockets.add(socket);
                socket.once('close', () => entry.sockets.delete(socket));
                serveSocks(socket, client);
            });
            entry.server.on('error', disconnected);
            entry.server.on('close', disconnected);
            await new Promise((resolve, reject) => {
                entry.server.once('error', reject);
                entry.server.listen(0, '127.0.0.1', resolve);
            });
            if (entry.stopped || entry.disconnected) {
                if (entry.server.listening) entry.server.close();
                throw new Error('SSH 连接已关闭。');
            }
            entry.ready = true;
            client.once('close', disconnected);
            return entry.server.address().port;
        } catch (error) {
            if (this.entries.get(cardId) === entry) this.stop(cardId);
            if (fingerprintMismatch) throw new Error('SSH 连接失败：服务器主机指纹不匹配，连接已拒绝。');
            if (error?.level === 'client-authentication') {
                throw new Error('SSH 连接失败：服务器拒绝用户名或密码。');
            }
            throw new Error('SSH 连接失败：无法建立连接，请检查网络和服务器状态。');
        }
    }

    stop(cardId) {
        const entry = this.entries.get(cardId);
        if (!entry) return;
        this.entries.delete(cardId);
        entry.stopped = true;
        for (const socket of entry.sockets) socket.destroy();
        if (entry.server && entry.server.listening) entry.server.close();
        entry.client.end();
    }

    isConnected(cardId) {
        const entry = this.entries.get(cardId);
        return Boolean(entry && entry.ready && !entry.disconnected && !entry.stopped);
    }
}

module.exports = { SshProxyManager, matchesFingerprint };
