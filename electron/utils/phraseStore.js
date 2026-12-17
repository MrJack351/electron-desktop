'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { app } = require('electron');

function validate(entries) {
    if (!Array.isArray(entries) || entries.length > 500) throw new Error('话术列表无效或超过 500 条。');
    const seen = new Set();
    return entries.map((entry) => {
        if (!entry || typeof entry.number !== 'string' || !/^[1-9]\d{0,5}$/.test(entry.number)) {
            throw new Error('话术编号必须是 1 至 6 位数字，不能以 0 开头。');
        }
        if (seen.has(entry.number)) throw new Error('话术编号不能重复。');
        if (typeof entry.text !== 'string' || !entry.text.trim() || entry.text.length > 10000) {
            throw new Error('话术内容不能为空或超过 10000 个字符。');
        }
        seen.add(entry.number);
        return { number: entry.number, text: entry.text };
    });
}

function filename() {
    return path.join(app.getPath('userData'), 'saved-phrases.json');
}

function list() {
    const file = filename();
    if (!fs.existsSync(file)) return [];
    return validate(JSON.parse(fs.readFileSync(file, 'utf8')));
}

function save(entries) {
    const values = validate(entries);
    const file = filename();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    try {
        fs.writeFileSync(temp, JSON.stringify(values), { flag: 'wx', mode: 0o600 });
        fs.renameSync(temp, file);
    } finally {
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
    return values;
}

module.exports = { list, save };
