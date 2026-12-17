const Log = require('ee-core/log');
const { createOfflineTranslateProvider } = require('./offlineTranslateProvider');
const path = require('node:path');
const { app } = require('electron');

const offlineTranslate = createOfflineTranslateProvider({
    modelsPath: app.isPackaged
        ? path.join(process.resourcesPath, 'extraResources', 'offline-translation')
        : path.join(app.getAppPath(), 'build', 'extraResources', 'offline-translation'),
});

function isConfigured() {
    return offlineTranslate.isAvailable();
}

async function getLanguages() {
    try {
        if (!offlineTranslate.isAvailable()) throw new Error('离线翻译模型未安装，请检查安装包。');
        return { data: [{ code: 'zh-Hans', displayName: '简体中文' }] };
    } catch (error) {
        Log.warn('获取翻译语言列表失败：', error.message);
        throw error;
    }
}

async function translateText(text, sourceLanguage, targetLanguage) {
    try {
        return await offlineTranslate.translateText(text, sourceLanguage, targetLanguage);
    } catch (error) {
        Log.warn('翻译请求失败：', error.message);
        throw error;
    }
}

app.on('before-quit', offlineTranslate.close);

module.exports = { translateText, getLanguages, isConfigured, isOfflineAvailable: offlineTranslate.isAvailable };
