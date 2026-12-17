<script setup>
import {onMounted, onUnmounted, reactive, ref, watch} from 'vue';
import { Refresh, Close,Delete,Setting ,Plus,User, Edit, SwitchButton,Select} from '@element-plus/icons-vue';
import importSvg from '@/assets/svgs/import.svg';
import userportrait from '@/assets/svgs/userportrait.svg';
import { nanoid } from 'nanoid'; // 用于生成唯一 ID
import { ipc } from '@/utils/ipcRenderer';
import { ElMessage } from 'element-plus';
import ContactImporter from '../components/ContactImporter.vue';
import UserPortrait from '../components/UserPortrait.vue';
const addLoading = ref(false)
const activeButtonLoading = ref(false)
const proxyTestLoading = ref(false)
const configForm = reactive({
  cardId: '',         // 对应数据库的 `card_id`
  name: '',           // 对应数据库的 `name`
  userAgent: '',      // 对应数据库的 `user_agent`
  cookie: '',         // 对应数据库的 `cookie`
  proxyStatus: '',   // 对应数据库的 `proxy_status`
  proxy: '',          // 对应数据库的 `proxy_type`
  host: '',           // 对应数据库的 `proxy_host`
  port: '',           // 对应数据库的 `proxy_port`
  username: '',       // 对应数据库的 `proxy_username`
  password: ''        // 对应数据库的 `proxy_password`
});
const sshForm = reactive({
  fingerprint: '',
  password: '',
  requiresPassword: false,
  confirmed: false,
});
const jsCode = ref('')
const executeCode = (card)=>{
  const args = {cardId:card.cardId,code:jsCode.value};
  ipc.invoke(ipcApiRoute.executeJavaScript, args).then(res => {
    console.log(res)
  })
}
const settingPanel = ref(false)
const importPanel = ref(false)
const userPortraitPanel = ref(false)
const userPortraitPanelData = ref({})
const importPanelData = ref({})
// 接收父组件传入的标题
const props = defineProps({
  title: {
    type: String,
    required: true,
  },
});

const whatsappStatusLabels = {
  connecting: '连接中',
  awaiting_login: '等待扫码',
  connected: '已连接',
  offline: '未启动',
};
function getCardStatusLabel(card) {
  if (props.title === 'Instagram') return '登录状态请查看网页';
  if (props.title !== 'WhatsApp') return card.online_status === 'true' ? '在线' : '未登录';
  return whatsappStatusLabels[card.login_state]
    || (card.online_status === 'true' ? '已连接' : '尚未登录');
}
function getUnreadCount(card) {
  const count = Number(card.unread_count);
  return Number.isSafeInteger(count) && count > 0 ? count : 0;
}

// 存储会话列表和当前选中的卡片索引
const conversations = reactive([]);
const selectedCardIndex = ref(null);
// 定义通信频道，即路由
const ipcApiRoute = {
  getSessions: 'controller.window.getSessions',
  addSession: 'controller.window.addSession',
  deleteSession: 'controller.window.deleteSession',
  refreshSession: 'controller.window.refreshSession',
  selectSession: 'controller.window.selectSession',
  initSession: 'controller.window.initSession',
  addConfigInfo: 'controller.window.addConfigInfo',
  getConfigInfo: 'controller.window.getConfigInfo',
  executeJavaScript: 'controller.window.executeJavaScript',
  hideWindow: 'controller.window.hideWindow',
};


onMounted(async () => {
  ipc.on('online-notify', handleOnlineNotify);
  ipc.on('new-message-notify', handleNewMessageNotify);
  ipc.on('ssh-proxy-disconnected', handleSshDisconnect);
  await getAllSessions();
});

function handleSshDisconnect(_event, data) {
  if (conversations.some((card) => card.card_id === data?.cardId)) {
    ElMessage.error('SSH 代理已断开，连接已阻止。请刷新账号以重新连接。');
  }
}
function handleOnlineNotify(_event, _args) {
  void getAllSessions();
}

function handleNewMessageNotify(_event, data) {
  if (data?.platform !== props.title) return;
  const card = conversations.find((item) => item.card_id === data.cardId);
  if (card && Number.isSafeInteger(data.unreadCount)) {
    card.unread_count = data.unreadCount;
    card.show_badge = data.unreadCount > 0 ? 'true' : 'false';
    return;
  }
  void getAllSessions();
}

