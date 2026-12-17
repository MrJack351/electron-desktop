'use strict';

function lookup(event, number, views, database, store) {
    if (typeof number !== 'string' || !/^[1-9]\d{0,5}$/.test(number)
        || event.senderFrame !== event.sender.mainFrame) return null;
    const found = [...views.entries()].find(([, view]) => view?.webContents === event.sender);
    if (!found) return null;
    const card = database.selectOne('cards', { card_id: found[0] });
    if (!card || !['WhatsApp', 'Instagram'].includes(card.platform)) return null;
    let url;
    try { url = new URL(event.senderFrame.url); } catch { return null; }
    if (url.protocol !== 'https:' || (card.platform === 'WhatsApp'
        ? url.hostname !== 'web.whatsapp.com'
        : url.hostname !== 'www.instagram.com' || !/^\/direct\/t\/[^/]+\/?$/.test(url.pathname))) return null;
    return store.list().find((item) => item.number === number)?.text ?? null;
}

module.exports = { lookup };
