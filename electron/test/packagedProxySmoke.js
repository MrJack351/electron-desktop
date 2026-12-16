'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const { Server, utils } = require('ssh2');
const { testProxy } = require('../utils/proxyDiagnostic');

async function listen(server) {
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    return server.address().port;
}

async function runPackagedProxySmoke() {
    let targetRequests = 0;
    let socksRequests = 0;
    let sshRequests = 0;
    const connections = new Set();
    const target = http.createServer((req, res) => {
        targetRequests += 1;
        if (req.url === '/unavailable') {
            res.writeHead(503);
            return res.end('unavailable');
        }
        if (req.url === '/invalid') return res.end('not-an-ip');
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ ip: req.socket.remoteAddress }));
    });
    const targetPort = await listen(target);
    const testUrl = `http://127.0.0.1:${targetPort}/`;
    const socks = net.createServer((socket) => {
        connections.add(socket);
        socket.on('close', () => connections.delete(socket));
        socket.on('error', () => {});
        let state = 0;
        let buffer = Buffer.alloc(0);
        socket.on('data', function consume(chunk) {
            buffer = Buffer.concat([buffer, chunk]);
            if (state === 0) {
                if (buffer.length < 2 || buffer.length < 2 + buffer[1]) return;
                const length = 2 + buffer[1];
                if (buffer[0] !== 5 || !buffer.subarray(2, length).includes(0)) return socket.destroy();
                socket.write(Buffer.from([5, 0]));
                buffer = buffer.subarray(length);
                state = 1;
            }
            if (state !== 1 || buffer.length < 5) return;
            const end = buffer[3] === 1 ? 10 : buffer[3] === 3 ? 7 + buffer[4] : 0;
            if (!end || buffer.length < end) return;
            const host = buffer[3] === 1 ? Array.from(buffer.subarray(4, 8)).join('.')
                : buffer.subarray(5, end - 2).toString('ascii');
            if (buffer[0] !== 5 || buffer[1] !== 1
                || buffer.readUInt16BE(end - 2) !== targetPort || host !== '127.0.0.1') {
                return socket.destroy();
            }
            socksRequests += 1;
            state = 2;
            socket.removeListener('data', consume);
            const upstream = net.connect(targetPort, '127.0.0.1', () => {
                socket.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
                if (buffer.length > end) upstream.write(buffer.subarray(end));
                socket.pipe(upstream).pipe(socket);
            });
            upstream.on('error', () => socket.destroy());
            socket.on('close', () => upstream.destroy());
        });
    });
    const socksPort = await listen(socks);
    const key = crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' },
    }).privateKey;
    const fingerprint = `SHA256:${crypto.createHash('sha256').update(utils.parseKey(key).getPublicSSH()).digest('base64').replace(/=+$/, '')}`;
    const ssh = new Server({ hostKeys: [key] }, (client) => {
        connections.add(client);
        client.on('close', () => connections.delete(client));
        client.on('error', () => {});
        client.on('authentication', (ctx) => {
            if (ctx.method === 'password' && ctx.username === 'fixture' && ctx.password === 'fixture-password') ctx.accept();
            else ctx.reject();
        });
        client.on('ready', () => client.on('tcpip', (accept, reject, info) => {
            if (info.destIP !== '127.0.0.1' || info.destPort !== targetPort) return reject();
            sshRequests += 1;
            const upstream = net.connect(targetPort, '127.0.0.1');
            const stream = accept();
            upstream.on('error', () => stream.destroy());
            stream.on('error', () => upstream.destroy());
            upstream.pipe(stream).pipe(upstream);
        }));
    });
    const sshPort = await listen(ssh);
    try {
        const socksConfig = { proxy_status: 'true', proxy_type: 'socks5', proxy_host: '127.0.0.1', proxy_port: socksPort };
        const sshConfig = { host: '127.0.0.1', port: sshPort, username: 'fixture', authType: 'password', password: 'fixture-password', fingerprint };
        const socksResult = await testProxy(socksConfig, null, { echoUrl: testUrl, siteUrl: testUrl });
        assert.ok(socksRequests >= 1);
        assert.equal(targetRequests, 2);
        assert.equal(socksResult.exitIp, '127.0.0.1');
        assert.equal(socksResult.siteReachable, true);
        const unknownIp = await testProxy(socksConfig, null, { echoUrl: `${testUrl}invalid`, siteUrl: testUrl });
        assert.equal(unknownIp.exitIp, null);
        assert.equal(unknownIp.siteReachable, true);
        const unknownSite = await testProxy(socksConfig, null, { echoUrl: testUrl, siteUrl: `${testUrl}unavailable` });
        assert.equal(unknownSite.exitIp, '127.0.0.1');
        assert.equal(unknownSite.siteReachable, false);
        const config = { proxy_status: 'true', proxy_type: 'ssh' };
        const beforeSsh = targetRequests;
        const sshResult = await testProxy(config, sshConfig, { echoUrl: testUrl, siteUrl: testUrl });
        assert.ok(sshRequests >= 1);
        assert.equal(targetRequests, beforeSsh + 2);
        assert.equal(sshResult.exitIp, '127.0.0.1');
        const before = targetRequests;
        await assert.rejects(testProxy({ ...socksConfig, proxy_port: sshPort }, null, { echoUrl: testUrl, siteUrl: testUrl }));
        await assert.rejects(testProxy({ ...socksConfig, proxy_username: 'u', proxy_password: 'p' }, null, { echoUrl: testUrl, siteUrl: testUrl }), /不支持/);
        await assert.rejects(testProxy(config, { ...sshConfig, fingerprint: `SHA256:${'A'.repeat(43)}` }, { echoUrl: testUrl, siteUrl: testUrl }));
        await assert.rejects(testProxy(config, { ...sshConfig, password: 'wrong' }, { echoUrl: testUrl, siteUrl: testUrl }));
        assert.equal(targetRequests, before, 'failed proxy must never connect directly');
        return { socks: true, ssh: true, failureNoDirect: true, unknownIp: true, unknownSite: true };
    } finally {
        for (const connection of connections) connection.destroy ? connection.destroy() : connection.end();
        socks.close();
        ssh.close();
        target.close();
    }
}

module.exports = { runPackagedProxySmoke };
