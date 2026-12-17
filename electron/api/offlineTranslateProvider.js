'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { fork } = require('node:child_process');

const REQUIRED_MODELS = [
    'opus-mt-en-zh', 'opus-mt-ROMANCE-en', 'opus-mt-de-en',
    'opus-mt-ar-en', 'opus-mt-ja-en', 'opus-mt-ko-en',
];
const errors = {
    'unsupported-target': '离线翻译目前只支持简体中文作为目标语言。',
    'invalid-text': '消息为空或过长，无法离线翻译。',
    'uncertain-language': '无法可靠识别消息语言，未自动翻译。',
    'unsupported-language': '离线翻译尚不支持此源语言。',
    'translation-failed': '离线翻译失败，请检查本地模型。',
};

function createOfflineTranslateProvider({ modelsPath, spawn = fork, timeoutMs = 120000 }) {
    let child;
    let current;
    let nextId = 0;
    const queue = [];

    function isAvailable() {
        return REQUIRED_MODELS.every((model) => [
            'config.json', 'tokenizer.json', 'tokenizer_config.json',
            'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx',
        ].every((file) => fs.existsSync(path.join(modelsPath, model, file))));
    }

    function failWorker() {
        if (current) {
            clearTimeout(current.timer);
            current.reject(new Error('离线翻译进程不可用，请重试。'));
            current = undefined;
        }
        while (queue.length) queue.shift().reject(new Error('离线翻译进程不可用，请重试。'));
        if (child) {
            const old = child;
            child = undefined;
            old.kill();
        }
    }

    function drain() {
        if (current || !queue.length) return;
        if (!child) {
            try {
                const worker = spawn(path.join(__dirname, 'offlineTranslationWorker.js'), [], {
                    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SEA_OFFLINE_MODELS: modelsPath },
                    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
                    windowsHide: true,
                });
                child = worker;
                worker.on('error', () => { if (child === worker) failWorker(); });
                worker.on('exit', () => { if (child === worker) failWorker(); });
                worker.on('message', (message) => {
                    if (child !== worker || !current || current.id !== message.id) return;
                    const item = current;
                    current = undefined;
                    clearTimeout(item.timer);
                    if (message.error) item.reject(new Error(errors[message.error] || errors['translation-failed']));
                    else if (typeof message.text === 'string' && message.text.trim()) item.resolve(message.text);
                    else item.reject(new Error(errors['translation-failed']));
                    drain();
                });
            } catch {
                failWorker();
                return;
            }
        }
        current = queue.shift();
        current.timer = setTimeout(failWorker, timeoutMs);
        const worker = child;
        try {
            worker.send({ id: current.id, text: current.text, source: current.source, target: current.target },
                (error) => { if (error && child === worker) failWorker(); });
        } catch {
            failWorker();
        }
    }

    function translateText(text, source, target) {
        if (!isAvailable()) return Promise.reject(new Error('离线翻译模型未安装，请检查安装包。'));
        return new Promise((resolve, reject) => {
            queue.push({ id: ++nextId, text, source, target, resolve, reject });
            drain();
        });
    }

    return { isAvailable, translateText, close: failWorker };
}

module.exports = { createOfflineTranslateProvider };
