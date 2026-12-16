'use strict';

const { Controller } = require('ee-core');
const Log = require('ee-core/log');
const Addon = require('ee-core/addon');
const { app, BrowserWindow, WebContentsView ,session} = require('electron');
const path = require('path');
const fs = require('fs');
const platforms = [
    { platform: 'Telegram', url: 'https://web.telegram.org/a/' },
    { platform: 'WhatsApp', url: 'https://web.whatsapp.com/' },
    { platform: 'Instagram', url: 'https://www.instagram.com/' },
    // { platform: 'Telegram', url: 'https://www.browserscan.net/zh/' },
    // { platform: 'WhatsApp', url: 'https://ipcs.vip/' },
];
const { Service } = require('ee-core');
const { unreadMessageCounter } = require('../utils/unreadMessageCounter');
const sshProxySettings = require('../utils/sshProxySettings');
const { SshProxyManager } = require('../utils/sshProxy');
const { validateProxy } = require('../utils/proxySettings');
/**
 * 示例服务（service层为单例）
 * @class
 */
class WindowService extends Service {

    constructor(ctx) {
        super(ctx);
        app.platforms = app.platforms || platforms;
        this.sshBlockedSessions = new Set();
        this.sshProxies = new SshProxyManager({
            onDisconnect: (cardId) => {
                const view = app.viewsMap.get(cardId);
                if (view && !view.webContents.isDestroyed()) {
                    view.webContents.session.webRequest.onBeforeRequest((_details, callback) => callback({ cancel: true }));
                    this.sshBlockedSessions.add(cardId);
                    void view.webContents.session.closeAllConnections().catch(() => {
                        Log.error('SSH 断线后关闭网络连接失败。');
                    });
                }
                const mainWin = BrowserWindow.fromId(Addon.get('window').getMWCid());
                if (mainWin) mainWin.webContents.send('ssh-proxy-disconnected', { cardId });
            },
        });
        app.once('before-quit', () => {
            for (const cardId of this.sshProxies.entries.keys()) this.sshProxies.stop(cardId);
        });
    }

    async addCard(args, event) {
        const {cardId, platform} = args;
        const url = platforms.find(item => item.platform === platform)?.url;
        if (!url) return {message:'未找到对应平台的URL',status:false};
        // const mainId = Addon.get('window').getMWCid();
        // const mainWin = BrowserWindow.fromId(mainId);
        // 检查是否已存在会话
        const cardCache = await app.sdb.selectOne('cards',{'card_id':cardId})
        if (cardCache) {
            return {status:false,message:'创建失败，已存在该窗口'};
        }
        //生成随机ua
        const userAgent = this._generateRandomDesktopUA();
        await app.sdb.insert('cards', {
            card_id: cardId,
            platform: platform,
            platform_url: url,
            active_status: 'false',
            online_status: 'false',
            login_state: 'offline',
            show_badge: 'false'
        })
        await app.sdb.insert('card_config', {card_id: cardId, user_agent: userAgent})
        Log.info('新窗口创建成功')
        return {status:true,message:"创建成功"};
    }

    async refreshCard(args, event) {
        const { platform, cardId } = args;
        if (platform === 'TelegramK') return { status: false, message: 'TelegramK 已停用，历史数据已保留。' };
        const cardInfo = await app.sdb.selectOne('cards',{card_id:cardId,platform:platform})
        if (cardInfo) {
            let view;
            try{
                // 销毁原有的 view
                this._destroyView(cardId);
                // 创建新会话视图
                view = this._createWebView(cardId, platform)
                view.initializing = true;
                app.viewsMap.set(cardId, view);
                const id = view.webContents.id
                await app.sdb.update('cards',{window_id:id,login_state:'connecting',online_status:'false'},{card_id:cardId})
                await this._loadConfig(cardId);
                await view.webContents.loadURL(cardInfo.platform_url);
                view.initializing = false;
                if (cardInfo.active_status === 'true') {
                    this._addListener(view)
                }
                return {status:true,message:'刷新成功'};
            }catch(error){
                if (app.viewsMap.get(cardId) === view) this._destroyView(cardId);
                await app.sdb.update('cards',{login_state:'offline',online_status:'false'},{card_id:cardId});
                return {status:false,message:error.message};
            }
        }else {
            return {status:false,message:'找不到会话信息'};
        }
    }

