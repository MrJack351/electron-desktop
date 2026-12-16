'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const store = require('../utils/phraseStore');
const WindowService = require('../service/window');

async function runPackagedPhraseSmoke() {
    const profile = process.env.SEATOOLBOX_SMOKE_PROFILE;
    if (!profile || path.resolve(profile) !== path.resolve(app.getPath('userData'))
        || path.basename(profile) !== 'seaToolbox-phrase-smoke') {
        throw new Error('Phrase smoke test requires its isolated profile.');
    }
    const output = path.join(profile, 'phrase-smoke-result.json');
    let window;
    const originalSelectOne = app.sdb.selectOne;
    const views = [];
    try {
        store.save([{ number: '12', text: 'Hello\nsecond line' }]);
        const cards = new Map([['phrase-smoke-wa', 'WhatsApp'], ['phrase-smoke-ig', 'Instagram']]);
        app.sdb.selectOne = function (table, condition) {
            if (table === 'cards' && cards.has(condition.card_id)) return { platform: cards.get(condition.card_id) };
            return originalSelectOne.call(this, table, condition);
        };
        window = new BrowserWindow({ show: true, width: 500, height: 300 });
        window.focus();
        const results = {};
        for (const [id, platform] of cards) {
            const view = WindowService.prototype._createWebView(id, platform);
            view.webContents.session.protocol.handle('https', () => new Response(
                '<!doctype html><main id="main"><footer><div id="chat" role="textbox" contenteditable="true" aria-label="Message"></div></footer><input id="next"></main>',
                { headers: { 'Content-Type': 'text/html' } },
            ));
            let preloadError = '';
            view.webContents.on('preload-error', (_event, _path, error) => { preloadError = error.message; });
            views.push(view);
            app.viewsMap.set(id, view);
            window.contentView.addChildView(view);
            view.setBounds({ x: 0, y: 0, width: 500, height: 300 });
            await view.webContents.loadURL(platform === 'WhatsApp'
                ? 'https://web.whatsapp.com/' : 'https://www.instagram.com/direct/t/123/');
            await view.webContents.executeJavaScript(`(() => {
                window.enterCount = 0;
                window.keys = [];
                document.addEventListener('keydown', e => window.keys.push([e.key, e.isTrusted]));
                document.addEventListener('keydown', e => { if (e.key === 'Enter') window.enterCount++; });
                const chat = document.querySelector('#chat'); chat.textContent = '12'; chat.focus();
            })()`);
            window.focus();
            view.webContents.focus();
            await new Promise((resolve) => setTimeout(resolve, 200));
            view.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
            view.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
            await new Promise((resolve) => setTimeout(resolve, 200));
            const result = await view.webContents.executeJavaScript(`({
                text: document.querySelector('#chat').innerText,
                focus: document.activeElement.id,
                enterCount: window.enterCount,
                bridge: typeof window.electronAPI, genericIpc: typeof window.electronAPI?.ipcRenderer, keys: window.keys
            })`);
            if (result.text !== 'Hello\nsecond line' || result.focus !== 'chat'
                || result.enterCount !== 0 || result.genericIpc !== 'undefined'
                || (platform === 'Instagram' && result.bridge !== 'undefined')) {
                throw new Error(`${platform} expansion failed: ${JSON.stringify(result)} windowFocused: ${window.isFocused()} preload: ${preloadError}`);
            }
            await view.webContents.executeJavaScript(`(() => {
                const chat = document.querySelector('#chat'); chat.textContent = '999'; chat.focus();
            })()`);
            view.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
            view.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
            await new Promise((resolve) => setTimeout(resolve, 100));
            const unmatched = await view.webContents.executeJavaScript(`({
                text: document.querySelector('#chat').innerText, focus: document.activeElement.id
            })`);
            if (unmatched.text !== '999' || unmatched.focus !== 'next') {
                throw new Error(`${platform} unmatched Tab failed: ${JSON.stringify(unmatched)}`);
            }
            results[platform] = { expanded: true, multiline: true, noSend: true, normalTab: true, noGenericIpc: true };
        }
        fs.writeFileSync(output, JSON.stringify({ pass: true, results }), { flag: 'wx' });
    } catch (error) {
        fs.writeFileSync(output, JSON.stringify({ pass: false, error: error.message }), { flag: 'wx' });
        throw error;
    } finally {
        app.sdb.selectOne = originalSelectOne;
        for (const view of views) if (!view.webContents.isDestroyed()) view.webContents.destroy();
        app.viewsMap.delete('phrase-smoke-wa');
        app.viewsMap.delete('phrase-smoke-ig');
        if (window && !window.isDestroyed()) window.destroy();
    }
}

module.exports = { runPackagedPhraseSmoke };
