(() => {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const scene   = document.getElementById("scene");
  const stage   = document.getElementById("stage");
  const hint    = document.getElementById("hint");
  const micBtn  = document.getElementById("micBtn");
  const blowBtn = document.getElementById("blowBtn");
  const resetBtn= document.getElementById("resetBtn");
  const sens    = document.getElementById("sens");
  const meterFill = document.getElementById("meterFill");
  const meterMark = document.getElementById("meterMark");

  // ---------- Build cream rosettes + cherries around the top rim ----------
  const rosettes = document.getElementById("rosettes");
  const N = 10, cx = 400, cy = 300, rx = 118, ry = 16;
  const pts = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    pts.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  pts.sort((p, q) => p.y - q.y);           // draw back ones first
  pts.forEach(({ x, y }) => {
    const r = document.createElementNS(SVG_NS, "path");
    r.setAttribute("class", "part rosette");
    r.setAttribute("d",
      `M${x - 11},${y} q2,-12 11,-14 q9,2 11,14 q-11,6 -22,0 Z`);
    const c = document.createElementNS(SVG_NS, "circle");
    c.setAttribute("class", "part cherry");
    c.setAttribute("cx", x); c.setAttribute("cy", y - 16); c.setAttribute("r", 6.5);
    const s = document.createElementNS(SVG_NS, "path");
    s.setAttribute("class", "part stem");
    s.setAttribute("d", `M${x},${y - 22} q3,-10 9,-13`);
    rosettes.append(r, c, s);
  });

  // ---------- State machine ----------
  // 0 = curtain closed, outline cake, candle lit
  // 1 = curtain open, pastel cake, candle glowing bright/dull
  // 2 = candle out, "Happy Birthday" written
  let state = 0;
  let lastBlow = -Infinity;
  const COOLDOWN = 2500; // ms between accepted blows

  function blow() {
    const now = performance.now();
    if (now - lastBlow < COOLDOWN || state >= 2) return;
    lastBlow = now;

    if (state === 0) {
      stage.classList.add("ruffle");
      setTimeout(() => stage.classList.remove("ruffle"), 600);
      setTimeout(() => {
        stage.classList.add("opened");
        scene.classList.add("colored", "glowing");
      }, 350);
      hint.textContent = "Make a wish… then blow out the candle";
      state = 1;
    } else if (state === 1) {
      scene.classList.remove("glowing");
      scene.classList.add("out");
      hint.style.opacity = 0;
      resetBtn.hidden = false;
      state = 2;
    }
  }

  function reset() {
    scene.classList.remove("colored", "glowing", "out");
    stage.classList.remove("opened");
    hint.textContent = "Blow gently at your screen";
    hint.style.opacity = 0.75;
    resetBtn.hidden = true;
    state = 0;
    lastBlow = performance.now();
  }

  blowBtn.addEventListener("click", blow);
  resetBtn.addEventListener("click", reset);
  document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && e.target === document.body) { e.preventDefault(); blow(); }
  });

  // ---------- Microphone blow detection ----------
  // A blow is loud, broadband, low-frequency-heavy noise that lasts a moment.
  // We track RMS loudness against a calibrated noise floor and require it
  // to stay above threshold for SUSTAIN ms.
  let ctx, analyser, stream, rafId;
  let floor = 0.01;            // ambient noise RMS (calibrated)
  let aboveSince = 0;
  const SUSTAIN = 180;         // ms

  function thresholdFor(level) {
    // sensitivity 1 (hard) .. 10 (easy)
    const mult = 9 - (level - 1) * 0.75;      // 9x .. ~2.25x noise floor
    return Math.max(floor * mult, 0.03 + (10 - level) * 0.012);
  }

  async function startMic() {
    if (!navigator.mediaDevices?.getUserMedia) {
      hint.textContent = "Mic not supported here — use the Blow button or Space.";
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
    } catch (err) {
      hint.textContent = "Mic blocked — allow it in the browser, or use the Blow button.";
      return;
    }
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(stream);
    // Low-pass: breath energy sits mostly below ~1 kHz; this damps speech sibilance/music highs
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.frequency.value = 900;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(lp).connect(analyser);

    micBtn.textContent = "🎤 Mic on";
    micBtn.classList.add("on");
    hint.textContent = state === 0 ? "Blow gently at your screen" : hint.textContent;

    // calibrate noise floor over ~0.8 s
    const buf = new Float32Array(analyser.fftSize);
    const samples = [];
    const t0 = performance.now();
    (function calibrate() {
      analyser.getFloatTimeDomainData(buf);
      samples.push(rms(buf));
      if (performance.now() - t0 < 800) requestAnimationFrame(calibrate);
      else {
        samples.sort((a, b) => a - b);
        floor = Math.max(samples[Math.floor(samples.length * 0.6)] || 0.01, 0.004);
        loop();
      }
    })();
  }

  function stopMic() {
    cancelAnimationFrame(rafId);
    stream?.getTracks().forEach(t => t.stop());
    ctx?.close();
    ctx = analyser = stream = null;
    micBtn.textContent = "🎤 Start mic";
    micBtn.classList.remove("on");
    meterFill.style.width = "0%";
  }

  function rms(buf) {
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    return Math.sqrt(s / buf.length);
  }

  function loop() {
    const buf = new Float32Array(analyser.fftSize);
    const tick = () => {
      analyser.getFloatTimeDomainData(buf);
      const level = rms(buf);
      const th = thresholdFor(+sens.value);
      const scale = th * 2;                          // meter: threshold at 50%
      meterFill.style.width = Math.min(100, (level / scale) * 100) + "%";
      meterMark.style.left = "50%";

      const now = performance.now();
      if (level > th) {
        if (!aboveSince) aboveSince = now;
        if (now - aboveSince > SUSTAIN) { blow(); aboveSince = 0; }
      } else {
        aboveSince = 0;
        // slowly adapt floor to room noise when quiet
        floor = floor * 0.995 + level * 0.005;
      }
      rafId = requestAnimationFrame(tick);
    };
    tick();
  }

  micBtn.addEventListener("click", () => (ctx ? stopMic() : startMic()));
})();
