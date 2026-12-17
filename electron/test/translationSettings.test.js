'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');

test('legacy service selection is reported but never used or modified', (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'translation-settings-test-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const originalLoad = Module._load;
    let settings;
    try {
        Module._load = function (request, ...args) {
            if (request === 'electron') return { app: { getPath: () => directory } };
            return originalLoad.call(this, request, ...args);
        };
        settings = require('../utils/translationSettings');
    } finally { Module._load = originalLoad; }
    assert.deepEqual(settings.getStatus(), { provider: 'offline', legacyService: false });
    const file = path.join(directory, 'translation-service.json');
    const key = path.join(directory, 'libretranslate-api-key.bin');
    const contents = JSON.stringify({ provider: 'service', configured: true, endpoint: 'https://example.invalid' });
    fs.writeFileSync(file, contents);
    fs.writeFileSync(key, 'encrypted');
    assert.deepEqual(settings.getStatus(), { provider: 'offline', legacyService: true });
    assert.equal(fs.readFileSync(file, 'utf8'), contents);
    assert.equal(fs.readFileSync(key, 'utf8'), 'encrypted');
    fs.writeFileSync(file, JSON.stringify({ configured: true }));
    assert.equal(settings.getStatus().legacyService, true);
    fs.writeFileSync(file, JSON.stringify({ provider: 'offline', configured: true }));
    assert.equal(settings.getStatus().legacyService, false);
});
