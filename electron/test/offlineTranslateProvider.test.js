'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { fork } = require('node:child_process');
const test = require('node:test');
const { createOfflineTranslateProvider } = require('../api/offlineTranslateProvider');

function prepareModels(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-translation-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (const model of ['opus-mt-en-zh', 'opus-mt-ROMANCE-en', 'opus-mt-de-en',
        'opus-mt-ar-en', 'opus-mt-ja-en', 'opus-mt-ko-en']) {
        for (const file of ['config.json', 'tokenizer.json', 'tokenizer_config.json',
            'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx']) {
            const target = path.join(root, model, file);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, '');
        }
    }
    return root;
}

test('serializes offline requests and reports uncertain language without losing later requests', async (t) => {
    const root = prepareModels(t);
    const worker = new EventEmitter();
    const sent = [];
    worker.send = (item, callback) => { sent.push(item); callback(); };
    worker.kill = () => {};
    const provider = createOfflineTranslateProvider({ modelsPath: root, spawn: () => worker });
    t.after(provider.close);
    const first = provider.translateText('synthetic one', 'auto', 'zh-Hans');
    const second = provider.translateText('synthetic two', 'auto', 'zh-Hans');
    assert.equal(sent.length, 1);
    worker.emit('message', { id: sent[0].id, error: 'uncertain-language' });
    await assert.rejects(first, /无法可靠识别/);
    assert.equal(sent.length, 2);
    worker.emit('message', { id: sent[1].id, text: '译文' });
    assert.equal(await second, '译文');
});

test('missing models do not start a worker', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-missing-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    let started = false;
    const provider = createOfflineTranslateProvider({ modelsPath: root, spawn: () => { started = true; } });
    await assert.rejects(provider.translateText('synthetic', 'auto', 'zh-Hans'), /模型未安装/);
    assert.equal(started, false);
});

test('worker exit fails pending and queued requests', async (t) => {
    const root = prepareModels(t);
    const worker = new EventEmitter();
    worker.send = (_item, callback) => callback();
    worker.kill = () => {};
    const provider = createOfflineTranslateProvider({ modelsPath: root, spawn: () => worker });
    const first = provider.translateText('one', 'auto', 'zh-Hans');
    const second = provider.translateText('two', 'auto', 'zh-Hans');
    worker.emit('exit');
    await assert.rejects(first, /进程不可用/);
    await assert.rejects(second, /进程不可用/);
});

test('a late send failure from a dead worker cannot kill its replacement', async (t) => {
    const root = prepareModels(t);
    const workers = [];
    const provider = createOfflineTranslateProvider({
        modelsPath: root,
        spawn: () => {
            const worker = new EventEmitter();
            worker.send = (item, callback) => { worker.item = item; worker.callback = callback; };
            worker.kill = () => {};
            workers.push(worker);
            return worker;
        },
    });
    t.after(provider.close);
    const first = provider.translateText('one', 'auto', 'zh-Hans');
    workers[0].emit('exit');
    await assert.rejects(first, /进程不可用/);
    const second = provider.translateText('two', 'auto', 'zh-Hans');
    workers[0].callback(new Error('late failure'));
    workers[1].emit('message', { id: workers[1].item.id, text: '译文' });
    assert.equal(await second, '译文');
});

test('real worker rejects ambiguous input and unsupported directions before loading a model', async () => {
    const worker = fork(path.join(__dirname, '..', 'api', 'offlineTranslationWorker.js'), [], {
        env: { ...process.env, SEA_OFFLINE_MODELS: path.join(os.tmpdir(), 'nonexistent-models') },
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    const request = (id, text, source, target) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('worker timed out')), 10000);
        worker.once('message', (result) => { clearTimeout(timer); resolve(result); });
        worker.send({ id, text, source, target });
    });
    try {
        assert.equal((await request(1, 'ok', 'auto', 'zh-Hans')).error, 'uncertain-language');
        assert.equal((await request(2, 'synthetic', 'it', 'zh-Hans')).error, 'unsupported-language');
        assert.equal((await request(3, 'synthetic', 'en', 'fr')).error, 'unsupported-target');
    } finally {
        worker.disconnect();
    }
});
