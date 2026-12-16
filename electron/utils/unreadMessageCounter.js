'use strict';

function createUnreadMessageCounter({ maxSeenPerCard = 5000 } = {}) {
    const seenByCard = new Map();
    const countsByCard = new Map();

    function currentCount(cardId, fallback = 0) {
        if (countsByCard.has(cardId)) return countsByCard.get(cardId);
        const count = Number(fallback);
        return Number.isSafeInteger(count) && count > 0 ? count : 0;
    }

    function record({
        cardId,
        messageId,
        direction,
        isSystem = false,
        isActive = false,
        currentUnreadCount = 0,
    } = {}) {
        if (typeof cardId !== 'string' || cardId.trim() === ''
            || typeof messageId !== 'string' || !/^false_/i.test(messageId)
            || direction !== 'inbound'
            || isSystem === true) {
            return { counted: false, unreadCount: currentCount(cardId, currentUnreadCount) };
        }

        let seen = seenByCard.get(cardId);
        if (!seen) {
            seen = new Set();
            seenByCard.set(cardId, seen);
        }
        if (seen.has(messageId)) {
            return { counted: false, unreadCount: currentCount(cardId, currentUnreadCount) };
        }
        seen.add(messageId);
        if (seen.size > maxSeenPerCard) {
            seen.delete(seen.values().next().value);
        }

        const unreadCount = currentCount(cardId, currentUnreadCount);
        if (isActive) {
            countsByCard.set(cardId, unreadCount);
            return { counted: false, unreadCount };
        }

        const nextCount = unreadCount + 1;
        countsByCard.set(cardId, nextCount);
        return { counted: true, unreadCount: nextCount };
    }

    function markRead(cardId) {
        if (typeof cardId !== 'string' || cardId.trim() === '') return 0;
        countsByCard.set(cardId, 0);
        return 0;
    }

    return { markRead, record };
}

const unreadMessageCounter = createUnreadMessageCounter();

module.exports = { createUnreadMessageCounter, unreadMessageCounter };
