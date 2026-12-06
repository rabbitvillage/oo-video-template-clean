/*
 * 示意縮圖產生器
 * 用途：正式片源接上之前，用程式畫出「示意縮圖」當佔位圖。
 * 不載入任何外部圖片。接上真實影片後，改成用影片截圖即可，這個檔案可以整個移除。
 */
(function () {
  let UID = 0;

  function rng(seed) {
    let a = (seed * 2654435761) >>> 0 || 7;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const st = (s) => s.map(([o, c, op]) => `<stop offset="${o}" stop-color="${c}"${op != null ? ` stop-opacity="${op}"` : ''}/>`).join('');
  const LG = (id, s, x2 = 0, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${st(s)}</linearGradient>`;
  const RG = (id, s, cx = 0.5, cy = 0.5, r = 0.5) => `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}">${st(s)}</radialGradient>`;
  const BLUR = (id, d) => `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${d}"/></filter>`;
  const f = (n) => n.toFixed(1);

  function ridge(r, base, amp, peaky = 1) {
    const p1 = r() * 6, p2 = r() * 6, p3 = r() * 6;
    const f1 = 0.018 + r() * 0.02, f2 = 0.05 + r() * 0.04, f3 = 0.12 + r() * 0.06;
    let pts = ['0,200'];
    for (let x = 0; x <= 200; x += 4) {
      const y = base - amp * (0.55 * Math.pow(Math.abs(Math.sin(x * f1 + p1)), peaky) + 0.3 * (0.5 + 0.5 * Math.sin(x * f2 + p2)) + 0.15 * Math.sin(x * f3 + p3));
      pts.push(`${x},${f(y)}`);
    }
    pts.push('200,200');
    return pts.join(' ');
  }

  const S = {
    sunset(r, P) {
      let refl = '';
      for (let i = 0; i < 16; i++) {
        const y = 121 + i * 2.6, w = 34 - i * 1.5 + r() * 8, x = 112 - w / 2 + (r() - 0.5) * 5;
        refl += `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="0.9" fill="#ffd9a0" opacity="${f(0.8 - i * 0.045)}"/>`;
      }
      let clouds = '';
      for (let i = 0; i < 5; i++) clouds += `<ellipse cx="${f(30 + r() * 150)}" cy="${f(68 + r() * 30)}" rx="${f(18 + r() * 30)}" ry="${f(1.2 + r() * 2)}" fill="#ffb08a" opacity="${f(0.25 + r() * 0.3)}"/>`;
      return {
        defs: LG(P + 's', [[0, '#241b45'], [0.42, '#b34a78'], [0.7, '#f08a5d'], [0.86, '#ffc98b'], [1, '#ffe2b0']]) +
          RG(P + 'g', [[0, '#fff4d6', 1], [0.3, '#ffd08a', 0.55], [1, '#ff9a5a', 0]]) +
          LG(P + 'w', [[0, '#8a4f7a'], [0.35, '#3d2b5c'], [1, '#141230']]),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/>${clouds}<circle cx="112" cy="118" r="62" fill="url(#${P}g)"/><circle cx="112" cy="116" r="12" fill="#fff3d4"/><rect y="118" width="200" height="82" fill="url(#${P}w)"/><path d="M28 118 Q48 106 66 110 Q82 104 96 118 Z" fill="#2a1b3a"/>${refl}`
      };
    },
    mountains(r, P) {
      let birds = '';
      for (let i = 0; i < 4; i++) { const x = 70 + r() * 70, y = 70 + r() * 20, s = 1.5 + r() * 1.5; birds += `<path d="M${f(x - s)} ${f(y - s * 0.5)} Q${f(x - s * 0.4)} ${f(y - s * 0.6)} ${f(x)} ${f(y)} Q${f(x + s * 0.4)} ${f(y - s * 0.6)} ${f(x + s)} ${f(y - s * 0.5)}" stroke="#3b4a66" stroke-width=".5" fill="none"/>`; }
      return {
        defs: LG(P + 's', [[0, '#8fa9cc'], [0.5, '#dce2ec'], [0.72, '#f6dccb'], [1, '#f2c4a8']]) + LG(P + 'm', [[0, '#ffffff', 0], [1, '#ffffff', 0.8]]),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/><circle cx="128" cy="92" r="9" fill="#fff6ea" opacity=".9"/>${birds}
          <polygon points="${ridge(r, 108, 30, 1.4)}" fill="#97a9c4"/>
          <polygon points="${ridge(r, 120, 24, 1.2)}" fill="#7187a9"/>
          <rect y="104" width="200" height="34" fill="url(#${P}m)" opacity=".75"/>
          <polygon points="${ridge(r, 134, 18, 1)}" fill="#4e6588"/>
          <rect y="124" width="200" height="26" fill="url(#${P}m)" opacity=".45"/>
          <polygon points="${ridge(r, 150, 14, 1)}" fill="#2b3f60"/>`
      };
    },
    city(r, P) {
      let b = '', x = -4;
      while (x < 204) {
        const w = 7 + r() * 14, mid = 1 - Math.abs(x - 100) / 140, h = 18 + r() * 40 + mid * 34;
        const c = ['#0e1233', '#141840', '#1b1f4d', '#10143a'][Math.floor(r() * 4)];
        b += `<rect x="${f(x)}" y="${f(150 - h)}" width="${f(w)}" height="${f(h + 1)}" fill="${c}"/>`;
        for (let wy = 150 - h + 3; wy < 147; wy += 3.2) for (let wx = x + 1.5; wx < x + w - 1.5; wx += 2.6) if (r() < 0.3) b += `<rect x="${f(wx)}" y="${f(wy)}" width="1.2" height="1.4" fill="#ffd27a" opacity="${f(0.45 + r() * 0.5)}"/>`;
        x += w + r() * 1.5;
      }
      let refl = '';
      for (let i = 0; i < 26; i++) refl += `<rect x="${f(r() * 200)}" y="${f(152 + r() * 30)}" width="${f(1 + r() * 4)}" height=".7" fill="#ffcf7a" opacity="${f(0.15 + r() * 0.35)}"/>`;
      let stars = '';
      for (let i = 0; i < 30; i++) stars += `<circle cx="${f(r() * 200)}" cy="${f(r() * 90)}" r="${f(0.2 + r() * 0.4)}" fill="#fff" opacity="${f(0.3 + r() * 0.6)}"/>`;
      return {
        defs: LG(P + 's', [[0, '#070b22'], [0.6, '#1f2457'], [0.82, '#5b3a78'], [1, '#c0607e']]) + RG(P + 'g', [[0, '#ff9ec0', 0.45], [1, '#ff9ec0', 0]]) + RG(P + 'm', [[0, '#fff8de', 0.6], [1, '#fff8de', 0]]),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/>${stars}<circle cx="140" cy="68" r="20" fill="url(#${P}m)"/><circle cx="140" cy="68" r="6" fill="#f7f1dc"/><ellipse cx="100" cy="150" rx="120" ry="30" fill="url(#${P}g)"/>${b}<rect y="150" width="200" height="50" fill="#090b22"/>${refl}`
      };
    },
    rain(r, P) {
      let bokeh = '';
      const pal = ['#ff9f5a', '#ffd166', '#7bd3ff', '#ff6b8b', '#9effc4'];
      for (let i = 0; i < 30; i++) bokeh += `<circle cx="${f(r() * 200)}" cy="${f(40 + r() * 130)}" r="${f(5 + r() * 16)}" fill="${pal[Math.floor(r() * pal.length)]}" opacity="${f(0.2 + r() * 0.4)}" filter="url(#${P}b)"/>`;
      let drops = '';
      for (let i = 0; i < 70; i++) { const x = r() * 200, y = r() * 200, s = 0.6 + r() * 1.8; drops += `<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(s * 0.8)}" ry="${f(s)}" fill="#e8f2ff" opacity="${f(0.18 + r() * 0.25)}"/><ellipse cx="${f(x - s * 0.25)}" cy="${f(y - s * 0.35)}" rx="${f(s * 0.25)}" ry="${f(s * 0.3)}" fill="#fff" opacity=".55"/>`; }
      let streak = '';
      for (let i = 0; i < 16; i++) { const x = r() * 200, y = r() * 120; streak += `<path d="M${f(x)} ${f(y)} q ${f((r() - 0.5) * 3)} ${f(20 + r() * 30)} ${f((r() - 0.5) * 2)} ${f(40 + r() * 40)}" stroke="#dfeaff" stroke-width=".45" opacity=".22" fill="none"/>`; }
      return {
        defs: LG(P + 's', [[0, '#151c2b'], [1, '#34425e']]) + BLUR(P + 'b', 3.2),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/>${bokeh}${streak}${drops}`
      };
    },
    forest(r, P) {
      const cols = ['#86b39c', '#55917a', '#2d6a54', '#134131'];
      let layers = '';
      for (let L = 0; L < 4; L++) {
        const base = 112 + L * 15, h = 26 + L * 9, w = 9 + L * 3.2;
        let x = -10 + r() * 6, trees = '';
        while (x < 210) {
          const hh = h * (0.75 + r() * 0.5);
          trees += `<polygon points="${f(x)},${f(base - hh)} ${f(x - w / 2)},${f(base - hh * 0.35)} ${f(x + w / 2)},${f(base - hh * 0.35)}"/><polygon points="${f(x)},${f(base - hh * 0.7)} ${f(x - w * 0.62)},${f(base)} ${f(x + w * 0.62)},${f(base)}"/>`;
          x += w * (0.55 + r() * 0.5);
        }
        layers += `<g fill="${cols[L]}">${trees}<rect y="${base - 1}" width="200" height="${210 - base}"/></g>`;
        if (L < 3) layers += `<rect y="${base - 18}" width="200" height="26" fill="url(#${P}m)" opacity=".5"/>`;
      }
      return {
        defs: LG(P + 's', [[0, '#e6f4ea'], [0.6, '#b5dcc6'], [1, '#78ae95']]) + LG(P + 'm', [[0, '#ffffff', 0], [1, '#ffffff', 0.7]]) + LG(P + 'r', [[0, '#fffbe6', 0.35], [1, '#fffbe6', 0]]),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/><polygon points="150,0 175,0 90,200 40,200" fill="url(#${P}r)"/><polygon points="185,0 200,0 150,200 120,200" fill="url(#${P}r)" opacity=".6"/>${layers}`
      };
    },
    dunes(r, P) {
      const d = (y, a, c) => `<path d="M0 ${y} C 50 ${y - a}, 90 ${y + a * 0.4}, 140 ${y - a * 0.6} S 200 ${y - a * 0.2}, 210 ${y} V200 H0Z" fill="${c}"/>`;
      return {
        defs: LG(P + 's', [[0, '#5e7fb8'], [0.45, '#f3b78a'], [0.8, '#ffd9a8'], [1, '#ffe9c9']]) + RG(P + 'g', [[0, '#fff2cf', 0.9], [1, '#ffc27a', 0]]),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/><circle cx="66" cy="104" r="40" fill="url(#${P}g)"/><circle cx="66" cy="104" r="11" fill="#fff4dc"/>${d(126, 16, '#e9a866')}${d(140, 20, '#d0803f')}<polygon points="128,128 136,118 144,128" fill="#2b1a12"/><circle cx="136" cy="126" r="5" fill="#ffb347" opacity=".35"/>${d(158, 22, '#a3552c')}${d(178, 12, '#6e3420')}`
      };
    },
    stars(r, P) {
      let s = '';
      for (let i = 0; i < 200; i++) s += `<circle cx="${f(r() * 200)}" cy="${f(r() * 150)}" r="${f(0.15 + r() * 0.6)}" fill="${r() < 0.2 ? '#bcd3ff' : '#ffffff'}" opacity="${f(0.3 + r() * 0.7)}"/>`;
      return {
        defs: LG(P + 's', [[0, '#03050f'], [0.55, '#131b46'], [0.85, '#2e2b60'], [1, '#55386c']]) + BLUR(P + 'b', 6) + LG(P + 'k', [[0, '#ffffff', 0.9], [1, '#ffffff', 0]], 1, 0.4),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/><ellipse cx="100" cy="88" rx="130" ry="16" transform="rotate(-24 100 88)" fill="#c9d2ff" opacity=".13" filter="url(#${P}b)"/>${s}<path d="M150 40 l-26 12" stroke="url(#${P}k)" stroke-width=".7"/><path d="M0 134 Q50 122 100 130 T200 126 V200 H0Z" fill="#070816"/><path d="M40 200 L40 150 L88 132 L158 150 L158 200Z" fill="#0b0b16"/><rect x="64" y="153" width="9" height="7" fill="#ffcf7a" opacity=".85"/><circle cx="68" cy="156" r="10" fill="#ffcf7a" opacity=".12"/>`
      };
    },
    cafe(r, P) {
      let bokeh = '';
      for (let i = 0; i < 22; i++) bokeh += `<circle cx="${f(r() * 200)}" cy="${f(40 + r() * 80)}" r="${f(4 + r() * 12)}" fill="${['#ffb35c', '#ffd28a', '#ff8a4c'][Math.floor(r() * 3)]}" opacity="${f(0.15 + r() * 0.35)}" filter="url(#${P}b)"/>`;
      return {
        defs: LG(P + 's', [[0, '#1d120c'], [1, '#4b2d1c']]) + RG(P + 'w', [[0, '#7b9cc4', 0.55], [1, '#7b9cc4', 0]]) + BLUR(P + 'b', 2.6),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/><ellipse cx="40" cy="60" rx="70" ry="50" fill="url(#${P}w)"/>${bokeh}
          <rect y="140" width="200" height="60" fill="#2a1a10"/><rect y="139" width="200" height="1.6" fill="#7a4e2d"/>
          <ellipse cx="103" cy="141" rx="19" ry="3.6" fill="#e0d3c4"/>
          <path d="M91 118 h24 v16 a6 6 0 0 1 -6 6 h-12 a6 6 0 0 1 -6 -6z" fill="#efe6dc"/>
          <path d="M115 122 a5 5 0 0 1 0 10" stroke="#efe6dc" stroke-width="2.2" fill="none"/>
          <ellipse cx="103" cy="118.5" rx="12" ry="2.2" fill="#5a3420"/>
          <path d="M98 112 q-4 -6 0 -11 q4 -5 0 -10" stroke="#fff" stroke-width="1" opacity=".3" fill="none"/>
          <path d="M107 113 q-4 -6 0 -11 q4 -5 0 -9" stroke="#fff" stroke-width="1" opacity=".22" fill="none"/>`
      };
    },
    neon(r, P) {
      let stripes = '';
      for (let i = 0; i < 6; i++) stripes += `<rect x="60" y="${f(108 + i * 5.2)}" width="80" height="${f(0.8 + i * 0.5)}" fill="#2a0845"/>`;
      let grid = '';
      for (let k = 1; k < 14; k++) { const y = 120 + k * k * 0.5; grid += `<line x1="0" y1="${f(y)}" x2="200" y2="${f(y)}"/>`; }
      for (let i = -12; i <= 12; i++) grid += `<line x1="100" y1="120" x2="${100 + i * 26}" y2="200"/>`;
      return {
        defs: LG(P + 's', [[0, '#0b0120'], [0.6, '#2a0845'], [1, '#5c0c5e']]) + LG(P + 'u', [[0, '#ffe35a'], [0.5, '#ff8c1a'], [1, '#ff2975']]),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/><circle cx="100" cy="106" r="32" fill="url(#${P}u)"/>${stripes}
          <polygon points="0,120 22,104 40,114 62,98 84,120" fill="#1a0633"/><polygon points="120,120 146,100 160,110 182,96 200,108 200,120" fill="#1a0633"/>
          <rect y="120" width="200" height="80" fill="#12001f"/><g stroke="#ff2bd6" stroke-width=".5" opacity=".75">${grid}</g><rect y="119.4" width="200" height="1.2" fill="#23d5ff"/>`
      };
    },
    snow(r, P) {
      let flakes = '';
      for (let i = 0; i < 90; i++) flakes += `<circle cx="${f(r() * 200)}" cy="${f(r() * 200)}" r="${f(0.3 + r() * 0.9)}" fill="#fff" opacity="${f(0.5 + r() * 0.5)}"/>`;
      let pines = '';
      for (let i = 0; i < 9; i++) { const x = 20 + r() * 160, b = 136 + r() * 8, h = 10 + r() * 12; pines += `<polygon points="${f(x)},${f(b - h)} ${f(x - h * 0.3)},${f(b)} ${f(x + h * 0.3)},${f(b)}" fill="#2f4a66"/>`; }
      return {
        defs: LG(P + 's', [[0, '#a9bfd9'], [0.7, '#dfe8f3'], [1, '#f1f5fa']]),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/><circle cx="70" cy="86" r="10" fill="#fff" opacity=".7"/><polygon points="${ridge(r, 122, 22, 1.3)}" fill="#c7d5e6"/>${pines}<path d="M0 140 Q60 128 110 140 T200 136 V200 H0Z" fill="#f6f9fd"/><path d="M0 160 Q70 150 130 162 T200 158 V200 H0Z" fill="#e4ecf5"/>${flakes}`
      };
    },
    field(r, P) {
      let clouds = '';
      for (let i = 0; i < 3; i++) { const x = 30 + r() * 140, y = 60 + r() * 25; clouds += `<g fill="#fff" opacity=".92"><ellipse cx="${f(x)}" cy="${f(y)}" rx="14" ry="5"/><ellipse cx="${f(x - 7)}" cy="${f(y - 2)}" rx="7" ry="5"/><ellipse cx="${f(x + 5)}" cy="${f(y - 4)}" rx="8" ry="6"/></g>`; }
      let fl = '';
      const pal = ['#ffd166', '#ff8fb1', '#ffffff', '#ff6b4a', '#c59bff'];
      for (let i = 0; i < 90; i++) fl += `<circle cx="${f(r() * 200)}" cy="${f(138 + r() * 60)}" r="${f(0.5 + r() * 1.2)}" fill="${pal[Math.floor(r() * pal.length)]}"/>`;
      return {
        defs: LG(P + 's', [[0, '#6fb2ee'], [0.7, '#cbe6fb'], [1, '#eef7fe']]) + LG(P + 'g', [[0, '#a8d46c'], [1, '#4b8a37']]),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/>${clouds}<path d="M0 128 Q60 118 120 126 T200 122 V200 H0Z" fill="url(#${P}g)"/><rect x="139" y="104" width="2.4" height="20" fill="#4a3322"/><circle cx="140" cy="100" r="9" fill="#3f7a35"/><circle cx="134" cy="104" r="6" fill="#4b8a3d"/><circle cx="147" cy="103" r="6.5" fill="#356c2e"/><path d="M0 146 Q70 138 130 148 T200 144 V200 H0Z" fill="#3f7d31" opacity=".6"/>${fl}`
      };
    },
    harbor(r, P) {
      const boat = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0 0 h24 l-4 6 h-16z" fill="#1d2b44"/><rect x="6" y="-6" width="8" height="6" fill="#2a3b5a"/><line x1="16" y1="0" x2="16" y2="-16" stroke="#1d2b44" stroke-width=".8"/><path d="M2 8 q10 2 20 0" stroke="#1d2b44" stroke-width=".6" opacity=".5" fill="none"/></g>`;
      let ripple = '';
      for (let i = 0; i < 30; i++) ripple += `<rect x="${f(r() * 200)}" y="${f(124 + r() * 70)}" width="${f(3 + r() * 10)}" height=".6" fill="#fff" opacity="${f(0.15 + r() * 0.3)}"/>`;
      return {
        defs: LG(P + 's', [[0, '#7fa3d6'], [0.55, '#f0c4a6'], [1, '#ffd7ae']]) + LG(P + 'w', [[0, '#93abc9'], [1, '#34507a']]) + RG(P + 'g', [[0, '#fff1d6', 0.9], [1, '#ffc58a', 0]]),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/><circle cx="60" cy="112" r="34" fill="url(#${P}g)"/><circle cx="60" cy="112" r="8" fill="#fff3dc"/><polygon points="${ridge(r, 121, 9, 1)}" fill="#9aabc6"/><rect y="120" width="200" height="80" fill="url(#${P}w)"/>${ripple}${boat(84, 128, 1)}${boat(124, 124, 0.7)}${boat(150, 136, 1.2)}<g fill="#1a2438"><rect x="20" y="130" width="2.6" height="70"/><rect x="36" y="134" width="2.6" height="66"/><rect x="14" y="128" width="40" height="3"/></g><path d="M100 80 q3 -2 6 0 q3 -2 6 0" stroke="#2a3550" stroke-width=".6" fill="none"/>`
      };
    },
    kitchen(r, P) {
      return {
        defs: LG(P + 's', [[0, '#170d07'], [1, '#3b2312']]) + RG(P + 'l', [[0, '#ffcf8a', 0.6], [1, '#ffcf8a', 0]], 0.5, 0.2, 0.7),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/><rect width="200" height="200" fill="url(#${P}l)"/><path d="M90 40 h20 l8 14 h-36z" fill="#2a1a10"/><ellipse cx="100" cy="54" rx="18" ry="2" fill="#ffd9a0"/>
          <rect y="138" width="200" height="62" fill="#5a3a22"/><g stroke="#3e2615" stroke-width=".6"><line x1="0" y1="152" x2="200" y2="152"/><line x1="0" y1="168" x2="200" y2="168"/></g>
          <path d="M80 128 Q103 154 126 128 Z" fill="#f1ece4"/><ellipse cx="103" cy="128" rx="23" ry="5" fill="#fffaf0"/><ellipse cx="103" cy="126.5" rx="13" ry="3" fill="#7a3b1a"/><circle cx="99" cy="126" r=".9" fill="#4a1f0b"/><circle cx="106" cy="127" r=".9" fill="#4a1f0b"/><ellipse cx="111" cy="126" rx="3" ry="1.4" fill="#e8b84a"/>
          <line x1="130" y1="140" x2="160" y2="120" stroke="#c89a62" stroke-width="1.6"/><line x1="133" y1="142" x2="164" y2="124" stroke="#b78a55" stroke-width="1.6"/>
          <path d="M96 118 q-4 -6 0 -11 q4 -5 0 -10" stroke="#fff" stroke-width="1" opacity=".3" fill="none"/><path d="M108 119 q-4 -6 0 -11 q4 -5 0 -9" stroke="#fff" stroke-width="1" opacity=".22" fill="none"/>`
      };
    },
    cat(r, P) {
      return {
        defs: LG(P + 's', [[0, '#ffb27a'], [0.6, '#ff8f6b'], [1, '#e35d6a']]) + LG(P + 'i', [[0, '#3a2230'], [1, '#1e1219']]) + `<clipPath id="${P}c"><rect x="50" y="56" width="100" height="96"/></clipPath>`,
        body: `<rect width="200" height="200" fill="url(#${P}i)"/><rect x="50" y="56" width="100" height="96" fill="url(#${P}s)"/><circle cx="120" cy="120" r="12" fill="#ffe0a8" opacity=".9"/><polygon points="${ridge(r, 146, 14, 1)}" fill="#a8455a" opacity=".75" clip-path="url(#${P}c)"/>
          <g fill="#2a1a22"><rect x="50" y="102" width="100" height="2.4"/><rect x="98.8" y="56" width="2.4" height="96"/></g>
          <rect x="44" y="50" width="112" height="6" fill="#140b10"/><rect x="44" y="150" width="112" height="8" fill="#140b10"/><rect x="44" y="50" width="6" height="104" fill="#140b10"/><rect x="150" y="50" width="6" height="104" fill="#140b10"/>
          <g fill="#0d070a"><ellipse cx="82" cy="138" rx="12" ry="14"/><circle cx="80" cy="120" r="8"/><polygon points="73,116 74,106 79,113"/><polygon points="87,116 86,106 81,113"/><path d="M92 148 q16 2 12 -12" stroke="#0d070a" stroke-width="3" fill="none" stroke-linecap="round"/></g>`
      };
    },
    anime(r, P) {
      let petals = '';
      for (let i = 0; i < 40; i++) petals += `<ellipse cx="${f(r() * 200)}" cy="${f(r() * 200)}" rx="${f(0.8 + r() * 1.2)}" ry="${f(0.5 + r() * 0.6)}" transform="rotate(${f(r() * 180)})" fill="#ffd1e0" opacity="${f(0.5 + r() * 0.5)}"/>`;
      return {
        defs: LG(P + 's', [[0, '#9ad0ff'], [0.6, '#ffd6e7'], [1, '#ffeef4']]),
        body: `<rect width="200" height="200" fill="url(#${P}s)"/><circle cx="60" cy="80" r="16" fill="#fff" opacity=".6"/><path d="M0 132 Q40 120 80 128 T160 124 T200 128 V200 H0Z" fill="#9ccf8f"/><path d="M0 150 Q60 140 120 150 T200 146 V200 H0Z" fill="#7bb46c"/>
          <rect x="140" y="92" width="3" height="40" fill="#6b4a3a"/><circle cx="141" cy="88" r="16" fill="#ffb3cc"/><circle cx="130" cy="94" r="10" fill="#ffc6d8"/><circle cx="152" cy="94" r="11" fill="#ff9fbf"/>${petals}`
      };
    }
  };

  function scene(type, seed, opts = {}) {
    const r = rng(seed || 1), P = 'sc' + (++UID) + '_';
    const s = (S[type] || S.sunset)(r, P);
    const grain = opts.grain === false ? '' : `<filter id="${P}n"><feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0.7 0 0 0 -0.28"/></filter>`;
    const vig = RG(P + 'v', [[0.55, '#000', 0], [1, '#000', 0.4]]);
    return `<svg viewBox="0 0 200 200" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg"><defs>${s.defs}${grain}${vig}</defs>${s.body}${grain ? `<rect width="200" height="200" filter="url(#${P}n)" opacity=".35"/>` : ''}<rect width="200" height="200" fill="url(#${P}v)"/></svg>`;
  }

  const urlCache = new Map();
  /* 把示意圖轉成圖片網址（同一張只產生一次），給 <img> 使用，捲動時比較省效能 */
  function sceneURL(type, seed, grain = true) {
    const k = type + '|' + seed + '|' + grain;
    if (!urlCache.has(k)) {
      urlCache.set(k, URL.createObjectURL(new Blob([scene(type, seed, { grain })], { type: 'image/svg+xml' })));
    }
    return urlCache.get(k);
  }
  window.SCENES = { scene, sceneURL };
})();
