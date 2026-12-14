const api = require('../../utils/api.js');

Page({
  data: {
    username: '',
    password: '',
    loading: false,
    error: '',
    demos: [
      { u: 'admin', p: 'admin123', label: '管理员' },
      { u: 'security', p: 'security123', label: '安保值班' },
      { u: 'principal', p: 'principal123', label: '值班领导' },
      { u: 'teacher', p: 'teacher123', label: '班主任' }
    ]
  },
  onLoad() {
    if (!api.token()) return;
    api.me()
      .then(() => wx.switchTab({ url: '/pages/alerts/alerts' }))
      .catch(() => api.clearSession());
  },
  onUser(e) { this.setData({ username: e.detail.value, error: '' }); },
  onPwd(e) { this.setData({ password: e.detail.value, error: '' }); },
  fill(e) {
    const item = this.data.demos[e.currentTarget.dataset.i];
    this.setData({ username: item.u, password: item.p, error: '' });
  },
  submit() {
    const { username, password } = this.data;
    if (!username || !password) {
      this.setData({ error: '请输入账号与密码' });
      return;
    }
    this.setData({ loading: true, error: '' });
    api.login(username.trim(), password)
      .then(() => {
        api.toast('登录成功', 'success');
        wx.switchTab({ url: '/pages/alerts/alerts' });
      })
      .catch((err) => this.setData({ error: err.message }))
      .then(() => this.setData({ loading: false }));
  }
});
