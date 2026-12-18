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
