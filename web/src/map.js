import mask from "./land.txt?raw";
export function startMap() {
  const $ = (q) => document.querySelector(q),
    land = atob(mask);
  let visible = true;
  const [base, front] = [...document.querySelectorAll("canvas")].map((c) =>
    c.getContext("2d"),
  );
  let w,
    h,
    mobile,
    paths = [],
    motion = matchMedia("(prefers-reduced-motion: reduce)"),
    paused = motion.matches,
    t = 0,
    last = 0,
    frame;
  const tau = Math.PI * 2,
    rad = tau / 360,
    clamp = (x) => Math.min(1, Math.max(0, x));
  function ground(lon, lat) {
    let j =
      Math.round((90 - lat) / 0.75) * 480 +
      ((Math.round((lon + 180) / 0.75) + 480) % 480);
    return (land.charCodeAt(j >> 3) & (1 << (j % 8))) !== 0;
  }
  function point(c, x, y, r) {
    c.beginPath();
    c.arc(x, y, r, 0, tau);
    c.fill();
  }
  function build() {
    w = $(".sky").clientWidth;
    h = $(".sky").clientHeight;
    mobile = w <= 700;
    const scale = Math.min(2, devicePixelRatio);
    for (const c of [base, front]) {
      c.canvas.width = w * scale;
      c.canvas.height = h * scale;
      c.scale(scale, scale);
    }
    const step = mobile ? 5 : Math.max(6, Math.round(w / 202));
    const width = mobile ? w * 1.72 : w * 1.07,
      height = mobile ? h * 0.87 : Math.min(w * 0.55, h * 0.94),
      mid = h * 0.54;
    function proj(lon, lat) {
      return [
        w * 0.5 + ((lon - 6) * width) / 360,
        mid - ((lat - 10) * height) / 174,
      ];
    }
    base.fillStyle = "#414952";
    for (let y = 0; y < h; y += step)
      for (let x = 0; x < w; x += step) {
        let lon = ((x - w * 0.5) * 360) / width + 6,
          lat = 10 - ((y - mid) * 174) / height;
        if (Math.abs(lat) > 85 || !ground(lon, lat)) continue;
        const size = step * 0.5;
        base.globalAlpha = 0.28;
        base.fillRect(x - size / 2, y - size / 2, size, size);
      }
    base.globalAlpha = 1;
    const coords = mobile
      ? [
          [-84, 51],
          [-22, 65],
          [51, 67],
          [94, 48],
          [-72, -30],
          [20, -35],
          [96, -20],
        ]
      : [
          [-123, 48],
          [-74, 41],
          [-47, -20],
          [-2, 52],
          [38, 56],
          [88, 57],
          [139, 36],
          [104, 2],
          [145, -33],
          [18, -34],
        ];
    const pts = coords.map((v) => proj(...v));
    const links = mobile
      ? [
          [0, 1, 0.23],
          [2, 3, 0.3],
          [4, 5, 0.32],
          [5, 6, 0.23],
        ]
      : [
          [0, 1, 0.34],
          [1, 3, 0.29],
          [3, 5, 0.22],
          [5, 6, 0.32],
          [6, 7, 0.25],
          [7, 8, 0.2],
          [2, 9, 0.2],
          [0, 2, 0.24],
          [5, 8, 0.18],
        ];
    paths = links.map(([i, j, k]) => {
      let [x, y] = pts[i],
        [X, Z] = pts[j],
        dx = X - x,
        dy = Z - y,
        L = Math.hypot(dx, dy),
        mx = (x + X) / 2 + dy * k,
        my = (y + Z) / 2 - Math.abs(dx) * k - L * 0.09;
      return (q) => [
        (1 - q) ** 2 * x + 2 * q * (1 - q) * mx + q * q * X,
        (1 - q) ** 2 * y + 2 * q * (1 - q) * my + q * q * Z,
      ];
    });
    for (const at of paths) {
      base.beginPath();
      for (let j = 0; j <= 90; j++) base.lineTo(...at(j / 90));
      base.strokeStyle = "#afb5bd";
      base.lineWidth = 0.95;
      base.stroke();
    }
    for (const [x, y] of pts) {
      base.fillStyle = "#363e4815";
      point(base, x, y, 10);
      base.fillStyle = "#fff";
      point(base, x, y, 5.5);
      base.fillStyle = "#343941";
      point(base, x, y, 3.8);
    }
    let fade =
      "radial-gradient(ellipse " +
      (mobile ? "91% 41%" : "40% 36%") +
      " at 50% 48%,transparent 35%,rgba(0,0,0,.06) 57%,black 100%),linear-gradient(transparent 6%,black 27%,black 81%,transparent 98%)";
    for (const c of [base, front]) {
      c.canvas.style.maskImage = fade;
      c.canvas.style.maskComposite = "intersect";
    }
    draw();
  }
  function draw() {
    front.clearRect(0, 0, w, h);
    for (const [i, at] of paths.entries()) {
      let q = (t / (4.8 + (i % 3)) + 0.21 + i * 0.367) % 1.38;
      if (q > 1.17) continue;
      for (let j = 0; j < 20; j++) {
        let v = q - j * 0.009;
        if (v < 0 || v > 1) continue;
        front.beginPath();
        front.moveTo(...at(v));
        front.lineTo(...at(Math.max(0, v - 0.01)));
        front.strokeStyle = "rgba(28,35,47," + (0.78 - j * 0.038) + ")";
        front.lineWidth = 1.45;
        front.stroke();
      }
      if (q <= 1) {
        front.fillStyle = "#15191f";
        point(front, ...at(q), 2.6);
      }
    }
  }
  function tick(now) {
    if (now - last >= 32) {
      t += Math.min(0.075, (now - last) / 1000);
      last = now;
      draw();
    }
    if (!paused && visible) frame = requestAnimationFrame(tick);
  }
  function play() {
    cancelAnimationFrame(frame);
    $("#pause").setAttribute(
      "aria-label",
      paused ? "Включить анимацию" : "Остановить анимацию",
    );
    $("#pause path").setAttribute(
      "d",
      paused ? "M7 5l11 7-11 7z" : "M9 5v14m6-14v14",
    );
    if (!paused && visible) frame = requestAnimationFrame(tick);
  }
  $("#pause").onclick = () => {
    paused = !paused;
    play();
  };
  motion.onchange = () => {
    paused = motion.matches;
    play();
  };

  const size = new ResizeObserver(build),
    view = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      play();
    });
  size.observe($(".sky"));
  view.observe($(".sky"));
  build();
  play();
  return () => {
    cancelAnimationFrame(frame);
    size.disconnect();
    view.disconnect();
    motion.onchange = null;
  };
}
