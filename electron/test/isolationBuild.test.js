'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

test('isolated build disables updater and protocol registration', async () => {
    const original = Module._load;
    let config;
    let Updater;
    try {
        Module._load = function (name, ...args) {
            if (name === '../utils/isolationBuild') return true;
            if (name === 'electron') return { app: {} };
            if (name === 'ee-core') return { Service: class {} };
            if (name === 'ee-incremental-updater') return new Proxy({}, {
                get() { throw new Error('test build touched updater'); },
            });
            return original.call(this, name, ...args);
        };
        config = require('../config/config.default')({ home: 'test' });
        Updater = require('../service/updater');
    } finally { Module._load = original; }
    assert.equal(config.addons.awaken.enable, false);
    assert.equal(config.addons.autoUpdater.enable, false);
    const updater = new Updater();
    updater.load();
    await assert.rejects(updater.checkUpdate(), /不支持更新/);
    await assert.rejects(updater.download(), /不支持更新/);
    await assert.rejects(updater.relaunchApp(), /不支持更新/);
});