onUnmounted(() => {
  ipc.removeListener('online-notify', handleOnlineNotify);
  ipc.removeListener('new-message-notify', handleNewMessageNotify);
  ipc.removeListener('ssh-proxy-disconnected', handleSshDisconnect);
});
// 监听 conversations 数组的变化
watch(conversations, () => {
  const selectedCard = conversations.find(card => card.active_status==='true');
  if (selectedCard) {

  } else {
    // 如果没有选中的卡片，执行隐藏窗体的逻辑
    console.log('没有选中卡片，设置窗体全部隐藏');
    ipc.invoke(ipcApiRoute.hideWindow);
  }
}, { deep: true });
// 获取所有会话数据
async function getAllSessions() {
  await ipc.invoke(ipcApiRoute.getSessions, { platform: props.title }).then((res) => {
    if (res) {
      conversations.splice(0, conversations.length, ...res.data)
      // console.log(conversations)
      setActiveStatus(); // 检查并设置激活状态
    }
  });
}
// 设置选中的卡片索引
function setActiveStatus() {
  const activeCardIndex = conversations.findIndex((card) => card.active_status==='true');
  selectedCardIndex.value = activeCardIndex !== -1 ? activeCardIndex : null;
  const configuredCard = conversations.find((card) => card.card_id === configForm.card_id);
  if (configuredCard) {
    ipc.invoke(ipcApiRoute.selectSession, {cardId:activeCard.card_id,platform:props.title}).then(res => {
      // getAllSessions()
    })
  } else {
    ElMessage.error('找不到当前账号，无法保存设置。');
  }
}
const cancelClick = ()=>{
  settingPanel.value = false;
}
// 添加新会话
function addConversation() {
  addLoading.value = true;
  const id = nanoid();
  const card = {
    card_id: id,
    online: false,
    activeStatus: false, // 初始为未选中
  };
  const args = {
    activeStatus: false,
    cardId: id,
    title: card.title,
    online: card.online,
    platform: props.title,
  };
  ipc.invoke(ipcApiRoute.addSession, args).then(async (res) => {
    if (res.status) {
      await getAllSessions();
    } else {
      ElMessage.error(res.message || '创建会话失败');
    }
  }).catch((error) => {
    ElMessage.error(error.message || '创建会话失败');
  }).finally(() => {
    addLoading.value = false;
  })
}
// 控制并发数的辅助函数
const asyncPool = async (poolLimit, array, iteratorFn) => {
  const ret = []; // 存储所有任务的结果
  const executing = []; // 当前正在执行的任务

  for (const item of array) {
    const p = Promise.resolve().then(() => iteratorFn(item)); // 创建一个新的任务
    ret.push(p); // 保存这个任务的结果

    // 如果任务数达到了并发上限，则等待一个任务完成
    if (poolLimit <= array.length) {
      const e = p.then(() => executing.splice(executing.indexOf(e), 1));
      executing.push(e);
      if (executing.length >= poolLimit) {
        await Promise.race(executing); // 等待最先完成的任务
      }
    }
  }

  return Promise.all(ret); // 等待所有任务完成
};

// 打开所有会话（限制每次并发 5 个）
const openAll = async () => {
  activeButtonLoading.value = true;

  // 定义每个会话初始化的操作
  const initSessionForCard = async (card) => {
    // 设置 card 状态为加载中
    card.loading = true;

    try {
      // 调用 initSession 初始化会话
      const res = await ipc.invoke(ipcApiRoute.initSession, { platform: props.title, cardId: card.card_id });

      // 根据返回结果更新 card 状态
      if (res.status) {
        console.log(`会话 ${card.card_id} 初始化成功:`, res.message);
      } else {
        console.warn(`会话 ${card.card_id} 初始化失败:`, res.message);
      }
    } catch (error) {
      // 处理调用失败的情况
      console.error(`会话 ${card.card_id} 初始化过程中出错:`, error.message);
    } finally {
      // 无论成功还是失败，都将 card 状态设置为非加载中
      card.loading = false;
    }
  };

  // 使用 asyncPool 函数限制并发数为 5
  await asyncPool(5, conversations, initSessionForCard);

  // 所有会话初始化完毕，关闭按钮的加载状态
  activeButtonLoading.value = false;
};

