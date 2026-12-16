'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { validateProxy } = require('../utils/proxySettings');

test('validates proxy types, host, port and authentication without rule injection', () => {
    const config = { proxyType: 'http', host: 'proxy.example', port: '8080', username: 'user', password: 'secret' };
    assert.deepEqual(validateProxy(config), {
        proxyRules: 'http://proxy.example:8080', host: 'proxy.example', port: 8080,
    });
    assert.equal(validateProxy({ ...config, host: '::1', proxyType: 'https' }).proxyRules, 'https://[::1]:8080');
    assert.equal(validateProxy({ proxyType: 'noProxy' }).direct, true);
    for (const host of ['', 'host;direct://', 'host, direct://', 'host:123', 'host/path', 'user@host']) {
        assert.throws(() => validateProxy({ ...config, host }), /代理主机/);
    }
    for (const port of ['', '0', '65536', '1;direct://', '1.5']) {
        assert.throws(() => validateProxy({ ...config, port }), /代理端口/);
    }
    assert.throws(() => validateProxy({ ...config, proxyType: 'other' }), /代理类型/);
    assert.throws(() => validateProxy({ ...config, password: '' }), /同时填写/);
    assert.throws(() => validateProxy({ ...config, proxyType: 'socks5' }), /不支持/);
    assert.equal(validateProxy({ ...config, proxyType: 'socks5', username: '', password: '' }).proxyRules, 'socks5://proxy.example:8080');
});
