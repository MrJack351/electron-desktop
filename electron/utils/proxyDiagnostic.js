'use strict';

const crypto = require('node:crypto');
const nodeNet = require('node:net');
const { net, session } = require('electron');
const { validateProxy } = require('./proxySettings');
const { SshProxyManager } = require('./sshProxy');

const TEST_URL = 'https://www.whatsapp.com/';
const IP_ECHO_URL = 'https://api.ipify.org/?format=json';

async function testProxy(config, sshConfig, dependencies = {}) {
    if (config?.proxy_status !== 'true' || config.proxy_type === 'noProxy') {
        throw new Error('请先保存并启用代理，检测不会使用直连。');
    }
    const makeSession = dependencies.makeSession || (() => session.fromPartition(`proxy-test-${crypto.randomUUID()}`));
    const request = dependencies.request || ((options) => net.request(options));
    const manager = dependencies.manager || new SshProxyManager();
    const testSession = makeSession();
    let proxy;
    try {
        if (config.proxy_type === 'ssh') {
            if (!sshConfig) throw new Error('SSH 代理尚未配置，请先保存。');
            const port = await manager.start('diagnostic', sshConfig);
            proxy = { proxyRules: `socks5://127.0.0.1:${port}` };
        } else {
            proxy = validateProxy({
                proxyType: config.proxy_type, host: config.proxy_host, port: config.proxy_port,
                username: config.proxy_username, password: config.proxy_password,
            });
        }
        await testSession.setProxy({
            mode: 'fixed_servers', proxyRules: proxy.proxyRules, proxyBypassRules: '<-loopback>',
        });
        const probe = async (url, ipEcho) => {
            const resolved = await testSession.resolveProxy(url);
            if (!resolved || /(?:^|;)\s*DIRECT(?:\s*;|$)/i.test(resolved)) {
                throw new Error('代理规则包含直连或无法解析，已阻止检测。');
            }
            return new Promise((resolve, reject) => {
                const req = request({ method: 'GET', url, session: testSession, redirect: 'manual' });
                let finished = false;
                let attemptedAuth = false;
                const finish = (error, ip = null) => {
                    if (finished) return;
                    finished = true;
                    clearTimeout(timer);
                    if (error) { req.abort(); reject(error); } else resolve(ip);
                };
                const timer = setTimeout(() => finish(new Error('代理检测超时，请检查连接和目标网站。')), 20000);
                req.on('login', (authInfo, callback) => {
                    const matches = authInfo.isProxy && proxy.host
                        && authInfo.host.toLowerCase() === proxy.host.toLowerCase()
                        && Number(authInfo.port) === proxy.port;
                    if (!matches || attemptedAuth || !config.proxy_username || !config.proxy_password) {
                        callback();
                        return;
                    }
                    attemptedAuth = true;
                    callback(config.proxy_username, config.proxy_password);
                });
                req.on('redirect', () => finish(ipEcho
                    ? new Error('IP 回显服务发生重定向，出口 IP 未知。') : null));
                req.on('response', (response) => {
                    let body = '';
                    response.on('error', () => finish(new Error('代理检测响应中断。')));
                    response.on('data', (chunk) => {
                        if (!ipEcho) return;
                        body += chunk.toString('utf8');
                        if (body.length > 4096) finish(new Error('IP 回显响应过长。'));
                    });
                    response.on('end', () => {
                        if (response.statusCode === 407) {
                            finish(new Error('代理认证失败，请检查代理用户名和密码。'));
                        } else if (response.statusCode < 200 || response.statusCode >= 400) {
                            finish(new Error(`目标网站返回状态码 ${response.statusCode}，出口 IP 未知。`));
                        } else if (ipEcho) {
                            let ip;
                            try { ip = JSON.parse(body).ip; } catch { /* Invalid responses are rejected below. */ }
                            if (typeof ip !== 'string' || !nodeNet.isIP(ip)) {
                                finish(new Error('IP 回显响应无效，出口 IP 未知。'));
                            } else finish(null, ip);
                        } else {
                            finish(null);
                        }
                    });
                });
                req.on('error', () => finish(new Error('代理或目标网站连接失败，无法确定出口 IP；请检查代理、网络及目标网站。')));
                req.end();
            });
        };
        let siteReachable = false;
        let exitIp = null;
        let siteError;
        let ipError;
        try { exitIp = await probe(dependencies.echoUrl || IP_ECHO_URL, true); } catch (error) { ipError = error; }
        try { await probe(dependencies.siteUrl || TEST_URL, false); siteReachable = true; } catch (error) { siteError = error; }
        if (config.proxy_type === 'ssh' && !manager.isConnected('diagnostic')) {
            throw new Error('SSH 隧道已断开，检测失败。');
        }
        if (!exitIp && !siteReachable) {
            if (/代理认证失败/.test(ipError?.message || '') || /代理认证失败/.test(siteError?.message || '')) {
                throw new Error('代理认证失败，请检查代理用户名和密码。');
            }
            throw new Error('代理或两个检测网站均不可达，无法确认代理连接或出口 IP。');
        }
        return { success: true, siteReachable, exitIp };
    } finally {
        manager.stop('diagnostic');
        await testSession.closeAllConnections();
    }
}

module.exports = { testProxy };
