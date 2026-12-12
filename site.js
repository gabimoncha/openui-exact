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

const contents = document.querySelector('.contents');
contents?.addEventListener('click', (event) => {
  if (event.target.closest('a')) contents.open = false;
});

for (const block of document.querySelectorAll('pre')) {
  const button = document.createElement('button');
  button.textContent = 'Copy';
  button.addEventListener('click', async () => {
    const code = block.querySelector('code');
    try {
      await navigator.clipboard.writeText(code.textContent.trimEnd());
      button.textContent = 'Copied';
    } catch {
      window.getSelection().selectAllChildren(code);
      button.textContent = 'Selected';
    }
    setTimeout(() => (button.textContent = 'Copy'), 1800);
  });
  block.prepend(button);
}
