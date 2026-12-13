/**
 * Interactive 24-Hour Analog Clock Dial (SVG)
 *
 * Allows clicking or dragging a return-time handle around a 24h dial.
 * Visually shows:
 * - Current time hand
 * - Selected return time handle
 * - Shaded AFK arc (highlighting <=10h normal regen vs >10h cap-overflow arc)
 * - Discrete hourly regen tick markers along the AFK arc
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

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

function describeArc(cx, cy, r, startAngle, endAngle) {
  let sweep = endAngle - startAngle;
  if (sweep < 0) sweep += 360;
  if (sweep >= 359.99) sweep = 359.99;
  if (sweep <= 0.01) return '';
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, startAngle + sweep);
  const largeArc = sweep > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function timeToAngle24(dateObj) {
  const mins = dateObj.getHours() * 60 + dateObj.getMinutes() + dateObj.getSeconds() / 60;
  return (mins / (24 * 60)) * 360;
}

export class ReturnClock {
  constructor(container, { onChange }) {
    this.container = container;
    this.onChange = onChange;
    this.dragging = false;
    this.cx = 120;
    this.cy = 120;
    this.rTrack = 88;
    this.rNumbers = 105;

    this._buildSvg();
    this._bindEvents();
  }

  _buildSvg() {
    this.container.innerHTML = '';
    const svg = el('svg', {
      viewBox: '0 0 240 240',
      class: 'clock-svg',
      role: 'slider',
      'aria-label': 'Return time 24-hour clock dial',
      tabindex: '0',
    });

    // Outer face & inner ring
    svg.appendChild(el('circle', { cx: this.cx, cy: this.cy, r: 116, class: 'clock-face' }));
    svg.appendChild(el('circle', { cx: this.cx, cy: this.cy, r: this.rTrack, class: 'clock-track' }));

    // 24 hour tick marks & labels (00, 03, 06, 09, 12, 15, 18, 21)
    for (let h = 0; h < 24; h++) {
      const angle = (h / 24) * 360;
      const isMajor = h % 3 === 0;
      const p1 = polarToCartesian(this.cx, this.cy, this.rTrack - (isMajor ? 7 : 4), angle);
      const p2 = polarToCartesian(this.cx, this.cy, this.rTrack + (isMajor ? 4 : 2), angle);
      svg.appendChild(
        el('line', {
          x1: p1.x.toFixed(1),
          y1: p1.y.toFixed(1),
          x2: p2.x.toFixed(1),
          y2: p2.y.toFixed(1),
          class: isMajor ? 'clock-tick-major' : 'clock-tick-minor',
        })
      );

      if (isMajor) {
        const lp = polarToCartesian(this.cx, this.cy, this.rNumbers, angle);
        const label = el('text', {
          x: lp.x.toFixed(1),
          y: lp.y.toFixed(1),
          class: 'clock-label',
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
        });
        label.textContent = String(h).padStart(2, '0');
        svg.appendChild(label);
      }
    }

    // Dynamic arc layers
    this.arcNormal = el('path', { class: 'clock-arc-normal', fill: 'none' });
    this.arcOverflow = el('path', { class: 'clock-arc-overflow', fill: 'none' });
    svg.appendChild(this.arcNormal);
    svg.appendChild(this.arcOverflow);

    // Regen tick dots group
    this.tickDotsGroup = el('g', { class: 'clock-regen-dots' });
    svg.appendChild(this.tickDotsGroup);

    // Current time hand
    this.nowHand = el('line', {
      x1: this.cx,
      y1: this.cy,
      x2: this.cx,
      y2: this.cy - 68,
      class: 'clock-hand-now',
    });
    svg.appendChild(this.nowHand);

    // Target return time hand + draggable knob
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
      r: 9,
      class: 'clock-knob',
    });
    svg.appendChild(this.targetKnob);

    // Center hub + readout text
    svg.appendChild(el('circle', { cx: this.cx, cy: this.cy, r: 4, class: 'clock-hub' }));

    this.centerTimeText = el('text', {
      x: this.cx,
      y: this.cy - 14,
      class: 'clock-center-time',
      'text-anchor': 'middle',
    });
    this.centerSubText = el('text', {
      x: this.cx,
      y: this.cy + 26,
      class: 'clock-center-sub',
      'text-anchor': 'middle',
    });
    svg.appendChild(this.centerTimeText);
    svg.appendChild(this.centerSubText);

    this.svg = svg;
    this.container.appendChild(svg);
  }

  _bindEvents() {
    const updateFromPointer = (clientX, clientY) => {
      const rect = this.svg.getBoundingClientRect();
      const x = ((clientX - rect.left) / rect.width) * 240 - this.cx;
      const y = ((clientY - rect.top) / rect.height) * 240 - this.cy;
      let angle = (Math.atan2(y, x) * 180) / Math.PI + 90;
      if (angle < 0) angle += 360;

      // Snap to 15-minute increments for effortless dragging
      const totalMinsRaw = (angle / 360) * 24 * 60;
      const snappedMins = (Math.round(totalMinsRaw / 15) * 15) % (24 * 60);
      const hour = Math.floor(snappedMins / 60);
      const minute = snappedMins % 60;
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

  render({ nowMs, targetMs, tickTimes = [], hoursAway = 0, fullCycleHours = 10 }) {
    const nowDate = new Date(nowMs);
    const targetDate = new Date(targetMs);
    this._lastTargetDate = targetDate;

    const nowAngle = timeToAngle24(nowDate);
    const targetAngle = timeToAngle24(targetDate);

    // Current hand
    const nowPt = polarToCartesian(this.cx, this.cy, 62, nowAngle);
    this.nowHand.setAttribute('x2', nowPt.x.toFixed(1));
    this.nowHand.setAttribute('y2', nowPt.y.toFixed(1));

    // Target hand + knob
    const targetPt = polarToCartesian(this.cx, this.cy, this.rTrack, targetAngle);
    this.targetHand.setAttribute('x2', targetPt.x.toFixed(1));
    this.targetHand.setAttribute('y2', targetPt.y.toFixed(1));
    this.targetKnob.setAttribute('cx', targetPt.x.toFixed(1));
    this.targetKnob.setAttribute('cy', targetPt.y.toFixed(1));

    // AFK sweep arcs: normal up to fullCycleHours (10h), overflow beyond 10h
    const clampedHours = Math.max(0, Math.min(24, hoursAway));
    const normalHours = Math.min(clampedHours, fullCycleHours);
    const overflowHours = Math.max(0, clampedHours - fullCycleHours);

    const normalSweepDeg = (normalHours / 24) * 360;
    const overflowSweepDeg = (overflowHours / 24) * 360;

    this.arcNormal.setAttribute(
      'd',
      normalSweepDeg > 0.2 ? describeArc(this.cx, this.cy, this.rTrack, nowAngle, nowAngle + normalSweepDeg) : ''
    );
    this.arcOverflow.setAttribute(
      'd',
      overflowSweepDeg > 0.2
        ? describeArc(
            this.cx,
            this.cy,
            this.rTrack,
            (nowAngle + normalSweepDeg) % 360,
            (nowAngle + normalSweepDeg + overflowSweepDeg) % 360
          )
        : ''
    );

    // Render regen tick dots along the dial (cap at 24 dots to stay crisp)
    this.tickDotsGroup.innerHTML = '';
    const visibleTicks = tickTimes.slice(0, 24);
    visibleTicks.forEach((tMs, idx) => {
      const a = timeToAngle24(new Date(tMs));
      const p = polarToCartesian(this.cx, this.cy, this.rTrack, a);
      const isOverflowTick = idx >= fullCycleHours;
      this.tickDotsGroup.appendChild(
        el('circle', {
          cx: p.x.toFixed(1),
          cy: p.y.toFixed(1),
          r: 3.2,
          class: isOverflowTick ? 'clock-regen-dot is-overflow' : 'clock-regen-dot',
        })
      );
    });

    // Center digital readout
    const hh = String(targetDate.getHours()).padStart(2, '0');
    const mm = String(targetDate.getMinutes()).padStart(2, '0');
    this.centerTimeText.textContent = `${hh}:${mm}`;

    const sameDay =
      nowDate.getFullYear() === targetDate.getFullYear() &&
      nowDate.getMonth() === targetDate.getMonth() &&
      nowDate.getDate() === targetDate.getDate();
    this.centerSubText.textContent = sameDay ? 'TODAY' : 'TOMORROW';
  }
}
