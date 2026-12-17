'use strict';

const languageCodes = {
    en: 'eng', es: 'spa', pt: 'por', fr: 'fra',
    de: 'deu', ar: 'arb', ja: 'jpn', ko: 'kor',
};
let detectorPromise;

async function detectLanguage(text) {
    if (Array.from(text.matchAll(/\p{L}/gu)).length < 40) throw new Error('uncertain-language');
    const { francAll } = await import('franc');
    const results = francAll(text, { minLength: 40 });
    if (!results[0] || results[0][0] === 'und') throw new Error('uncertain-language');
    if (!detectorPromise) {
        detectorPromise = require('cld3-asm').loadModule()
            .then((factory) => factory.create(0, 10000))
            .catch((error) => { detectorPromise = undefined; throw error; });
    }
    const result = (await detectorPromise).findLanguage(text);
    if (!result.is_reliable || result.probability < 0.99) throw new Error('uncertain-language');
    const language = languageCodes[result.language];
    if (!language) throw new Error('unsupported-language');
    if (results[0][0] !== language) throw new Error('uncertain-language');
    return language;
}

module.exports = { detectLanguage };
