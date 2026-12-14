/* app.js — 校园安全助手（移动端小程序）
 * 与主系统共用 REST API：/api/v1（登录、预警、事件上报、溯源、工单查询）
 * baseUrl 默认指向本机；真机调试请改为电脑局域网 IP。
 */
App({
  globalData: {
    baseUrl: 'http://127.0.0.1:8100/api/v1',
    user: null
  },
  onLaunch() {
    const saved = wx.getStorageSync('campus_user');
    if (saved) this.globalData.user = saved;
  }
});
