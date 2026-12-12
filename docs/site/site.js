const frame = document.querySelector('iframe');
frame?.addEventListener('load', () => {
  const doc = frame.contentDocument;
  const size = new ResizeObserver(() => {
    const height = doc.querySelector('main')?.getBoundingClientRect().height;
    if (height) frame.style.height = Math.ceil(height) + 'px';
  });
  const content = doc.querySelector('main');
  if (content) {
    size.observe(content);
    return;
  }
  const watch = new MutationObserver(() => {
    const main = doc.querySelector('main');
    if (main) {
      size.observe(main);
      watch.disconnect();
    }
  });
  watch.observe(doc.body, { childList: true, subtree: true });
});
