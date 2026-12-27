/**
 * Interactive Single-Ring 12-Hour Analog Return Clock (SVG)
 *
 * Clean, calm hardware dial capped cleanly to WarEra's 10h zero-loss away window:
 * - Single crisp 12-hour ring (12, 1..11) with 60 minute tick marks
 * - Clockwise drag offset from current time (0h..10h, snapped to 15 min)
 * - Smooth sweep arc showing away duration + hourly regen tick dots
 * - Clean center digital readout: return HH:MM + "+Xh Ym · TODAY/TOMORROW"
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const CLOCK_HOUR_MS = 3_600_000;
const CLOCK_HALF_DAY_MS = 12 * CLOCK_HOUR_MS;
const MAX_AWAY_HOURS = 10;

function el(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArcSweep(cx, cy, r, startAngle, sweepDeg) {
  let sweep = sweepDeg;
  if (sweep <= 0.25) return '';
  if (sweep >= 359.95) sweep = 359.95;
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, startAngle + sweep);
  const largeArc = sweep > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function timeToAngle12(dateObj) {
  const mins12 = (dateObj.getHours() % 12) * 60 + dateObj.getMinutes() + dateObj.getSeconds() / 60;
  return (mins12 / (12 * 60)) * 360;
}

export class ReturnClock {
  constructor(container, { onChange, onLimitReached }) {
    this.container = container;
    this.onChange = onChange;
    this.onLimitReached = onLimitReached;
    this.dragging = false;
    this.size = 260;
    this.cx = 130;
    this.cy = 130;
    this.rTrack = 92;
    this.trackWidth = 14;
    this.rLabels = 114;
    this._lastNowMs = Date.now();
    this._lastTargetDate = new Date(this._lastNowMs + 6 * CLOCK_HOUR_MS);

    this._buildSvg();
    this._bindEvents();
  }

  _buildSvg() {
    this.container.innerHTML = '';
    const svg = el('svg', {
      viewBox: `0 0 ${this.size} ${this.size}`,
      class: 'clock-svg',
      role: 'slider',
      'aria-label': 'Return time 12-hour analog clock (0 to 10 hours away)',
      tabindex: '0',
    });

    // Outer recessed bezel face
    svg.appendChild(el('circle', { cx: this.cx, cy: this.cy, r: 126, class: 'clock-face' }));

    // Subtle 60-minute perimeter ticks
    const ticksGroup = el('g', { class: 'clock-perimeter-ticks' });
    for (let m = 0; m < 60; m++) {
      const isMajor = m % 5 === 0;
      const a = m * 6;
      const p1 = polarToCartesian(this.cx, this.cy, this.rTrack + (isMajor ? 10.5 : 8.5), a);
      const p2 = polarToCartesian(this.cx, this.cy, this.rTrack + (isMajor ? 15.0 : 12.0), a);
      ticksGroup.appendChild(
        el('line', {
          x1: p1.x.toFixed(1),
          y1: p1.y.toFixed(1),
          x2: p2.x.toFixed(1),
          y2: p2.y.toFixed(1),
          class: isMajor ? 'clock-tick-major' : 'clock-tick-minor',
        })
      );
    }
    svg.appendChild(ticksGroup);

    // Single clean analog ring track
    svg.appendChild(
      el('circle', {
        cx: this.cx,
        cy: this.cy,
        r: this.rTrack,
        'stroke-width': this.trackWidth,
        class: 'clock-track',
      })
    );

    // Sweep arc showing away window
    this.arcGroup = el('g', { class: 'clock-arcs' });
    svg.appendChild(this.arcGroup);

    // Regen tick dots along sweep arc
    this.tickDotsGroup = el('g', { class: 'clock-regen-dots' });
    svg.appendChild(this.tickDotsGroup);

    // 12-hour dial labels (12, 1..11) outside the ring
    this.hourLabels = new Map();
    const labelsGroup = el('g', { class: 'clock-labels' });
    for (let i = 0; i < 12; i++) {
      const angle = i * 30;
      const p = polarToCartesian(this.cx, this.cy, this.rLabels, angle);
      const lbl = el('text', {
        x: p.x.toFixed(1),
        y: p.y.toFixed(1),
        class: 'clock-label',
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
      });
      lbl.textContent = i === 0 ? '12' : String(i);
      labelsGroup.appendChild(lbl);
      this.hourLabels.set(i, lbl);
    }
    svg.appendChild(labelsGroup);

    // Current time ("now") marker on track + subtle hand
    this.nowHand = el('line', {
      x1: this.cx,
      y1: this.cy,
      x2: this.cx,
      y2: this.cy - this.rTrack,
      class: 'clock-hand-now',
    });
    this.nowDot = el('circle', {
      cx: this.cx,
      cy: this.cy - this.rTrack,
      r: 3.6,
      class: 'clock-now-dot',
    });
    svg.appendChild(this.nowHand);
    svg.appendChild(this.nowDot);

    // Target return hand + tactile draggable handle knob
    this.targetHand = el('line', {
      x1: this.cx,
      y1: this.cy,
      x2: this.cx,
      y2: this.cy - this.rTrack,
      class: 'clock-hand-target',
    });
    svg.appendChild(this.targetHand);

    this.targetKnob = el('circle', {
      cx: this.cx,
      cy: this.cy - this.rTrack,
      r: 9.5,
      class: 'clock-knob',
    });
    this.targetKnobPip = el('circle', {
      cx: this.cx,
      cy: this.cy - this.rTrack,
      r: 2.8,
      class: 'clock-knob-pip',
    });
    svg.appendChild(this.targetKnob);
    svg.appendChild(this.targetKnobPip);

    // Center digital readout backdrop pill
    svg.appendChild(el('circle', { cx: this.cx, cy: this.cy, r: 58, class: 'clock-inner-well' }));

    this.centerTimeText = el('text', {
      x: this.cx,
      y: this.cy - 9,
      class: 'clock-center-time',
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    });
    this.centerDurText = el('text', {
      x: this.cx,
      y: this.cy + 11,
      class: 'clock-center-dur',
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    });
    this.centerSubText = el('text', {
      x: this.cx,
      y: this.cy + 27,
      class: 'clock-center-sub',
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    });
    svg.appendChild(this.centerTimeText);
    svg.appendChild(this.centerDurText);
    svg.appendChild(this.centerSubText);

    this.svg = svg;
    this.container.appendChild(svg);
  }

  _bindEvents() {
    const updateFromPointer = (clientX, clientY) => {
      const rect = this.svg.getBoundingClientRect();
      const x = ((clientX - rect.left) / rect.width) * this.size - this.cx;
      const y = ((clientY - rect.top) / rect.height) * this.size - this.cy;
      if (Math.hypot(x, y) < 16) return;

      let angle = (Math.atan2(y, x) * 180) / Math.PI + 90;
      if (angle < 0) angle += 360;

      const nowMs = this._lastNowMs || Date.now();
      const nowAngle = timeToAngle12(new Date(nowMs));
      let deltaDeg = (angle - nowAngle + 360) % 360;

      // Wrap protection around "now": >330deg snaps to 0h, >300deg (10h) clamps to 10h
      if (deltaDeg > 330) deltaDeg = 0;
      else if (deltaDeg > MAX_AWAY_HOURS * 30) {
        deltaDeg = MAX_AWAY_HOURS * 30;
        this.onLimitReached?.();
      }

      const rawMins = (deltaDeg / 30) * 60;
      const snappedMins = Math.min(MAX_AWAY_HOURS * 60, Math.max(0, Math.round(rawMins / 15) * 15));
      const targetDate = new Date(nowMs + snappedMins * 60_000);
      this.onChange(targetDate.getHours(), targetDate.getMinutes(), snappedMins);
    };

    const onDown = (e) => {
      this.dragging = true;
      this.svg.classList.add('is-dragging');
      this.svg.setPointerCapture?.(e.pointerId);
      updateFromPointer(e.clientX, e.clientY);
    };

    const onMove = (e) => {
      if (!this.dragging) return;
      updateFromPointer(e.clientX, e.clientY);
    };

    const onUp = (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      this.svg.classList.remove('is-dragging');
      this.svg.releasePointerCapture?.(e.pointerId);
    };

    this.svg.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);

    // Keyboard arrow support (±15m clamped 0..10h)
    this.svg.addEventListener('keydown', (e) => {
      if (!this._lastTargetDate) return;
      let delta = 0;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') delta = 15;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') delta = -15;
      if (!delta) return;
      e.preventDefault();
      const nowMs = this._lastNowMs || Date.now();
      const curOffsetMins = Math.round((this._lastTargetDate.getTime() - nowMs) / 60_000);
      if (delta > 0 && curOffsetMins >= MAX_AWAY_HOURS * 60) {
        this.onLimitReached?.();
        return;
      }
      const nextOffsetMins = Math.min(MAX_AWAY_HOURS * 60, Math.max(0, curOffsetMins + delta));
      const td = new Date(nowMs + nextOffsetMins * 60_000);
      this.onChange(td.getHours(), td.getMinutes(), nextOffsetMins);
    });
  }

  render({ nowMs, targetMs, tickTimes = [], hoursAway = 0, fullCycleHours = 10 }) {
    this._lastNowMs = nowMs;
    const nowDate = new Date(nowMs);
    const clampedHours = Math.max(0, Math.min(MAX_AWAY_HOURS, Number(hoursAway) || 0));
    const clampedTargetMs = Math.min(targetMs, nowMs + MAX_AWAY_HOURS * CLOCK_HOUR_MS);
    const targetDate = new Date(clampedTargetMs);
    this._lastTargetDate = targetDate;

    const nowAngle = timeToAngle12(nowDate);
    const targetAngle = (nowAngle + (clampedHours / 12) * 360) % 360;

    // Now hand & dot
    const nowPt = polarToCartesian(this.cx, this.cy, this.rTrack, nowAngle);
    const nowInner = polarToCartesian(this.cx, this.cy, 60, nowAngle);
    this.nowHand.setAttribute('x1', nowInner.x.toFixed(1));
    this.nowHand.setAttribute('y1', nowInner.y.toFixed(1));
    this.nowHand.setAttribute('x2', nowPt.x.toFixed(1));
    this.nowHand.setAttribute('y2', nowPt.y.toFixed(1));
    this.nowDot.setAttribute('cx', nowPt.x.toFixed(1));
    this.nowDot.setAttribute('cy', nowPt.y.toFixed(1));

    // Target hand & draggable knob
    const targetPt = polarToCartesian(this.cx, this.cy, this.rTrack, targetAngle);
    const targetInner = polarToCartesian(this.cx, this.cy, 60, targetAngle);
    this.targetHand.setAttribute('x1', targetInner.x.toFixed(1));
    this.targetHand.setAttribute('y1', targetInner.y.toFixed(1));
    this.targetHand.setAttribute('x2', targetPt.x.toFixed(1));
    this.targetHand.setAttribute('y2', targetPt.y.toFixed(1));
    this.targetKnob.setAttribute('cx', targetPt.x.toFixed(1));
    this.targetKnob.setAttribute('cy', targetPt.y.toFixed(1));
    this.targetKnobPip.setAttribute('cx', targetPt.x.toFixed(1));
    this.targetKnobPip.setAttribute('cy', targetPt.y.toFixed(1));

    // Highlight nearest target hour label
    const activeHour12 = targetDate.getHours() % 12;
    this.hourLabels.forEach((lbl, h12) => {
      lbl.classList.toggle('is-selected', h12 === activeHour12);
    });

    // Sweep arc from now -> target (max 10h = 300°)
    this.arcGroup.innerHTML = '';
    const sweepDeg = Math.min(MAX_AWAY_HOURS * 30, (clampedHours * CLOCK_HOUR_MS / CLOCK_HALF_DAY_MS) * 360);
    if (sweepDeg > 0.25) {
      const pathD = describeArcSweep(this.cx, this.cy, this.rTrack, nowAngle, sweepDeg);
      if (pathD) {
        this.arcGroup.appendChild(
          el('path', {
            d: pathD,
            fill: 'none',
            'stroke-width': this.trackWidth,
            'stroke-linecap': 'round',
            class: 'clock-arc-normal',
          })
        );
      }
    }

    // Discrete hourly regen tick dots along the track
    this.tickDotsGroup.innerHTML = '';
    tickTimes.slice(0, MAX_AWAY_HOURS).forEach((tMs, idx) => {
      if (tMs > clampedTargetMs + 1000) return;
      const td = new Date(tMs);
      const a = timeToAngle12(td);
      const p = polarToCartesian(this.cx, this.cy, this.rTrack, a);
      this.tickDotsGroup.appendChild(
        el('circle', {
          cx: p.x.toFixed(1),
          cy: p.y.toFixed(1),
          r: 2.6,
          class: idx >= fullCycleHours ? 'clock-regen-dot is-overflow' : 'clock-regen-dot',
        })
      );
    });

    // Center digital readout
    const hh = String(targetDate.getHours()).padStart(2, '0');
    const mm = String(targetDate.getMinutes()).padStart(2, '0');
    this.centerTimeText.textContent = `${hh}:${mm}`;

    const totalMins = Math.round(clampedHours * 60);
    const durH = Math.floor(totalMins / 60);
    const durM = totalMins % 60;
    this.centerDurText.textContent = durM ? `+${durH}h ${durM}m` : `+${durH}h`;

    const sameDay =
      nowDate.getFullYear() === targetDate.getFullYear() &&
      nowDate.getMonth() === targetDate.getMonth() &&
      nowDate.getDate() === targetDate.getDate();
    this.centerSubText.textContent = sameDay ? 'TODAY' : 'TOMORROW';
  }
}
