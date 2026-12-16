'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {
    collectInboundMessagesFromMutations,
    createInboundMessage,
    createInboundAutoTranslator,
    isInboundMessage,
    observeMessageInsertions,
} = require('../scripts/whatsappAutoTranslation');

function makeMessage(overrides = {}) {
    return {
        id: 'false_chat-message-1',
        direction: 'inbound',
        isSystem: false,
        text: 'Hello there',
        ...overrides,
    };
}

class FakeMutationObserver {
    constructor(callback) {
        this.callback = callback;
    }

    observe(root, options) {
        this.root = root;
        this.options = options;
        root.observer = this;
    }

    disconnect() {
        this.disconnected = true;
    }
}

function makeElement({ classes = [], attributes = {}, text = '', selectors = {}, children = [] } = {}) {
    const element = {
        nodeType: 1,
        classList: { contains: (className) => classes.includes(className) },
        attributes,
        children,
        selectors,
        innerText: text,
        textContent: text,
        isConnected: true,
        parentElement: null,
        matches(selector) {
            if (selector.startsWith('.')) return classes.includes(selector.slice(1));
            if (selector.startsWith('[')) return Object.prototype.hasOwnProperty.call(attributes, selector.slice(1, -1));
            return false;
        },
        closest(selector) {
            if (this.matches(selector)) return this;
            return this.parentElement?.closest(selector) || null;
        },
        querySelector(selector) {
            if (this.selectors[selector]) return this.selectors[selector];
            return children.find((child) => child.matches(selector)) || null;
        },
        querySelectorAll(selector) {
            return children.filter((child) => child.matches(selector));
        },
        getAttribute(name) {
            return attributes[name] || null;
        },
    };
    children.forEach((child) => {
        child.parentElement = element;
    });
    return element;
}

function makeInboundDomMessage(id, text) {
    const message = makeElement({
        classes: ['message-in'],
        attributes: { 'data-id': id },
    });
    const messageText = makeElement({
        classes: ['selectable-text'],
        text,
    });
    const bubble = makeElement({
        attributes: { 'data-pre-plain-text': '[12:00, contact]' },
        selectors: { 'span.selectable-text': messageText },
    });
    messageText.parentElement = bubble;
    bubble.parentElement = message;
    message.selectors = { 'span.selectable-text': messageText };
    return message;
}

test('DOM insertion collector accepts only incoming text messages and ignores its own translation nodes', () => {
    const inbound = makeInboundDomMessage('false_chat-message-1', 'Incoming message');
    const outgoing = makeElement({
        classes: ['message-out'],
        attributes: { 'data-id': 'true_chat-message-2' },
    });
    const system = makeElement({
        classes: ['message-in', 'system-message'],
        attributes: { 'data-id': 'false_system-message' },
    });
    const translation = makeElement({ classes: ['sea-auto-translation'], text: '译文' });

    const messages = collectInboundMessagesFromMutations([{
        addedNodes: [inbound, outgoing, system, translation],
    }]);

    assert.equal(messages.length, 1);
    assert.equal(messages[0].id, 'false_chat-message-1');
    assert.equal(messages[0].text, 'Incoming message');
    assert.equal(messages[0].direction, 'inbound');
    assert.equal(messages[0].host, inbound.selectors['span.selectable-text'].parentElement);
});

test('incoming media messages are countable without being sent to translation', async () => {
    const message = makeInboundDomMessage('false_chat-message-media', '');
    message.selectors = {};

    const [mediaMessage] = collectInboundMessagesFromMutations([{
        addedNodes: [message],
    }]);

    assert.equal(mediaMessage.id, 'false_chat-message-media');
    assert.equal(mediaMessage.text, '');
    assert.equal(isInboundMessage(mediaMessage), false);
});

test('message text changes are collected, but changes inside translation nodes are ignored', () => {
    const root = makeInboundDomMessage('false_message', 'Updated text');
    const originalText = root.selectors['span.selectable-text'];
    const translation = makeElement({ classes: ['sea-auto-translation'], text: '译文' });
    translation.parentElement = originalText.parentElement;
    const messages = collectInboundMessagesFromMutations([
        { type: 'characterData', target: { parentElement: originalText } },
        { type: 'characterData', target: { parentElement: translation } },
    ]);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].text, 'Updated text');
});

test('new inbound message insertions are translated once despite repeated observer batches', async () => {
    const message = makeMessage();
    let translateCalls = 0;
    let processPromise;
    const root = {};
    const translator = createInboundAutoTranslator({
        isConfigured: async () => true,
        getTargetLanguage: () => 'zh-CN',
        translate: async () => {
            translateCalls += 1;
            return '你好';
        },
        onSuccess: () => {},
    });

    const stopObserving = observeMessageInsertions(root, {
        Observer: FakeMutationObserver,
        collectMessages: (mutations) => mutations.flatMap((mutation) => mutation.messages),
        processMessages: (messages) => {
            processPromise = translator.processMessages(messages);
            return processPromise;
        },
    });
    const observer = root.observer;

    observer.callback([{ messages: [message] }]);
    await processPromise;
    observer.callback([{ messages: [message] }]);
    await processPromise;

    assert.equal(translateCalls, 1);
    assert.deepEqual(observer.options, {
        childList: true, characterData: true, attributes: true,
        attributeFilter: ['class', 'data-id'], subtree: true,
    });
    stopObserving();
    assert.equal(observer.disconnected, true);
    assert.equal(typeof stopObserving, 'function');
});