    async deleteCard(args, event) {
        const { platform, cardId } = args;
        if (platform === 'TelegramK') return { status: false, message: 'TelegramK 已停用，历史数据已保留。' };
        try {
            const count = await app.sdb.delete('cards',{card_id:cardId,platform:platform})
            if (count >0) {
                await app.sdb.delete('card_config',{card_id:cardId})
                await app.sdb.delete('number_record',{card_id:cardId,platform:platform})
                this._destroyView(cardId);
                sshProxySettings.remove(cardId);
                return {status:true,message:'删除会话成功'};
            }else return { status: false, message: '没有找到符合条件的会话' };
        } catch (err) {
            Log.error('删除数据时出错:', err);
            return {status:false,message:'删除会话时出错'};
        }
    }

    async selectCard(args, event) {
        const { cardId,platform } = args;
        if (platform === 'TelegramK') return { status: false, message: 'TelegramK 已停用，历史数据已保留。' };
        Log.info('卡片切换：',args)
        const cardInfo = await app.sdb.selectOne('cards',{card_id:cardId,platform:platform});
        if (cardInfo) {
            const window = app.viewsMap.get(cardId);
            if (window && !window.webContents.isDestroyed()) {
                if (window.initializing) return {status:false,message:'账号正在连接，请稍候。'};
                this._addListener(window)
                //先修改所有数据状态为false
                await app.sdb.update('cards',{active_status:"false"},{platform:platform})
                await app.sdb.update('cards',{
                    active_status: "true",
                    show_badge:'false',
                    unread_count:0,
                },{card_id:cardId,platform:platform})
                unreadMessageCounter.markRead(cardId);
                return {status:true,message:'切换会话成功'};
            }
            Log.info('创建新会话：',cardId)
            // 创建新会话视图
            const view = this._createWebView(cardId, platform);
            view.initializing = true;
            app.viewsMap.set(cardId, view);
            const id = view.webContents.id
            await app.sdb.update('cards',{active_status: "false"},{platform:platform})
            await app.sdb.update('cards',{
                window_id:id,
                active_status:"true",
                login_state:'connecting',
                online_status:'false',
                show_badge:'false',
                unread_count:0,
            },{card_id:cardId,platform:platform})
            unreadMessageCounter.markRead(cardId);
            try {
                await this._loadConfig(cardId);
                await view.webContents.loadURL(cardInfo.platform_url);
            } catch (error) {
                if (app.viewsMap.get(cardId) === view) this._destroyView(cardId);
                await app.sdb.update('cards',{active_status:'false',login_state:'offline',online_status:'false'},{card_id:cardId});
                throw error;
            }
            view.initializing = false;
            this._addListener(view)
            return {status:true,message:'加载新会话成功'};
        }
        return {status:false,message:'没有找到该会话信息'};
    }
    //初始化卡片，不显示
    async initCard(args, event) {
        const { cardId,platform } = args;
        if (platform === 'TelegramK') return { status: false, message: 'TelegramK 已停用，历史数据已保留。' };
        Log.info('初始化卡片会话：',args)
        const cardInfo = await app.sdb.selectOne('cards',{card_id:cardId,platform:platform});
        if (cardInfo) {
            const window = app.viewsMap.get(cardId);
            if (window && !window.webContents.isDestroyed()) {
                return {status:true,message:'启动会话成功'};
            }
            // 创建新会话视图
            const view = this._createWebView(cardId, platform);
            view.initializing = true;
            app.viewsMap.set(cardId, view);
            const id = view.webContents.id
            await app.sdb.update('cards',{window_id:id,login_state:'connecting',online_status:'false'},{card_id:cardId,platform:platform})
            try {
                await this._loadConfig(cardId);
                await view.webContents.loadURL(cardInfo.platform_url);
            } catch (error) {
                if (app.viewsMap.get(cardId) === view) this._destroyView(cardId);
                await app.sdb.update('cards',{login_state:'offline',online_status:'false'},{card_id:cardId});
                throw error;
            }
            view.initializing = false;
            return {status:true,message:'启动会话成功'};
        }
        return {status:false,message:'找不到该会话信息'};
    }
    async getCards(args, event) {
        const { platform } = args;
        if (platform === 'TelegramK') return [];
        return await app.sdb.select('cards', {platform: platform});
    }

    async saveCardConfig(args, event) {
        const { card_id ,name} = args;
        if (args.proxy_status === 'true' && args.proxy_type !== 'ssh') {
            validateProxy({
                proxyType: args.proxy_type, host: args.proxy_host, port: args.proxy_port,
                username: args.proxy_username, password: args.proxy_password,
            });
        }
        const config = await app.sdb.selectOne('card_config',{card_id:card_id})
        const card = await app.sdb.selectOne('card_config',{card_id:card_id})
        if (config) {
            const count = await app.sdb.update('card_config',args,{card_id:card_id})
            if (name !== undefined && name !== '') {
                await app.sdb.update('cards', {card_name:name},{card_id:card_id})
            }
            if (count >0) {
                return {status:true,message:'保存成功'}
            }else {
                return {status:false,message:'找不到对应配置数据'}
            }
        }
        return {status:false,message:'找不到对应配置数据'}
    }

