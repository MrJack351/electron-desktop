'use strict';

const { ipcRenderer } = require('electron');

if (window === window.top) {
    let composing = false;
    document.addEventListener('compositionstart', () => { composing = true; }, true);
    document.addEventListener('compositionend', () => { composing = false; }, true);
    document.addEventListener('keydown', (event) => {
        if (!event.isTrusted || event.defaultPrevented || composing || event.isComposing || event.keyCode === 229
            || event.key !== 'Tab' || event.repeat || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
        const url = window.location;
        const active = document.activeElement;
        if (!active || !active.isContentEditable || active.getAttribute('role') !== 'textbox') return;
        const whatsapp = url.protocol === 'https:' && url.hostname === 'web.whatsapp.com'
            && active.matches('#main footer [contenteditable="true"][role="textbox"]');
        const label = active.getAttribute('aria-label') || '';
        const instagram = url.protocol === 'https:' && url.hostname === 'www.instagram.com'
            && /^\/direct\/t\/[^/]+\/?$/.test(url.pathname)
            && active.matches('main [contenteditable="true"][role="textbox"]')
            && /^(message(\.\.\.|…)?|消息(\.\.\.|…)?|发消息(\.\.\.|…)?)$/i.test(label.trim());
        if (!whatsapp && !instagram) return;
        const number = active.innerText;
        if (!/^[1-9]\d{0,5}$/.test(number)) return;
        const text = ipcRenderer.sendSync('phrase-shortcut-lookup', number);
        if (typeof text !== 'string') return;
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(active);
        selection.removeAllRanges();
        selection.addRange(range);
        if (!document.execCommand('insertText', false, text)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);
}
