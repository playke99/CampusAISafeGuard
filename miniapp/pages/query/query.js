const api = require('../../utils/api.js');

Page({
  data: {
    tab: 'events',
    sev: '',
    events: [],
    orders: [],
    loading: true,
    canOrders: false,
    canClose: false
  },
  onShow() {
    if (!api.ensureAuth()) return;
    const user = getApp().globalData.user || {};
    const perms = user.permissions || [];
    this.setData({
      canOrders: perms.includes('order.view'),
      canClose: perms.includes('order.close')
    });
    this.refresh();
  },
  switchTab(e) {
    this.setData({ tab: e.currentTarget.dataset.t }, () => this.refresh());
  },
  setSev(e) {
    this.setData({ sev: e.currentTarget.dataset.v }, () => this.refresh());
  },
  refresh() {
    this.setData({ loading: true });
    const done = () => this.setData({ loading: false });
    if (this.data.tab === 'orders') {
      return api.request('/orders').then((d) => {
        this.setData({ orders: d.records || [] });
        done();
      }).catch((err) => { done(); api.toast(err.message); });
    }
    const q = this.data.sev ? '&severity=' + this.data.sev : '';
    return api.request('/events?limit=50' + q).then((d) => {
      this.setData({ events: d.records || [] });
      done();
    }).catch((err) => { done(); api.toast(err.message); });
  },
  openTrace(e) {
    wx.navigateTo({ url: '/pages/trace/trace?id=' + e.currentTarget.dataset.id });
  },
  closeOrder(e) {
    const id = e.currentTarget.dataset.id;
    wx.showModal({
      title: '闭环工单',
      content: '确认将该工单标记为已闭环？',
      success: (res) => {
        if (!res.confirm) return;
        api.request('/orders/' + id + '/close', { method: 'POST' })
          .then(() => { api.toast('工单已闭环', 'success'); this.refresh(); })
          .catch((err) => api.toast(err.message));
      }
    });
  }
});
