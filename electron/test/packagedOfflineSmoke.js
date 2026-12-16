'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, WebContentsView } = require('electron');
const translationSettings = require('../utils/translationSettings');
const { isOfflineAvailable } = require('../api');

async function runPackagedOfflineSmoke() {
    const profile = process.env.SEATOOLBOX_SMOKE_PROFILE;
    if (!profile || path.resolve(profile) !== path.resolve(app.getPath('userData'))
        || path.basename(profile) !== 'seaToolbox-offline-smoke') {
        throw new Error('Offline smoke test requires its isolated profile.');
    }
    const output = path.join(profile, 'offline-smoke-result.json');
    let window;
    try {
        if (translationSettings.getStatus().provider !== 'offline' || !isOfflineAvailable()) {
            throw new Error('Offline models are unavailable or offline mode is not selected.');
        }
        const proxyResult = await require('./packagedProxySmoke').runPackagedProxySmoke();
        const customerResult = await require('./packagedCustomerSmoke').runPackagedCustomerSmoke();
        window = new BrowserWindow({ show: false });
        const view = new WebContentsView({
            webPreferences: {
                sandbox: true,
                devTools: false,
                backgroundThrottling: false,
                nodeIntegration: false,
                contextIsolation: true,
                preload: path.join(__dirname, '..', 'preload', 'bridge.js'),
            },
        });
        window.contentView.addChildView(view);
        const fixture = path.join(profile, 'synthetic-chat.html');
        fs.writeFileSync(fixture, `<!doctype html><body><div id="side">
            <div id="download"><a href="https://www.whatsapp.com/download">获取 Windows 版 WhatsApp</a><button aria-label="关闭"></button></div>
            <div id="download-no-link"><span>获取 Windows 版 WhatsApp</span><button aria-label="关闭"></button></div>
            <div id="other"><a href="https://example.invalid/download">获取 Windows 版 WhatsApp</a><button aria-label="关闭"></button></div>
            <div id="normal"><span>普通提示</span><button aria-label="关闭"></button></div>
            <div id="pane-side"></div></div><div id="main"></div></body>`, { flag: 'wx' });
        const url = pathToFileURL(fixture).href;
        app.platforms = [...(app.platforms || []), { platform: 'WhatsApp', url }];
        await view.webContents.loadURL(url);
        let injected = false;
        for (let i = 0; i < 100; i += 1) {
            injected = await view.webContents.executeJavaScript('Boolean(window.whatsappAutoTranslation)');
            if (injected) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (!injected) throw new Error('WhatsApp scripts were not injected.');
        let bannerResult;
        for (let i = 0; i < 50; i += 1) {
            bannerResult = await view.webContents.executeJavaScript(`({
                hidden: document.querySelector('#download').style.display === 'none',
                noLinkHidden: document.querySelector('#download-no-link').style.display === 'none',
                otherVisible: document.querySelector('#other').style.display !== 'none',
                normalVisible: document.querySelector('#normal').style.display !== 'none'
            })`);
            if (bannerResult.hidden) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (!bannerResult.hidden || !bannerResult.noLinkHidden || !bannerResult.otherVisible || !bannerResult.normalVisible) {
            throw new Error('Synthetic download banner initial matching failed.');
        }
        await view.webContents.executeJavaScript(`(() => {
            const old = document.querySelector('#download');
            const replacement = old.cloneNode(true);
            replacement.style.removeProperty('display');
            old.replaceWith(replacement);
        })()`);
        let bannerRebuilt = false;
        for (let i = 0; i < 50; i += 1) {
            bannerRebuilt = await view.webContents.executeJavaScript("document.querySelector('#download').style.display === 'none'");
            if (bannerRebuilt) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (!bannerRebuilt) throw new Error('Synthetic download banner rebuild failed.');
        await view.webContents.executeJavaScript(`(() => {
            localStorage.setItem('localLanguage', 'fr');
            const old = document.querySelector('#main');
            const original = 'The customer has asked if you can send the invoice tomorrow, because the order will be delivered to the office in the afternoon.';
            const root = old.cloneNode(false);
            const message = document.createElement('div');
            message.className = 'message-in';
            message.dataset.id = 'false_synthetic';
            const host = document.createElement('div');
            host.dataset.prePlainText = 'synthetic';
            const text = document.createElement('span');
            text.className = 'selectable-text';
            text.textContent = original;
            host.appendChild(text);
            message.appendChild(host);
            root.appendChild(message);
            old.replaceWith(root);
        })()`);
        let result;
        for (let i = 0; i < 600; i += 1) {
            result = await view.webContents.executeJavaScript(`(() => {
                const host = document.querySelector('#main [data-pre-plain-text]');
                const node = host?.querySelector('.sea-auto-translation');
                return { state: node?.dataset.state || 'missing', chinese: /[\\u3400-\\u9fff]/.test(node?.textContent || ''),
                    originalIntact: host?.querySelector('.selectable-text')?.textContent ===
                        'The customer has asked if you can send the invoice tomorrow, because the order will be delivered to the office in the afternoon.',
                    count: host?.querySelectorAll('.sea-auto-translation').length || 0 };
            })()`);
            if (result.state !== 'pending' && result.state !== 'missing') break;
            await new Promise((resolve) => setTimeout(resolve, 200));
        }
        const pass = result.state === 'translated' && result.chinese
            && result.originalIntact && result.count === 1;
        if (!pass) throw new Error(`Synthetic translation did not produce the expected bubble (${result.state}).`);
        await view.webContents.executeJavaScript(`(() => {
            const root = document.querySelector('#main');
            const old = root.querySelector('.message-in');
            window.smokeTranslation = old.querySelector('.sea-auto-translation').textContent;
            const replacement = old.cloneNode(true);
            replacement.querySelector('.sea-auto-translation').remove();
            old.replaceWith(replacement);
        })()`);
        let reused = false;
        for (let i = 0; i < 50; i += 1) {
            reused = await view.webContents.executeJavaScript(`(() => {
                const host = document.querySelector('#main [data-pre-plain-text]');
                const nodes = host.querySelectorAll('.sea-auto-translation');
                return nodes.length === 1 && nodes[0].dataset.state === 'translated'
                    && nodes[0].textContent === window.smokeTranslation
                    && host.querySelector('.selectable-text').textContent ===
                        'The customer has asked if you can send the invoice tomorrow, because the order will be delivered to the office in the afternoon.';
            })()`);
            if (reused) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (!reused) throw new Error('Synthetic rebuilt message did not restore its translation.');
        await view.webContents.executeJavaScript(`(() => {
            const originalTranslate = translateText;
            window.smokeRestoreTranslate = () => { translateText = originalTranslate; };
            translateText = async (...args) => {
                if (args[0].startsWith('Please confirm the delivery')) {
                    throw new Error('Synthetic temporary failure');
                }
                return originalTranslate(...args);
            };
            const message = document.createElement('div');
            message.className = 'message-in';
            message.dataset.id = 'false_synthetic_retry';
            const host = document.createElement('div');
            host.dataset.prePlainText = 'synthetic';
            const original = document.createElement('span');
            original.className = 'selectable-text';
            original.textContent = 'Please confirm the delivery address and tell us when the customer expects the order to arrive.';
            host.appendChild(original);
            message.appendChild(host);
            document.querySelector('#main').appendChild(message);
        })()`);
        let failed;
        for (let i = 0; i < 100; i += 1) {
            failed = await view.webContents.executeJavaScript(`(() => {
                const message = document.querySelector('[data-id="false_synthetic_retry"]');
                const status = message.querySelector('.sea-auto-translation');
                return status?.dataset.state === 'failed' && status.querySelector('button')?.type === 'button';
            })()`);
            if (failed) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (!failed) throw new Error('Synthetic failure did not show a retry button.');
        const blockedSyntheticClick = await view.webContents.executeJavaScript(`(() => {
            const message = document.querySelector('[data-id="false_synthetic_retry"]');
            message.querySelector('button').click();
            return message.querySelector('.sea-auto-translation')?.dataset.state === 'failed';
        })()`);
        if (!blockedSyntheticClick) throw new Error('Untrusted retry click was accepted.');
        await view.webContents.executeJavaScript(`(() => {
            window.smokeRestoreTranslate();
            const root = document.querySelector('[data-id="false_synthetic_retry"]');
            void inboundAutoTranslator.retryMessage(window.whatsappAutoTranslation.createInboundMessage(root));
        })()`);
        let retried;
        for (let i = 0; i < 600; i += 1) {
            retried = await view.webContents.executeJavaScript(`(() => {
                const root = document.querySelector('[data-id="false_synthetic_retry"]');
                const status = root.querySelector('.sea-auto-translation');
                return status?.dataset.state === 'translated' && /[\\u3400-\\u9fff]/.test(status.textContent)
                    && root.querySelector('.selectable-text').textContent ===
                        'Please confirm the delivery address and tell us when the customer expects the order to arrive.';
            })()`);
            if (retried) break;
            await new Promise((resolve) => setTimeout(resolve, 200));
        }
        if (!retried) throw new Error('Synthetic message retry did not produce an offline translation.');
        const samples = [
            ['es', 'Por favor envíame la factura mañana y dime cuándo estará listo el pedido para la entrega al cliente.'],
            ['pt', 'Não é possível enviar o produto até que você confirme o endereço de entrega. Estamos aguardando a sua resposta para fazer o pagamento e organizar o transporte.'],
            ['fr', 'Veuillez envoyer la facture demain et indiquez moi quand la commande sera prête pour livraison à notre bureau.'],
            ['de', 'Bitte schicken Sie mir morgen die Rechnung und sagen Sie mir wann die Bestellung zur Lieferung bereit ist.'],
            ['ar', 'مرحبا يرجى إرسال الفاتورة غدا وأخبرني عندما يكون الطلب جاهزا للشحن إلى العنوان الذي اتفقنا عليه.'],
            ['ja', 'こんにちは、明日請求書を送っていただけますか。注文の準備ができましたら配送の日程についても教えてください。よろしくお願いいたします。'],
            ['ko', '안녕하세요 내일 청구서를 보내주시고 주문이 배송 준비가 되면 알려주시기 바랍니다. 감사합니다.'],
        ];
        const translatedLanguages = ['en'];
        for (const [language, text] of samples) {
            await view.webContents.executeJavaScript(`(() => {
                const message = document.createElement('div');
                message.className = 'message-in';
                message.dataset.id = ${JSON.stringify(`false_synthetic_${language}`)};
                const host = document.createElement('div');
                host.dataset.prePlainText = 'synthetic';
                const original = document.createElement('span');
                original.className = 'selectable-text';
                original.textContent = ${JSON.stringify(text)};
                host.appendChild(original);
                message.appendChild(host);
                document.querySelector('#main').appendChild(message);
            })()`);
            let state;
            for (let i = 0; i < 900; i += 1) {
                state = await view.webContents.executeJavaScript(`(() => {
                    const message = document.querySelector(${JSON.stringify(`[data-id="false_synthetic_${language}"]`)});
                    const node = message.querySelector('.sea-auto-translation');
                    return { state: node?.dataset.state || 'missing', chinese: /[\\u3400-\\u9fff]/.test(node?.textContent || ''),
                        intact: message.querySelector('.selectable-text').textContent === ${JSON.stringify(text)} };
                })()`);
                if (state.state !== 'pending' && state.state !== 'missing') break;
                await new Promise((resolve) => setTimeout(resolve, 200));
            }
            if (state.state !== 'translated' || !state.chinese || !state.intact) {
                throw new Error(`Synthetic ${language} translation failed (${state.state}).`);
            }
            translatedLanguages.push(language);
        }
        fs.writeFileSync(output, JSON.stringify({ pass, ...result, reused, retried, blockedSyntheticClick, bannerResult, bannerRebuilt, proxyResult, customerResult, translatedLanguages }), { flag: 'wx' });
    } catch (error) {
        fs.writeFileSync(output, JSON.stringify({ pass: false, error: error.message }), { flag: 'wx' });
        throw error;
    } finally {
        if (window && !window.isDestroyed()) window.destroy();
    }
}

module.exports = { runPackagedOfflineSmoke };
