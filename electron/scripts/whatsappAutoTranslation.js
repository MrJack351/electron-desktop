'use strict';

(function registerInboundTranslation(root, createApi) {
    const api = createApi();
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    root.whatsappAutoTranslation = api;
})(globalThis, function createApi() {
    const DEFAULT_MAX_CONCURRENT = 3;
    const MAX_TRACKED_MESSAGES = 1200;

    function parseInboundTimestamp(value, now = Date.now()) {
        if (typeof value !== 'string') return null;
        const match = /^\[(\d{1,2}):(\d{2}),\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\]/.exec(value);
        if (!match) return null;
        const [, hours, minutes, first, second, year] = match.map(Number);
        if (hours > 23 || minutes > 59 || !Number.isFinite(now)) return null;
        const candidates = new Set();
        for (const [day, month] of [[first, second], [second, first]]) {
            if (day < 1 || day > 31 || month < 1 || month > 12) continue;
            const date = new Date(year, month - 1, day, hours, minutes);
            if (date.getFullYear() !== year || date.getMonth() !== month - 1
                || date.getDate() !== day || date.getHours() !== hours || date.getMinutes() !== minutes) continue;
            const time = date.getTime();
            if (time <= now && now - time <= 2 * 60 * 1000) candidates.add(time);
        }
        return candidates.size === 1 ? [...candidates][0] : null;
    }

    function isInboundMessage(message) {
        return Boolean(
            message
            && message.direction === 'inbound'
            && message.isSystem !== true
            && typeof message.id === 'string'
            && message.id.trim() !== ''
            && /^false_/i.test(message.id)
            && typeof message.text === 'string'
            && message.text.trim() !== ''
        );
    }

    function createInboundMessage(messageRoot) {
        if (!messageRoot
            || messageRoot.classList.contains('message-out')
            || messageRoot.classList.contains('system-message')
            || messageRoot.classList.contains('message-system')) return null;
        const idNode = messageRoot.matches('[data-id]')
            ? messageRoot
            : messageRoot.querySelector('[data-id]');
        const id = idNode?.getAttribute('data-id') || '';
        if (!/^false_/i.test(id)) return null;

        const textNode = messageRoot.querySelector('span.selectable-text')
            || messageRoot.querySelector('span[dir] > span');
        const text = (textNode?.innerText || textNode?.textContent || '').trim();

        const prePlainTextNode = textNode?.closest('[data-pre-plain-text]');
        const host = prePlainTextNode && prePlainTextNode !== textNode
            ? prePlainTextNode
            : textNode?.parentElement || messageRoot;
        if (!host) return null;

        return {
            id,
            direction: 'inbound',
            isSystem: false,
            text,
            node: messageRoot,
            host,
            messageTimestamp: parseInboundTimestamp(
                messageRoot.querySelector('[data-pre-plain-text]')?.getAttribute('data-pre-plain-text'),
            ),
        };
    }

    function collectInboundMessagesFromMutations(mutations) {
        const messageRoots = new Set();
        const addMessageRoot = (element) => {
            if (!element || element.closest?.('.sea-auto-translation')) return;
            const root = element.matches?.('.message-in') ? element : element.closest?.('.message-in');
            if (!root || root.classList.contains('message-out') || root.closest('.message-out')) return;
            messageRoots.add(root);
        };

        for (const mutation of mutations) {
            if (mutation.type === 'characterData') addMessageRoot(mutation.target?.parentElement);
            if (mutation.type === 'attributes') addMessageRoot(mutation.target);
            for (const node of mutation.addedNodes || []) {
                if (node.nodeType === 1 && node.classList.contains('sea-auto-translation')) continue;
                const element = node.nodeType === 1 ? node : node.parentElement;
                if (!element) continue;
                addMessageRoot(element);
                element.querySelectorAll?.('.message-in').forEach(addMessageRoot);
            }
        }

        return Array.from(messageRoots, createInboundMessage).filter(Boolean);
    }

    function isCurrentMessage(message) {
        if (!message.node) return true;
        if (!message.node.isConnected || !message.host?.isConnected) return false;
        const current = createInboundMessage(message.node);
        return Boolean(current && current.id === message.id && current.text === message.text
            && current.host === message.host);
    }

    function createInboundAutoTranslator({
        isConfigured,
        getTargetLanguage,
        translate,
        onPending,
        onSuccess,
        onFailure,
        onMissingCredentials,
        maxConcurrent = DEFAULT_MAX_CONCURRENT,
    }) {
        for (const [name, dependency] of Object.entries({
            isConfigured,
            getTargetLanguage,
            translate,
            onSuccess,
        })) {
            if (typeof dependency !== 'function') {
                throw new TypeError(`${name} must be a function`);
            }
        }

        const trackedMessages = new Map();
        const queue = [];
        const concurrency = Number.isInteger(maxConcurrent) && maxConcurrent > 0
            ? maxConcurrent
            : DEFAULT_MAX_CONCURRENT;
        let activeCount = 0;
        let missingCredentialsNotified = false;

        function trimTrackedMessages() {
            if (trackedMessages.size <= MAX_TRACKED_MESSAGES) return;
            for (const [key, entry] of trackedMessages) {
                if (entry.state !== 'checking' && entry.state !== 'pending') {
                    trackedMessages.delete(key);
                    if (trackedMessages.size <= MAX_TRACKED_MESSAGES) break;
                }
            }
        }

        function runQueuedTranslation(item) {
            if (!isCurrentMessage(item.entry.message)) {
                trackedMessages.delete(item.key);
                return Promise.resolve();
            }
            let removePending = () => {};
            try {
                removePending = onPending?.(item.entry.message) || removePending;
            } catch (error) {
                item.entry.state = 'failed';
                item.entry.error = error;
                if (isCurrentMessage(item.entry.message)) {
                    onFailure?.(error, item.entry.message);
                    item.entry.renderedHost = item.entry.message.host;
                }
                return Promise.resolve();
            }

            return Promise.resolve()
                .then(() => translate(item.message.text, item.targetLanguage))
                .then((translatedText) => {
                    if (typeof translatedText !== 'string' || translatedText.trim() === '') {
                        throw new Error('翻译服务返回了空译文。');
                    }
                    item.entry.state = 'done';
                    item.entry.translatedText = translatedText;
                    const message = item.entry.message;
                    if (isCurrentMessage(message)) {
                        onSuccess(message, translatedText);
                        item.entry.renderedHost = message.host;
                    }
                })
                .catch((error) => {
                    item.entry.state = 'failed';
                    item.entry.error = error;
                    if (isCurrentMessage(item.entry.message)) {
                        onFailure?.(error, item.entry.message);
                        item.entry.renderedHost = item.entry.message.host;
                    }
                })
                .finally(() => {
                    removePending();
                    trimTrackedMessages();
                });
        }

        function drainQueue() {
            while (activeCount < concurrency && queue.length > 0) {
                const item = queue.shift();
                activeCount += 1;
                runQueuedTranslation(item).finally(() => {
                    activeCount -= 1;
                    item.resolve();
                    drainQueue();
                });
            }
        }

        function enqueue(item) {
            return new Promise((resolve) => {
                queue.push({ ...item, resolve });
                drainQueue();
            });
        }

        async function processMessage(message) {
            if (!isInboundMessage(message)) return;

            const targetLanguage = getTargetLanguage();
            if (typeof targetLanguage !== 'string' || targetLanguage.trim() === '') return;
            const key = `${message.id}\u0000${targetLanguage}\u0000${message.text}`;
            const existing = trackedMessages.get(key);
            if (existing && (existing.state === 'checking' || existing.state === 'pending')) {
                existing.message = message;
                return;
            }
            if (existing?.state === 'done') {
                if (message.host !== existing.renderedHost && isCurrentMessage(message)) {
                    onSuccess(message, existing.translatedText);
                    existing.renderedHost = message.host;
                }
                return;
            }
            if (existing?.state === 'failed') {
                if (message.host !== existing.renderedHost && isCurrentMessage(message)) {
                    onFailure?.(existing.error, message);
                    existing.renderedHost = message.host;
                }
                return;
            }

            const entry = { state: 'checking', message };
            trackedMessages.set(key, entry);
            trimTrackedMessages();

            let configured = false;
            try {
                configured = await isConfigured();
            } catch (error) {
                entry.state = 'failed';
                entry.error = error;
                if (isCurrentMessage(entry.message)) {
                    onFailure?.(error, entry.message);
                    entry.renderedHost = entry.message.host;
                }
                trimTrackedMessages();
                return;
            }

            if (!configured) {
                entry.state = 'waiting';
                if (!missingCredentialsNotified) {
                    missingCredentialsNotified = true;
                    onMissingCredentials?.();
                }
                trimTrackedMessages();
                return;
            }

            entry.state = 'pending';
            await enqueue({ key, message, targetLanguage, entry });
        }

        async function processMessages(messages) {
            await Promise.all(Array.from(messages || [], processMessage));
        }

        function retryMessage(message) {
            if (!isInboundMessage(message) || !isCurrentMessage(message)) return Promise.resolve();
            const targetLanguage = getTargetLanguage();
            const key = `${message.id}\u0000${targetLanguage}\u0000${message.text}`;
            if (trackedMessages.get(key)?.state !== 'failed') return Promise.resolve();
            trackedMessages.delete(key);
            return processMessage(message);
        }

        function retryAfterCredentialsChange() {
            missingCredentialsNotified = false;
            for (const [key, entry] of trackedMessages) {
                if (entry.state === 'waiting' || entry.state === 'failed') {
                    trackedMessages.delete(key);
                }
            }
        }

        return {
            processMessage,
            processMessages,
            retryMessage,
            retryAfterCredentialsChange,
        };
    }

    function observeMessageInsertions(root, { Observer, collectMessages, processMessages }) {
        if (!root || typeof Observer !== 'function') {
            throw new TypeError('A root element and MutationObserver constructor are required');
        }
        if (typeof collectMessages !== 'function' || typeof processMessages !== 'function') {
            throw new TypeError('collectMessages and processMessages must be functions');
        }

        const observer = new Observer((mutations) => {
            const messages = collectMessages(mutations);
            if (messages?.length) {
                void processMessages(messages);
            }
        });
        observer.observe(root, {
            childList: true, characterData: true, attributes: true,
            attributeFilter: ['class', 'data-id'], subtree: true,
        });
        return () => observer.disconnect();
    }

    return {
        collectInboundMessagesFromMutations,
        createInboundMessage,
        createInboundAutoTranslator,
        isInboundMessage,
        observeMessageInsertions,
        parseInboundTimestamp,
    };
});