test('message ID or inbound class assigned after insertion is detected', () => {
    const root = makeInboundDomMessage('false_message', 'New message');
    const [message] = collectInboundMessagesFromMutations([{ type: 'attributes', target: root }]);
    assert.equal(message.id, 'false_message');
    assert.equal(message.text, 'New message');
});

test('outgoing and system messages are filtered before translation', async () => {
    let translateCalls = 0;
    const translator = createInboundAutoTranslator({
        isConfigured: async () => true,
        getTargetLanguage: () => 'zh-CN',
        translate: async () => {
            translateCalls += 1;
            return 'translated';
        },
        onSuccess: () => {},
    });

    assert.equal(isInboundMessage(makeMessage({ direction: 'outbound' })), false);
    assert.equal(isInboundMessage(makeMessage({ isSystem: true })), false);
    assert.equal(isInboundMessage(makeMessage({ id: 'true_chat-message-2' })), false);
    await translator.processMessages([
        makeMessage({ direction: 'outbound' }),
        makeMessage({ isSystem: true, id: 'system-message' }),
        makeMessage({ id: 'true_chat-message-2' }),
    ]);

    assert.equal(translateCalls, 0);
});

test('missing translation service never calls the provider and notifies once until settings change', async () => {
    let configured = false;
    let translateCalls = 0;
    let missingCredentialNotices = 0;
    const translator = createInboundAutoTranslator({
        isConfigured: async () => configured,
        getTargetLanguage: () => 'zh-CN',
        translate: async () => {
            translateCalls += 1;
            return '你好';
        },
        onSuccess: () => {},
        onMissingCredentials: () => {
            missingCredentialNotices += 1;
        },
    });
    const message = makeMessage();

    await translator.processMessage(message);
    await translator.processMessage(message);
    assert.equal(translateCalls, 0);
    assert.equal(missingCredentialNotices, 1);

    configured = true;
    translator.retryAfterCredentialsChange();
    await translator.processMessage(message);
    assert.equal(translateCalls, 1);
});

test('successful translation renders a separate result and leaves the original unchanged', async () => {
    const original = 'Good morning';
    const rendered = [];
    const translator = createInboundAutoTranslator({
        isConfigured: async () => true,
        getTargetLanguage: () => 'zh-CN',
        translate: async (text, target) => {
            assert.equal(text, original);
            assert.equal(target, 'zh-CN');
            return '早上好';
        },
        onSuccess: (message, result) => rendered.push({ original: message.text, result }),
    });
    const message = makeMessage({ text: original });

    await translator.processMessage(message);

    assert.equal(message.text, original);
    assert.deepEqual(rendered, [{ original, result: '早上好' }]);
});

test('translation failures keep the original and provide a non-intrusive failure callback', async () => {
    const original = 'Please call me';
    const failures = [];
    const successes = [];
    const translator = createInboundAutoTranslator({
        isConfigured: async () => true,
        getTargetLanguage: () => 'zh-CN',
        translate: async () => {
            throw new Error('network unavailable');
        },
        onSuccess: (_message, result) => successes.push(result),
        onFailure: (_error, message) => failures.push(message.text),
    });
    const message = makeMessage({ text: original });

    await translator.processMessage(message);

    assert.equal(message.text, original);
    assert.deepEqual(successes, []);
    assert.deepEqual(failures, [original]);
});

test('only the selected failed message retries and repeated requests are deduplicated', async () => {
    let calls = 0;
    let finish;
    const successes = [];
    const translator = createInboundAutoTranslator({
        isConfigured: async () => true,
        getTargetLanguage: () => 'zh-CN',
        translate: () => {
            calls += 1;
            if (calls <= 2) throw new Error('temporary error');
            return new Promise((resolve) => { finish = resolve; });
        },
        onSuccess: (message) => successes.push(message.id),
    });
    const first = makeMessage();
    const second = makeMessage({ id: 'false_second' });
    await translator.processMessages([first, second]);
    const retry = translator.retryMessage(first);
    await translator.retryMessage(first);
    await new Promise(setImmediate);
    assert.equal(calls, 3);
    finish('译文');
    await retry;
    await translator.retryMessage(first);
    await translator.processMessage(second);
    assert.equal(calls, 3);
    assert.deepEqual(successes, [first.id]);
});

