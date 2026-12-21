// A mounted feed owns one GET. EventSource would reconnect after EOF,
// which could append the same reply twice.
function parseFrame(frame) {
  let type = 'message';
  const lines = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) type = line.slice(6).trim() || 'message';
    if (line.startsWith('data:')) lines.push(line.slice(5).trimStart());
  }
  if (type === 'end') return null;
  if (type === 'error') throw new Error('Stream failed');
  const data = lines.join('\n');
  if (type !== 'message' || !data) return '';
  const chunk = JSON.parse(data);
  if (typeof chunk?.t !== 'string') throw new Error('Expected text');
  return chunk.t;
}

class Feed {
  constructor({ props, events }) {
    this.events = events;
    this.setProps(props);
  }

  setProps({ endpoint }) {
    if (endpoint === this.endpoint) return;
    this.destroy();
    this.endpoint = endpoint;
    const controller = new AbortController();
    this.controller = controller;
    this.read(endpoint, controller.signal)
      .catch(() => {
        if (!controller.signal.aborted) this.events.emit('problem');
      })
      .finally(() => controller.abort());
  }

  destroy() {
    this.controller?.abort();
  }

  async read(endpoint, signal) {
    const url = new URL(endpoint);
    if (
      url.username ||
      url.password ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port))
    ) {
      throw new Error('Invalid feed URL');
    }
    const response = await fetch(url, {
      signal,
      headers: { Accept: 'text/event-stream' },
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
    });
    if (
      response.status !== 200 ||
      response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/event-stream'
    ) {
      throw new Error('Expected SSE');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '';
    let buffer = '';
    let afterCR = false;
    let total = 0;
    let pending;
    const flush = () => {
      pending = undefined;
      if (!signal.aborted) this.events.emit('partial', text);
    };
    signal.addEventListener('abort', () => clearTimeout(pending), { once: true });
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (signal.aborted) return;
      if (done || (total += value.byteLength) > 2097152) throw new Error('Incomplete or oversized reply');
      let bytes = decoder.decode(value, { stream: true });
      if (!bytes) continue;
      if (afterCR && bytes.startsWith('\n')) bytes = bytes.slice(1);
      afterCR = bytes.endsWith('\r');
      buffer += bytes.replace(/\r\n?/g, '\n');
      const frames = buffer.split('\n\n');
      buffer = frames.pop();
      for (const frame of frames) {
        const delta = parseFrame(frame);
        if (delta === null) {
          this.events.emit('complete', text);
          return;
        }
        if (!delta) continue;
        const first = !text;
        text += delta;
        if (first) {
          flush();
          continue;
        }
        // Flush the latest text even if the server pauses mid-answer.
        pending ??= setTimeout(flush, 50);
      }
    }
  }
}

export const roster = { 'openui-feed': { view: Feed } };
