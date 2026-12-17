'use strict';

const { app } = require('electron');
const { Service } = require('ee-core');
const { buildDashboardStats } = require('./dashboardStats');

class DashboardService extends Service {
    constructor(ctx) {
        super(ctx);
    }

    async getOverview() {
        const customers = await app.sdb.select('customer_first_seen');
        const cards = await app.sdb.select('cards');
        const result = buildDashboardStats(customers, cards);
        result.trackingStartedAt = app.sdb.selectOne('customer_tracking_meta', { key: 'started_at' })?.value || null;
        result.telegramKMigration = app.telegramKMigration;
        return result;
    }
}

DashboardService.toString = () => '[class DashboardService]';
module.exports = DashboardService;
