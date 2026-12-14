const api = require('../../utils/api.js');

Page({
  data: {
    event: null,
    timeline: [],
    counts: { alerts: 0, interventions: 0, pushes: 0, orders: 0, violations: 0 }
  },
  onLoad(options) {
    if (!api.ensureAuth()) return;
    api.request('/events/' + options.id + '/trace')
      .then((d) => {
        this.setData({
          event: d.event,
          timeline: (d.timeline || []).map((n, i) => ({ ...n, idx: i })),
          counts: {
            alerts: (d.alerts || []).length,
            interventions: (d.interventions || []).length,
            pushes: (d.pushes || []).length,
            orders: (d.orders || []).length,
            violations: (d.violations || []).length
          }
        });
      })
      .catch((err) => api.toast(err.message));
  }
});