    async getCardConfig(args, event) {
        const { cardId } = args;
        // 查找数据库中对应的平台和 cardId 的记录
        const data = await app.sdb.selectOne('card_config',{card_id:cardId})
        if (data) {
            return data;
        }else {
            return {}
        }
    }

    async hideAllWindow() {
        app.viewsMap.forEach((view, key) => {
            if (view && !view.webContents.isDestroyed()) {
                view.setVisible(false);
            }
        });
    }
    async logOut(args, event) {
        // 获取主窗口 ID，确保不销毁其 WebContents
        const mainId = Addon.get('window').getMWCid();
        const mainWin = BrowserWindow.fromId(mainId);
        app.viewsMap.forEach((view, key) => {
            this._destroyView(key)
        });
        const cards = await app.sdb.select('cards', {});
        cards.forEach((card) => unreadMessageCounter.markRead(card.card_id));
        await app.sdb.update('cards',{
            show_badge:'false',
            unread_count:0,
            online_status:'false',
            login_state:'offline',
            avatar_url:'',
        },{})
        mainWin.setTitle('seaToolbox')
    }

    async filterNumber(args, event) {
        const { platform, cardId, phoneNumber } = args;
        //查询手机号码是否存在检测记录
        const record = app.sdb.selectOne('number_record',{platform:platform,phone_number:phoneNumber})
        if (record) {
            const data = {platform:platform,cardId:record.card_id,phoneNumber:phoneNumber,phoneStatus:record.phone_status,status:record.status}
            return {status:true,message:'检测成功，存在检测记录',data:data};
        }
        const url = platforms.find(item => item.platform === platform)?.url;
        const view = app.viewsMap.get(cardId);
        // const scriptPath = path.join(__dirname, '../scripts/WhatsAppNumberFilter.js');
        // const scriptCode = fs.readFileSync(scriptPath, 'utf8');
        // 将参数插入到 scriptCode 中
        const scriptCode = `
          (function() {
            const cardId = "${cardId}";
            const phoneNumber = "${phoneNumber}";
            const platform = "${platform}";
        
            // 延时 5 秒执行
            setTimeout(() => {
              // 这里可以执行您的代码，并使用 phoneNumber 和 platform 变量
              const node = document.querySelector("div.x12lqup9.x1o1kx08");
              const result = { phone_status: '', message: '' };
        
              if (node) {
                  result.phone_status = 'false';
                  result.message = node.textContent;
              } else {
                  result.phone_status = 'true';
                  result.message = '号码存在存入数据成功';
              }
        
              // 通过 window.electronAPI 发送结果到主进程
              window.electronAPI.sendFilterNotify({
                cardId: cardId,
                phoneNumber: phoneNumber,
                platform: platform,
                result: result
              });
            }, 5000); // 延迟 5000 毫秒（5 秒）
          })();
        `;
        // 监听网页加载完成事件
        view.webContents.once('did-finish-load', () => {
            view.webContents.executeJavaScript(scriptCode)
        });
        try{
            // 加载目标 URL
            await view.webContents.loadURL(url + `send?phone=${phoneNumber}`);
            return {status:true,message:'加载成功'};
        }catch(e){
            return {status:false,message:`加载地址出现错误：${e.message}`};
        }


    }
    async getPhoneNumberList(args, event) {
        const { platform, cardId } = args;
        try{
            const data = await app.sdb.select('number_record',{platform:platform})
            return {status:true,message:'查询成功',data:data};
        }catch(e){
            return {status:false,message:'查询出错',data:[]}
        }
    }
    async deletePhoneNumber(args, event) {
        const {platform, phoneNumber } = args;
        try{
            await app.sdb.delete('number_record',{platform:platform,phone_number:phoneNumber})
            return {status:true,message:'删除成功'};
        }catch(e){
            return {status:false,message:'删除出错'}
        }
    }
    async sendMessage(args, event) {
        const { platform, cardId, phoneNumber } = args;
        const url = platforms.find(item => item.platform === platform)?.url;
        const view = app.viewsMap.get(cardId);
        try{
            // 加载目标 URL
            await view.webContents.loadURL(url + `send?phone=${phoneNumber}`);
            return {status:true,message:'加载成功'};
        }catch(e){
            return {status:false,message:`加载地址出现错误：${e.message}`};
        }
    }

