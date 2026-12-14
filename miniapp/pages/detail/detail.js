const api = require('../../utils/api.js');
const { fmtTime } = require('../../utils/format.js');

const KIND_LABELS = {
  ack: '受理预警', voice: '语音震慑', dispatch: '调度安保',
  notify: '通知领导', onsite: '现场处置', close: '闭环归档'
};
const KINDS = [
  { label: '语音震慑', kind: 'voice' },
  { label: '调度安保', kind: 'dispatch' },
  { label: '通知领导', kind: 'notify' },
  { label: '现场处置', kind: 'onsite' }
];

Page({
  data: {
    id: '',
    alert: null,
    interventions: [],
    reportText: '',
    confidence: 0,
    canHandle: false
  },
  onLoad(options) {
    if (!api.ensureAuth()) return;
    const user = getApp().globalData.user || {};
    this.setData({
      id: options.id || '',
      canHandle: (user.permissions || []).includes('alert.handle')
    });
    this.load();
  },
  load() {
    return api.request('/alerts/' + this.data.id).then((data) => {
      const list = (data.interventions || []).map((it) => ({
        ...it,
        kind_label: KIND_LABELS[it.kind] || it.kind,
        time_text: fmtTime(it.created_at)
      }));
      this.setData({
        alert: data,
        interventions: list,
        reportText: data.report_text || '暂无研判报告',
        confidence: Math.round((data.confidence || 0) * 100)
      });
    }).catch((err) => api.toast(err.message));
  },
  ack() {
    api.request('/alerts/' + this.data.id + '/ack', { method: 'POST' })
      .then(() => { api.toast('已受理', 'success'); this.load(); })
      .catch((err) => api.toast(err.message));
  },
  intervene() {
    wx.showActionSheet({
      itemList: KINDS.map((k) => k.label),
      success: (res) => {
        const kind = KINDS[res.tapIndex].kind;
        wx.showModal({
          title: '记录干预',
          editable: true,
          placeholderText: '填写干预内容（可留空使用默认描述）',
          success: (m) => {
            if (!m.confirm) return;
            api.request('/alerts/' + this.data.id + '/intervene', {
              method: 'POST',
              data: { kind, content: (m.content || '').trim() }
            })
              .then(() => { api.toast('干预已记录', 'success'); this.load(); })
              .catch((err) => api.toast(err.message));
          }
        });
      }
    });
  },
  close() {
    wx.showModal({
      title: '闭环归档',
      editable: true,
      placeholderText: '填写处置结果（可留空）',
      success: (res) => {
        if (!res.confirm) return;
        api.request('/alerts/' + this.data.id + '/close', {
          method: 'POST',
          data: { result: (res.content || '').trim() || '现场处置完成' }
        })
          .then(() => { api.toast('已闭环', 'success'); this.load(); })
          .catch((err) => api.toast(err.message));
      }
    });
  }
});
