'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('WhatsApp script initializes with existing chat pane and ignores obsolete target language', async () => {
    const observers = [];
    class Observer {
        constructor(callback) { this.callback = callback; observers.push(this); }
        observe() {}
        disconnect() {}
    }
    const element = () => ({
        style: {},
        setAttribute() {},
        appendChild() {},
        addEventListener() {},
    });
    const main = element();
    const pane = element();
    const document = {
        body: element(),
        head: element(),
        visibilityState: 'visible',
        querySelector: (selector) => selector === '#main' ? main : null,
        querySelectorAll: () => [],
        getElementById: (id) => id === 'pane-side' ? pane : null,
        createElement: element,
        createElementNS: element,
        addEventListener() {},
    };
    const electronAPI = {
        onTranslationCredentialsChanged() {},
        translationConfigured: async () => false,
        showNotification() {},
    };
    const context = vm.createContext({
        document,
        window: { electronAPI },
        MutationObserver: Observer,
        setInterval() {},
        console,
        localStorage: { getItem: () => 'fr' },
    });
    const helper = fs.readFileSync(path.join(__dirname, '../scripts/whatsappAutoTranslation.js'), 'utf8');
    const script = fs.readFileSync(path.join(__dirname, '../scripts/WhatsApp.js'), 'utf8');
    context.window.whatsappAutoTranslation = require('../scripts/whatsappAutoTranslation');

    vm.runInContext(`${helper}\n${script}`, context);
    assert.equal(vm.runInContext('getLocalLanguage()', context), 'zh-Hans');
    assert.ok(observers.length >= 3);
    await new Promise((resolve) => setImmediate(resolve));
});
