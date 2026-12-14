const api = require('../../utils/api.js');

const SEVERITIES = [
  { label: '蓝色 · 提示', value: 'blue' },
  { label: '黄色 · 关注', value: 'yellow' },
  { label: '橙色 · 较重', value: 'orange' },
  { label: '红色 · 紧急', value: 'red' }
];
const TYPES = [
  { label: '人工发现', value: 'manual' },
  { label: '人员摔倒', value: 'fall' },
  { label: '冲突 / 攻击', value: 'attack' },
  { label: '多人围堵', value: 'surround' },
  { label: '疑似霸凌', value: 'bullying' },
  { label: '设施 / 环境隐患', value: 'hazard' },
  { label: '其他', value: 'other' }
];

Page({
  data: {
    canReport: false,
    loading: false,
    sevIndex: 1,
    sevLabels: SEVERITIES.map((s) => s.label),
    typeIndex: 0,
    typeLabels: TYPES.map((t) => t.label),
    location: '',
    summary: '',
    places: ['宿舍楼B座', '教学楼A栋', '图书馆3层', '操场东南角', '校门闸机']
  },
  onShow() {
    if (!api.ensureAuth()) return;
    const user = getApp().globalData.user || {};
    this.setData({ canReport: (user.permissions || []).includes('event.report') });
  },
  onSev(e) { this.setData({ sevIndex: Number(e.detail.value) }); },
  onType(e) { this.setData({ typeIndex: Number(e.detail.value) }); },
  onLoc(e) { this.setData({ location: e.detail.value }); },
  onSummary(e) { this.setData({ summary: e.detail.value }); },
  pickPlace(e) { this.setData({ location: e.currentTarget.dataset.v }); },
  submit() {
    const { location, summary } = this.data;
    if (!location.trim() || !summary.trim()) {
      api.toast('请填写地点与事件描述');
      return;
    }
    this.setData({ loading: true });
    api.request('/events/report', {
      method: 'POST',
      data: {
        severity: SEVERITIES[this.data.sevIndex].value,
        event_type: TYPES[this.data.typeIndex].value,
        location: location.trim(),
        summary: summary.trim(),
        source: 'mobile_report',
        channel: 'miniapp'
      }
    })
      .then((data) => {
        api.toast('上报成功：' + data.event_id, 'success');
        this.setData({ location: '', summary: '', loading: false });
        setTimeout(() => wx.switchTab({ url: '/pages/query/query' }), 900);
      })
      .catch((err) => {
        this.setData({ loading: false });
        api.toast(err.message);
      });
  }
});