// 选择卡片
function selectCard(index, card) {
  card.show_badge = 'false'
  card.unread_count = 0
  return new Promise((resolve) => {
    // 如果当前卡片已被选中，则直接返回
    if (card.active_status === 'true') {
      resolve();
      return;
    }
    // 设置当前卡片的加载状态
    card.loading = true;

    // 清除所有卡片的选中状态
    conversations.forEach((c) => (c.active_status = 'false'));

    // 设置当前卡片为选中状态
    card.active_status = 'true';

    // 更新选中的卡片索引
    selectedCardIndex.value = index;

    // 通过 IPC 调用 selectSession 接口以更新选中的会话状态
    ipc.invoke(ipcApiRoute.selectSession, { cardId: card.card_id, platform: props.title })
        .then((res) => {
          // 若响应成功，则取消卡片的加载状态
          if (res.status) {
            card.loading = false;
          } else {
            card.loading = false;
            ElMessage.error(res.message || '打开会话失败');
            void getAllSessions();
          }
          resolve();
        })
        .catch((error) => {
          // 若出现错误，记录日志并取消加载状态
          console.error('选择卡片时出错:', error);
          card.loading = false;
          ElMessage.error('打开会话失败，请检查网络后重试。');
          void getAllSessions();
          resolve();
        });
  });
}
const confirmClick = async () => {
  const activeCard = conversations.find((card) => card.active_status==='true');
  if (activeCard) {
    if (configForm.proxyStatus === 'true' && configForm.proxy === 'ssh') {
      try {
        await ipc.invoke('ssh-proxy-save', {
          cardId: configForm.card_id,
          fingerprintConfirmed: sshForm.confirmed,
          settings: {
            host: configForm.host, port: configForm.port, username: configForm.username,
            authType: 'password', fingerprint: sshForm.fingerprint,
            password: sshForm.password,
          },
        });
      } catch (error) {
        ElMessage.error(error?.message || '无法安全保存 SSH 设置。');
        return;
      } finally {
        sshForm.password = '';
      }
    }
    // 将 `configForm` 对象的字段映射为数据库字段名的对象
    const args = {
      card_id: configForm.card_id,                    // 对应数据库的 `card_id`
      name: configForm.name,                         // 对应数据库的 `name`
      user_agent: configForm.userAgent,              // 对应数据库的 `user_agent`
      cookie: configForm.cookie,                     // 对应数据库的 `cookie`
      proxy_status: configForm.proxyStatus || '',            // 对应数据库的 `proxy_status`
      proxy_type: configForm.proxy || '',            // 对应数据库的 `proxy_type`
      proxy_host: configForm.host || '',             // 对应数据库的 `proxy_host`
      proxy_port: configForm.port || '',             // 对应数据库的 `proxy_port`
      proxy_username: configForm.username || '',     // 对应数据库的 `proxy_username`
      proxy_password: configForm.proxy === 'ssh' ? '' : configForm.password || ''
    };
    // 调用 ipc.invoke 并传入转换后的参数
    try {
      const res = await ipc.invoke(ipcApiRoute.addConfigInfo, args);
      if (!res.status) throw new Error(res.message || '保存配置失败。');
      settingPanel.value = false;
      ElMessage.success('保存成功，请刷新账号以应用代理设置。');
      await getAllSessions();
    } catch (error) {
      ElMessage.error(error?.message || '保存配置失败。');
    }
  }
};
async function testSavedProxy() {
  proxyTestLoading.value = true;
  try {
    const result = await ipc.invoke('proxy-test', configForm.card_id);
    if (result.exitIp && result.siteReachable) {
      ElMessage.success(`代理出口 IP：${result.exitIp}；WhatsApp 网站可访问。`);
    } else if (result.exitIp) {
      ElMessage.warning(`代理出口 IP：${result.exitIp}；WhatsApp 网站不可达或未确认。`);
    } else {
      ElMessage.warning('代理已连接 WhatsApp，但 ipify 查询失败，出口 IP 未知。');
    }
  } catch (error) {
    ElMessage.error(error?.message || '代理检测失败。');
  } finally {
    proxyTestLoading.value = false;
  }
}
// 处理设置按钮点击
function handleSetting(card) {
  settingPanel.value = true
  Object.assign(sshForm, { fingerprint: '', password: '', requiresPassword: false, confirmed: false });
  const args = { cardId: card.card_id};
  const fieldMapping = {
    card_id: card.card_id,
    name: 'name',
    user_agent: 'userAgent',
    cookie: 'cookie',
    proxy_status: 'proxyStatus',
    proxy_type: 'proxy',
    proxy_host: 'host',
    proxy_port: 'port',
    proxy_username: 'username',
    proxy_password: 'password'
  };
  ipc.invoke(ipcApiRoute.getConfigInfo, args).then((res) => {
    if (res.status) {
      // 根据字段映射进行赋值
      for (const key in fieldMapping) {
        if (res.data.hasOwnProperty(key)) {
          const formField = fieldMapping[key];
          configForm[formField] = res.data[key];
        }
      }
      configForm['card_id'] = card.card_id;
      if (configForm.proxy === 'ssh') {
        ipc.invoke('ssh-proxy-status', card.card_id).then((status) => {
          if (status.configured) {
            sshForm.fingerprint = status.fingerprint;
            sshForm.requiresPassword = status.requiresPassword;
          }
        }).catch(() => ElMessage.error('无法读取 SSH 配置。'));
      }
    }
  });
}
// 导入联系人被点击
function importContacts(card) {
  importPanel.value = true
  const platform = card.platform;
  const cardId = card.card_id;
  importPanelData.value = {platform, cardId};
}
// 用户画像按钮被点击
function userPortrait(card) {
  userPortraitPanel.value = true
  const platform = card.platform;
  const cardId = card.card_id;
  userPortraitPanelData.value = {platform, cardId};
}
// 处理刷新按钮点击
async function handleRefresh(card) {
  card.loading = true;
  const args = { cardId: card.card_id, platform: props.title };
  ipc.invoke(ipcApiRoute.refreshSession, args).then(res =>{
    if (res.status) {
      card.loading = false;
      console.log('刷新成功：',res)
    }else {
      console.log('刷新失败：',res)
      card.loading = false;
    }
  })
}