    _resizeView(mainWin, view) {
        if (mainWin && view) {
            const [width, height] = mainWin.getContentSize();
            view.setBounds({ x: 291, y: 0, width: width - 289, height });
        }
    }
    async _applyProxySettings(webContents, config) {
        if (!webContents) {
            throw new Error('代理会话不可用。');
        }
        if (!config) {
            await webContents.session.closeAllConnections();
            await webContents.session.setProxy({ mode: 'system' });
            return;
        }
        const proxy = validateProxy(config);
        await webContents.session.closeAllConnections();
        if (proxy.direct) {
            await webContents.session.setProxy({ mode: 'direct' });
            return;
        }
        webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
        webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        await webContents.session.setProxy({
            mode: 'fixed_servers', proxyRules: proxy.proxyRules, proxyBypassRules: '<-loopback>',
        });
        if (config.username && config.password) {
            webContents.on('login', (event, request, authInfo, callback) => {
                if (authInfo.isProxy && authInfo.host.toLowerCase() === proxy.host.toLowerCase() && authInfo.port === proxy.port) {
                    event.preventDefault();
                    callback(config.username, config.password);
                }
            });
        }
    }
    _addListener(view) {
        this.hideAllWindow()
        const mainId = Addon.get('window').getMWCid();
        const mainWin = BrowserWindow.fromId(mainId);
        if (view && !view.webContents.isDestroyed()) {
            const [width, height] = mainWin.getContentSize();
            view.setBounds({ x: 291, y: 0, width: width - 289, height });
            mainWin.contentView.addChildView(view);
            mainWin.removeAllListeners('resize');
            mainWin.on('resize', () => this._resizeView(mainWin, view));
            this._resizeView(mainWin, view);
            view.setVisible(true);
            view.webContents.openDevTools()
        }
    }
    _createWebView(cardId, platform) {
        const webPreferences = {
            sandbox: true,
            devTools: false,
            partition: `persist:${cardId}`,
            nodeIntegration: false,
            contextIsolation: true,
        };
        if (platform !== 'Instagram') {
            webPreferences.preload = path.join(__dirname, '../preload/bridge.js');
        }
        const view = new WebContentsView({
            webPreferences,
        });
        if (platform === 'WhatsApp' || platform === 'Instagram') {
            const preload = path.join(__dirname, '../preload/phraseShortcut.js');
            const preloads = view.webContents.session.getPreloads();
            if (!preloads.includes(preload)) view.webContents.session.setPreloads([...preloads, preload]);
        }
        // const mySession = session.fromPartition(`persist:${cardId}`);
        // mySession.webRequest.onCompleted({ urls: ['*://*/*'] }, (details) => {
        //     Log.info('请求 URL:', details.url);
        //     Log.info('请求方法:', details.method);
        //     Log.info('服务器 IP:', details.ip);
        //     Log.info('请求时间戳:', details.timestamp);
        //     Log.info('请求资源类型:', details.resourceType);
        // });
        return view;
    }
    _generateRandomDesktopUA() {
        const browsers = [
            {
                name: 'Chrome',
                versions: Array.from({ length: 31 }, (_, i) => 100 + i), // 生成版本号 100 到 130
                userAgentTemplate: 'Mozilla/5.0 ({os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{version}.0.0.0 Safari/537.36'
            }
        ];

        const operatingSystems = [
            'Windows NT 10.0; Win64; x64',
            'Windows NT 6.1; Win64; x64', // Windows 7
        ];

        // 随机选择浏览器
        const browser = browsers[Math.floor(Math.random() * browsers.length)];
        // 随机选择版本号
        const version = browser.versions[Math.floor(Math.random() * browser.versions.length)];
        // 随机选择操作系统
        const os = operatingSystems[Math.floor(Math.random() * operatingSystems.length)];

        // 使用模板生成 UA 字符串
        return browser.userAgentTemplate.replace('{version}', version).replace('{os}', os);
    }

