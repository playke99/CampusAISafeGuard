/* utils/api.js — 统一请求封装：Bearer Token、401 重登、错误提示 */
const TOKEN_KEY = 'campus_token';
const USER_KEY = 'campus_user';

function baseUrl() {
  return getApp().globalData.baseUrl;
}

function token() {
  return wx.getStorageSync(TOKEN_KEY) || '';
}

function setSession(data) {
  wx.setStorageSync(TOKEN_KEY, data.token);
  wx.setStorageSync(USER_KEY, data.user);
  getApp().globalData.user = data.user;
}

function clearSession() {
  wx.removeStorageSync(TOKEN_KEY);
  wx.removeStorageSync(USER_KEY);
  getApp().globalData.user = null;
}

function request(path, options = {}) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: baseUrl() + path,
      method: options.method || 'GET',
      data: options.data || {},
      header: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token()
      },
      success(res) {
        const body = res.data || {};
        if (res.statusCode === 401) {
          clearSession();
          wx.reLaunch({ url: '/pages/login/login' });
          reject(new Error(body.error || '登录已过期'));
          return;
        }
        if (res.statusCode >= 400 || body.code !== 0) {
          reject(new Error(body.error || '请求失败 (' + res.statusCode + ')'));
          return;
        }
        resolve(body.data);
      },
      fail(err) {
        reject(new Error(err.errMsg || '网络异常，请检查服务地址'));
      }
    });
  });
}

function login(username, password) {
  return request('/auth/login', { method: 'POST', data: { username, password } })
    .then((data) => { setSession(data); return data.user; });
}

function me() {
  return request('/auth/me');
}

function logout() {
  return request('/auth/logout', { method: 'POST' }).catch(() => {}).then(clearSession);
}

function toast(msg, icon = 'none') {
  wx.showToast({ title: msg, icon, duration: 2000 });
}

function ensureAuth() {
  if (token()) return true;
  wx.reLaunch({ url: '/pages/login/login' });
  return false;
}

module.exports = { request, login, me, logout, toast, ensureAuth, token, clearSession };
