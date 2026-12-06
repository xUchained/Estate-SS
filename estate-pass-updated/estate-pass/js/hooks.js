/* Back-end hooks. Everything here is a stub that works locally; each TODO(backend) marks the call to connect later. */
(function () {
  let notes = []; // TODO(backend): replace with rows loaded for the signed-in member
  window.EPHooks = {
    // TODO(backend): load notifications. Shape: { id, icon, title, detail, t (ms), read }
    getNotifications() { return Promise.resolve(notes.slice()); },
    // TODO(backend): persist the read state of one notification
    markNotificationRead(id) { notes = notes.map((n) => (n.id === id ? Object.assign({}, n, { read: true }) : n)); return Promise.resolve(true); },
    // TODO(backend): persist read state for all notifications
    markAllRead() { notes = notes.map((n) => Object.assign({}, n, { read: true })); return Promise.resolve(true); },
    // Replaced by app.js, which sends feedback through the send-feedback Edge Function. This default never reports success.
    submitFeedback() { return Promise.reject(Object.assign(new Error("not_connected"), { code: "not_connected" })); },
    // TODO(backend): load product updates. Shape: { title, detail, t }
    getUpdates() { return Promise.resolve([]); }
  };
})();
