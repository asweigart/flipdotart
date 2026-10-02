// Creator: Al Sweigart
(function (global) {
  'use strict';

  class FlipDotArtDisplay extends EventTarget {
    constructor(
      div,
      width,
      height,
      fg = 'white',
      bg = 'black',
      style = 'rect',
      gap = 0,
      options = {}
    ) {
      super();

      if (!(div instanceof HTMLElement)) {
        throw new TypeError('div must be an HTMLElement');
      }
      if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
        throw new TypeError('width and height must be positive integers');
      }

      this.div = div;
      this.width = width;
      this.height = height;
      this.fg = this._normalizeColor(fg, 'white');
      this.bg = this._normalizeColor(bg, 'black');
      this.style = ['rect', 'dot', 'rounded'].includes(style) ? style : 'rect';
      this.gap = Number.isFinite(gap) && gap >= 0 ? gap : 0;

      this.loop = Boolean(options.loop);
      this.interactive = Boolean(options.interactive);
      this.speed = this._normalizeSpeed(options.speed ?? 1);

      this._frame = this._makeFrame(false);
      this._sequence = [];
      this._baseline = this._cloneFrame(this._frame);
      this._sequenceIndex = -1;
      this._playing = false;
      this._paused = false;
      this._timer = null;

      this.canvas = document.createElement('canvas');
      this.canvas.setAttribute('role', 'img');
      this.canvas.setAttribute('aria-label', `${width} by ${height} flip dot display`);
      this.canvas.style.display = 'block';
      this.canvas.style.width = '100%';
      this.canvas.style.height = '100%';
      this.canvas.style.touchAction = 'manipulation';
      this.canvas.style.backgroundColor = this.bg;
      this.div.appendChild(this.canvas);
      this.ctx = this.canvas.getContext('2d');

      this._boundPointer = (event) => this._handlePointer(event);
      this.canvas.addEventListener('pointerdown', this._boundPointer);

      this._resizeObserver = new ResizeObserver(() => this._resizeAndDraw());
      this._resizeObserver.observe(this.div);
      this._resizeAndDraw();
    }

    set(x, y) {
      if (!this._validCell(x, y)) return this;
      if (!this._frame[y][x]) {
        this._frame[y][x] = true;
        this._drawCell(x, y);
        this._emitChange('set', x, y);
      }
      return this;
    }

    clear(x, y) {
      if (!this._validCell(x, y)) return this;
      if (this._frame[y][x]) {
        this._frame[y][x] = false;
        this._drawCell(x, y);
        this._emitChange('clear', x, y);
      }
      return this;
    }

    invert(x, y) {
      if (!this._validCell(x, y)) return this;
      this._frame[y][x] = !this._frame[y][x];
      this._drawCell(x, y);
      this._emitChange('invert', x, y);
      return this;
    }

    clearAll() {
      this._frame = this._makeFrame(false);
      this.draw();
      this._emitChange('clearAll');
      return this;
    }

    fillAll() {
      this._frame = this._makeFrame(true);
      this.draw();
      this._emitChange('fillAll');
      return this;
    }

    setFrame(frame) {
      if (!Array.isArray(frame)) return this;
      const next = this._makeFrame(false);
      for (let y = 0; y < this.height; y++) {
        if (!Array.isArray(frame[y])) continue;
        for (let x = 0; x < this.width; x++) {
          next[y][x] = Boolean(frame[y][x]);
        }
      }
      this._frame = next;
      this.draw();
      this._emitChange('setFrame');
      return this;
    }

    toArray() {
      return this._cloneFrame(this._frame);
    }

    load(sequence) {
      this.pause();
      this._sequence = this._normalizeSequence(sequence);
      this._baseline = this._cloneFrame(this._frame);
      this._sequenceIndex = -1;
      this._paused = false;
      this._emit('load', { length: this._sequence.length });
      return this;
    }

    play() {
      if (!this._sequence.length) return this;
      if (this._playing) return this;

      // If the sequence already reached the end, start a fresh pass without
      // changing the current grid. Since each step uses invert(), replaying
      // the same sequence toggles those cells again.
      if (this._sequenceIndex >= this._sequence.length - 1) {
        this._sequenceIndex = -1;
      }

      this._paused = false;
      this._playing = true;
      this._emit('play', { index: this._sequenceIndex });
      this._playNext();
      return this;
    }

    pause() {
      if (this._timer !== null) {
        clearTimeout(this._timer);
        this._timer = null;
      }
      const wasPlaying = this._playing;
      this._playing = false;
      this._paused = true;
      if (wasPlaying) this._emit('pause', { index: this._sequenceIndex });
      return this;
    }

    next() {
      this.pause();
      if (!this._sequence.length) return this;
      if (this._sequenceIndex + 1 < this._sequence.length) {
        this.goto(this._sequenceIndex + 1);
      } else if (this.loop) {
        this.goto(-1);
        this.goto(0);
      }
      return this;
    }

    prev() {
      this.pause();
      if (!this._sequence.length) return this;
      if (this._sequenceIndex >= 0) this.goto(this._sequenceIndex - 1);
      return this;
    }

    goto(n) {
      this.pause();
      if (!Number.isInteger(n)) return this;
      if (n < -1 || n >= this._sequence.length || n === this._sequenceIndex) return this;

      if (n > this._sequenceIndex) {
        for (let i = this._sequenceIndex + 1; i <= n; i++) {
          const [x, y] = this._sequence[i];
          this.invert(x, y);
        }
      } else {
        for (let i = this._sequenceIndex; i > n; i--) {
          const [x, y] = this._sequence[i];
          this.invert(x, y);
        }
      }

      this._sequenceIndex = n;
      this._emit('step', { index: this._sequenceIndex });
      return this;
    }

    setSpeed(multiplier) {
      this.speed = this._normalizeSpeed(multiplier);
      this._emit('speedchange', { speed: this.speed });
      return this;
    }

    setLoop(enabled) {
      this.loop = Boolean(enabled);
      this._emit('loopchange', { loop: this.loop });
      return this;
    }

    setInteractive(enabled) {
      this.interactive = Boolean(enabled);
      this._emit('interactivechange', { interactive: this.interactive });
      return this;
    }

    draw() {
      const cssWidth = this._cssWidth || this.div.clientWidth;
      const cssHeight = this._cssHeight || this.div.clientHeight;
      this.ctx.clearRect(0, 0, cssWidth, cssHeight);
      for (let y = 0; y < this.height; y++) {
        for (let x = 0; x < this.width; x++) this._drawCell(x, y);
      }
      return this;
    }

    destroy() {
      this.pause();
      this._resizeObserver.disconnect();
      this.canvas.removeEventListener('pointerdown', this._boundPointer);
      this.canvas.remove();
    }

    get sequenceIndex() {
      return this._sequenceIndex;
    }

    get sequenceLength() {
      return this._sequence.length;
    }

    get isPlaying() {
      return this._playing;
    }

    _playNext() {
      if (!this._playing || !this._sequence.length) return;

      let nextIndex = this._sequenceIndex + 1;
      if (nextIndex >= this._sequence.length) {
        // A new pass always begins from the current grid state. Nothing is
        // reset or cleared: every sequence entry is applied with invert().
        this._sequenceIndex = -1;
        nextIndex = 0;
      }

      const [x, y, pause] = this._sequence[nextIndex];

      // Sequence playback is explicitly toggle-based, never set-based.
      this.invert(x, y);
      this._sequenceIndex = nextIndex;
      this._emit('step', { index: this._sequenceIndex });

      const isLastStep = nextIndex === this._sequence.length - 1;
      const delay = Math.max(0, pause / this.speed);

      if (isLastStep && !this.loop) {
        // Finish immediately after the last visible inversion. This makes a
        // second Play click immediately start another pass, which toggles the
        // same cells back to their previous states.
        this._playing = false;
        this._paused = false;
        this._timer = null;
        this._emit('end', { index: this._sequenceIndex });
        return;
      }

      this._timer = setTimeout(() => {
        this._timer = null;
        if (isLastStep && this.loop) this._sequenceIndex = -1;
        this._playNext();
      }, delay);
    }

    _resizeAndDraw() {
      const rect = this.div.getBoundingClientRect();
      const cssWidth = Math.max(1, rect.width);
      const cssHeight = Math.max(1, rect.height);
      const dpr = Math.max(1, global.devicePixelRatio || 1);

      this._cssWidth = cssWidth;
      this._cssHeight = cssHeight;

      const pixelWidth = Math.max(1, Math.round(cssWidth * dpr));
      const pixelHeight = Math.max(1, Math.round(cssHeight * dpr));
      if (this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight) {
        this.canvas.width = pixelWidth;
        this.canvas.height = pixelHeight;
      }

      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.draw();
    }

    _drawCell(x, y) {
      const cellW = this._cssWidth / this.width;
      const cellH = this._cssHeight / this.height;

      // Always erase the entire cell first. The canvas background supplies bg,
      // so cleared cells do not leave anti-aliased remnants of prior shapes.
      this.ctx.clearRect(x * cellW, y * cellH, cellW, cellH);
      if (!this._frame[y][x]) return;

      const gap = Math.min(this.gap, cellW, cellH);
      const left = x * cellW + gap / 2;
      const top = y * cellH + gap / 2;
      const w = Math.max(0, cellW - gap);
      const h = Math.max(0, cellH - gap);

      this.ctx.fillStyle = this.fg;
      this.ctx.beginPath();

      if (this.style === 'dot') {
        this.ctx.ellipse(left + w / 2, top + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      } else if (this.style === 'rounded') {
        const radius = Math.min(w, h) * 0.2;
        this._roundedRectPath(left, top, w, h, radius);
      } else {
        this.ctx.rect(left, top, w, h);
      }
      this.ctx.fill();
    }

    _roundedRectPath(x, y, w, h, r) {
      const radius = Math.min(r, w / 2, h / 2);
      this.ctx.moveTo(x + radius, y);
      this.ctx.arcTo(x + w, y, x + w, y + h, radius);
      this.ctx.arcTo(x + w, y + h, x, y + h, radius);
      this.ctx.arcTo(x, y + h, x, y, radius);
      this.ctx.arcTo(x, y, x + w, y, radius);
      this.ctx.closePath();
    }

    _handlePointer(event) {
      if (!this.interactive) return;
      const rect = this.canvas.getBoundingClientRect();
      const x = Math.floor(((event.clientX - rect.left) / rect.width) * this.width);
      const y = Math.floor(((event.clientY - rect.top) / rect.height) * this.height);
      this.invert(x, y);
    }

    _normalizeSequence(sequence) {
      if (!Array.isArray(sequence)) return [];
      return sequence
        .filter((step) => Array.isArray(step) && step.length >= 3)
        .map((step) => [Number(step[0]), Number(step[1]), Math.max(0, Number(step[2]) || 0)])
        .filter(([x, y]) => Number.isInteger(x) && Number.isInteger(y) && this._validCell(x, y));
    }

    _normalizeColor(color, fallback) {
      if (typeof color !== 'string') return fallback;
      const raw = color.trim();
      if (/^[0-9a-fA-F]{3}$/.test(raw) || /^[0-9a-fA-F]{6}$/.test(raw)) return `#${raw}`;
      if (/^#[0-9a-fA-F]{3}$/.test(raw) || /^#[0-9a-fA-F]{6}$/.test(raw)) return raw;
      if (global.CSS && CSS.supports && CSS.supports('color', raw)) return raw;
      return fallback;
    }

    _normalizeSpeed(value) {
      const n = Number(value);
      return Number.isFinite(n) && n > 0 ? n : 1;
    }

    _validCell(x, y) {
      return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < this.width && y < this.height;
    }

    _makeFrame(value) {
      return Array.from({ length: this.height }, () => Array(this.width).fill(Boolean(value)));
    }

    _cloneFrame(frame) {
      return frame.map((row) => row.slice());
    }

    _emitChange(action, x, y) {
      this._emit('change', { action, x, y, frame: this.toArray() });
    }

    _emit(type, detail) {
      this.dispatchEvent(new CustomEvent(type, { detail }));
    }
  }

  global.FlipDotArtDisplay = FlipDotArtDisplay;
})(typeof window !== 'undefined' ? window : globalThis);
