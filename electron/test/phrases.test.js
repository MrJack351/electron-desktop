'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const vm = require('node:vm');
const test = require('node:test');
const { lookup } = require('../utils/phraseAccess');

test('phrases persist edits, deletions and multiline text; invalid saves preserve data', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phrases-'));
    const original = Module._load;
    let store;
    try {
        Module._load = function (name, ...args) {
            if (name === 'electron') return { app: { getPath: () => dir } };
            return original.call(this, name, ...args);
        };
        store = require('../utils/phraseStore');
    } finally { Module._load = original; }
    t.after(() => { fs.unlinkSync(path.join(dir, 'saved-phrases.json')); fs.rmdirSync(dir); });
    assert.deepEqual(store.list(), []);
    store.save([{ number: '1', text: 'first\nsecond' }, { number: '2', text: 'other' }]);
    assert.equal(store.list()[0].text, 'first\nsecond');
    store.save([{ number: '1', text: 'edited\nline' }]);
    assert.deepEqual(store.list(), [{ number: '1', text: 'edited\nline' }]);
    for (const invalid of [
        [{ number: '01', text: 'bad' }],
        [{ number: '1', text: 'a' }, { number: '1', text: 'b' }],
        [{ number: '1', text: '  ' }],
    ]) assert.throws(() => store.save(invalid));
    assert.deepEqual(store.list(), [{ number: '1', text: 'edited\nline' }]);
    store.save([]);
    assert.deepEqual(store.list(), []);
});

test('phrase lookup requires the registered platform main frame and exact official origin', () => {
    const frame = { url: 'https://web.whatsapp.com/' };
    const sender = { mainFrame: frame };
    const views = new Map([['account', { webContents: sender }]]);
    let platform = 'WhatsApp';
    const database = { selectOne: () => ({ platform }) };
    const store = { list: () => [{ number: '12', text: 'hello\nworld' }] };
    const event = { sender, senderFrame: frame };
    assert.equal(lookup(event, '12', views, database, store), 'hello\nworld');
    assert.equal(lookup(event, '123', views, database, store), null);
    assert.equal(lookup({ ...event, senderFrame: {} }, '12', views, database, store), null);
    assert.equal(lookup({ ...event, sender: { mainFrame: frame } }, '12', views, database, store), null);
    frame.url = 'https://web.whatsapp.com.attacker.invalid/';
    assert.equal(lookup(event, '12', views, database, store), null);
    platform = 'Instagram';
    frame.url = 'https://www.instagram.com/direct/t/123/';
    assert.equal(lookup(event, '12', views, database, store), 'hello\nworld');
    frame.url = 'https://www.instagram.com/accounts/login/';
    assert.equal(lookup(event, '12', views, database, store), null);
});

test('only trusted plain Tab in the chat composer expands exact matching numbers', () => {
    const source = fs.readFileSync(path.join(__dirname, '../preload/phraseShortcut.js'), 'utf8');
    const handlers = {};
    let calls = 0;
    let inserted;
    let matches = true;
    const active = { isContentEditable: true, innerText: '12', getAttribute: (name) => name === 'role' ? 'textbox' : 'Message...', matches: () => matches };
    const document = {
        activeElement: active,
        addEventListener: (name, callback) => { handlers[name] = callback; },
        createRange: () => ({ selectNodeContents() {} }),
        execCommand: (command, _unused, value) => { assert.equal(command, 'insertText'); inserted = value; return true; },
    };
    const window = { location: { protocol: 'https:', hostname: 'www.instagram.com', pathname: '/direct/t/123/' }, getSelection: () => ({ removeAllRanges() {}, addRange() {} }) };
    window.top = window;
    vm.runInNewContext(source, { window, document, require: () => ({ ipcRenderer: { sendSync: (_channel, number) => { calls++; return number === '12' ? 'hello\nworld' : null; } } }) });
    function press(overrides = {}) {
        let prevented = false;
        const event = { isTrusted: true, key: 'Tab', preventDefault() { prevented = true; }, stopImmediatePropagation() {}, ...overrides };
        handlers.keydown(event);
        return prevented;
    }
    assert.equal(press({ isTrusted: false }), false);
    assert.equal(press({ isComposing: true }), false);
    handlers.compositionstart();
    assert.equal(press(), false);
    handlers.compositionend();
    assert.equal(press({ keyCode: 229 }), false);
    assert.equal(press({ shiftKey: true }), false);
    assert.equal(press({ key: 'Enter' }), false);
    active.innerText = '12x'; assert.equal(press(), false);
    active.innerText = '123'; assert.equal(press(), false);
    active.innerText = '12'; matches = false; assert.equal(press(), false);
    assert.equal(calls, 1);
    matches = true;
    assert.equal(press(), true);
    assert.equal(inserted, 'hello\nworld');
    window.location.hostname = 'web.whatsapp.com';
    assert.equal(press(), true);
});
