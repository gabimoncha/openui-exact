import { hydrateRoot } from 'react-dom/client';
import { Reader, type Guide } from './reader.tsx';

const metadata: Omit<Guide, 'html'> = JSON.parse(document.getElementById('page')!.textContent!);
const html = document.getElementById('guide')!.innerHTML;
hydrateRoot(document.getElementById('docs')!, <Reader {...metadata} html={html} />);

document.addEventListener('click', async (event) => {
  const button = event.target;
  if (!(button instanceof HTMLButtonElement) || !button.matches('#guide pre button')) return;
  const code = button.nextElementSibling;
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code.textContent.trimEnd());
    button.textContent = 'Copied';
  } catch {
    window.getSelection()?.selectAllChildren(code);
    button.textContent = 'Selected';
  }
  setTimeout(() => (button.textContent = 'Copy'), 1800);
});