test('failed state follows a rebuilt message and retry rejects stale content', async () => {
    let calls = 0;
    const failures = [];
    const translator = createInboundAutoTranslator({
        isConfigured: async () => true,
        getTargetLanguage: () => 'zh-CN',
        translate: async () => { calls += 1; throw new Error('temporary error'); },
        onSuccess: () => {},
        onFailure: (_error, message) => failures.push(message.host),
    });
    const old = makeInboundDomMessage('false_message', 'Original content');
    const oldMessage = createInboundMessage(old);
    await translator.processMessage(oldMessage);
    old.isConnected = false;
    const replacement = makeInboundDomMessage('false_message', 'Original content');
    const current = createInboundMessage(replacement);
    await translator.processMessage(current);
    await translator.processMessage(current);
    assert.deepEqual(failures, [oldMessage.host, current.host]);
    await translator.retryMessage(oldMessage);
    replacement.selectors['span.selectable-text'].innerText = 'Edited content';
    await translator.retryMessage(current);
    assert.equal(calls, 1);
});

test('retry button accepts only user clicks and never sends a message', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../scripts/WhatsApp.js'), 'utf8').replace(/\r\n/g, '\n');
    const match = source.match(/function renderAutoTranslationStatus\([\s\S]*?\n}\n\nfunction getAutoTranslationFailureHint/);
    assert.ok(match);
    const renderSource = match[0].replace(/\n\nfunction getAutoTranslationFailureHint$/, '');
    const created = [];
    const document = { createElement: (tag) => {
        const element = {
            tag, dataset: {}, children: [], setAttribute() {},
            addEventListener(_type, callback) { this.click = callback; },
            appendChild(child) { this.children.push(child); },
            remove() {},
        };
        created.push(element);
        return element;
    } };
    let retries = 0;
    const context = {
        document,
        inboundAutoTranslator: { retryMessage: async () => { retries += 1; } },
        showTranslationError: () => { throw new Error('unexpected error'); },
    };
    vm.runInNewContext(renderSource, context);
    const host = { isConnected: true, querySelector: () => null, appendChild() {} };
    context.renderAutoTranslationStatus({ node: { isConnected: true }, host }, '失败', 'failed');
    const button = created.find((node) => node.tag === 'button');
    assert.ok(button);
    assert.equal(button.type, 'button');
    let stopped = 0;
    button.click({ isTrusted: false, stopPropagation() { stopped += 1; } });
    button.click({ isTrusted: true, stopPropagation() { stopped += 1; } });
    assert.equal(stopped, 2);
    assert.equal(retries, 1);
});

test('a late translation never replaces the translation of edited or recycled message content', async () => {
    const root = makeInboundDomMessage('false_message', 'Original content');
    let finish;
    const rendered = [];
    const translator = createInboundAutoTranslator({
        isConfigured: async () => true,
        getTargetLanguage: () => 'zh-CN',
        translate: () => new Promise((resolve) => { finish = resolve; }),
        onSuccess: (_message, text) => rendered.push(text),
    });
    const promise = translator.processMessage(createInboundMessage(root));
    await new Promise(setImmediate);
    root.selectors['span.selectable-text'].innerText = 'Edited content';
    finish('旧译文');
    await promise;
    assert.deepEqual(rendered, []);
});

test('a re-rendered message receives the pending or cached translation without another request', async () => {
    let finish;
    let calls = 0;
    const rendered = [];
    const translator = createInboundAutoTranslator({
        isConfigured: async () => true,
        getTargetLanguage: () => 'zh-CN',
        translate: () => {
            calls += 1;
            return new Promise((resolve) => { finish = resolve; });
        },
        onSuccess: (message, text) => rendered.push({ host: message.host, text }),
    });
    const old = makeInboundDomMessage('false_message', 'Original content');
    const promise = translator.processMessage(createInboundMessage(old));
    await new Promise(setImmediate);
    old.isConnected = false;
    const replacement = makeInboundDomMessage('false_message', 'Original content');
    await translator.processMessage(createInboundMessage(replacement));
    finish('译文');
    await promise;
    const replacementHost = createInboundMessage(replacement).host;
    assert.deepEqual(rendered, [{ host: replacementHost, text: '译文' }]);
    replacement.isConnected = false;
    const reopened = makeInboundDomMessage('false_message', 'Original content');
    await translator.processMessage(createInboundMessage(reopened));
    await translator.processMessage(createInboundMessage(reopened));
    assert.equal(calls, 1);
    assert.equal(rendered.length, 2);
    assert.equal(rendered[1].host, createInboundMessage(reopened).host);
});

test('a queued message removed before its turn is not sent for translation', async () => {
    let finish;
    let calls = 0;
    const translator = createInboundAutoTranslator({
        isConfigured: async () => true,
        getTargetLanguage: () => 'zh-CN',
        maxConcurrent: 1,
        translate: () => { calls += 1; return new Promise((resolve) => { finish = resolve; }); },
        onSuccess: () => {},
    });
    const first = makeInboundDomMessage('false_first', 'First content');
    const second = makeInboundDomMessage('false_second', 'Second content');
    const firstPromise = translator.processMessage(createInboundMessage(first));
    const secondPromise = translator.processMessage(createInboundMessage(second));
    await new Promise(setImmediate);
    second.isConnected = false;
    finish('译文');
    await Promise.all([firstPromise, secondPromise]);
    assert.equal(calls, 1);
});

