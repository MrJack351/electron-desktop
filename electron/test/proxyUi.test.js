'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { parse, compileScript } = require('../../frontend/node_modules/@vue/compiler-sfc');

test('proxy test button can access the diagnostic handler in Vue setup scope', () => {
    const file = path.join(__dirname, '../../frontend/src/views/platform/AsideCard.vue');
    const parsed = parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(parsed.errors, []);
    const script = compileScript(parsed.descriptor, { id: 'aside-card' });
    assert.equal(script.bindings.testSavedProxy, 'setup-const');
    assert.match(parsed.descriptor.template.content, /@click="testSavedProxy"/);
});
