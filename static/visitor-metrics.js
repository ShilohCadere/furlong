/* Public-page analytics: event names only, never input values. */
(() => {
  if (navigator.doNotTrack === "1" || navigator.globalPrivacyControl === true) return;
  const form = document.querySelector(".auth-form");
  const token = form?.querySelector('input[name="_csrf_token"]')?.value;
  if (!token || !["/login", "/register"].includes(location.pathname)) return;
  const sent = new Set();
  function emit(event) {
    if (sent.has(event)) return;
    sent.add(event);
    fetch("/visitor-event", {
      method: "POST", credentials: "same-origin", keepalive: true,
      headers: {"X-CSRF-Token": token},
      body: new URLSearchParams({event})
    }).catch(() => {});
  }
  const registration = location.pathname === "/register";
  emit(registration ? "register_view" : "login_view");
  function engage(e) { if (e.isTrusted) emit("engaged"); }
  document.addEventListener("pointerdown", engage, {passive: true});
  document.addEventListener("keydown", engage);
  if (registration) {
    form.addEventListener("input", e => {
      if (e.isTrusted) emit("register_start");
    });
  } else {
    document.querySelectorAll('a[href="/register"]').forEach(link => {
      link.addEventListener("click", e => { if (e.isTrusted) emit("register_click"); });
    });
  }
})();