// 处理关闭按钮点击
function handleClose(card) {
  card.loading = true;
  ipc.invoke(ipcApiRoute.deleteSession, { platform: props.title, cardId: card.card_id }).then((res) => {
    if (res.status) {
      card.loading = false;
    }
    // 使用 reactive 数组时，直接操作即可，不需要 .value
    conversations.splice(0, conversations.length, ...conversations.filter((c) => c.card_id !== card.card_id));
    setActiveStatus(); // 更新选中状态
    // ipc.send('receive-notify', { type: 'success', message: '删除成功!' });
  });
}
</script>
<template>
  <div class="sidebar">
    <!-- 顶部标题和按钮 -->
    <div class="header">
      <el-row>
        <el-col :span="24">
          <p>{{ title + ` 会话数量:${conversations.length}` }}</p>
        </el-col>
      </el-row>
      <el-row>
        <el-col :span="12">
          <el-button :loading="addLoading" size="default" @click="addConversation" type="primary">
            新建会话
            <el-icon class="el-icon--left"><Plus /></el-icon>
          </el-button>
        </el-col>
        <el-col :span="12">
          <el-button :loading="activeButtonLoading" size="default" @click="openAll" type="success">
            一键启动
            <el-icon class="el-icon--left"><SwitchButton/></el-icon>
          </el-button>
        </el-col>
      </el-row>

    </div>
    <!-- 会话列表 -->
    <div class="conversation-list">
      <el-card
          :body-style="{ padding: '10px 10px 0', height: '80px' }"
          shadow="never"
          v-for="(card, index) in conversations"
          :key="card.card_id"
          :class="{ 'selected-card': card.active_status === 'true', 'loading-card': card.loading }"
          class="conversation-card"
          v-loading="card.loading ?? false"
          @click="!card.loading && selectCard(index, card)"
      >
        <!-- 状态和用户信息 -->
        <div class="status">
          <span class="status-label" :class="{ 'online-status': card.online_status === 'true', 'connecting-status': card.login_state === 'connecting' || card.login_state === 'awaiting_login' }">
            {{ getCardStatusLabel(card) }}
          </span>
        </div>
        <div class="card-header">
          <el-badge
              style="margin-right: 10px"
              :value="getUnreadCount(card) || undefined"
              :max="99"
              :is-dot="getUnreadCount(card) === 0 && card.show_badge === 'true'"
              :hidden="getUnreadCount(card) === 0 && card.show_badge !== 'true'"
              type="danger"
          >
            <el-avatar v-if="card.avatar_url" :src="card.avatar_url" class="avatar" />
            <el-avatar v-else class="avatar">
              <el-icon><User /></el-icon>
            </el-avatar>
          </el-badge>

          <h4 class="title">{{ card.card_name ?? props.title }}</h4>
        </div>
        <!-- 右上角的按钮 -->
        <div class="action-buttons">
          <el-icon v-if="card.online_status==='true' && props.title==='WhatsApp'" :size="20" @click.stop="importContacts(card)">
            <img style="height: 20px;width: 20px" :src="importSvg" class="platform-svg" draggable="false">
          </el-icon>
