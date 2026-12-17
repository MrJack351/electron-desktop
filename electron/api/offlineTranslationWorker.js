'use strict';

const net = require('node:net');
const path = require('node:path');
const { detectLanguage } = require('./offlineLanguageDetector');

net.Socket.prototype.connect = function rejectNetwork() {
    throw new Error('Offline translation cannot open network connections.');
};
globalThis.fetch = () => Promise.reject(new Error('Offline translation cannot access the network.'));

const modelsPath = process.env.SEA_OFFLINE_MODELS;
const sourceModels = {
    eng: null,
    spa: 'opus-mt-ROMANCE-en',
    por: 'opus-mt-ROMANCE-en',
    fra: 'opus-mt-ROMANCE-en',
    deu: 'opus-mt-de-en',
    arb: 'opus-mt-ar-en',
    jpn: 'opus-mt-ja-en',
    kor: 'opus-mt-ko-en',
};
const cache = new Map();
let runtime;

async function getPipeline(name) {
    if (cache.has(name)) return cache.get(name);
    if (cache.size >= 2) {
        const oldest = cache.keys().next().value;
        const existing = cache.get(oldest);
        cache.delete(oldest);
        await existing.dispose();
    }
    const model = await runtime.pipeline('translation', name, {
        local_files_only: true,
        quantized: true,
    });
    cache.set(name, model);
    return model;
}

async function translate(text, source, target) {
    if (target !== 'zh-Hans' && target !== 'zh-CN') throw new Error('unsupported-target');
    if (typeof text !== 'string' || text.trim().length === 0 || text.length > 2000) {
        throw new Error('invalid-text');
    }
    let language = source;
    if (!source || source === 'auto') {
        language = await detectLanguage(text);
    } else {
        language = { en: 'eng', es: 'spa', pt: 'por', fr: 'fra', de: 'deu',
            ar: 'arb', ja: 'jpn', ko: 'kor' }[source];
    }
    if (!Object.hasOwn(sourceModels, language)) throw new Error('unsupported-language');
    if (!runtime) {
        runtime = await import('@xenova/transformers');
        runtime.env.allowRemoteModels = false;
        runtime.env.useBrowserCache = false;
        runtime.env.localModelPath = modelsPath + path.sep;
    }
    let input = text;
    if (sourceModels[language]) {
        const pivot = await getPipeline(sourceModels[language]);
        input = (await pivot(input, { max_new_tokens: 512 }))[0]?.translation_text;
        if (!input) throw new Error('translation-failed');
    }
    const chinese = await getPipeline('opus-mt-en-zh');
    const result = (await chinese(`>>cmn_Hans<< ${input}`, { max_new_tokens: 512 }))[0]?.translation_text;
    if (!result || !result.trim()) throw new Error('translation-failed');
    return result;
}

process.on('message', async ({ id, text, source, target }) => {
    try {
        process.send({ id, text: await translate(text, source, target) });
    } catch (error) {
        const known = ['unsupported-target', 'invalid-text', 'uncertain-language', 'unsupported-language'];
        process.send({ id, error: known.includes(error.message) ? error.message : 'translation-failed' });
    }
});
