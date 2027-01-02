let signaled = false;

/**
 * Signals the Electron main process (once per page load) that the initial route
 * has hydrated and painted so the initially hidden BrowserWindow can be shown
 * without exposing intermediate boot/layout flashes.
 */
export function notifyMainWindowReady(): void {
  if (signaled) return;
  signaled = true;
  const notify = window.opc?.window?.notifyReady;
  if (!notify) return;

  let flushed = false;
  const flush = () => {
    if (flushed) return;
    flushed = true;
    notify();
  };

  // Wait two animation frames so the just-committed DOM (`opacity-100`) has
  // actually painted into the compositor backing store before `BrowserWindow.show()`;
  // guard with a short timer in case Chromium throttles rAF while hidden.
  const fallback = window.setTimeout(flush, 90);
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      window.clearTimeout(fallback);
      flush();
    });
  });
}
