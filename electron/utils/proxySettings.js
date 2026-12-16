'use strict';

const net = require('node:net');

function validateProxy(config) {
    const { proxyType, host, port, username, password } = config;
    if (proxyType === 'noProxy') return { direct: true };
    if (!['http', 'https', 'socks4', 'socks5'].includes(proxyType)) {
        throw new Error('代理类型无效，请重新选择代理。');
    }
    if (typeof host !== 'string' || host !== host.trim() || !host) {
        throw new Error('代理主机无效，请输入主机名或 IP 地址。');
    }
    let proxyHost = host;
    const unbracketed = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
    if (net.isIP(unbracketed) === 6) {
        proxyHost = `[${unbracketed}]`;
    } else if (net.isIP(host) !== 4
        && (host.length > 253 || !host.split('.').every((label) =>
            /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label)))) {
        throw new Error('代理主机无效，请输入主机名或 IP 地址。');
    }
    const portText = String(port || '');
    const portNumber = Number(portText);
    if (!/^\d+$/.test(portText) || !Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
        throw new Error('代理端口无效，请输入 1 至 65535。');
    }
    if ((username && !password) || (!username && password)) {
        throw new Error('代理用户名和密码必须同时填写。');
    }
    if ((proxyType === 'socks4' || proxyType === 'socks5') && (username || password)) {
        throw new Error('当前 SOCKS 代理不支持用户名密码认证，请使用无需认证的 SOCKS 代理或 SSH。');
    }
    return { proxyRules: `${proxyType}://${proxyHost}:${portNumber}`, host: unbracketed, port: portNumber };
}

module.exports = { validateProxy };
