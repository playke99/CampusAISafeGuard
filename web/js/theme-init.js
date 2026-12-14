/* 主题早期注入：在样式表加载前恢复用户主题，避免浅色主题首屏闪烁。
 * 独立为外部脚本，配合 CSP script-src 'self' 使用，页面内不保留内联脚本。 */
document.documentElement.dataset.theme = localStorage.getItem('campus_theme') || 'dark';
