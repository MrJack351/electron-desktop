// 使用 CommonJS 语法
const { contextBridge, ipcRenderer } = require('electron');

// 在 contextBridge 中暴露 API 给渲染进程
contextBridge.exposeInMainWorld('electronAPI', {
  // 号码过滤通知
  sendFilterNotify: (data) => {
    ipcRenderer.send('filter-notify', data);
  },
  // 暴露通知函数，使用 Bulma 样式
  showNotification: ({ message = '默认通知', type = 'is-info' }) => {
    const allowedTypes = ['is-info', 'is-success', 'is-warning', 'is-danger'];
    const notification = document.createElement('div');
    notification.classList.add('notification', allowedTypes.includes(type) ? type : 'is-info');

    const closeButton = document.createElement('button');
    closeButton.className = 'delete';
    const messageNode = document.createElement('span');
    messageNode.textContent = String(message);
    notification.append(closeButton, messageNode);

    // 设置通知的基本样式和动画
    Object.assign(notification.style, {
      position: 'fixed',
      top: '20px',
      right: '20px',
      zIndex: '9999',
      width: '320px',
      opacity: '0', // 初始透明度
      transform: 'translateY(-20px)', // 初始位移
      transition: 'opacity 0.4s ease, transform 0.4s ease', // 动画效果
    });

    // 将通知元素添加到页面中
    document.body.appendChild(notification);

    // 显示通知的动画效果
    setTimeout(() => {
      notification.style.opacity = '1';
      notification.style.transform = 'translateY(0)';
    }, 10);

    // 添加关闭按钮的事件
    closeButton.addEventListener('click', () => {
      notification.style.opacity = '0';
      notification.style.transform = 'translateY(-20px)';
      setTimeout(() => {
        notification.remove();
      }, 400);
    });

    // 自动移除通知
    setTimeout(() => {
      notification.style.opacity = '0';
      notification.style.transform = 'translateY(-20px)';
      setTimeout(() => {
        notification.remove();
      }, 400);
    }, 3000); // 通知显示3秒后消失
  },
  languageList: () => {
    return ipcRenderer.invoke('language-list');
  },
  translationConfigured: () => {
    return ipcRenderer.invoke('translation-configured');
  },
  translateText: (args) => {
    return ipcRenderer.invoke('translate-text', args);
  },
  onTranslationCredentialsChanged: (callback) => {
    if (typeof callback !== 'function') {
      throw new TypeError('callback must be a function');
    }
    const listener = () => callback();
    ipcRenderer.on('translation-credentials-changed', listener);
    return () => ipcRenderer.removeListener('translation-credentials-changed', listener);
  },
  sendMsg: (args) => {
    return ipcRenderer.invoke('online-notify', args);
  },
  newMsgNotify: (args) => {
    return ipcRenderer.invoke('new-message-notify', args);
  },
  //打开用户画像弹窗
  showUserPortraitPanel: (args) => {
    return ipcRenderer.invoke('show-user-portrait-panel', args);
  }

});

// 在页面加载完成时发送消息，包括当前页面的 URL
window.addEventListener('load', () => {
  const currentURL = window.location.href;
  //执行对应平台的js代码
  ipcRenderer.send('execute-js-operation', currentURL);
  // window.electron.ipcRenderer.on('show-notify', async (event, args) => {
  //   const {type,message} = args;
  //   window.electron.showNotification(message, 'is-'+type);
  // });
});

