// Keep the SDK and its worker out of pages that never mount a Map.
export function implementation({ asset }) {
  return {
    url(file) {
      const path = asset('assets/openui-exact/dist/' + file);
      if (!path) throw new Error('Missing map asset ' + file);
      return new URL(path, document.baseURI).href;
    },
  };
}

class RouteMap {
  constructor({ implementation: provider, element, props, events }) {
    this.events = events;
    this.props = props;
    this.element = element;
    this.pins = [];
    this.start(provider).catch((error) => {
      if (this.closed) return;
      console.error('Route map unavailable', error);
      this.element.textContent = 'Map unavailable. Use the stops below.';
    });
  }

  async start({ url }) {
    if (!document.querySelector('link[data-openui-map]')) {
      const styles = document.createElement('link');
      styles.rel = 'stylesheet';
      styles.dataset.openuiMap = '';
      styles.href = url('maplibre-gl.css');
      document.head.append(styles);
    }
    const sdk = await import(url('maplibre-gl.mjs'));
    if (this.closed) return;
    this.sdk = sdk;
    sdk.setWorkerUrl(url('maplibre-gl-worker.mjs'));
    const container = document.createElement('div');
    container.style.cssText =
      'width:100%;height:100%;position:relative;overflow:hidden;background:#e8edf1;pointer-events:auto;';
    this.element.append(container);
    const map = new sdk.Map({
      container,
      style: 'https://tiles.openfreemap.org/styles/positron',
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      maxPitch: 0,
      maxZoom: 19,
    });
    this.map = map;
    const notice = document.createElement('span');
    notice.style.cssText =
      'position:absolute;left:8px;top:8px;max-width:90%;background:white;color:#162338;border-radius:8px;font:600 13px system-ui;padding:6px 10px';
    notice.textContent = 'Loading street map…';
    notice.setAttribute('role', 'status');
    container.append(notice);
    map.addControl(new sdk.AttributionControl({ compact: true }));
    this.observer = new ResizeObserver(() => {
      map.resize();
      if (this.fitted) this.fit(0);
    });
    this.observer.observe(container);
    map.on('movestart', (event) => {
      if (event.originalEvent) this.fitted = false;
    });
    map.on('error', (event) => {
      if (!this.ready) notice.textContent = 'Street map unavailable. Use the stops below.';
      console.warn('Map data unavailable', event.error.message);
    });
    map.once('load', () => notice.remove());
    map.once('style.load', () => {
      if (this.closed) return;
      map.addSource('journey', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      for (const [id, width, color] of [
        ['casing', 10, '#ffffff'],
        ['route', 6, '#1159ee'],
      ]) {
        map.addLayer({
          id,
          type: 'line',
          source: 'journey',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-width': width, 'line-color': color },
        });
      }
      this.ready = true;
      this.setProps(this.props);
      this.events.load();
    });
  }

  fit(duration) {
    this.fitted = true;
    const { clientWidth: w, clientHeight: h } = this.map.getContainer();
    if (!w || !h) return;
    this.map.fitBounds(this.bounds, { padding: Math.min(54, w / 5, h / 5), duration, maxZoom: 15, linear: true });
  }

  setProps(props) {
    this.props = props;
    if (!this.ready) return;
    const map = this.map;
    if (this.geo !== props.geography) {
      this.geo = props.geography;
      const { markers, route, mode } = JSON.parse(this.geo);
      this.color = mode === 'rail' ? '#1257d6' : '#cc4705';
      const bounds = new this.sdk.LngLatBounds();
      const longitude = (lon) => lon - 360 * Math.round((lon - markers[0].lon) / 360);
      const positions = route.map(([lon, lat]) => [longitude(lon), lat]);
      for (const point of positions) bounds.extend(point);
      map.getSource('journey').setData({
        type: 'FeatureCollection',
        features: positions.length
          ? [
              {
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: positions },
              },
            ]
          : [],
      });
      map.setPaintProperty('route', 'line-color', this.color);
      for (const pin of this.pins) pin.marker.remove();
      this.pins = markers.map(({ label, lat, lon }) => {
        const pos = [longitude(lon), lat];
        bounds.extend(pos);
        const button = document.createElement('button');
        button.type = 'button';
        button.style.cssText =
          'position:absolute;top:0;left:0;pointer-events:auto;cursor:pointer;white-space:nowrap;max-width:145px;overflow:hidden;text-overflow:ellipsis;border-radius:20px;padding:6px 11px;font:700 13px/18px system-ui;border:2px solid white;box-shadow:0 2px 6px #0e223640,0 0 0 1px #0e22361c;';
        button.textContent = label;
        button.addEventListener('click', () => this.events.change(label));
        const marker = new this.sdk.Marker({ element: button }).setLngLat(pos).addTo(map);
        return { button, label, marker, pos };
      });
      this.bounds = bounds;
      this.fit(0);
    }
    for (const { button, label, pos } of this.pins) {
      const active = label === props.selection;
      button.style.background = active ? this.color : '#fff';
      button.style.color = active ? '#fff' : '#101f36';
      button.style.zIndex = active ? '2' : '1';
      button.setAttribute('aria-pressed', String(active));
      if (active && this.selection !== props.selection && !this.fitted) map.easeTo({ center: pos, duration: 300 });
    }
    this.selection = props.selection;
    if (props.cameraCommand && this.command !== props.cameraCommand) {
      const op = props.cameraCommand.split(':')[0];
      if (op === 'fit') this.fit(350);
      else {
        this.fitted = false;
        const focus = this.pins.find((pin) => pin.label === props.selection);
        map.easeTo({
          center: op === 'in' && focus ? focus.pos : map.getCenter(),
          zoom: map.getZoom() + (op === 'in' ? 1 : -1),
          duration: 350,
        });
      }
    }
    this.command = props.cameraCommand;
  }

  destroy() {
    this.closed = true;
    this.observer?.disconnect();
    for (const pin of this.pins) pin.marker.remove();
    this.map?.remove();
  }
}

export const roster = { 'openui-map': { view: RouteMap } };
