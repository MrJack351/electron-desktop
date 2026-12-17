'use strict';

const { Controller } = require('ee-core');
const Log = require('ee-core/log');
const Services = require('ee-core/services');

class DashboardController extends Controller {
    constructor(ctx) {
        super(ctx);
    }

    async getOverview() {
        try {
            return { status: true, data: await Services.get('dashboard').getOverview() };
        } catch (error) {
            Log.error('读取首页统计失败：', error);
            return { status: false, message: '读取统计数据失败，请重试。' };
        }
    }
}

DashboardController.toString = () => '[class DashboardController]';
module.exports = DashboardController;
