const { Application } = require('ee-core');
const Log = require('ee-core/log');
const Services = require('ee-core/services');
const { app, BrowserWindow, WebContentsView,webContents ,ipcMain} = require('electron');
const request = require('./utils/request'); // 导入工具类
const path = require('path');
const fs = require('fs');
const {translateText,getLanguages,isConfigured,isOfflineAvailable} = require('./api/index')
const translationSettings = require('./utils/translationSettings')
const sshProxySettings = require('./utils/sshProxySettings')
const { testProxy } = require('./utils/proxyDiagnostic')
const phraseStore = require('./utils/phraseStore')
const phraseAccess = require('./utils/phraseAccess')
const { unreadMessageCounter } = require('./utils/unreadMessageCounter')
const { recordCustomer } = require('./utils/customerTracking')
const { migrateTelegramK } = require('./utils/telegramKMigration')
const Addon = require("ee-core/addon");
const Storage = require("ee-core/storage");
const Database = require('./utils/DatabaseUtils');
class Index extends Application {
  constructor() {
    super();
    app.sdb = new Database();
    app.viewsMap = new Map();
    this.databaseReady = this.initializeDatabase()
  }

  /**
   * core app have been loaded
   */
  async ready () {
    // do some things

  }
  async initializeDatabase() {
    // 定义表结构
    const tables = {
      'cards': {
        columns: {
          card_id: 'TEXT PRIMARY KEY',
          platform: 'TEXT',
          platform_url: 'TEXT',
          card_name: 'TEXT',
          avatar_url: 'TEXT',
          window_id: 'INTEGER',
          active_status: 'TEXT',
          online_status: 'TEXT',
          login_state: 'TEXT',
          show_badge: 'TEXT',
          unread_count: 'INTEGER DEFAULT 0',
        },
        constraints: []
      },
      'card_config': {
        columns: {
          card_id: 'TEXT PRIMARY KEY',
          name: 'TEXT',
          user_agent: 'TEXT',
          cookie: 'TEXT',
          proxy_status: 'TEXT',
          proxy_type: 'TEXT',
          proxy_host: 'TEXT',
          proxy_port: 'TEXT',
          proxy_username: 'TEXT',
          proxy_password: 'TEXT',
        },
        constraints: []
      },
      'number_record': {
        columns: {
          card_id: 'TEXT',          // 会话ID
          platform: 'TEXT',          // 平台
          phone_number: 'TEXT',      // 号码
          phone_status: 'TEXT',      // 手机号码状态
          message: 'TEXT',           // 日志信息
          status: 'TEXT'             // 检测状态
        },
        constraints: [
          'PRIMARY KEY(phone_number)',               // 主键
          'UNIQUE(phone_number, platform)'           // 复合唯一约束
        ]
      },
      'user_portrait': {
        columns: {
          card_id: 'TEXT',          // 会话ID
          platform: 'TEXT',          // 平台
          nickname: 'TEXT',          // 昵称
          phone_number: 'TEXT',      // 手机号码
          country: 'TEXT',      // 国家
          gender: 'TEXT',           // 性别
          notes: 'TEXT',            // 备注
          created_at: 'TEXT'        // 本地首次建档时间；旧档案保持为空
        },
        constraints: [
          'PRIMARY KEY(phone_number)',               // 主键
          'UNIQUE(phone_number, platform)'           // 复合唯一约束
        ]
      },
      'follow_up_record': {
        columns: {
          card_id: 'TEXT',          // 会话ID
          platform: 'TEXT',          // 平台
          phone_number: 'TEXT',      // 手机号码
          time: 'TEXT',      // 时间
          content: 'TEXT',           // 内容
        },
        constraints: [
          'PRIMARY KEY(phone_number)',               // 主键
          'UNIQUE(phone_number, platform)'           // 复合唯一约束
        ]
      }
    };

    // 同步每个表的结构
    for (const [tableName, { columns, constraints }] of Object.entries(tables)) {
      await app.sdb.syncTableStructure(tableName, columns, constraints);
    }

    app.sdb.db.exec(`CREATE TABLE IF NOT EXISTS customer_first_seen (
      platform TEXT NOT NULL, card_id TEXT NOT NULL, customer_id TEXT NOT NULL,
      first_seen_at TEXT NOT NULL, PRIMARY KEY (platform, card_id, customer_id)
    ); CREATE TABLE IF NOT EXISTS customer_tracking_meta (
      key TEXT PRIMARY KEY, value TEXT NOT NULL
    );`);
    app.sdb.db.prepare("INSERT OR IGNORE INTO customer_tracking_meta (key, value) VALUES ('started_at', ?)")
      .run(new Date().toISOString());
    app.telegramKMigration = migrateTelegramK(app.sdb.db);
    console.log("所有表结构同步完成");
  }

