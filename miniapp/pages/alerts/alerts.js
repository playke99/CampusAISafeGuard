const api = require('../../utils/api.js');

Page({
  data: {
    user: {},
    stats: {},
    list: [],
    filter: '',
    loading: true
  },
  onShow() {
    if (!api.ensureAuth()) return;
    this.setData({ user: getApp().globalData.user || {} });
    this.refresh();
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.refresh(true), 20000);
  },
  onHide() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  },
  onUnload() {
    if (this.timer) clearInterval(this.timer);
  },
  onPullDownRefresh() {
    this.refresh().then(() => wx.stopPullDownRefresh());
  },
  setFilter(e) {
    this.setData({ filter: e.currentTarget.dataset.v }, () => this.refresh());
  },
  refresh(silent) {
    if (!silent) this.setData({ loading: true });
    const q = this.data.filter ? '&severity=' + this.data.filter : '';
    return Promise.all([
      api.request('/alerts?limit=50' + q),
      api.request('/overview')
    ])
      .then(([alerts, overview]) => {
        this.setData({
          list: alerts.records || [],
          stats: (overview && overview.stats) || {},
          loading: false
        });
      })
      .catch((err) => {
        this.setData({ loading: false });
        if (!silent) api.toast(err.message);
      });
  },
  openDetail(e) {
    wx.navigateTo({ url: '/pages/detail/detail?id=' + e.currentTarget.dataset.id });
  },
  logout() {
    wx.showModal({
      title: '退出登录',
      content: '确认退出当前账号？',
      success: (res) => {
        if (!res.confirm) return;
        api.logout().then(() => wx.reLaunch({ url: '/pages/login/login' }));
      }
    });
  }
});
