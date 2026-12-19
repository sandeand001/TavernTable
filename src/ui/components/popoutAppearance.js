const menuAttribute = (name) => name.startsWith('data-menu-');
const appearanceVariable = (name) => name.startsWith('--appearance-') || name.startsWith('--menu-');

export function stylePopout(popup, bodyClass, source = document) {
  const doc = popup.document;
  doc.documentElement.lang = source.documentElement.lang;
  const base = doc.createElement('base');
  base.href = source.baseURI;
  doc.head.append(base);
  for (const style of source.querySelectorAll('style, link[rel~="stylesheet"]'))
    doc.head.append(style.cloneNode(true));
  doc.body.className = bodyClass;

  const from = source.documentElement;
  const to = doc.documentElement;
  const sync = () => {
    if (popup.closed) return;
    for (const { name } of Array.from(to.attributes))
      if (menuAttribute(name) && !from.hasAttribute(name)) to.removeAttribute(name);
    for (const { name, value } of Array.from(from.attributes))
      if (menuAttribute(name)) to.setAttribute(name, value);
    for (const name of Array.from(to.style))
      if (appearanceVariable(name) && !from.style.getPropertyValue(name))
        to.style.removeProperty(name);
    for (const name of Array.from(from.style))
      if (appearanceVariable(name))
        to.style.setProperty(
          name,
          from.style.getPropertyValue(name),
          from.style.getPropertyPriority(name)
        );
  };
  sync();
  const observer = new MutationObserver((records) => {
    if (
      records.some(({ attributeName }) => attributeName === 'style' || menuAttribute(attributeName))
    )
      sync();
  });
  observer.observe(from, { attributes: true });
  return () => observer.disconnect();
}

export function fitPopoutHeight(popup, panelSelector) {
  const body = popup.document.body;
  let frame = null;
  let lastHeight = null;
  const fit = () => {
    frame = null;
    if (popup.closed) return;
    const panel = body.querySelector(panelSelector);
    const available = popup.screen.availHeight - 24;
    if (!panel || !panel.clientHeight || available < 160) return;
    const chrome = Math.max(0, popup.outerHeight - popup.innerHeight);
    const border = panel.offsetHeight - panel.clientHeight;
    const height = Math.round(
      Math.max(160, Math.min(available, panel.scrollHeight + border + chrome))
    );
    if (lastHeight === height || Math.abs(popup.outerHeight - height) < 4) return;
    lastHeight = height;
    popup.resizeTo(popup.outerWidth, height);
  };
  const schedule = () => {
    if (frame === null && !popup.closed) frame = popup.requestAnimationFrame(fit);
  };
  const mutations = new MutationObserver(schedule);
  mutations.observe(body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  });
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
  resize?.observe(body);
  popup.addEventListener('load', schedule, true);
  schedule();
  return () => {
    mutations.disconnect();
    resize?.disconnect();
    popup.removeEventListener('load', schedule, true);
    if (frame !== null && !popup.closed) popup.cancelAnimationFrame(frame);
  };
}
