'use strict';

function migrateTelegramK(db) {
    const migrate = db.transaction(() => {
        const cards = db.prepare("SELECT card_id FROM cards WHERE platform = 'TelegramK'").all();
        const tables = ['number_record', 'user_portrait', 'follow_up_record'];
        const retainedHistory = tables.reduce((count, table) =>
            count + db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE platform = ?`).get('TelegramK').count, 0);
        // Existing records do not establish whether an earlier removed account shared them.
        return { removed: 0, retainedCards: cards.length, retainedHistory };
    });
    return migrate();
}

module.exports = { migrateTelegramK };