  /**
   * electron app ready
   */
  async electronAppReady () {
    // do some things

  }

  /**
   * main window have been loaded
   */
  async windowReady () {
    await this.databaseReady;
    const customerTrackingStartedAt = Date.now();
    // do some things
    // 延迟加载，无白屏
    const winOpt = this.config.windowsOption;
    if (winOpt.show === false) {
      const win = this.electron.mainWindow;
      win.once('ready-to-show', () => {
        win.show();
      })
    }
    //设置所有平台账号登录状态为false
    app.sdb.update('cards',{
      online_status:'false',
      login_state:'offline',
      avatar_url:'',
      show_badge:'false',
      unread_count:0,
    },{})
    ipcMain.handle('language-list', async (event) => {
      return getLanguages()
    });
    ipcMain.handle('translate-text', async (event, args) => {
      const {text,local,target} = args
      return translateText(text,local,target)
    });
    const assertMainWindowSender = (event) => {
      const mainId = Addon.get('window').getMWCid();
      const mainWindow = BrowserWindow.fromId(mainId);
      if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
        throw new Error('只有桌面端设置页面可以管理翻译服务。');
      }
    };
    const assertPhraseManager = (event) => {
      const mainId = Addon.get('window').getMWCid();
      sshProxySettings.assertTrustedSender(event, BrowserWindow.fromId(mainId));
    };
    ipcMain.handle('phrase-list', (event) => {
      assertPhraseManager(event);
      return phraseStore.list();
    });
    ipcMain.handle('phrase-save', (event, entries) => {
      assertPhraseManager(event);
      return phraseStore.save(entries);
    });
    ipcMain.on('phrase-shortcut-lookup', (event, number) => {
      try {
        event.returnValue = phraseAccess.lookup(event, number, app.viewsMap, app.sdb, phraseStore);
      } catch {
        Log.error('话术读取失败，请在记事本中检查本地数据。');
        event.returnValue = null;
      }
    });
    ipcMain.handle('translation-status', (event) => {
      assertMainWindowSender(event);
      return { ...translationSettings.getStatus(), configured: isConfigured(), offlineAvailable: isOfflineAvailable() };
    });
    ipcMain.handle('translation-configured', () => isConfigured());
    const assertSshSettingsSender = (event) => {
      const mainId = Addon.get('window').getMWCid();
      sshProxySettings.assertTrustedSender(event, BrowserWindow.fromId(mainId));
    };
    ipcMain.handle('ssh-proxy-status', async (event, cardId) => {
      assertSshSettingsSender(event);
      if (!await app.sdb.selectOne('cards', { card_id: cardId })) throw new Error('账号不存在。');
      return sshProxySettings.status(cardId);
    });
    ipcMain.handle('ssh-proxy-save', async (event, { cardId, settings, fingerprintConfirmed } = {}) => {
      assertSshSettingsSender(event);
      if (!await app.sdb.selectOne('cards', { card_id: cardId })) throw new Error('账号不存在。');
      if (fingerprintConfirmed !== true) throw new Error('请先独立核对并确认主机指纹。');
      sshProxySettings.save(cardId, settings);
      return sshProxySettings.status(cardId);
    });
    ipcMain.handle('proxy-test', async (event, cardId) => {
      assertSshSettingsSender(event);
      if (!await app.sdb.selectOne('cards', { card_id: cardId })) throw new Error('账号不存在。');
      const config = await app.sdb.selectOne('card_config', { card_id: cardId });
      if (!config) throw new Error('账号代理配置不存在。');
      const ssh = config.proxy_status === 'true' && config.proxy_type === 'ssh'
        ? sshProxySettings.load(cardId) : null;
      return testProxy(config, ssh);
    });
    ipcMain.handle('online-notify', async (event, args) => {
      const {platform,avatarUrl} = args;
      const allowedLoginStates = ['connecting', 'awaiting_login', 'connected', 'offline'];
      const loginState = allowedLoginStates.includes(args.loginState)
        ? args.loginState
        : args.online === true
          ? 'connected'
          : 'offline';
      if (typeof platform !== 'string' || platform === '') {
        return { status: false, message: '无效的平台登录状态。' };
      }
      // 获取发送消息的渲染进程的 webContents 对象
      const senderWebContents = event.sender;
      const processId = senderWebContents.id;
      const mainId = Addon.get('window').getMWCid();
      const mainWin = BrowserWindow.fromId(mainId);
      if (mainWin && mainWin.webContents) {
        const card = await app.sdb.selectOne('cards',{window_id:processId})
        if (card) {
          if (card.platform !== platform) {
            return { status: false, message: '平台与当前会话不匹配。' };
          }
          const cardId = card.card_id;
          const onlineStatus = String(loginState === 'connected');
          if (card.login_state !== loginState || card.online_status !== onlineStatus) {
            await app.sdb.update('cards', {
              online_status: onlineStatus,
              login_state: loginState,
              avatar_url: loginState === 'connected' ? (avatarUrl || '') : '',
            }, { platform: platform, card_id: cardId });
            mainWin.webContents.send('online-notify', {
              cardId,
              onlineStatus: onlineStatus === 'true',
              loginState,
              avatarUrl: loginState === 'connected' ? (avatarUrl || '') : '',
            });
            Log.info(`登录状态发生改变已发送给渲染程序`);
          }
        }
        return {status:true,message:'状态修改成功！'}
      } else {
        return {status:false,message:'未找到的渲染进程！'};
      }
    });
    // 接收渲染进程发送的 IPC 消息，并执行 JS 操作
    ipcMain.on('execute-js-operation', async (event,url) => {
      const platforms = app.platforms ?? []
      try {
        // 获取发送该消息的渲染进程的 webContents
        const senderWebContents = event.sender;
        const fileName = platforms.find(item => item.url === url)?.platform;
        Log.info('fileName:', fileName,' url:',url);
        if (fileName) {
          // 获取要执行的 JavaScript 文件内容
          const scriptPath = path.join(__dirname, 'scripts', `${fileName}.js`);
          const scriptContent = fileName === 'WhatsApp'
            ? `${fs.readFileSync(path.join(__dirname, 'scripts', 'whatsappAutoTranslation.js'), 'utf-8')}\n${fs.readFileSync(path.join(__dirname, 'scripts', 'whatsappWindowsBanner.js'), 'utf-8')}\n${fs.readFileSync(scriptPath, 'utf-8')}`
            : fs.readFileSync(scriptPath, 'utf-8');
          // 在发送该消息的渲染进程中执行 JavaScript
          await senderWebContents.executeJavaScript(scriptContent);
          Log.info('脚本已成功在渲染进程中执行');
        }else {
          Log.error('没有找到该地址对应的js代码：',url)
        }
      } catch (error) {
        Log.error('执行脚本时出错:', error);
      }
    });
    ipcMain.on('message-notify', async (event,args) => {
      // 获取发送消息的渲染进程的 webContents 对象
      const senderWebContents = event.sender;
      const processId = senderWebContents.id;
    });
    // 监听来自渲染进程的 `号码过滤` 事件
    ipcMain.on('filter-notify', (event, data) => {
      // 处理接收到的数据
      Log.info("接收到的网页数据:", data);
      const {cardId,phoneNumber,platform,result:{ phone_status, message }} = data;
      // 写入数据库
      app.sdb.insert('number_record',{card_id:cardId,phone_number:phoneNumber,platform:platform,phone_status:phone_status,message:message,status:'true'});
      const mainId = Addon.get('window').getMWCid();
      const mainWin = BrowserWindow.fromId(mainId);
      if (mainWin && mainWin.webContents) {
        mainWin.webContents.send('number_filter-notify',data)
        Log.info('号码过滤消息推送成功：')
      }
    });
    ipcMain.handle('new-message-notify', (event, data) => {
      const {platform} = data;
      // 获取发送消息的渲染进程的 webContents 对象
      const senderWebContents = event.sender;
      const processId = senderWebContents.id;
      const card = app.sdb.selectOne('cards',{window_id:processId,platform:platform})
      // 处理接收到的数据
      Log.info("收到新消息:", platform,processId);
      if (!card) return;
      if (card.platform === 'WhatsApp' && event.senderFrame === event.sender.mainFrame) {
        try {
          const senderUrl = new URL(event.senderFrame.url);
          if (senderUrl.protocol === 'https:' && senderUrl.hostname === 'web.whatsapp.com') {
            recordCustomer(app.sdb.db, card, data, customerTrackingStartedAt);
          }
        } catch (error) {
          Log.error('客户统计处理失败。', error.message);
        }
      }
      let unreadCount;
      if (platform === 'WhatsApp') {
        const result = unreadMessageCounter.record({
          cardId: card.card_id,
          messageId: data.messageId,
          direction: data.direction,
          isSystem: data.isSystem,
          isActive: card.active_status === 'true',
          currentUnreadCount: card.unread_count,
        });
        if (!result.counted) return;
        unreadCount = result.unreadCount;
        app.sdb.update('cards', {
          show_badge: 'true',
          unread_count: unreadCount,
        }, {card_id:card.card_id,active_status:"false"});
      } else {
        app.sdb.update('cards',{show_badge:'true'},{card_id:card.card_id,active_status:"false"});
      }
      const mainId = Addon.get('window').getMWCid();
      const mainWin = BrowserWindow.fromId(mainId);
      if (mainWin && mainWin.webContents) {
        mainWin.webContents.send('new-message-notify', {
          cardId:card.card_id,
          platform:card.platform,
          unreadCount,
        })
        Log.info('新消息提醒推送成功：')
      }
    });
    //用户画像按钮监听
    ipcMain.handle('show-user-portrait-panel', async (event, data) => {
      const {platform, phone_number} = data;
      if (phone_number==='' || phone_number===undefined) return;
      // 获取发送消息的渲染进程的 webContents 对象
      const senderWebContents = event.sender;
      const processId = senderWebContents.id;
      const card = app.sdb.selectOne('cards', {window_id: processId, platform: platform})
      if (!card) return;
      const mainId = Addon.get('window').getMWCid();
      const mainWin = BrowserWindow.fromId(mainId);
      if (mainWin && mainWin.webContents) {
        //构建数据
        const args = {card_id: card.card_id, platform: card.platform,phone_number:phone_number};
        const result = await Services.get('user').getUserPortrait(args)
        mainWin.webContents.send('open-user-portrait', result)
      }
    });
    if (app.isPackaged && process.env.SEATOOLBOX_OFFLINE_SMOKE === '1') {
      require('./test/packagedOfflineSmoke').runPackagedOfflineSmoke()
        .catch((error) => Log.error('离线翻译烟测失败：', error.message))
        .finally(() => app.quit());
    }
    if (app.isPackaged && process.env.SEATOOLBOX_PHRASE_SMOKE === '1') {
      require('./test/packagedPhraseSmoke').runPackagedPhraseSmoke()
        .catch((error) => Log.error('话术烟测失败：', error.message))
        .finally(() => app.quit());
    }
  }
  /**
   * before app close
   */
  async beforeClose () {
    // do some things

  }


}
Index.toString = () => '[class Index]';
module.exports = Index;