    async _loadConfig(cardId) {
        const view = app.viewsMap.get(cardId);

        // 检查 view 是否存在
        if (!view || !view.webContents) {
            Log.error('无效的 view 对象，无法加载配置');
            return; // 提前返回，避免后续操作
        }
        // 查询配置信息
        const dbConfig = await app.sdb.selectOne('card_config', { card_id: cardId });

        if (!dbConfig) {
            Log.warn('未找到配置，未进行任何设置');
            return; // 配置未找到，提前返回
        }

        // 将数据库字段映射为代码中使用的字段名
        const config = {
            userAgent: dbConfig.user_agent || null,
            cookie: dbConfig.cookie || null,
            proxyType: dbConfig.proxy_type || null,
            proxyStatus: dbConfig.proxy_status || null,
            host: dbConfig.proxy_host || null,
            port: dbConfig.proxy_port || null,
            username: dbConfig.proxy_username || null,
            password: dbConfig.proxy_password || null
        };

        // 设置 User-Agent
        if (config.userAgent) {
            view.webContents.setUserAgent(config.userAgent);
            Log.info('User-Agent 已设置:', config.userAgent);
        }

        // 设置代理（仅在代理信息完整时）
        if (config.proxyStatus === 'true' && config.proxyType === 'ssh') {
            view.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
            view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
            const sshConfig = sshProxySettings.load(cardId);
            if (!sshConfig) throw new Error('SSH 代理尚未配置，请在账号设置中保存。');
            await view.webContents.session.closeAllConnections();
            const port = await this.sshProxies.start(cardId, sshConfig);
            await view.webContents.session.setProxy({
                mode: 'fixed_servers',
                proxyRules: `socks5://127.0.0.1:${port}`,
                proxyBypassRules: '<-loopback>',
            });
            if (!this.sshProxies.isConnected(cardId)) throw new Error('SSH 代理已断开，请刷新账号重试。');
        } else if (config.proxyStatus === 'true') {
            await this._applyProxySettings(view.webContents, config);
            Log.info('代理配置已应用');
        } else {
            // 如果没有代理信息，则清除代理设置
            await this._applyProxySettings(view.webContents, null);
            Log.info('代理配置已清除');
        }
        if (this.sshBlockedSessions.has(cardId)) {
            view.webContents.session.webRequest.onBeforeRequest(null);
            this.sshBlockedSessions.delete(cardId);
        }

        // 设置 Cookies
        if (config.cookie) {
            this._setCookies(view.webContents, config.cookie);
            Log.info('Cookies 已设置');
        }
    }

    // 示例 _setCookies 方法
    _setCookies(webContents, cookie) {
        const session = webContents.session;
        if (session && cookie) {
            session.cookies.set(cookie)
                .then(() => {
                    Log.info('Cookies 设置成功');
                })
                .catch((error) => {
                    Log.error('设置 Cookies 时出错:', error);
                });
        }
    }

    _destroyView(cardId) {
        let stopTunnel = true;
        try {
            // 从 app.viewsMap 获取 WebContentsView
            const view = app.viewsMap.get(cardId);
            // 检查 view 是否存在且未销毁
            if (view && !view.webContents.isDestroyed()) {
                view.webContents.destroy()
                app.viewsMap.delete(cardId);
                const mainId = Addon.get('window').getMWCid();
                const mainWindow = BrowserWindow.fromId(mainId);
                Log.info('mainId:', mainId);
                if (mainWindow) mainWindow.contentView.removeChildView(view);
            } else {
                app.viewsMap.delete(cardId);
                console.warn(`未找到 cardId 为 ${cardId} 的有效视图或视图已被销毁`);
            }
        } catch (error) {
            console.error(`销毁 WebContentsView 时出错: ${error.message}`);
            const view = app.viewsMap.get(cardId);
            if (view && !view.webContents.isDestroyed() && this.sshProxies.entries.has(cardId)) {
                try {
                    view.webContents.session.webRequest.onBeforeRequest((_details, callback) => callback({ cancel: true }));
                    this.sshBlockedSessions.add(cardId);
                    void view.webContents.session.closeAllConnections().catch(() => {
                        Log.error('SSH 视图销毁失败后关闭网络连接失败。');
                    });
                } catch {
                    stopTunnel = false;
                    Log.error('无法安全关闭 SSH 视图，保持隧道运行以防止直连。');
                }
            }
        } finally {
            if (stopTunnel) this.sshProxies.stop(cardId);
        }
    }

    _getSystemLanguage() {
        // 使用环境变量 `LANG` 来获取系统语言（在 Linux 和 macOS 上适用）
        if (process.env.LANG) {
            return process.env.LANG.split('.')[0]; // `LANG` 格式可能是 `en_US.UTF-8`
        }

        // 使用 `Intl.DateTimeFormat` 获取系统区域设置（适用于跨平台）
        return Intl.DateTimeFormat().resolvedOptions().locale;
    }

}

WindowService.toString = () => '[class WindowService]';
module.exports = WindowService;
