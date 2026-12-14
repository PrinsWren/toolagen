/**
 * Interactive 12-Hour Dual-Ring Analog Clock Dial (SVG)
 *
 * Android-alarm-style 2-ring clock:
 * - Outer ring: AM (00, 1..11)
 * - Inner ring: PM (12, 13..23)
 *
 * Visually shows:
 * - Current time hand
 * - Selected return time hand + draggable knob (snaps to outer AM or inner PM ring)
 * - Shaded AFK arc across rings (<=10h normal regen vs >10h cap-overflow)
 * - Discrete hourly regen tick dots along each ring's rim
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const CLOCK_HOUR_MS = 3_600_000;
const CLOCK_HALF_DAY_MS = 12 * CLOCK_HOUR_MS;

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
  if (sweep <= 0.15) return '';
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

function nextHalfDayBoundaryMs(ms) {
  const d = new Date(ms);
  if (d.getHours() < 12) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0).getTime();
  }
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
}

export class ReturnClock {
  constructor(container, { onChange }) {
    this.container = container;
    this.onChange = onChange;
    this.dragging = false;
    this.size = 260;
    this.cx = 130;
    this.cy = 130;
    this.rOuter = 104;
    this.rInner = 74;
    this.outerWidth = 22;
    this.innerWidth = 19;
    this.rSplit = (this.rOuter + this.rInner) / 2;
    this._lastAngle = 0;

    this._buildSvg();
    this._bindEvents();
  }

  _buildSvg() {
    this.container.innerHTML = '';
    const svg = el('svg', {
      viewBox: `0 0 ${this.size} ${this.size}`,
      class: 'clock-svg',
      role: 'slider',
      'aria-label': 'Return time 12-hour dual-ring clock dial (outer AM, inner PM)',
      tabindex: '0',
    });

    // Outer face & dual concentric tracks (outer = AM, inner = PM)
    svg.appendChild(el('circle', { cx: this.cx, cy: this.cy, r: 126, class: 'clock-face' }));
    svg.appendChild(
      el('circle', {
        cx: this.cx,
        cy: this.cy,
        r: this.rOuter,
        'stroke-width': this.outerWidth,
        class: 'clock-track clock-track-outer',
      })
    );
    svg.appendChild(
      el('circle', {
        cx: this.cx,
        cy: this.cy,
        r: this.rInner,
        'stroke-width': this.innerWidth,
        class: 'clock-track clock-track-inner',
      })
    );

    // Dynamic AFK arc layers (rendered behind hands & hour labels)
    this.arcGroup = el('g', { class: 'clock-arcs' });
    svg.appendChild(this.arcGroup);

    // Regen tick dots along outer/inner rims
    this.tickDotsGroup = el('g', { class: 'clock-regen-dots' });
    svg.appendChild(this.tickDotsGroup);

    // Current time hand + tip dot
    this.nowHand = el('line', {
      x1: this.cx,
      y1: this.cy,
      x2: this.cx,
      y2: this.cy - this.rInner,
      class: 'clock-hand-now',
    });
    this.nowDot = el('circle', {
      cx: this.cx,
      cy: this.cy - this.rInner,
      r: 3,
      class: 'clock-now-dot',
    });
    svg.appendChild(this.nowHand);
    svg.appendChild(this.nowDot);

    // Target return time hand + Android-style selection circle behind the hour label
    this.targetHand = el('line', {
      x1: this.cx,
      y1: this.cy,
      x2: this.cx,
      y2: this.cy - this.rOuter,
      class: 'clock-hand-target',
    });
    svg.appendChild(this.targetHand);

    this.targetKnob = el('circle', {
      cx: this.cx,
      cy: this.cy - this.rOuter,
      r: 11.5,
      class: 'clock-knob',
    });
    svg.appendChild(this.targetKnob);

    this.targetKnobPip = el('circle', {
      cx: this.cx,
      cy: this.cy - this.rOuter,
      r: 2.3,
      class: 'clock-knob-pip',
    });
    svg.appendChild(this.targetKnobPip);

    // Center hub
    svg.appendChild(el('circle', { cx: this.cx, cy: this.cy, r: 3.5, class: 'clock-hub' }));

    // Hour labels: outer ring = AM (00, 1..11), inner ring = PM (12, 13..23)
    this.hourLabels = new Map();
    const labelsGroup = el('g', { class: 'clock-labels' });

    for (let i = 0; i < 12; i++) {
      const angle = i * 30;

      // Outer ring: AM (0..11)
      const amHour = i;
      const pOuter = polarToCartesian(this.cx, this.cy, this.rOuter, angle);
      const amLabel = el('text', {
        x: pOuter.x.toFixed(1),
        y: pOuter.y.toFixed(1),
        class: 'clock-label clock-label-am',
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
      });
      amLabel.textContent = amHour === 0 ? '00' : String(amHour);
      labelsGroup.appendChild(amLabel);
      this.hourLabels.set(amHour, amLabel);

      // Inner ring: PM (12..23)
      const pmHour = i + 12;
      const pInner = polarToCartesian(this.cx, this.cy, this.rInner, angle);
      const pmLabel = el('text', {
        x: pInner.x.toFixed(1),
        y: pInner.y.toFixed(1),
        class: 'clock-label clock-label-pm',
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
      });
      pmLabel.textContent = String(pmHour);
      labelsGroup.appendChild(pmLabel);
      this.hourLabels.set(pmHour, pmLabel);
    }
    svg.appendChild(labelsGroup);

    // Center digital readout
    this.centerTimeText = el('text', {
      x: this.cx,
      y: this.cy - 6,
      class: 'clock-center-time',
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    });
    this.centerSubText = el('text', {
      x: this.cx,
      y: this.cy + 14,
      class: 'clock-center-sub',
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    });
    svg.appendChild(this.centerTimeText);
    svg.appendChild(this.centerSubText);

    this.svg = svg;
    this.container.appendChild(svg);
  }

  _bindEvents() {
    const updateFromPointer = (clientX, clientY) => {
      const rect = this.svg.getBoundingClientRect();
      const x = ((clientX - rect.left) / rect.width) * this.size - this.cx;
      const y = ((clientY - rect.top) / rect.height) * this.size - this.cy;
      const dist = Math.hypot(x, y);

      let angle = this._lastAngle;
      if (dist >= 12) {
        angle = (Math.atan2(y, x) * 180) / Math.PI + 90;
        if (angle < 0) angle += 360;
        this._lastAngle = angle;
      }

      // Outer ring = AM (00–11), Inner ring = PM (12–23)
      const isPm = dist < this.rSplit;

      // Snap to 15-minute increments around the 12-hour dial
      const mins12Raw = (angle / 360) * 12 * 60;
      const snapped12 = (Math.round(mins12Raw / 15) * 15) % (12 * 60);
      const hour = Math.floor(snapped12 / 60) + (isPm ? 12 : 0);
      const minute = snapped12 % 60;
      this.onChange(hour, minute);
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

    // Keyboard arrow support (±30m per press)
    this.svg.addEventListener('keydown', (e) => {
      if (!this._lastTargetDate) return;
      let delta = 0;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') delta = 30;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') delta = -30;
      if (!delta) return;
      e.preventDefault();
      const curMins = this._lastTargetDate.getHours() * 60 + this._lastTargetDate.getMinutes();
      const nextMins = (curMins + delta + 1440) % 1440;
      this.onChange(Math.floor(nextMins / 60), nextMins % 60);
    });
  }

  _appendArcInterval(startMs, endMs, className) {
    let cur = startMs;
    let guard = 0;
    while (cur < endMs - 1000 && guard++ < 6) {
      const d = new Date(cur);
      const isPm = d.getHours() >= 12;
      const boundary = nextHalfDayBoundaryMs(cur);
      const segEnd = Math.min(endMs, boundary);
      const durationMs = Math.max(0, segEnd - cur);
      if (durationMs <= 1000) {
        cur = segEnd + 1000;
        continue;
      }
      const startAngle = timeToAngle12(d);
      const sweepDeg = Math.min(359.95, (durationMs / CLOCK_HALF_DAY_MS) * 360);
      const r = isPm ? this.rInner : this.rOuter;
      const strokeWidth = isPm ? this.innerWidth : this.outerWidth;
      const pathD = describeArcSweep(this.cx, this.cy, r, startAngle, sweepDeg);
      if (pathD) {
        this.arcGroup.appendChild(
          el('path', {
            d: pathD,
            fill: 'none',
            'stroke-width': strokeWidth,
            class: className,
          })
        );
      }
      cur = segEnd;
    }
  }

  render({ nowMs, targetMs, tickTimes = [], hoursAway = 0, fullCycleHours = 10 }) {
    const nowDate = new Date(nowMs);
    const targetDate = new Date(targetMs);
    this._lastTargetDate = targetDate;

    const nowIsPm = nowDate.getHours() >= 12;
    const targetHour = targetDate.getHours();
    const targetMin = targetDate.getMinutes();
    const targetIsPm = targetHour >= 12;

    const nowAngle = timeToAngle12(nowDate);
    const targetAngle = timeToAngle12(targetDate);
    this._lastAngle = targetAngle;

    // Current time hand
    const rNow = nowIsPm ? this.rInner : this.rOuter;
    const nowPt = polarToCartesian(this.cx, this.cy, rNow, nowAngle);
    this.nowHand.setAttribute('x2', nowPt.x.toFixed(1));
    this.nowHand.setAttribute('y2', nowPt.y.toFixed(1));
    this.nowDot.setAttribute('cx', nowPt.x.toFixed(1));
    this.nowDot.setAttribute('cy', nowPt.y.toFixed(1));

    // Target hand + Android-style ring selector knob
    const rTarget = targetIsPm ? this.rInner : this.rOuter;
    const knobRadius = targetIsPm ? 10 : 11.5;
    const targetPt = polarToCartesian(this.cx, this.cy, rTarget, targetAngle);
    const handEndPt = polarToCartesian(this.cx, this.cy, Math.max(0, rTarget - knobRadius), targetAngle);

    this.targetHand.setAttribute('x2', handEndPt.x.toFixed(1));
    this.targetHand.setAttribute('y2', handEndPt.y.toFixed(1));
    this.targetKnob.setAttribute('cx', targetPt.x.toFixed(1));
    this.targetKnob.setAttribute('cy', targetPt.y.toFixed(1));
    this.targetKnob.setAttribute('r', String(knobRadius));

    // Show center pip inside knob when on a fractional minute (not centered directly on an hour label)
    const isExactHour = targetMin === 0;
    this.targetKnobPip.setAttribute('cx', targetPt.x.toFixed(1));
    this.targetKnobPip.setAttribute('cy', targetPt.y.toFixed(1));
    this.targetKnobPip.setAttribute('opacity', isExactHour ? '0' : '1');

    // Highlight active ring & exact selected hour label
    this.hourLabels.forEach((labelEl, h) => {
      const isLabelPm = h >= 12;
      const isSelected = isExactHour && h === targetHour;
      labelEl.classList.toggle('is-selected', isSelected);
      labelEl.classList.toggle('is-active-ring', isLabelPm === targetIsPm);
    });

    // AFK sweep arcs split cleanly across AM (outer) and PM (inner) rings
    this.arcGroup.innerHTML = '';
    const clampedHours = Math.max(0, Math.min(24, hoursAway));
    const normalHours = Math.min(clampedHours, fullCycleHours);
    const overflowHours = Math.max(0, clampedHours - fullCycleHours);

    const normalEndMs = nowMs + normalHours * CLOCK_HOUR_MS;
    const totalEndMs = nowMs + clampedHours * CLOCK_HOUR_MS;

    if (normalHours > 0.01) {
      this._appendArcInterval(nowMs, normalEndMs, 'clock-arc-normal');
    }
    if (overflowHours > 0.01) {
      this._appendArcInterval(normalEndMs, totalEndMs, 'clock-arc-overflow');
    }

    // Regen tick dots along outer AM rim (rOuter + 14) and inner PM rim (rInner - 13)
    this.tickDotsGroup.innerHTML = '';
    const visibleTicks = tickTimes.slice(0, 24);
    visibleTicks.forEach((tMs, idx) => {
      const td = new Date(tMs);
      const isPm = td.getHours() >= 12;
      const a = timeToAngle12(td);
      const rDot = isPm ? this.rInner - 13 : this.rOuter + 14;
      const p = polarToCartesian(this.cx, this.cy, rDot, a);
      const isOverflowTick = idx >= fullCycleHours;
      this.tickDotsGroup.appendChild(
        el('circle', {
          cx: p.x.toFixed(1),
          cy: p.y.toFixed(1),
          r: 2.7,
          class: isOverflowTick ? 'clock-regen-dot is-overflow' : 'clock-regen-dot',
        })
      );
    });

    // Center digital readout
    const hh = String(targetHour).padStart(2, '0');
    const mm = String(targetMin).padStart(2, '0');
    this.centerTimeText.textContent = `${hh}:${mm}`;

    const sameDay =
      nowDate.getFullYear() === targetDate.getFullYear() &&
      nowDate.getMonth() === targetDate.getMonth() &&
      nowDate.getDate() === targetDate.getDate();
    this.centerSubText.textContent = `${sameDay ? 'TODAY' : 'TOMORROW'} · ${targetIsPm ? 'PM' : 'AM'}`;
  }
}
