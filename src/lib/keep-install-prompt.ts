/** Runs before the rest of the page, because the browser may make its offer before React is ready. */
export const KEEP_INSTALL_PROMPT =
  'addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.installPrompt=e;dispatchEvent(new Event("installprompt"))});addEventListener("appinstalled",function(){window.installPrompt=null;dispatchEvent(new Event("installprompt"))})';
