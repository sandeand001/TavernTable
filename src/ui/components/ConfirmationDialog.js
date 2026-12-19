let activeConfirmation = null;

export function showConfirmation(
  markup,
  cancelValue,
  { attribute, titleId, descriptionId = null, ownerDocument = document }
) {
  activeConfirmation?.cancel();
  const view = ownerDocument.defaultView;
  const previousFocus = ownerDocument.activeElement;
  const root = ownerDocument.createElement('div');
  root.className = 'confirmation-backdrop';
  root.setAttribute(attribute, '');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', titleId);
  if (descriptionId) root.setAttribute('aria-describedby', descriptionId);
  root.innerHTML = markup;
  ownerDocument.body.appendChild(root);
  let resolve;
  const pending = new Promise((done) => {
    resolve = done;
  });
  const cancel = () => finish(cancelValue);
  const finish = (accepted) => {
    if (activeConfirmation?.root !== root) return;
    activeConfirmation = null;
    view.removeEventListener('pagehide', cancel);
    root.remove();
    if (previousFocus?.isConnected) previousFocus.focus();
    resolve(accepted);
  };
  activeConfirmation = { root, cancel };
  view.addEventListener('pagehide', cancel, { once: true });
  root.querySelector('[data-cancel]').addEventListener('click', cancel);
  root.addEventListener('click', (event) => {
    if (event.target === root) cancel();
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    } else if (event.key === 'Tab') {
      const controls = [
        ...root.querySelectorAll(
          'input:not(:disabled),button:not(:disabled),select:not(:disabled),textarea:not(:disabled)'
        ),
      ];
      const first = controls[0];
      const last = controls.at(-1);
      if (event.shiftKey && ownerDocument.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && ownerDocument.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });
  root.querySelector('[data-cancel]').focus();
  return { root, pending, finish };
}