<!--          <el-icon v-if="card.online_status==='true'" :size="20" @click.stop="userPortrait(card)">-->
<!--            <img style="height: 20px;width: 20px" :src="userportrait" class="platform-svg" draggable="false">-->
<!--          </el-icon>-->
          <el-icon :size="20" @click.stop="handleSetting(card)">
            <Setting />
          </el-icon>
          <el-icon :size="20" @click.stop="handleRefresh(card)">
            <Refresh />
          </el-icon>
          <el-icon :size="20" @click.stop="handleClose(card)">
            <Delete />
          </el-icon>
<!--          <el-icon :size="20" @click.stop="executeCode(card)">-->
<!--            <Pointer />-->
<!--          </el-icon>-->
        </div>
      </el-card>
    </div>
    <!-- 设置面板 -->
    <el-drawer :modal="true" size="290" :show-close="true" v-model="settingPanel" direction="ltr">
      <template #header>
        <h3>会话配置</h3>
      </template>
      <template #default>
        <el-row :gutter="20">
          <el-col :span="24">
            <h4>指纹配置</h4>
          </el-col>
          <el-col :span="24">
            <el-form-item label="会话昵称" label-width="90px">
              <el-input v-model="configForm.name" placeholder="请输入名称"></el-input>
            </el-form-item>
          </el-col>

          <el-col :span="24">
            <el-form-item label="UserAgent" label-width="90px">
              <el-input v-model="configForm.userAgent" placeholder="请输入 User Agent"></el-input>
            </el-form-item>
          </el-col>

          <el-col :span="24">
            <el-form-item label="Cookie" label-width="90px">
              <el-input type="textarea" v-model="configForm.cookie" placeholder="请输入 Cookie"></el-input>
            </el-form-item>
          </el-col>

          <el-col :span="24">
            <h4>代理配置</h4>
          </el-col>
          <el-col :span="24">
            <el-form-item label="代理开关" label-width="90px">
              <el-switch
                  v-model="configForm.proxyStatus"
                  active-value="true"
                  inactive-value="false"
                  active-text="开启"
                  inactive-text="关闭">
              </el-switch>
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="选择代理" label-width="90px">
              <el-select v-model="configForm.proxy" placeholder="请选择代理">
                <el-option label="No Proxy" value="noProxy"></el-option>
                <el-option label="HTTP" value="http"></el-option>
                <el-option label="HTTPS" value="https"></el-option>
                <el-option label="SOCKS5" value="socks5"></el-option>
                <el-option label="SSH（本地 SOCKS 隧道）" value="ssh"></el-option>
              </el-select>
            </el-form-item>
            <p>检测已保存代理时，会通过代理访问 WhatsApp 和 ipify；ipify 可看到代理出口公网 IP，不会收到聊天或代理密码。</p>
          </el-col>

          <el-col :span="24">
            <el-form-item label="主机" label-width="90px">
              <el-input v-model="configForm.host" placeholder="请输入主机"></el-input>
            </el-form-item>
          </el-col>

          <el-col :span="24">
            <el-form-item label="端口" label-width="90px">
              <el-input v-model="configForm.port" placeholder="请输入端口"></el-input>
            </el-form-item>
          </el-col>

          <el-col :span="24">
            <el-form-item label="用户名" label-width="90px">
              <el-input v-model="configForm.username" placeholder="请输入用户名"></el-input>
            </el-form-item>
          </el-col>

          <el-col v-if="configForm.proxy !== 'ssh'" :span="24">
            <el-form-item label="密码" label-width="90px">
              <el-input type="password" v-model="configForm.password" placeholder="请输入密码"></el-input>
            </el-form-item>
            <p v-if="configForm.proxy === 'socks5'">SOCKS5 仅支持无需用户名和密码的代理。使用代理时网页弹窗和非代理 UDP 被禁用。</p>
            <p v-else-if="configForm.proxy === 'http' || configForm.proxy === 'https'">HTTP/HTTPS 代理密码保存在本机账号配置中。使用代理时网页弹窗和非代理 UDP 被禁用。</p>
          </el-col>
          <template v-if="configForm.proxy === 'ssh'">
            <el-col :span="24">
              <el-alert v-if="sshForm.requiresPassword" type="warning" :closable="false"
                title="旧版私钥认证已停用，请输入 SSH 密码并重新确认主机指纹后保存。旧配置在保存前不会被删除。" />
              <el-form-item label="SSH 密码" label-width="90px">
                <el-input v-model="sshForm.password" type="password" show-password placeholder="每次保存 SSH 设置时重新输入" />
              </el-form-item>
            </el-col>
            <el-col :span="24">
              <el-form-item label="主机指纹" label-width="90px">
                <el-input v-model="sshForm.fingerprint" placeholder="SHA256:..." />
              </el-form-item>
              <el-checkbox v-model="sshForm.confirmed">
                已通过独立可信渠道核对服务器 SHA-256 主机指纹
              </el-checkbox>
              <p>此指纹用于验证服务器身份，不是用户私钥。首次连接及指纹变更均需独立核对。断线时不会自动直连；SSH 模式禁用网页弹窗和非代理 UDP，通话等功能可能受限。</p>
            </el-col>
          </template>
        </el-row>
      </template>
      <template #footer>
        <div class="drawer-footer">
          <el-button :loading="proxyTestLoading" @click="testSavedProxy">检测已保存代理</el-button>
          <el-button @click="cancelClick">取消</el-button>
          <el-button type="primary" @click="confirmClick">保存修改</el-button>
        </div>
      </template>
    </el-drawer>

    <!-- 导入联系人面板 -->
    <ContactImporter
        v-model:visible="importPanel"
        :card-data="importPanelData"
    />

    <!-- 用户画像面板 -->
    <UserPortrait
        v-model:visible="userPortraitPanel"
        :card-data="userPortraitPanelData"
    />
  </div>
