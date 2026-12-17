'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app, safeStorage } = require('electron');

function settingsPath(cardId) {
    if (typeof cardId !== 'string' || !cardId) throw new Error('账号标识无效。');
    const name = crypto.createHash('sha256').update(cardId).digest('hex');
    return path.join(app.getPath('userData'), 'ssh-proxies', `${name}.bin`);
}

function assertTrustedSender(event, mainWindow) {
    if (!mainWindow || event.sender !== mainWindow.webContents
        || event.senderFrame !== mainWindow.webContents.mainFrame) {
        throw new Error('只有桌面端主页面可以管理 SSH 代理。');
    }
}

function validateSettings(input) {
    const { host, port, username, authType, fingerprint, password } = input || {};
    if (authType === 'privateKey') throw new Error('SSH 旧版私钥认证已停用，请在账号设置中重新配置密码认证。');
    if (typeof host !== 'string' || !host.trim() || /[\s/\\]/.test(host)) throw new Error('SSH 主机无效。');
    const number = Number(port);
    if (!Number.isInteger(number) || number < 1 || number > 65535) throw new Error('SSH 端口无效。');
    if (typeof username !== 'string' || !username.trim()) throw new Error('请输入 SSH 用户名。');
    if (authType !== 'password') throw new Error('SSH 仅支持密码认证，请重新配置。');
    if (typeof fingerprint !== 'string' || !/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint)) {
        throw new Error('请输入独立核对过的 SHA-256 主机指纹。');
    }
    if (typeof password !== 'string' || !password) throw new Error('请输入 SSH 密码。');
    return {
        host: host.trim(), port: number, username: username.trim(), authType, fingerprint,
        password,
    };
}

function readStored(cardId) {
    const file = settingsPath(cardId);
    if (!fs.existsSync(file)) return null;
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用，无法读取 SSH 配置。');
    return JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
}

function load(cardId) {
    const value = readStored(cardId);
    return value === null ? null : validateSettings(value);
}

function save(cardId, input) {
    const settings = validateSettings(input);
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用，无法保存 SSH 凭据。');
    const file = settingsPath(cardId);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    try {
        fs.writeFileSync(tmp, safeStorage.encryptString(JSON.stringify(settings)), { flag: 'wx' });
        fs.renameSync(tmp, file);
    } finally {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }
}

function remove(cardId) {
    const file = settingsPath(cardId);
    if (fs.existsSync(file)) fs.unlinkSync(file);
}

function status(cardId) {
    const value = readStored(cardId);
    if (!value) return { configured: false };
    if (value.authType === 'privateKey') {
        return { configured: true, requiresPassword: true, fingerprint: value.fingerprint };
    }
    const { host, port, username, authType, fingerprint } = validateSettings(value);
    return { configured: true, host, port, username, authType, fingerprint, requiresPassword: false };
}

module.exports = { assertTrustedSender, load, save, remove, status, validateSettings };
