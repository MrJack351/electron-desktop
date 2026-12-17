'use strict';

function localDate(date) {
    const pad = (number) => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function buildDashboardStats(customers, cards, now = new Date()) {
    const visibleCards = cards.filter((card) => card.platform !== 'TelegramK');
    const accounts = visibleCards.map((card) => ({
        cardId: card.card_id,
        platform: card.platform,
        label: card.card_name?.trim()
            ? `${card.card_name.trim()} (${card.card_id})`
            : `账号 ${card.card_id}`,
    }));
    const accountMap = new Map(accounts.map((account) => [`${account.platform}\0${account.cardId}`, account]));
    const dailyAcquisitions = [];
    for (let offset = 29; offset >= 0; offset--) {
        const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
        dailyAcquisitions.push({ date: localDate(day), count: 0 });
    }
    const daily = new Map(dailyAcquisitions.map((day) => [day.date, day]));
    const seen = new Set();
    const list = [];
    for (const customer of customers) {
        const { platform, card_id: cardId, customer_id: customerId, first_seen_at: firstSeen } = customer;
        const timestamp = new Date(firstSeen);
        if (!platform || platform === 'TelegramK' || !cardId || !customerId || !Number.isFinite(timestamp.getTime())) continue;
        const key = `${platform}\0${cardId}\0${customerId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const account = accountMap.get(`${platform}\0${cardId}`);
        list.push({ platform, cardId, customerId, firstSeen, date: localDate(timestamp),
            accountLabel: account?.label || `未知账号 (${cardId})` });
        const day = daily.get(localDate(timestamp));
        if (day && timestamp <= now) day.count++;
    }
    list.sort((a, b) => b.firstSeen.localeCompare(a.firstSeen));
    return {
        totalCustomers: list.length,
        recentAcquisitions: dailyAcquisitions.reduce((sum, day) => sum + day.count, 0),
        totalAccounts: visibleCards.length,
        activeAccounts: visibleCards.filter((card) => card.online_status === 'true').length,
        dailyAcquisitions,
        accounts,
        customers: list,
    };
}

module.exports = { buildDashboardStats, localDate };