</template>
<style scoped>
.drawer-footer {
  text-align: center;
}
.sidebar {
  width: 220px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.conversation-card.loading-card {
  opacity: 0.6;
  pointer-events: none;
  cursor: not-allowed;
}
::v-deep .el-drawer__header {
  margin-bottom: 0;
  padding: 0;
  color: #5c5c5c;
}

.header {
  margin-bottom: 10px;
}

.conversation-list {
  flex-grow: 1;
  overflow-y: auto;
  max-height: calc(100vh - 130px);
}

.conversation-card {
  margin-bottom: 10px;
  border: 1px solid #e0e0e0;
  border-radius: 5px;
  position: relative;
  cursor: pointer;
  user-select: none;
  display: flex;
  flex-direction: column;
  /* 移除之前添加的 padding-top */
}

.conversation-card:hover {
  border-color: #42b983;
}

.selected-card {
  border-color: #42b983;
  background-color: #e8f5e9;
}

/* 将状态和操作按钮绝对定位在卡片的同一水平线上 */
.status {
  position: absolute;
  top: 10px;
  left: 10px;
  font-size: 14px;
  display: flex;
  align-items: center;
}

.status-label {
  background-color: #e0e0e0;
  color: #666;
  padding: 2px 5px;
  border-radius: 4px;
  /* 移除 margin-bottom，避免不必要的间距 */
}

.online-status {
  background-color: #00b66f;
  color: #fff;
}

.connecting-status {
  background-color: #fff1d6;
  color: #9a6500;
}

.card-header {
  display: flex;
  align-items: center;
  margin-top: 30px; /* 为状态和操作按钮留出空间，避免重叠 */
}

.avatar {
  width: 40px;
  height: 40px;
}

.title {
  font-size: 16px;
  font-weight: 500;
  margin: 0;
}

.action-buttons {
  position: absolute;
  top: 10px;
  right: 10px;
  display: flex;
  gap: 5px;
}

.conversation-list::-webkit-scrollbar {
  width: 0;
}

.el-drawer__body::-webkit-scrollbar {
  width: 0;
}
</style>
