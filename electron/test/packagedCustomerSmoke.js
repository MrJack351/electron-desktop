'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, WebContentsView, session } = require('electron');
const Addon = require('ee-core/addon');
const { buildDashboardStats } = require('../service/dashboardStats');

async function runPackagedCustomerSmoke() {
    const profile = process.env.SEATOOLBOX_SMOKE_PROFILE;
    if (!app.isPackaged || !profile || path.resolve(profile) !== path.resolve(app.getPath('userData'))
        || path.basename(profile) !== 'seaToolbox-offline-smoke') {
        throw new Error('Customer smoke requires the isolated offline smoke profile.');
    }
    const ids = ['synthetic-customer-a', 'synthetic-customer-b'];
    const win = new BrowserWindow({ show: false });
    const views = [];
    try {
        for (const id of ids) {
            const ses = session.fromPartition(`customer-smoke-${id}`);
            ses.protocol.handle('https', () => new Response('<!doctype html><body>synthetic</body>',
                { headers: { 'Content-Type': 'text/html' } }));
            const view = new WebContentsView({ webPreferences: {
                session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false,
                preload: path.join(__dirname, '..', 'preload', 'bridge.js'),
            } });
            views.push(view);
            win.contentView.addChildView(view);
            app.sdb.insert('cards', { card_id: id, platform: 'WhatsApp', window_id: view.webContents.id,
                active_status: 'true', online_status: 'false' });
            await view.webContents.loadURL('https://web.whatsapp.com/synthetic-customer');
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
        let domEvent = false;
        {
            const delay = 60000 - (Date.now() % 60000) + 250;
            await new Promise((resolve) => setTimeout(resolve, delay));
            const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'whatsappAutoTranslation.js'), 'utf8');
            await views[0].webContents.executeJavaScript(source);
            domEvent = await views[0].webContents.executeJavaScript(`(async () => {
                const now = new Date();
                const two = n => String(n).padStart(2, '0');
                const root = document.createElement('div');
                root.className = 'message-in';
                root.dataset.id = 'false_15551234567@c.us_DOM';
                const host = document.createElement('div');
                host.dataset.prePlainText = '[' + two(now.getHours()) + ':' + two(now.getMinutes()) + ', '
                    + two(now.getDate()) + '/' + two(now.getMonth() + 1) + '/' + now.getFullYear() + '] synthetic:';
                const text = document.createElement('span');
                text.className = 'selectable-text'; text.textContent = 'synthetic';
                host.appendChild(text); root.appendChild(host); document.body.appendChild(root);
                const message = window.whatsappAutoTranslation.createInboundMessage(root);
                if (!message || !message.messageTimestamp) return false;
                await window.electronAPI.newMsgNotify({
                    platform:'WhatsApp', direction:message.direction, isSystem:message.isSystem,
                    messageId:message.id, messageTimestamp:message.messageTimestamp
                });
                return true;
            })()`);
            assert.equal(domEvent, true);
            assert.equal(app.sdb.select('customer_first_seen', { card_id: ids[0] }).length, 1);
        }
        const send = async (view, messageId) => view.webContents.executeJavaScript(`window.electronAPI.newMsgNotify({
            platform:'WhatsApp', direction:'inbound', isSystem:false,
            messageId:${JSON.stringify(messageId)}, messageTimestamp:Date.now()
        })`);
        await send(views[0], 'false_15551234567@c.us_A');
        await send(views[0], 'false_15551234567@c.us_B');
        await send(views[1], 'false_15551234567@c.us_C');
        await send(views[0], 'false_123@g.us_D');
        await views[0].webContents.loadURL('https://example.invalid/synthetic-customer');
        await send(views[0], 'false_15550000000@c.us_E');
        const customers = app.sdb.select('customer_first_seen');
        const synthetic = customers.filter((customer) => ids.includes(customer.card_id));
        assert.equal(synthetic.length, 2);
        assert.deepEqual(new Set(synthetic.map((row) => row.card_id)), new Set(ids));
        const stats = buildDashboardStats(synthetic, app.sdb.select('cards'));
        assert.equal(stats.totalCustomers, 2);
        assert.equal(stats.recentAcquisitions, 2);
        const main = BrowserWindow.fromId(Addon.get('window').getMWCid());
        assert.ok(main && !main.isDestroyed());
        let dashboard = false;
        for (let i = 0; i < 80 && !dashboard; i++) {
            dashboard = await main.webContents.executeJavaScript(`(() => {
                const button = [...document.querySelectorAll('button')]
                    .find(item => item.textContent.includes('刷新数据'));
                if (button && !window.__customerSmokeRefreshed) {
                    window.__customerSmokeRefreshed = true; button.click();
                }
                return document.body.innerText.includes('15551234567')
                    && Boolean(document.querySelector('.chart-container canvas'));
            })()`);
            if (!dashboard) await new Promise((resolve) => setTimeout(resolve, 250));
        }
        assert.equal(dashboard, true, 'Synthetic customer must appear in dashboard and chart');
        return { ipc: true, domEvent, dashboard, perAccount: true, groupRejected: true, foreignOriginRejected: true };
    } finally {
        for (const view of views) if (!view.webContents.isDestroyed()) view.webContents.destroy();
        if (!win.isDestroyed()) win.destroy();
        for (const id of ids) {
            app.sdb.db.prepare('DELETE FROM customer_first_seen WHERE card_id = ?').run(id);
            app.sdb.delete('cards', { card_id: id });
        }
    }
}

module.exports = { runPackagedCustomerSmoke };
