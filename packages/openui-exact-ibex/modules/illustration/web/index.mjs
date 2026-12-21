import { roster as maps } from '../../../../openui-exact/web/index.js';
import { accents } from '../../../colors.ts';

class MapView {
  constructor({ element, props, events }) {
    this.map = new maps['openui-map'].view({
      element,
      props: this.translate(props),
      implementation: { url: (file) => new URL('openui-assets/' + file, document.baseURI).href },
      events: { change: (value) => events.emit('picked', value) },
    });
  }
  translate({ geography, selected, command }) {
    return { geography, selection: selected, cameraCommand: command };
  }
  setProps(props) {
    this.map.setProps(this.translate(props));
  }
  destroy() {
    this.map.destroy();
  }
}

function draw(parent, kind, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', kind);
  for (const [name, value] of Object.entries(attrs)) {
    if (value !== undefined && value !== '') node.setAttribute(name, String(value));
  }
  parent.append(node);
  return node;
}

function shape(parent, s) {
  const props = {
    circle: { cx: s.x, cy: s.y, r: s.r },
    ellipse: { cx: s.x, cy: s.y, rx: s.rx, ry: s.ry },
    rect: { x: s.x, y: s.y, width: s.width, height: s.height, rx: s.rx },
    line: { x1: s.x, y1: s.y, x2: s.x2, y2: s.y2 },
    polyline: { points: s.points },
    polygon: { points: s.points },
    path: { d: s.d },
    text: { x: s.x, y: s.y, 'font-size': s.size, 'font-weight': s.weight, 'text-anchor': s.anchor },
  };
  if (!Object.hasOwn(props, s.kind)) return;
  const node = draw(parent, s.kind, {
    ...props[s.kind],
    fill: accents.get(s.fill) ?? s.fill,
    stroke: accents.get(s.stroke) ?? s.stroke,
    'stroke-width': s.strokeWidth,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    opacity: s.opacity,
    transform: s.transform,
  });
  if (s.kind === 'text') node.textContent = s.text;
}

class Drawing {
  constructor({ element, props, events }) {
    this.events = events;
    this.svg = draw(element, 'svg', { width: '100%', height: '100%' });
    this.svg.style.pointerEvents = 'auto';
    this.setProps(props);
  }
  setProps({ payload }) {
    if (this.last === payload) return;
    const row = JSON.parse(payload);
    this.last = payload;
    const elapsed = this.svg.getAnimations({ subtree: true }).map((a) => a.currentTime);
    this.svg.replaceChildren();
    this.svg.setAttribute('viewBox', row.viewBox);
    let count = 0;
    for (const [i, l] of row.layers.entries()) {
      const layer = draw(this.svg, 'g', { opacity: l.opacity });
      const track = row.tracks[i];
      if (track?.effect && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        layer.style.transformOrigin = 'center';
        const frames =
          track.effect === 'pulse'
            ? { opacity: [l.opacity, l.opacity * 0.15, l.opacity] }
            : { transform: ['rotate(0deg)', 'rotate(360deg)'] };
        const animation = layer.animate(frames, {
          duration: track.durationMs,
          delay: -track.offsetMs,
          iterations: Infinity,
        });
        animation.currentTime = elapsed[count++] ?? row.elapsedMs;
        if (!row.playing) animation.pause();
      }
      const label = row.parts[i];
      if (label) {
        layer.style.cursor = 'pointer';
        layer.addEventListener('click', () => this.events.emit('picked', label));
      }
      const stack = draw(layer, 'g', { transform: l.transform });
      for (const group of row.groups.slice(l.start, l.start + l.count)) {
        const container = draw(stack, 'g', { opacity: group.opacity, transform: group.transform });
        for (const s of row.shapes.slice(group.start, group.start + group.count)) shape(container, s);
      }
    }
  }
  destroy() {
    this.svg.remove();
  }
}

export const roster = { 'openui-map': { view: MapView }, 'openui-drawing': { view: Drawing } };
