'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { start } = require('../scripts/whatsappWindowsBanner');

class Element {
    constructor({ id = '', text = '', href = '', close = false } = {}) {
        Object.assign(this, { id, ownText: text, href, close, nodeType: 1, children: [], parentElement: null, isConnected: true });
        const values = new Map();
        this.style = {
            getPropertyValue: (key) => values.get(key)?.value || '',
            getPropertyPriority: (key) => values.get(key)?.priority || '',
            setProperty: (key, value, priority = '') => values.set(key, { value, priority }),
            removeProperty: (key) => values.delete(key),
        };
    }
    append(child) { child.parentElement = this; this.children.push(child); return child; }
    get textContent() { return this.ownText + this.children.map((child) => child.textContent).join(''); }
    matches(selector) { return selector === 'a[href]' && Boolean(this.href); }
    closest(selector) {
        if (selector === '#main, #pane-side' && ['main', 'pane-side'].includes(this.id)) return this;
        if (selector === '#side' && this.id === 'side') return this;
        if (this.matches(selector)) return this;
        return this.parentElement?.closest(selector) || null;
    }
    querySelectorAll(selector) {
        const all = [];
        for (const child of this.children) {
            if (selector === 'a[href]' ? child.href : selector === 'span, div' ? !child.close : child.close) all.push(child);
            all.push(...child.querySelectorAll(selector));
        }
        return all;
    }
    querySelector(selector) {
        if (selector === '#side' && this.id === 'side') return this;
        if (selector === '#main, #pane-side') {
            for (const child of this.children) {
                if (['main', 'pane-side'].includes(child.id)) return child;
                const nested = child.querySelector(selector);
                if (nested) return nested;
            }
        }
        if (selector === '#side') {
            for (const child of this.children) {
                const result = child.querySelector(selector);
                if (result) return result;
            }
        }
        return null;
    }
}

class Observer {
    constructor(callback) { this.callback = callback; Observer.instance = this; }
    observe(root, options) { this.root = root; this.options = options; }
    disconnect() { this.disconnected = true; }
}

function banner(side, { href = 'https://www.whatsapp.com/download', title = '获取 Windows 版 WhatsApp', close = true } = {}) {
    const root = side.append(new Element());
    root.append(new Element({ href, text: title }));
    if (close) root.append(new Element({ close: true }));
    return root;
}

test('only the exact official download banner is hidden and the original style can be restored', () => {
    const body = new Element();
    const side = body.append(new Element({ id: 'side' }));
    const matching = banner(side);
    matching.style.setProperty('display', 'flex', 'important');
    const wrongUrl = banner(side, { href: 'https://www.whatsapp.com.evil.invalid/download' });
    const wrongTitle = banner(side, { title: '更新 WhatsApp' });
    const missingClose = banner(side, { close: false });
    const chat = body.append(new Element({ id: 'main' }));
    const chatBanner = banner(chat);
    const stop = start({ body, querySelector: (selector) => body.querySelector(selector) }, Observer);
    assert.equal(matching.style.getPropertyValue('display'), 'none');
    for (const item of [wrongUrl, wrongTitle, missingClose, chatBanner]) {
        assert.equal(item.style.getPropertyValue('display'), '');
    }
    stop();
    assert.equal(matching.style.getPropertyValue('display'), 'flex');
    assert.equal(matching.style.getPropertyPriority('display'), 'important');
    assert.equal(Observer.instance.disconnected, true);
});

test('missing banners are harmless and later reconstructed banners are hidden', () => {
    const body = new Element();
    const side = body.append(new Element({ id: 'side' }));
    const pane = side.append(new Element({ id: 'pane-side' }));
    const stop = start({ body, querySelector: (selector) => body.querySelector(selector) }, Observer);
    const first = banner(side);
    Observer.instance.callback([{ target: side, addedNodes: [first] }]);
    assert.equal(first.style.getPropertyValue('display'), 'none');
    first.isConnected = false;
    const next = banner(side);
    const unrelated = banner(pane);
    Observer.instance.callback([{ target: side, addedNodes: [next, unrelated] }]);
    assert.equal(first.style.getPropertyValue('display'), '');
    assert.equal(next.style.getPropertyValue('display'), 'none');
    assert.equal(unrelated.style.getPropertyValue('display'), '');
    next.children[0].ownText = '普通提示';
    Observer.instance.callback([{ type: 'characterData', target: { parentElement: next.children[0] } }]);
    assert.equal(next.style.getPropertyValue('display'), '');
    stop();
    assert.equal(next.style.getPropertyValue('display'), '');
});

test('exact sidebar title with one close control can be hidden without a link', () => {
    const body = new Element();
    const side = body.append(new Element({ id: 'side' }));
    const candidate = side.append(new Element());
    const title = candidate.append(new Element({ text: '获取 Windows 版 WhatsApp' }));
    candidate.append(new Element({ close: true }));
    const extraControl = side.append(new Element());
    extraControl.append(new Element({ text: '获取 Windows 版 WhatsApp' }));
    extraControl.append(new Element({ close: true }));
    extraControl.append(new Element({ close: true }));
    const otherText = side.append(new Element());
    otherText.append(new Element({ text: '获取 Windows 版 WhatsApp 更新' }));
    otherText.append(new Element({ close: true }));
    const stop = start({ body, querySelector: (selector) => body.querySelector(selector) }, Observer);
    assert.equal(candidate.style.getPropertyValue('display'), 'none');
    assert.equal(extraControl.style.getPropertyValue('display'), '');
    assert.equal(otherText.style.getPropertyValue('display'), '');
    const late = side.append(new Element());
    late.append(new Element({ text: '获取 Windows 版 WhatsApp' }));
    Observer.instance.callback([{ target: side, addedNodes: [late] }]);
    assert.equal(late.style.getPropertyValue('display'), '');
    const lateClose = late.append(new Element({ close: true }));
    Observer.instance.callback([{ target: late, addedNodes: [lateClose] }]);
    assert.equal(late.style.getPropertyValue('display'), 'none');
    title.ownText = '其他提醒';
    Observer.instance.callback([{ type: 'characterData', target: { parentElement: title } }]);
    assert.equal(candidate.style.getPropertyValue('display'), '');
    stop();
});
