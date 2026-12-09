(function () {
  'use strict';

  const { fingers, limits, presets, normalizePose } = TefudaHandPose;
  const { defaultView, draw } = TefudaHandModel;
  const dialog = document.getElementById('pose-dialog');
  const canvas = document.getElementById('pose-canvas');
  const missing = document.getElementById('pose-unavailable');
  const resetView = document.getElementById('reset-view');
  const context = canvas.getContext('2d');
  const fingerSelect = document.getElementById('finger-select');
  const jointSliders = document.getElementById('joint-sliders');
  const axisLabels = ['指の開き（左右）', '① 付け根の曲げ', '② 中ほどの曲げ', '③ 指先の曲げ'];
  let activeFinger = 1;
  let activeAxis = 1;
  let view = { ...defaultView };
  let pose;
  let onSave;
  let projectedJoints = [];
  let drag;
  let frameId = 0;

  for (const [index, label] of fingers.entries()) {
    fingerSelect.add(new Option(label, index));
  }

  const controls = axisLabels.map((text, axis) => {
    const row = document.createElement('div');
    row.className = 'joint-control';
    const label = document.createElement('label');
    const input = document.createElement('input');
    const value = document.createElement('output');
    input.type = 'range';
    input.id = `joint-angle-${axis}`;
    label.htmlFor = input.id;
    label.textContent = text;
    value.setAttribute('for', input.id);
    value.setAttribute('aria-hidden', 'true');
    input.addEventListener('input', () => {
      activeAxis = axis;
      pose[activeFinger][axis] = Number(input.value);
      value.value = `${input.value}°`;
      requestDraw();
    });
    row.append(label, value, input);
    jointSliders.append(row);
    return { input, value };
  });

  function updateControls() {
    fingerSelect.value = activeFinger;
    for (const [axis, { input, value }] of controls.entries()) {
      const [min, max] = limits[activeFinger][axis];
      input.min = min;
      input.max = max;
      input.value = pose[activeFinger][axis];
      value.value = `${input.value}°`;
    }
  }

  function drawEditor() {
    frameId = 0;
    if (!dialog.open) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const scale = Math.min(window.devicePixelRatio || 1, 1.6);
    const w = Math.round(width * scale);
    const h = Math.round(height * scale);
    const rendered = context && draw(pose, view, w, h, true);
    if (!rendered) {
      canvas.hidden = true;
      missing.hidden = false;
      resetView.disabled = true;
      return;
    }
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, w, h);
    context.drawImage(rendered.image, 0, 0);

    context.setTransform(scale, 0, 0, scale, 0, 0);
    projectedJoints = rendered.markers.flatMap((finger, index) => finger
      .map(({ x, y, depth }, joint) => ({ x: x / scale, y: y / scale, depth, finger: index, axis: joint + 1 }))
      .filter(point => index === activeFinger || point.axis === 1));
    const drawOrder = [...projectedJoints].sort((a, b) => b.depth - a.depth);
    for (const point of drawOrder) {
      const focusedFinger = point.finger === activeFinger;
      const focusedAxis = focusedFinger && (point.axis === activeAxis || (activeAxis === 0 && point.axis === 1));
      context.beginPath();
      context.arc(point.x, point.y, focusedFinger ? 10 : 5.5, 0, 2 * Math.PI);
      context.fillStyle = focusedAxis ? '#f7d97e' : focusedFinger ? '#fffaf1' : '#593e77';
      context.strokeStyle = focusedFinger ? '#593e77' : '#fffaf1';
      context.lineWidth = 1.7;
      context.fill();
      context.stroke();
      if (focusedFinger) {
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillStyle = '#372251';
        context.font = 'bold 11px system-ui';
        context.fillText(point.axis, point.x, point.y);
      }
    }
  }

  function requestDraw() {
    if (dialog.open && !frameId) frameId = requestAnimationFrame(drawEditor);
  }

  function setAngle(axis, angle) {
    const [min, max] = limits[activeFinger][axis];
    pose[activeFinger][axis] = Math.round(Math.max(min, Math.min(max, angle)));
  }

  function orbit(yaw, pitch) {
    view.yaw = yaw;
    view.pitch = Math.max(-1.3, Math.min(1.3, pitch));
    requestDraw();
  }

  canvas.addEventListener('pointerdown', event => {
    if (drag || event.button !== 0) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    const bounds = canvas.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    let shortest = 17;
    let target;
    for (const marker of projectedJoints) {
      const distance = Math.hypot(x - marker.x, y - marker.y);
      if (distance < shortest) {
        target = marker;
        shortest = distance;
      }
    }
    if (target) {
      activeFinger = target.finger;
      activeAxis = target.axis;
      updateControls();
      requestDraw();
    }
    drag = { id: event.pointerId, target, x: event.clientX, y: event.clientY, view: { ...view }, rest: [...pose[activeFinger]] };
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add('dragging');
  });

  canvas.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const x = event.clientX - drag.x;
    const y = event.clientY - drag.y;
    if (drag.target) {
      setAngle(activeAxis, drag.rest[activeAxis] + y * 1.0);
      if (activeAxis === 1) setAngle(0, drag.rest[0] - x * 0.55);
      updateControls();
      requestDraw();
    } else {
      orbit(drag.view.yaw - x * 0.012, drag.view.pitch + y * 0.012);
    }
  });

  canvas.addEventListener('lostpointercapture', () => {
    drag = null;
    canvas.classList.remove('dragging');
  });

  canvas.addEventListener('keydown', event => {
    const offsets = { ArrowLeft: [-0.16, 0], ArrowRight: [0.16, 0], ArrowUp: [0, 0.12], ArrowDown: [0, -0.12] };
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    orbit(view.yaw + offset[0], view.pitch + offset[1]);
  });

  fingerSelect.addEventListener('change', () => {
    activeFinger = Number(fingerSelect.value);
    activeAxis = 1;
    updateControls();
    requestDraw();
  });

  for (const button of dialog.querySelectorAll('[data-pose-preset]')) {
    button.addEventListener('click', () => {
      pose = normalizePose(presets[button.dataset.posePreset]);
      updateControls();
      requestDraw();
    });
  }

  resetView.addEventListener('click', () => orbit(defaultView.yaw, defaultView.pitch));
  new ResizeObserver(requestDraw).observe(canvas);

  dialog.addEventListener('close', () => {
    const callback = onSave;
    onSave = undefined;
    if (dialog.returnValue === 'save') callback(pose);
  });

  function open(initialPose, callback) {
    if (dialog.open) return;
    pose = normalizePose(initialPose);
    activeFinger = 1;
    activeAxis = 1;
    view = { ...defaultView };
    canvas.hidden = false;
    missing.hidden = true;
    resetView.disabled = false;
    projectedJoints = [];
    updateControls();
    onSave = callback;
    dialog.returnValue = 'cancel';
    dialog.showModal();
    requestDraw();
  }

  globalThis.TefudaHandEditor = { open };
})();
