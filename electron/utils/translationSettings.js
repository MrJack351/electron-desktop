'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

function getStatus() {
    const file = path.join(app.getPath('userData'), 'translation-service.json');
    let legacyService = false;
    if (fs.existsSync(file)) {
        const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
        legacyService = stored.provider === 'service'
            || (stored.provider !== 'offline' && stored.configured === true);
    }
    return { provider: 'offline', legacyService };
}

module.exports = { getStatus };
