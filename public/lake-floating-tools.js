(function (window) {
  'use strict';

  function create({ root, tools, storage, storageKey, reserved = () => [], onChange = () => {} }) {
    const document = root.ownerDocument;
    const registry = new Map(tools.map(tool => [tool.id, tool]));
    const controls = new Map();
    const origins = new WeakMap();
    const listeners = new AbortController();
    const watch = (target, event, handler, options = {}) =>
      target?.addEventListener(event, handler, { ...options, signal: listeners.signal });
    const viewport = window.visualViewport;
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    const radius = 8;
    const clearance = 7;
    let pins = new Map();
    let key;
    let drag;
    let suppressClick;
    let layoutFrame;
    root.classList.add('lake-floating-tools');
    document.documentElement.classList.add('lake-floating-active');

    function readPins() {
      try {
        const saved = JSON.parse(storage.getItem(key) || '{}');
        return new Map(Object.entries(saved || {}).filter(([id, point]) => registry.has(id) &&
          Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))
          .map(([id, point]) => [id, point.map(value => clamp(value, 0, 1))]));
      } catch { return new Map(); }
    }

    function savePins() {
      try { storage.setItem(key, JSON.stringify(Object.fromEntries(pins))); }
      catch { /* The shortcuts can still work for this page if browser storage is unavailable. */ }
    }

    function dimensions() {
      const style = window.getComputedStyle(root);
      const inset = name => Number.parseFloat(style[name]) || 0;
      const left = Math.max(inset('paddingLeft'), (viewport?.offsetLeft || 0) + radius);
      const top = Math.max(inset('paddingTop'), (viewport?.offsetTop || 0) + radius);
      const right = (viewport?.offsetLeft || 0) + (viewport?.width || window.innerWidth) - inset('paddingRight');
      const bottom = (viewport?.offsetTop || 0) + (viewport?.height || window.innerHeight) - inset('paddingBottom');
      const size = Number.parseFloat(style.fontSize) || 48;
      return { left, top, right: Math.max(left, right - size), bottom: Math.max(top, bottom - size), size };
    }

    function bounded(point, area) {
      return { x: clamp(point.x, area.left, area.right), y: clamp(point.y, area.top, area.bottom) };
    }

    function position(point, area) {
      return [(point.x - area.left) / (area.right - area.left || 1), (point.y - area.top) / (area.bottom - area.top || 1)];
    }

    function reservedAreas(skip) {
      return [...reserved(), ...[...controls].filter(([id]) => id !== skip).map(([, control]) => control.item)]
        .filter(item => item?.getClientRects().length && (item.offsetWidth || item.offsetHeight))
        .map(item => item.getBoundingClientRect());
    }

    function avoidOverlap(point, area, occupied) {
      const fits = ({ x, y }) => occupied.every(box => x + area.size + clearance <= box.left || x >= box.right + clearance ||
        y + area.size + clearance <= box.top || y >= box.bottom + clearance);
      if (fits(point)) return point;
      // The nearest gap can sit against either edge of a placed shortcut or against the viewport.
      const xs = [point.x, area.left, area.right];
      const ys = [point.y, area.top, area.bottom];
      for (const box of occupied) {
        xs.push(box.left - area.size - clearance, box.right + clearance);
        ys.push(box.top - area.size - clearance, box.bottom + clearance);
      }
      let nearest = point;
      let distance = Infinity;
      for (const x of xs) {
        if (x < area.left || x > area.right) continue;
        for (const y of ys) {
          if (y < area.top || y > area.bottom) continue;
          const candidate = { x, y };
          const delta = (x - point.x) ** 2 + (y - point.y) ** 2;
          if (delta < distance && fits(candidate)) {
            nearest = candidate;
            distance = delta;
          }
        }
      }
      return nearest;
    }

    function move(item, point) {
      item.style.left = `${point.x}px`;
      item.style.top = `${point.y}px`;
    }

    function layout() {
      const area = dimensions();
      const occupied = Array.from(reserved()).filter(item => item?.getClientRects().length).map(item => item.getBoundingClientRect());
      for (const [id, point] of pins) {
        const item = controls.get(id).item;
        const next = avoidOverlap({ x: area.left + point[0] * (area.right - area.left),
          y: area.top + point[1] * (area.bottom - area.top) }, area, occupied);
        move(item, next);
        occupied.push({ left: next.x, top: next.y, right: next.x + area.size, bottom: next.y + area.size });
      }
    }

    function scheduleLayout() {
      if (layoutFrame) return;
      layoutFrame = window.requestAnimationFrame(() => {
        layoutFrame = undefined;
        layout();
      });
    }

    function icon(tool) {
      const span = document.createElement('span');
      span.setAttribute('aria-hidden', 'true');
      span.textContent = tool.icon;
      return span;
    }

    function createControl(id) {
      const tool = registry.get(id);
      const item = document.createElement('div');
      const launch = document.createElement('button');
      const remove = document.createElement('button');
      item.className = 'lake-floating-tool';
      item.dataset.floatingTool = id;
      launch.className = 'lake-floating-launch';
      remove.className = 'lake-floating-remove';
      launch.type = remove.type = 'button';
      launch.setAttribute('aria-label', tool.label);
      launch.setAttribute('aria-description', 'Use arrow keys to move this shortcut.');
      launch.title = `${tool.label} · drag to move`;
      remove.setAttribute('aria-label', `Unpin ${tool.label}`);
      remove.title = `Unpin ${tool.label}`;
      remove.textContent = '×';
      launch.append(icon(tool));
      item.append(launch, remove);
      origins.set(launch, { id, pinned: true });
      launch.addEventListener('click', () => registry.get(id).launch());
      remove.addEventListener('click', () => unpin(id));
      launch.addEventListener('keydown', event => {
        const travel = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
        if (!travel || !pins.has(id)) return;
        event.preventDefault();
        const rect = item.getBoundingClientRect();
        const step = event.shiftKey ? 40 : 12;
        pinAt(id, { x: rect.left + travel[0] * step, y: rect.top + travel[1] * step });
      });
      controls.set(id, { item });
      root.append(item);
    }

    function clearGesture() {
      if (!drag) return;
      drag.ghost?.remove();
      drag.control?.removeAttribute('data-floating-dragging');
      if (drag.element.hasPointerCapture?.(drag.pointer)) drag.element.releasePointerCapture(drag.pointer);
      drag = undefined;
    }

    function refresh(force = false) {
      const next = typeof storageKey === 'function' ? storageKey() : storageKey;
      if (!force && key === next) return;
      clearGesture();
      const previous = pins;
      key = next;
      pins = readPins();
      for (const [id, control] of controls) {
        if (pins.has(id)) continue;
        control.item.remove();
        controls.delete(id);
      }
      for (const id of pins.keys()) if (!controls.has(id)) createControl(id);
      layout();
      for (const id of new Set([...previous.keys(), ...pins.keys()])) {
        if (pins.has(id) !== previous.has(id)) onChange({ id, pinned: pins.has(id) });
      }
    }

    function pinAt(id, point) {
      refresh();
      if (!registry.has(id)) return false;
      const alreadyPinned = pins.has(id);
      const area = dimensions();
      const defaultPoint = { x: area.right, y: Math.min(area.bottom, area.top + 100) };
      const free = avoidOverlap(bounded(point || defaultPoint, area), area, reservedAreas(id));
      pins.set(id, position(free, area));
      if (!alreadyPinned) createControl(id);
      savePins();
      layout();
      if (!alreadyPinned) onChange({ id, pinned: true });
      return true;
    }

    function unpin(id) {
      refresh();
      if (!pins.delete(id)) return false;
      if (drag?.id === id) clearGesture();
      controls.get(id).item.remove();
      controls.delete(id);
      savePins();
      layout();
      onChange({ id, pinned: false });
      return false;
    }

    function bindLauncher(element, id, { dropAllowed = () => true } = {}) {
      if (!registry.has(id)) return () => {};
      const binding = { id, pinned: false, dropAllowed };
      origins.set(element, binding);
      element.classList.add('lake-floating-origin');
      return () => {
        if (origins.get(element) !== binding) return;
        if (drag?.element === element) clearGesture();
        origins.delete(element);
        element.classList.remove('lake-floating-origin');
      };
    }

    watch(window, 'pointerdown', event => {
      if (event.button !== 0 || event.isPrimary === false) return;
      refresh();
      suppressClick = undefined;
      const element = event.composedPath().find(node => origins.has(node));
      if (!element || element.disabled || element.getAttribute('aria-disabled') === 'true') return;
      const { id, pinned, dropAllowed } = origins.get(element);
      const control = pinned ? controls.get(id)?.item : null;
      const rect = control?.getBoundingClientRect();
      const offset = dimensions().size / 2;
      drag = { element, id, control, dropAllowed, pointer: event.pointerId, x: event.clientX, y: event.clientY,
        offsetX: rect ? event.clientX - rect.left : offset, offsetY: rect ? event.clientY - rect.top : offset };
    }, { capture: true });

    watch(window, 'pointermove', event => {
      if (drag?.pointer !== event.pointerId) return;
      if (!drag.ghost && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < radius) return;
      if (!drag.ghost) {
        drag.ghost = document.createElement('div');
        drag.ghost.className = 'lake-floating-ghost';
        drag.ghost.setAttribute('aria-hidden', 'true');
        drag.ghost.append(icon(registry.get(drag.id)));
        root.append(drag.ghost);
        drag.control?.setAttribute('data-floating-dragging', '');
        try { drag.element.setPointerCapture?.(drag.pointer); }
        catch { /* A detached launcher or synthetic event can still use window tracking. */ }
      }
      if (event.cancelable) event.preventDefault();
      move(drag.ghost, bounded({ x: event.clientX - drag.offsetX, y: event.clientY - drag.offsetY }, dimensions()));
    }, { capture: true, passive: false });

    watch(window, 'pointerup', event => {
      if (drag?.pointer !== event.pointerId) return;
      const { ghost, element, id, dropAllowed, offsetX, offsetY } = drag;
      if (ghost) suppressClick = element;
      clearGesture();
      if (ghost && (!dropAllowed || dropAllowed(event, element))) {
        pinAt(id, { x: event.clientX - offsetX, y: event.clientY - offsetY });
      }
    }, { capture: true });

    watch(window, 'pointercancel', event => {
      if (drag?.pointer === event.pointerId) clearGesture();
    }, { capture: true });
    watch(window, 'click', event => {
      if (!event.detail || !suppressClick || !event.composedPath().includes(suppressClick)) return;
      suppressClick = undefined;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true });
    watch(window, 'keydown', event => { if (event.key === 'Escape') clearGesture(); }, { capture: true });
    watch(window, 'blur', clearGesture);
    watch(window, 'resize', scheduleLayout);
    watch(viewport, 'resize', scheduleLayout);
    watch(viewport, 'scroll', scheduleLayout);
    watch(window, 'storage', event => { if (event.key === key || event.key === null) refresh(true); });
    refresh();

    return {
      bindLauncher, refresh,
      isPinned(id) { refresh(); return pins.has(id); },
      toggle(id) { refresh(); return pins.has(id) ? unpin(id) : pinAt(id); },
      destroy() {
        listeners.abort();
        clearGesture();
        if (layoutFrame) window.cancelAnimationFrame(layoutFrame);
        document.documentElement.classList.remove('lake-floating-active');
        root.classList.remove('lake-floating-tools');
        root.replaceChildren();
        controls.clear();
      }
    };
  }

  window.LakeFloatingTools = { create };
})(window);
