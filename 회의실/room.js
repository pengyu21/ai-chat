// 3D 회의실. 대화 내용은 index.html이 정리해서 update()로 넘겨 주고, 여기서는 보여 주기만 한다
import * as T from './three.module.js';

const CALM = matchMedia('(prefers-reduced-motion:reduce)'), DARK = matchMedia('(prefers-color-scheme:dark)');
const V = (x, y, z) => new T.Vector3(x, y, z), PI = Math.PI;
// 일하는 자리: 서는 곳(x, z)과 바라보는 쪽
const SPOT = {
  desk: { x: 4.0, z: -3.0, face: PI },       // 컴퓨터 책상: 파일을 만들고 고칠 때
  server: { x: 6.3, z: -3.1, face: PI },      // 서버 장비: 프로그램을 실행할 때
  shelf: { x: -5.1, z: -3.4, face: PI },      // 책장: 자료를 조사할 때
  board: { x: -2.9, z: -3.9, face: .4 },      // 칠판: 회의 결론을 낼 때
};
const TABLE = { x: 2.5, z: 1.25, top: .8 };
// 침실: 회의실 오른쪽. 사용량이 0%가 된 AI가 다시 찰 때까지 잔다
const BEDS = [8.55, 10, 11.45].map(x => ({ x })), DOOR = [{ x: 6.9, z: -1.7 }, { x: 8.2, z: -1.7 }], BED_VIEW = { yaw: -.3, tilt: .36, far: 10.5, x: 9.8, y: 1.6, z: -2.8 };
const wakeText = t => {
  if (!t) return '다시 차는 시각 모름';
  const s = Math.max(0, t - Date.now() / 1000), h = Math.floor(s / 3600), m = Math.ceil(s % 3600 / 60);
  return s < 60 ? '곧 일어남' : `${h ? h + '시간 ' : ''}${m}분 뒤 일어남`;
};   // 타원 탁자의 반지름과 높이
const HIT = [[4, -4.1, 1.15], [6.3, -4.3, .8], [-5.1, -4.5, 1], [-6.2, 2.6, .5], [6.3, 3.2, .45]]; // 부딪히는 가구 (x, z, 반지름)

// ---------- 모양 만들기 ----------
const mats = new Map();
function mat(color, o = {}) {
  const k = color + JSON.stringify(o);
  if (!mats.has(k)) mats.set(k, new T.MeshStandardMaterial({ color, roughness: .82, ...o }));
  return mats.get(k);
}
function mesh(geo, m, x, y, z, parent) {
  const o = new T.Mesh(geo, typeof m === 'string' ? mat(m) : m);
  o.position.set(x, y, z);
  o.castShadow = o.receiveShadow = !o.material.isMeshBasicMaterial;
  parent.add(o);
  return o;
}
// 모서리가 둥근 상자 (가운데가 원점)
function rbox(w, h, d, r = .05) {
  r = Math.min(r, w / 2.1, h / 2.1, d / 2.1);
  const c = Math.min(r * 1.5, w / 2.05, h / 2.05), a = w / 2 - c, b = h / 2 - c, s = new T.Shape();
  s.absarc(a, b, c, 0, PI / 2); s.absarc(-a, b, c, PI / 2, PI);
  s.absarc(-a, -b, c, PI, PI * 1.5); s.absarc(a, -b, c, PI * 1.5, PI * 2);
  const g = new T.ExtrudeGeometry(s, { depth: d - 2 * r, bevelEnabled: true, bevelSize: r, bevelThickness: r, bevelOffset: -r, bevelSegments: 3, curveSegments: 5 });
  g.translate(0, 0, r - d / 2);
  return g;
}
const ball = (r, a = 24, b = 18) => new T.SphereGeometry(r, a, b);
const tube = (a, b, h, n = 24) => new T.CylinderGeometry(a, b, h, n);
const pill = (r, h) => new T.CapsuleGeometry(r, h, 6, 14);
const glow = (color, o = {}) => new T.MeshBasicMaterial({ color, toneMapped: false, ...o });

function paint(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
  t.redraw = f => { const g = c.getContext('2d'); g.clearRect(0, 0, w, h); f(g, w, h); t.needsUpdate = true; };
  if (draw) t.redraw(draw);
  return t;
}
function wrap(g, text, x, y, width, line, max) {
  let row = '', n = 0;
  for (const ch of text) {
    if (g.measureText(row + ch).width <= width) { row += ch; continue; }
    if (++n === max) { g.fillText(row.slice(0, -1) + '…', x, y); return; }
    g.fillText(row, x, y); y += line; row = ch.trim();
  }
  g.fillText(row, x, y);
}

// ---------- 시간대 ----------
// 시각마다의 하늘과 빛. 사이 시각은 앞뒤를 섞는다. k, s: 창으로 든 햇살이 바닥에서 방 안쪽, 옆으로 뻗는 정도
const DAY = [
  { h: 0, top: '#0b1433', low: '#2d3b70', sun: '#a9bbea', power: .55, at: [-6, 10, 6], air: '#7f97d6', fill: .7, lamp: 15, ray: '#9db8ff', shine: .12, k: 1.1, s: .2 },
  { h: 5, top: '#141f49', low: '#51578f', sun: '#a9bbea', power: .7, at: [-8, 9, 6], air: '#98a9d8', fill: .75, lamp: 14, ray: '#9db8ff', shine: .1, k: 1.4, s: -.3 },
  { h: 7, top: '#8cc0ec', low: '#ffd9b8', sun: '#ffd2a0', power: 2.2, at: [-10, 7, 7], air: '#e6eeff', fill: 1.75, lamp: 4, ray: '#ffd3a0', shine: .4, k: 1.8, s: -.5 },
  { h: 9.5, top: '#6cbaf0', low: '#e4f5fc', sun: '#ffe8c6', power: 2.6, at: [-8, 9, 6], air: '#eef6ff', fill: 2.05, lamp: 0, ray: '#fff0c8', shine: .42, k: 1.3, s: -.35 },
  { h: 12.5, top: '#2f97ea', low: '#cdebff', sun: '#fffdf5', power: 2.9, at: [-3, 13, 4], air: '#ffffff', fill: 2.25, lamp: 0, ray: '#ffffff', shine: .5, k: .55, s: 0 },
  { h: 15.5, top: '#6aaee2', low: '#ffe9c0', sun: '#ffd894', power: 2.9, at: [-9, 8, 2], air: '#fff0d6', fill: 1.9, lamp: 0, ray: '#ffcf70', shine: .5, k: 1.35, s: .3 },
  { h: 18, top: '#50589c', low: '#ff9450', sun: '#ff8438', power: 2.7, at: [-11, 5, 0], air: '#ffc4a0', fill: 1.15, lamp: 7, ray: '#ff8636', shine: .62, k: 2.2, s: .55 },
  { h: 19.5, top: '#1b2856', low: '#85577f', sun: '#9a90cc', power: .9, at: [-9, 8, 4], air: '#a4a6da', fill: .85, lamp: 14, ray: '#a88fc8', shine: .14, k: 1.8, s: .4 },
  { h: 21, top: '#0b1433', low: '#2d3b70', sun: '#a9bbea', power: .55, at: [-6, 10, 6], air: '#7f97d6', fill: .7, lamp: 15, ray: '#9db8ff', shine: .12, k: 1.1, s: .2 },
];
const PART = [[6, '새벽', '#9db4ff'], [11, '오전', '#ffd58a'], [14, '점심', '#8fe0ff'], [18, '오후', '#ffc04d'], [19.5, '퇴근 시간', '#ff9a5c'], [24, '밤', '#9db4ff']];
function dayAt(h) {
  const i = DAY.findLastIndex(d => d.h <= h), a = DAY[i], b = DAY[i + 1] || { ...DAY[0], h: 24 }, t = (h - a.h) / (b.h - a.h), o = {};
  for (const k in a) o[k] = Array.isArray(a[k]) ? a[k].map((v, j) => v + (b[k][j] - v) * t) : typeof a[k] === 'number' ? a[k] + (b[k] - a[k]) * t : '#' + new T.Color(a[k]).lerp(new T.Color(b[k]), t).getHexString();
  return o;
}
function drawSky(g, w, h, d, hour) {
  const a = g.createLinearGradient(0, 0, 0, h), dark = Math.min(1, d.lamp / 14), dot = (x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
  a.addColorStop(0, d.top); a.addColorStop(.85, d.low); g.fillStyle = a; g.fillRect(0, 0, w, h);
  g.globalAlpha = Math.max(0, dark * 2 - 1); g.fillStyle = '#fff'; for (let i = 0; i < 60; i++) g.fillRect(i * 134 % w, i * 82 % (h * .6), 3, 3);
  g.fillStyle = '#fff4cf'; dot(w * .74, h * .22, 36); g.globalAlpha = 1;
  if (hour > 5.5 && hour < 19) {      // 해: 아침에 떠서 한낮에 가장 높고 퇴근 무렵 건물 뒤로 진다
    const t = (hour - 5.5) / 13.5, x = w * (.12 + .76 * t), y = h * (.78 - Math.sin(t * PI) * .62), r = g.createRadialGradient(x, y, 0, x, y, 150);
    r.addColorStop(0, d.ray); r.addColorStop(.25, d.ray + '99'); r.addColorStop(1, d.ray + '00'); g.fillStyle = r; g.fillRect(0, 0, w, h);
    g.fillStyle = '#fffbe8'; dot(x, y, 30);
  }
  g.globalAlpha = .85 * (1 - dark * .8); g.fillStyle = '#' + new T.Color('#ffffff').lerp(new T.Color(d.low), .35).getHexString();
  for (const c of [[120, 140, 40], [170, 122, 54], [225, 144, 38], [340, 230, 34], [384, 214, 46], [430, 232, 32]]) dot(...c);
  g.globalAlpha = 1;
  const wall = '#' + new T.Color('#9fc0d2').lerp(new T.Color('#1b2542'), dark).lerp(new T.Color(d.low), .18).getHexString();
  for (let i = 0; i < 11; i++) {
    const b = 90 + i * 74 % 120;
    g.fillStyle = wall; g.fillRect(i * 50, h - b, 46, b);
    if (dark > .3) { g.fillStyle = '#ffd98a'; for (let k = 0; k < 8; k++) if ((i * 3 + k * 5) % 7 < dark * 5) g.fillRect(i * 50 + 9 + k % 2 * 18, h - b + 16 + (k >> 1) * 22, 10, 10); }
  }
}
// 전자시계. 숫자 하나는 막대 7개로 그린다 (위, 오른쪽 위, 오른쪽 아래, 아래, 왼쪽 아래, 왼쪽 위, 가운데)
const BARS = ['1111110', '0110000', '1101101', '1111001', '0110011', '1011011', '1011111', '1110000', '1111111', '1111011'];
function drawClock(g, w, h, now, colon) {
  const hour = now.getHours() + now.getMinutes() / 60, [, name, color] = PART.find(p => hour < p[0]), W = 150, H = 236, B = 30, top = 44;
  const digit = (n, x) => [[B * .6, 0, 1], [W - B, B * .6, 0], [W - B, H / 2 + B * .1, 0], [B * .6, H - B, 1], [0, H / 2 + B * .1, 0], [0, B * .6, 0], [B * .6, (H - B) / 2, 1]].forEach(([dx, dy, flat], i) => {
    const lit = BARS[n][i] === '1';
    g.fillStyle = lit ? color : '#ffffff0b'; g.shadowColor = color; g.shadowBlur = lit ? 22 : 0;
    g.beginPath(); g.roundRect(x + dx, top + dy, flat ? W - B * 1.2 : B, flat ? B : H / 2 - B * .7, B / 2); g.fill();
  });
  g.fillStyle = '#0c1119'; g.fillRect(0, 0, w, h);
  const s = String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0');
  [112, 292, 582, 762].forEach((x, i) => digit(+s[i], x));
  g.fillStyle = colon ? color : '#ffffff14'; g.shadowBlur = colon ? 22 : 0;
  for (const y of [top + 68, top + 146]) { g.beginPath(); g.roundRect(497, y, 30, 30, 9); g.fill(); }
  g.shadowBlur = 0; g.font = '700 58px Pretendard,"Malgun Gothic",sans-serif';
  g.fillStyle = '#d7dee8'; g.textAlign = 'left'; g.fillText(`${now.getMonth() + 1}월 ${now.getDate()}일 ${'일월화수목금토'[now.getDay()]}요일`, 112, 372);
  g.fillStyle = color; g.textAlign = 'right'; g.fillText(name, 912, 372);
}

// ---------- 캐릭터 꾸미기 ----------
const SWATCH = ['#d2622e', '#c2453a', '#e58aa0', '#e8b93a', '#3f8f6b', '#2d6be4', '#57a7c9', '#7b4bb7', '#27313f', '#8b5e3c', '#f3ede0'];
const PARTS = {
  hair: ['머리 모양', { part: '가르마', short: '앞머리', spiky: '삐침 머리', curly: '곱슬', bob: '단발', long: '긴 머리', pony: '포니테일', twin: '양갈래', bun: '똥머리' }],
  hairColor: ['머리 색', ['#1b2029', '#4a2c1d', '#8a5230', '#b5482f', '#e9b44c', '#c9ced6', '#e58aa0', '#5a7fd0', '#5d3a86']],
  outfit: ['옷', { suit: '정장', hoodie: '후드티', stripe: '줄무늬 니트', jersey: '트레이닝복', overall: '멜빵바지', coat: '코트', dress: '원피스', hanbok: '한복' }],
  color: ['옷 색', SWATCH],
  face: ['얼굴 소품', { none: '없음', glasses: '안경', shades: '선글라스' }],
  hat: ['머리 소품', { none: '없음', cap: '모자', beret: '베레모', headset: '헤드셋', ribbon: '리본' }],
  skin: ['피부색', ['#ffe0c8', '#ffd3b0', '#eebf9c', '#c98f68', '#8d5a3b']],
};
// 처음 모습
const LOOK = {
  claude: { hair: 'part', hairColor: '#8a5230', outfit: 'suit', color: '#d2622e', face: 'none', hat: 'none', skin: '#ffd3b0' },
  codex: { hair: 'spiky', hairColor: '#1b2029', outfit: 'jersey', color: '#27313f', face: 'glasses', hat: 'headset', skin: '#eebf9c' },
  agy: { hair: 'pony', hairColor: '#e9b44c', outfit: 'overall', color: '#2d6be4', face: 'none', hat: 'none', skin: '#ffe0c8' },
  muse: { hair: 'bun', hairColor: '#5d3a86', outfit: 'hanbok', color: '#7b4bb7', face: 'none', hat: 'none', skin: '#eebf9c' },
  pickle: { hair: 'curly', hairColor: '#8a5230', outfit: 'hoodie', color: '#3f8f6b', face: 'none', hat: 'none', skin: '#ffd3b0' },
  me: { hair: 'short', hairColor: '#1b2029', outfit: 'stripe', color: '#e8b93a', face: 'none', hat: 'none', skin: '#ffd3b0' },
};
const choices = k => Array.isArray(PARTS[k][1]) ? PARTS[k][1] : Object.keys(PARTS[k][1]);
let saved = {};
try { saved = JSON.parse(localStorage.looks || '{}') || {}; } catch { /* 저장된 값이 깨졌으면 처음 모습으로 */ }
function lookOf(id) {
  const L = { ...(LOOK[id] || LOOK.me) };
  for (const k in PARTS) if (choices(k).includes(saved[id]?.[k])) L[k] = saved[id][k];
  return L;
}
function setLook(id, look) {
  if (look) saved[id] = look; else delete saved[id];
  localStorage.looks = JSON.stringify(saved);
}

// ---------- 캐릭터 ----------
function person(id, tag) {
  const L = lookOf(id), root = new T.Group(), hip = new T.Group(), body = new T.Group(), head = new T.Group();
  root.add(hip); hip.add(body); hip.position.y = .52;
  const cloth = mat(L.color), skin = mat(L.skin, { roughness: .7 }), hair = mat(L.hairColor), dark = mat('#22262d'), white = mat('#fffaf2'), navy = mat('#39465a');
  const hsl = new T.Color(L.color).getHSL({}), shade = mat('#' + new T.Color(L.color).multiplyScalar(.62).getHexString());
  const pale = hsl.l > .8, accent = pale ? mat('#c2453a') : white;      // 밝은 옷에는 빨간 장식을 쓴다
  const O = L.outfit, add = (g, m, x, y, z, rx = 0, ry = 0, rz = 0, parent = body) => { const o = mesh(g, m, x, y, z, parent); o.rotation.set(rx, ry, rz); return o; };
  const at = y => .274 - .16 * (y - .02);       // 높이 y에서 몸통의 반지름
  const band = (y, h, m, grow = .006) => add(tube(at(y + h / 2) + grow, at(y - h / 2) + grow, h, 28), m, 0, y, 0);
  const front = (w, h, y, m, d = .03, x = 0) => add(rbox(w, h, d, .012), m, x, y, Math.sqrt(Math.max(0, at(y) ** 2 - x * x)) - .005, -.16);

  // 몸통과 옷
  const top1 = O === 'overall' ? white : cloth;
  add(tube(.19, .27, .5), top1, 0, .27, 0); add(ball(.195), top1, 0, .51, 0).scale.y = .6;
  add(ball(.265), O === 'suit' || O === 'coat' ? shade : cloth, 0, .04, 0).scale.y = .55;
  let sleeve = cloth, legs = navy, shoe = mat('#f7f7f4'), skirt = null;
  const flare = (r, h, m) => { skirt = new T.Group(); body.add(skirt); skirt.position.y = .06; add(new T.CylinderGeometry(.255, r, h, 32, 1, true), mat('#' + m.color.getHexString(), { side: T.DoubleSide }), 0, -h / 2, 0, 0, 0, 0, skirt); };
  const vneck = m => { const v = add(new T.ConeGeometry(.125, .32, 3), m, 0, .41, .162, PI - .16); v.scale.z = .35; };
  const lapels = m => { for (const s of [-1, 1]) add(rbox(.07, .3, .025, .01), m, s * .075, .4, .218, -.16, s * .25, s * .3); };
  if (O === 'suit') {
    vneck(white); lapels(shade); add(rbox(.05, .25, .03, .012), hsl.h > .5 && hsl.h < .75 ? mat('#c2453a') : mat('#2b3a55'), 0, .38, .222, -.16);
    front(.03, .03, .17, dark); front(.075, .025, .42, white, .02, .13); legs = shade; shoe = mat('#3a2a22');
  } else if (O === 'hoodie') {
    add(new T.TorusGeometry(.18, .055, 12, 28), cloth, 0, .55, -.01, PI / 2); add(ball(.17), shade, 0, .5, -.17).scale.set(1.05, .8, .55);
    front(.27, .12, .13, shade); for (const s of [-1, 1]) add(pill(.01, .13), accent, s * .055, .43, .222, -.16);
  } else if (O === 'stripe') {
    for (const y of [.1, .22, .34, .46]) band(y, .055, accent); add(new T.TorusGeometry(.145, .045, 10, 26), cloth, 0, .56, 0, PI / 2); legs = mat('#4b648a');
  } else if (O === 'jersey') {
    front(.02, .42, .31, accent); add(new T.TorusGeometry(.15, .045, 10, 26), cloth, 0, .57, 0, PI / 2); band(.05, .04, accent); front(.07, .05, .4, mat('#3fd0a5'), .02, -.1); legs = cloth;
  } else if (O === 'overall') {
    band(.12, .2, cloth, .01); front(.25, .22, .3, cloth); front(.13, .08, .3, shade, .045);
    for (const s of [-1, 1]) { add(rbox(.045, .3, .03, .01), cloth, s * .115, .47, .165, -.42, 0, s * .1); add(ball(.02, 10, 8), mat('#f2c14e'), s * .1, .4, .228); add(rbox(.045, .42, .03, .01), cloth, s * .1, .36, -.2, .2); }
    sleeve = white; legs = cloth; shoe = mat('#b5482f');
  } else if (O === 'coat') {
    vneck(white); lapels(shade); flare(.36, .34, cloth); band(.12, .05, shade, .012); front(.06, .055, .12, mat('#f2c14e'), .045);
    for (const y of [.02, .22]) for (const s of [-1, 1]) front(.03, .03, y, dark, .035, s * .07); shoe = mat('#3a2a22');
  } else if (O === 'dress') {
    flare(.43, .36, cloth); band(.07, .05, accent, .012); for (const s of [-1, 1]) add(ball(.085, 16, 10), accent, s * .07, .53, .14).scale.set(1, .4, .7);
    for (const y of [.24, .34]) front(.03, .03, y, accent); legs = skin; shoe = shade;
  } else if (O === 'hanbok') {
    const under = mat('#' + new T.Color().setHSL((hsl.h + .42) % 1, .5, .42).getHexString()); flare(.46, .42, under); band(.1, .2, under, .012);
    add(rbox(.045, .3, .025, .01), white, .045, .42, .214, -.16, .1, .5); add(rbox(.045, .2, .025, .01), white, -.07, .46, .2, -.16, -.2, -.5);
    for (const [x, h, r] of [[.02, .36, .06], [.07, .28, -.12]]) add(rbox(.045, h, .02, .008), accent, x, .2, .262, -.1, 0, r); add(rbox(.1, .05, .04, .015), accent, .04, .36, .24, -.16); legs = white; shoe = under;
  }
  // 얼굴
  const hd = (g, m, x, y, z, rx, ry, rz) => add(g, m, x, y, z, rx, ry, rz, head), eyes = new T.Group();
  head.position.y = .62; body.add(head); hd(ball(.35, 32, 24), skin, 0, .29, 0).scale.set(1.04, .97, .97);
  eyes.position.y = .28; head.add(eyes);
  for (const s of [-1, 1]) {
    hd(ball(.07, 14, 10), skin, s * .355, .26, 0);
    mesh(ball(.046, 16, 12), dark, s * .128, 0, .316, eyes).scale.set(.85, 1.25, .5);
    mesh(ball(.014, 8, 6), glow('#fff'), s * .128 + .014, .026, .34, eyes);
    hd(ball(.05, 12, 8), glow('#ff9c86', { transparent: true, opacity: .45 }), s * .212, .185, .262).scale.set(1, .6, .3);
    hd(new T.TorusGeometry(.072, .0125, 8, 18, 1.7), hair, s * .135, .345, .312, -.12, 0, PI / 2 - .85 + s * .06);     // 위로 둥근 눈썹
  }
  // 입꼬리가 올라간 입. 말할 때는 아래쪽 반달(mouth)이 벌어진다
  const lip = mat('#8d3b32'), mouth = hd(new T.SphereGeometry(.052, 18, 10, 0, PI * 2, PI / 2, PI / 2), lip, 0, .178, .318);
  mouth.scale.set(1.1, .4, .4);
  hd(new T.TorusGeometry(.078, .0105, 8, 22, 2.1), lip, 0, .232, .322, .1, 0, -PI / 2 - 1.05);
  // 머리카락
  const S = L.hair, covered = L.hat === 'cap' || L.hat === 'beret', lump = (r, x, y, z, sx, sy, sz, rz = 0, rx = 0) => hd(ball(r, 18, 14), hair, x, y, z, rx, 0, rz).scale.set(sx, sy, sz);
  const crown = hd(new T.SphereGeometry(.375, 32, 20, 0, PI * 2, 0, PI * .5), hair, 0, .33, -.03, -.28);
  crown.scale.set(1.03, .95, 1);
  const bangs = () => { for (const [x, r] of [[-.17, .5], [.02, .25], [.19, -.3]]) covered ? lump(.1, x, .455, .255, 1.15, .6, .6, r) : lump(.125, x, .545, .21, 1.15, .62, .8, r); };
  const shell = () => hd(new T.SphereGeometry(.4, 32, 20, PI * .93, PI * 1.14, PI * .2, PI * .52), mat(L.hairColor, { side: T.DoubleSide }), 0, .27, -.01).scale.set(1.03, 1.06, 1);
  if (S === 'short') bangs();
  if (S === 'part' && covered) bangs();
  if (S === 'part' && !covered) { lump(.17, -.16, .535, .17, 1.15, .62, .8, .62); lump(.2, .13, .56, .15, 1.2, .6, .9, -.42); lump(.1, .33, .4, .1, .5, 1.1, .9); lump(.1, -.33, .4, .1, .5, 1.1, .9); }
  if (S === 'spiky') { if (covered) bangs(); else for (let i = 0; i < 9; i++) { const a = i / 8 * PI - PI / 2; hd(new T.ConeGeometry(.1, .24, 8), hair, Math.sin(a) * .26, .6 + Math.cos(a) * .08, .1 - (i % 3) * .13, .45 - (i % 3) * .4, 0, -a * .75); } }
  if (S === 'curly') for (let i = 0; i < 46; i++) {
    const y = 1 - i / 45 * 1.25, r = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.4, x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (z > .35 && y < .62 || covered && y > .45) continue;
    lump(.115, x * .36, .31 + y * .35, z * .36 - .02, 1, 1, 1);
  }
  if (S === 'bob' || S === 'long') { shell(); if (covered) bangs(); else { lump(.2, -.09, .51, .18, 1.2, .5, .75, .25); lump(.14, .2, .52, .17, 1.1, .5, .8, -.4); } }
  if (S === 'long') { lump(.3, 0, -.02, -.23, 1.12, 1.25, .5); for (const s of [-1, 1]) lump(.1, s * .335, .02, .05, .7, 2.2, .9, s * .06); }
  if (S === 'pony') { bangs(); lump(.1, .02, .6, -.36, 1, 1, 1); hd(new T.TorusGeometry(.075, .03, 8, 18), cloth, .03, .6, -.4, .5); lump(.15, .12, .42, -.5, .95, 1.7, .8, .38); lump(.09, .24, .18, -.5, .9, 1.4, .8, .3); for (const s of [-1, 1]) lump(.06, s * .34, .25, .12, .6, 2, .8); }
  if (S === 'twin') { bangs(); for (const s of [-1, 1]) { hd(new T.TorusGeometry(.06, .028, 8, 18), cloth, s * .37, .36, -.06, 0, PI / 2, 0); lump(.12, s * .46, .2, -.06, .85, 1.75, .85, s * .28); lump(.07, s * .53, 0, -.06, .8, 1.3, .8, s * .15); } }
  if (S === 'bun') { bangs(); covered ? lump(.17, 0, .34, -.42, 1, 1, 1) : lump(.18, 0, .77, -.07, 1, .95, 1); if (!covered) hd(new T.TorusGeometry(.12, .025, 8, 22), cloth, 0, .67, -.06, PI / 2 - .1); for (const s of [-1, 1]) lump(.05, s * .34, .24, .13, .6, 2, .7); }
  // 소품
  if (L.face === 'glasses') { for (const s of [-1, 1]) hd(new T.TorusGeometry(.088, .014, 8, 26), mat(L.hairColor === '#1b2029' ? '#f3f6fb' : '#2a2f38'), s * .128, .28, .345); hd(rbox(.06, .016, .016, .005), mat(L.hairColor === '#1b2029' ? '#f3f6fb' : '#2a2f38'), 0, .29, .355); }
  if (L.face === 'shades') { const g = mat('#15181e', { roughness: .25 }); for (const s of [-1, 1]) { hd(rbox(.2, .13, .03, .012), g, s * .125, .28, .352, 0, s * .22); hd(rbox(.02, .025, .34, .008), g, s * .292, .3, .17, 0, -s * .365); } hd(rbox(.07, .025, .02, .008), g, 0, .315, .37); }
  if (L.hat === 'headset') { hd(new T.TorusGeometry(S === 'curly' ? .44 : .395, .026, 8, 30, PI), mat('#3fd0a5'), 0, .31, 0); for (const s of [-1, 1]) hd(tube(.085, .085, .07, 20), mat('#3fd0a5'), s * .395, .27, 0, 0, 0, PI / 2); }
  if (L.hat === 'cap') { hd(new T.SphereGeometry(.405, 30, 16, 0, PI * 2, 0, PI * .42), cloth, 0, .36, -.03, -.14); const v = hd(tube(.24, .26, .035, 26), cloth, 0, .48, .34, .16); v.scale.z = .8; hd(ball(.035), accent, 0, .765, -.08); }
  if (L.hat === 'beret') { hd(ball(.4, 28, 18), cloth, .06, .62, -.05, -.12, 0, -.2).scale.set(1.04, .42, 1); hd(pill(.016, .05), cloth, .1, .81, -.06); }
  if (L.hat === 'ribbon') { for (const s of [-1, 1]) hd(new T.ConeGeometry(.085, .17, 14), cloth, .2 + s * .085, .68, .12, 0, 0, s * PI / 2 - .35).scale.z = .55; hd(ball(.04, 12, 10), accent, .2, .68, .13); }
  // 팔다리
  const limb = (x, y, len, r, m, end, endR, parent) => {
    const g = new T.Group();
    g.position.set(x, y, 0); parent.add(g); mesh(pill(r, len), m, 0, -len / 2 - r * .3, 0, g); g.end = mesh(ball(endR, 16, 12), end, 0, -len - r, 0, g);
    return g;
  };
  const armL = limb(.235, .47, .25, .072, sleeve, skin, .082, body), armR = limb(-.235, .47, .25, .072, sleeve, skin, .082, body);
  const legL = limb(.115, 0, .27, .092, legs, shoe, .105, hip), legR = limb(-.115, 0, .27, .092, legs, shoe, .105, hip);
  for (const [l, s] of [[legL, 1], [legR, -1]]) { l.end.scale.set(.95, .62, 1.35); l.end.position.set(0, -.44, .045); if (O === 'jersey') mesh(rbox(.02, .3, .04, .008), accent, s * .088, -.17, 0, l); }
  for (const [a, s] of [[armL, 1], [armR, -1]]) {
    if (O === 'jersey') mesh(rbox(.02, .28, .04, .008), accent, s * .068, -.14, 0, a);
    if (O === 'stripe') for (const y of [-.06, -.18]) mesh(tube(.077, .077, .05), accent, 0, y, 0, a);
    if (O === 'suit' || O === 'hanbok') mesh(tube(.076, .076, .04), white, 0, -.265, 0, a);
    if (O === 'coat') mesh(tube(.079, .079, .05), shade, 0, -.25, 0, a);
  }
  // 답할 AI로 고르면 발밑에 켜지는 고리
  const ring = mesh(new T.RingGeometry(.5, .62, 48), glow(tag, { transparent: true, opacity: 0, depthWrite: false }), 0, .05, 0, root);
  ring.rotation.x = -PI / 2;
  root.traverse(o => { o.userData.who = id; });
  return { id, root, hip, body, head, eyes, mouth, armL, armR, legL, legR, ring, skirt };
}
const soul = () => ({ sit: 1, face: 0, path: [], phase: Math.random() * 9, blink: 2 + Math.random() * 3, state: 'idle', place: 'seat', talk: 0 });   // 겉모습을 바꿔도 이어지는 상태

function chair(color) {
  const g = new T.Group(), m = mat('#39414d');
  mesh(rbox(.62, .1, .58, .045), color, 0, .45, 0, g);
  mesh(rbox(.6, .6, .09, .045), color, 0, .86, -.33, g).rotation.x = -.08;
  mesh(tube(.04, .04, .32, 12), m, 0, .25, 0, g);
  for (let i = 0; i < 5; i++) {
    const a = i * PI * .4;
    mesh(rbox(.34, .04, .06, .015), m, Math.cos(a) * .17, .07, -Math.sin(a) * .17, g).rotation.y = a;
  }
  return g;
}
function laptop(color) {
  const g = new T.Group(), lid = new T.Group();
  mesh(rbox(.5, .025, .34, .01), '#d5dae1', 0, 0, 0, g);
  lid.position.set(0, .01, .17); lid.rotation.x = .28; g.add(lid);
  mesh(rbox(.5, .34, .02, .009), '#c3cad3', 0, .17, 0, lid);
  mesh(tube(.04, .04, .008, 20), color, 0, .18, .012, lid).rotation.x = PI / 2;
  g.glow = glow('#33404f');
  mesh(new T.PlaneGeometry(.45, .29), g.glow, 0, .17, -.012, lid).rotation.y = PI;
  return g;
}

// ---------- 방 ----------
function build(scene, night) {
  const oak = night ? '#8d6a4b' : '#c99a66', metal = '#39414d', trim = night ? '#8593a8' : '#ffffff';
  const wall = night ? '#4b5b73' : '#e8eef2', low = night ? '#3c4a5f' : '#bcd3d6';
  // 바닥
  const wood = paint(512, 512, (g, w, h) => {
    const tone = night ? ['#6d5646', '#665040', '#735b4a', '#604b3c'] : ['#dcb98f', '#d6b186', '#e1c099', '#d2ab7e'];
    g.fillStyle = night ? '#4d3c30' : '#bd9468'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < 8; y++) for (let x = -1; x < 2; x++) {
      g.fillStyle = tone[((x + 2) % 2 * 3 + y * 5) % 4];
      g.fillRect(x * 256 + (y % 2) * 128, y * 64, 254, 62);
    }
  });
  wood.wrapS = wood.wrapT = T.RepeatWrapping; wood.repeat.set(4.6, 3.2);
  mesh(rbox(15, .4, 10.4, .12), oak, 0, -.21, 0, scene);
  const deck = mesh(new T.PlaneGeometry(14.8, 10.2), new T.MeshStandardMaterial({ map: wood, roughness: .75 }), 0, .003, 0, scene);
  deck.rotation.x = -PI / 2;
  for (const [k, y, c] of [[1, .012, night ? '#3f5f77' : '#7fa9b8'], [.93, .016, night ? '#4a6d87' : '#95bbc7']]) {
    const r = mesh(tube(1, 1, .02, 64), c, 0, y, .15, scene);
    r.scale.set(4.5 * k, 1, 3 * k); r.castShadow = false;
  }
  // 뒷벽과 왼쪽 벽
  mesh(rbox(15, 4.2, .25, .06), wall, 0, 2.1, -5.1, scene);
  mesh(rbox(.25, 4.2, 10.4, .06), wall, -7.4, 2.1, 0, scene).castShadow = false;      // 낮은 해가 방 안까지 들게 그림자를 만들지 않는다
  mesh(rbox(14.7, 1.05, .08, .02), low, 0, .53, -4.95, scene);
  mesh(rbox(.08, 1.05, 10.1, .02), low, -7.25, .53, 0, scene);
  mesh(rbox(14.7, .08, .13, .02), trim, 0, 1.08, -4.94, scene);
  mesh(rbox(.13, .08, 10.1, .02), trim, -7.24, 1.08, 0, scene);
  // 왼쪽 벽의 창문 둘
  const sky = paint(512, 512), rays = [];
  const pane = paint(128, 128, (g, w, h) => {      // 바닥에 드는 창 모양 햇살. 가운데 창살 자리는 비운다
    g.filter = 'blur(4px)'; g.fillStyle = '#fff';
    for (const x of [10, 68]) for (const y of [10, 68]) g.fillRect(x, y, 50, 50);
  });
  for (const z of [-2.4, 1.5]) {
    mesh(rbox(.14, 2.1, 2.7, .04), trim, -7.24, 2.45, z, scene).castShadow = false;
    mesh(new T.PlaneGeometry(2.44, 1.84), glow('#fff', { map: sky }), -7.16, 2.45, z, scene).rotation.y = PI / 2;
    mesh(rbox(.06, 1.9, .06, .01), trim, -7.14, 2.45, z, scene).castShadow = false;
    mesh(rbox(.06, .06, 2.5, .01), trim, -7.14, 2.45, z, scene).castShadow = false;
    const ray = mesh(new T.PlaneGeometry(1, 1), glow('#fff', { map: pane, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide }), 0, .034, 0, scene);
    ray.frustumCulled = false; ray.userData.z = z; rays.push(ray);
  }
  // 칠판
  const note = paint(1400, 590);
  mesh(rbox(5, 2.15, .1, .05), metal, 0, 2.75, -4.93, scene);
  const board = mesh(new T.PlaneGeometry(4.8, 1.97), glow(night ? '#d5dde8' : '#fff', { map: note }), 0, 2.75, -4.87, scene);
  board.userData.board = true;
  mesh(rbox(4.2, .06, .16, .02), '#c7ced6', 0, 1.64, -4.84, scene);
  ['#d2453a', '#2d6be4', '#2f9e60'].forEach((c, i) => { mesh(pill(.025, .16), c, -1.2 + i * .3, 1.69, -4.82, scene).rotation.z = PI / 2; });
  // 칠판 오른쪽 전자시계. 누르면 다른 시간대를 잠깐 미리 본다
  const time = paint(1024, 420);
  mesh(rbox(2.36, 1.06, .14, .06), '#1d222b', 4.05, 3.08, -4.92, scene);
  mesh(new T.PlaneGeometry(2.2, .9), glow('#fff', { map: time }), 4.05, 3.08, -4.84, scene).userData.clock = true;
  // 벽등. 해가 지면 켜진다
  const bulbs = [];
  for (const x of [-3.2, 6.3]) {
    mesh(rbox(.16, .34, .1, .03), metal, x, 3.2, -4.93, scene);
    bulbs.push(mesh(tube(.13, .2, .36), glow('#fff'), x, 3.3, -4.76, scene).material);
  }
  // 탁자
  mesh(tube(1, 1, .1, 72), oak, 0, TABLE.top - .05, 0, scene).scale.set(TABLE.x, 1, TABLE.z);
  mesh(tube(1, .93, .06, 72), night ? '#76573c' : '#b08050', 0, TABLE.top - .13, 0, scene).scale.set(TABLE.x, 1, TABLE.z);
  for (const x of [-1.3, 1.3]) { mesh(tube(.13, .17, .66), metal, x, .33, 0, scene); mesh(tube(.5, .54, .06, 36), metal, x, .05, 0, scene); }
  mesh(tube(.14, .1, .18), '#f6f1e7', 0, TABLE.top + .09, 0, scene);
  for (let i = 0; i < 8; i++) mesh(ball(.1, 12, 8), i % 2 ? '#4f9a5b' : '#6cb56f', Math.cos(i * .785) * .11, TABLE.top + .24 + i % 3 * .05, Math.sin(i * .785) * .11, scene).scale.y = 1.2;
  // 컴퓨터 책상
  const desk = new T.Group(), screens = [], code = paint(256, 160, (g, w, h) => {
    g.fillStyle = '#10192a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 12; i++) { g.fillStyle = ['#7fd6b4', '#f0b06a', '#86aef5', '#d9dfe8'][i % 4]; g.fillRect(14 + i * 5 % 4 * 12, 5 + i * 13.3, 50 + i * 47 % 120, 5); }
  });
  code.wrapT = T.RepeatWrapping;
  desk.position.set(4, 0, -4.15); scene.add(desk);
  mesh(rbox(2.5, .1, 1.05, .04), oak, 0, .9, 0, desk);
  for (const s of [-1, 1]) {
    mesh(rbox(.08, .88, .9, .02), metal, s * 1.15, .44, 0, desk);
    const g = new T.Group();
    g.position.set(s * .56, .95, -.2); g.rotation.y = -s * .16; desk.add(g);
    mesh(rbox(1.04, .66, .06, .03), '#1d222b', 0, .55, 0, g);
    mesh(tube(.04, .04, .26), '#1d222b', 0, .13, -.02, g);
    mesh(tube(.17, .19, .03), '#1d222b', 0, .015, -.02, g);
    screens.push(mesh(new T.PlaneGeometry(.95, .57), glow('#4a5566', { map: code }), 0, .55, .035, g));
  }
  mesh(rbox(.75, .035, .24, .012), '#f1f3f6', 0, .97, .32, desk);
  // 서버 장비
  const rack = new T.Group(), leds = [];
  rack.position.set(6.3, 0, -4.4); scene.add(rack);
  mesh(rbox(1.5, 2.3, .8, .06), '#272e39', 0, 1.15, 0, rack);
  for (let i = 0; i < 6; i++) {
    mesh(rbox(1.3, .27, .05, .02), '#3a4453', 0, .38 + i * .32, .4, rack);
    mesh(rbox(.5, .05, .02, .008), '#20262f', .3, .38 + i * .32, .43, rack);
    for (let k = 0; k < 4; k++) leds.push(mesh(ball(.028, 8, 6), glow('#2f6b50'), -.52 + k * .11, .38 + i * .32, .435, rack).material);
  }
  // 책장
  const shelf = new T.Group(), hues = ['#d2622e', '#2d6be4', '#e9b44c', '#3f8f6b', '#7b4bb7', '#f4efe4', '#c2453a', '#3b4a60'];
  shelf.position.set(-5.1, 0, -4.65); scene.add(shelf);
  mesh(rbox(2.3, 2.9, .08, .02), night ? '#6d5139' : '#ab7c4d', 0, 1.45, -.2, shelf);
  for (const x of [-1.12, 1.12]) mesh(rbox(.09, 2.9, .5, .02), oak, x, 1.45, 0, shelf);
  for (let i = 0; i < 5; i++) mesh(rbox(2.3, .08, .5, .02), oak, 0, .06 + i * .7, 0, shelf);
  for (let r = 0; r < 4; r++) {
    for (let i = 0, x = -1; x < (r % 2 ? .35 : .95); i++) {
      const w = .09 + (i * 7 + r * 3) % 4 * .022, h = .42 + (i * 5 + r) % 4 * .045;
      mesh(rbox(w, h, .32, .012), hues[(i * 3 + r * 2) % 8], x + w / 2, .11 + r * .7 + h / 2, .02, shelf);
      x += w + .012;
    }
    if (r % 2) mesh(ball(.16), r === 1 ? '#7fb9d8' : '#e8a08a', .72, .28 + r * .7, .02, shelf);
  }
  // 화분
  for (const [x, z, k] of [[-6.2, 2.6, 1.15], [6.3, 3.2, .95]]) {
    const g = new T.Group();
    g.position.set(x, 0, z); g.scale.setScalar(k); scene.add(g);
    mesh(tube(.34, .25, .5), '#f4eee2', 0, .25, 0, g); mesh(tube(.3, .3, .04), '#5b4030', 0, .49, 0, g);
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4, l = mesh(ball(.2, 14, 10), i % 2 ? '#3f8f56' : '#5fab67', Math.cos(a) * (.12 + i * .025), .75 + i * .09, Math.sin(a) * (.12 + i * .025), g);
      l.scale.set(.55, 1.6, .28); l.rotation.set(Math.sin(a) * .7, -a, -Math.cos(a) * .6);
    }
  }
  // 침실 (오른쪽 옆방)
  const rug = night ? '#3d4766' : '#c9d4ea', soft = night ? '#55607e' : '#dfe6f3';
  mesh(rbox(5.2, .4, 5.8, .1), night ? '#3a3f55' : '#b9c3d8', 10.1, -.21, -2.2, scene);
  mesh(rbox(4.9, .02, 5.5, .01), rug, 10.1, .01, -2.2, scene).castShadow = false;
  mesh(rbox(5.4, 4.2, .25, .06), night ? '#46506b' : '#dde3f0', 10.1, 2.1, -5.1, scene);
  mesh(rbox(.25, 4.2, 5.8, .06), night ? '#46506b' : '#dde3f0', 12.7, 2.1, -2.2, scene);
  mesh(rbox(.22, 4.2, 2.6, .05), wall, 7.62, 2.1, -3.8, scene);         // 회의실과 사이 벽. 가운데가 문
  mesh(rbox(.22, 4.2, 1.6, .05), wall, 7.62, 2.1, -.1, scene);
  mesh(rbox(.22, 1, 1.4, .05), wall, 7.62, 3.7, -1.7, scene);
  mesh(rbox(.26, .1, 1.4, .02), trim, 7.62, 3.2, -1.7, scene);
  mesh(rbox(1.9, 1.5, .1, .04), trim, 10.1, 2.95, -4.95, scene);
  mesh(new T.PlaneGeometry(1.7, 1.3), glow('#fff', { map: sky }), 10.1, 2.95, -4.89, scene);
  const sign = paint(512, 120, (g, w, h) => {
    g.fillStyle = night ? '#2b3350' : '#ffffff'; g.beginPath(); g.roundRect(0, 0, w, h, 26); g.fill();
    g.fillStyle = night ? '#e8ecf8' : '#2b3350'; g.font = '800 50px Pretendard,"Malgun Gothic",sans-serif'; g.textAlign = 'center'; g.fillText('💤 충전실', w / 2, 64);
    g.font = '500 26px Pretendard,"Malgun Gothic",sans-serif'; g.fillStyle = night ? '#a9b3cc' : '#6a7490'; g.fillText('사용량이 다시 차면 일어나요', w / 2, 100);
  });
  mesh(new T.PlaneGeometry(1.9, .45), glow('#fff', { map: sign, transparent: true }), 10.1, 4.0, -4.95, scene);
  BEDS.forEach(({ x }, i) => {
    mesh(rbox(1.22, .34, 2.3, .06), night ? '#7a5a40' : '#b9895c', x, .2, -3.85, scene);
    mesh(rbox(1.22, 1.05, .12, .05), night ? '#7a5a40' : '#b9895c', x, .62, -4.98, scene);
    mesh(rbox(1.1, .2, 2.16, .08), '#f6f7fb', x, .46, -3.85, scene);
    mesh(rbox(1.14, .07, 1.62, .03), ['#7fa3e0', '#e79b8a', '#8fc7a2'][i], x, .55, -3.56, scene);      // 몸 아래에 까는 패드. 덮는 이불은 없다
    mesh(rbox(.86, .17, .5, .08), '#ffffff', x, .63, -4.5, scene).rotation.x = .12;
  });
  for (const x of [7.85, 12.3]) { mesh(rbox(.5, .55, .45, .04), oak, x, .28, -4.7, scene); mesh(tube(.12, .16, .3), '#f3e3c0', x, .72, -4.7, scene); }
  const lamp = new T.PointLight('#ffcf8a', night ? 18 : 8, 7, 1.6); lamp.position.set(10.1, 3, -2.4); scene.add(lamp);
  // 빛. 세기와 색은 시각에 따라 daylight()가 정한다
  const air = new T.HemisphereLight('#fff', night ? '#4a3b34' : '#d8b48c', 1), lamps = [];
  scene.add(air);
  for (const x of [-1.8, 1.8]) { const l = new T.PointLight('#ffce8a', 0, 11, 1.7); l.position.set(x, 3.6, .4); scene.add(l); lamps.push(l); }
  const sun = new T.DirectionalLight('#fff', 1);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 9, bottom: -9, far: 32 });
  sun.shadow.bias = -.0004; sun.shadow.normalBias = .03; sun.shadow.radius = 5; scene.add(sun);
  return { board, note, code, screens, leds, sky, rays, time, bulbs, air, lamps, sun };
}

// ---------- 무대 ----------
export function create(el, { pick, board }) {
  const gl = new T.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  gl.shadowMap.enabled = true; gl.toneMapping = T.ACESFilmicToneMapping;
  const cv = gl.domElement, tags = document.createElement('div');
  cv.tabIndex = 0; cv.setAttribute('role', 'application');
  cv.setAttribute('aria-label', '3D 회의실. 방향키로 내 캐릭터를 움직일 수 있습니다');
  tags.className = 'tags'; el.prepend(cv, tags);
  const cam = new T.PerspectiveCamera(34, 1, .1, 80), HOME = { yaw: 0, tilt: .48, zoom: 1 }, view = { ...HOME }, aim = V(0, 1.2, -.9), ray = new T.Raycaster(), keys = new Set();
  const FIT = { x: -3.2, z: 3.3 }, WIDE = 350;     // 꾸밀 때 모델이 서는 곳, 꾸미기 창의 폭
  const back = paint(8, 256);
  let peek = null, bedView = false, model = null, sitting = null, scene, set, marker, people = {}, seats = {}, ui = {}, sig = '', data = null, on = false, raf = 0, last = 0, clock = 0, W = 0, H = 0;

  function world() {
    scene?.traverse(o => { o.geometry?.dispose(); if (o.material) { o.material.map?.dispose(); o.material.dispose(); } o.shadow?.dispose(); });
    mats.clear();
    const night = DARK.matches;
    scene = new T.Scene(); scene.background = back; gl.toneMappingExposure = night ? 1.05 : .98;
    set = build(scene, night); people = {}; seats = {}; ui = {}; sig = ''; tags.textContent = '';
    marker = mesh(new T.RingGeometry(.16, .24, 32), glow('#ffe352', { transparent: true, opacity: 0, depthWrite: false }), 0, .045, 0, scene);
    marker.rotation.x = -PI / 2; daylight();
  }
  // 지금 시각에 맞는 하늘, 햇빛, 벽등. 분이 바뀔 때마다 부른다
  function daylight() {
    const now = nowAt(), hour = now.getHours() + now.getMinutes() / 60, d = dayAt(hour), dim = DARK.matches ? .72 : 1;
    set.min = hour;
    set.sky.redraw((g, w, h) => drawSky(g, w, h, d, hour));
    back.redraw((g, w, h) => {
      const a = g.createLinearGradient(0, 0, 0, h), soft = c => '#' + new T.Color(c).lerp(new T.Color(DARK.matches ? '#141c27' : '#e9eef2'), DARK.matches ? .6 : .3 * (1 - Math.min(1, d.lamp / 14))).getHexString();
      a.addColorStop(0, soft(d.top)); a.addColorStop(1, soft(d.low)); g.fillStyle = a; g.fillRect(0, 0, w, h);
    });
    set.sun.color.set(d.sun); set.sun.intensity = d.power * dim; set.sun.position.set(...d.at);
    set.air.color.set(d.air); set.air.intensity = d.fill * dim;
    set.board.material.color.set('#ffffff').lerp(new T.Color('#c3cbdc'), Math.min(1, d.lamp / 14));      // 밤에는 칠판도 덜 밝다
    for (const l of set.lamps) l.intensity = d.lamp;
    for (const m of set.bulbs) m.color.set('#cfc6b4').lerp(new T.Color('#ffe2a6'), Math.min(1, d.lamp / 6));
    for (const o of set.rays) {      // 창의 네 모서리를 해의 방향으로 바닥에 비춘다
      const p = o.geometry.attributes.position, z = o.userData.z;
      [[3.35, -1.2], [3.35, 1.2], [1.55, -1.2], [1.55, 1.2]].forEach(([y, side], i) => p.setXYZ(i, -7.2 + y * d.k, 0, z + side + y * d.s));
      p.needsUpdate = true; o.material.color.set(d.ray); o.material.opacity = d.shine * (DARK.matches ? .6 : 1);
    }
    tickClock();
  }
  function tickClock() { const now = nowAt(); set.time.redraw((g, w, h) => drawClock(g, w, h, now, CALM.matches || now.getSeconds() % 2 === 0)); }
  function nowAt() {
    const n = new Date();
    if (peek && Date.now() > peek.end) peek = null;
    if (peek) n.setHours(Math.floor(peek.h), peek.h % 1 * 60);
    return n;
  }
  function peekNext() {      // 시계를 누르면 오전, 점심, 오후, 퇴근, 밤을 차례로 미리 보고 5초 뒤 지금으로 돌아온다
    const list = [9, 12.5, 15.5, 18, 21.5], i = peek ? list.indexOf(peek.h) + 1 : 0;
    peek = i < list.length ? { h: list[i], end: Date.now() + 5000 } : null;
    daylight();
  }
  // 참가자가 바뀌면 자리를 다시 놓는다. AI는 탁자 건너편, 나는 앞쪽
  function arrange(list, me) {
    for (const p of Object.values(people)) scene.remove(p.root);
    for (const s of Object.values(seats)) scene.remove(s.chair, s.pc);
    tags.textContent = ''; people = {}; seats = {}; ui = {}; Object.assign(view, HOME);
    const n = list.length, all = list.map((m, i) => {
      const a = n === 1 ? 0 : (i / (n - 1) - .5) * Math.min(2.35, 1.02 * (n - 1));
      return { m, x: Math.sin(a) * (TABLE.x + .5), z: -Math.cos(a) * (TABLE.z + .55), ex: Math.sin(a) * (TABLE.x - .5), ez: -Math.cos(a) * (TABLE.z - .38) };
    });
    all.push({ m: me, x: 1.2, z: TABLE.z + .5, ex: 1.05, ez: TABLE.z - .5 });
    for (const { m, x, z, ex, ez } of all) {
      const face = m.id === 'me' ? Math.atan2(-.5, -2) : Math.atan2(ex * .45 - x, 2.6 - z), c = chair(m.color), pc = laptop(m.color), p = { ...person(m.id, m.color), ...soul() };
      pc.position.set(ex, TABLE.top + .015, ez); pc.rotation.y = Math.atan2(ex - x, ez - z);     // 화면이 앉은 사람을 향한다
      p.root.position.set(x, 0, z); p.face = face; scene.add(c, pc, p.root); people[m.id] = p;
      seats[m.id] = { x, z, face, chair: c, pc, out: { x: x - Math.sin(face) * .95, z: z - Math.cos(face) * .95 } };
      const name = document.createElement(m.id === 'me' ? 'span' : 'button'), say = document.createElement('button');
      name.className = 'tag'; say.className = 'say'; say.title = '눌러서 전체 보기';
      for (const e of [name, say]) e.style.setProperty('--c', m.color);
      tags.append(name, say); ui[m.id] = { name, say };
    }
  }
  function go(p, place) {
    if (p.place === place) return;
    const seat = seats[p.id], bx = BEDS[p.bed || 0].x, end = place === 'seat' ? { x: seat.x, z: seat.z, face: seat.face } : place === 'bed' ? { x: bx, z: -2.45, face: PI } : SPOT[place];
    p.path = p.place === 'seat' ? [{ ...seat.out }] : p.place === 'bed' ? [{ x: BEDS[p.inBed || 0].x, z: -2.45 }, ...[...DOOR].reverse()] : [];
    if (place === 'bed') { p.path.push(...DOOR); p.inBed = p.bed || 0; }
    if (place === 'seat') p.path.push({ ...seat.out });
    p.path.push({ ...end }); p.place = place;
    if (CALM.matches) settle(p);
  }
  function settle(p) {    // 걷는 과정 없이 바로 그 자리에 둔다
    const end = p.path.at(-1);
    if (end) { p.root.position.set(end.x, 0, end.z); p.face = end.face ?? p.face; p.path = []; }
  }
  // 가구와 벽을 피한 위치
  function clear(x, z) {
    x = Math.max(-6.8, Math.min(6.9, x)); z = Math.max(-4.3, Math.min(4.7, z));
    const a = TABLE.x + .4, b = TABLE.z + .4, k = Math.hypot(x / a, z / b);
    if (k < .01) z = b; else if (k < 1) { x /= k; z /= k; }
    for (const [hx, hz, r] of HIT) {
      const d = Math.hypot(x - hx, z - hz) || .01, q = r + .3;
      if (d < q) { x = hx + (x - hx) / d * q; z = hz + (z - hz) / d * q; }
    }
    return { x, z };
  }
  function standUp(p) { p.place = 'free'; p.want = undefined; }
  function sit() {        // 앉기 버튼: 내 의자로 걸어가 앉거나, 앉아 있으면 일어선다
    const s = seats.me, p = people.me;
    if (!p) return;
    if (p.place !== 'seat') return walkTo(s.x, s.z);
    standUp(p); p.path = [{ ...s.out, face: s.face }];
    if (CALM.matches) settle(p);
  }
  function walkTo(x, z) {
    const p = people.me, s = seats.me, home = Math.hypot(x - s.x, z - s.z) < .6, t = clear(x, z);
    standUp(p); p.stuck = 0; p.far = undefined;
    p.path = home ? [{ ...s.out }, { x: s.x, z: s.z, face: s.face, seat: true }] : [t];
    marker.position.set(home ? s.x : t.x, .045, home ? s.z : t.z); marker.material.opacity = .95;
    if (CALM.matches) { settle(p); if (home) p.place = 'seat'; }
  }

  // ---------- 꾸미기 ----------
  const panel = document.createElement('section');
  panel.className = 'dress'; panel.hidden = true; panel.setAttribute('aria-label', '캐릭터 꾸미기'); el.append(panel);
  function drop(p) { scene.remove(p.root); p.root.traverse(o => o.geometry?.dispose()); }
  function redress(id) {      // 움직이던 상태는 그대로 두고 겉모습만 바꾼다
    const old = people[id], m = [...data.members, data.me].find(x => x.id === id);
    if (old) { const n = person(id, m.color); n.root.position.copy(old.root.position); n.root.rotation.copy(old.root.rotation); n.hip.position.copy(old.hip.position); drop(old); people[id] = { ...old, ...n }; scene.add(n.root); }
  }
  function tryOn(id) {        // 앞에 세워 두고 보는 모델
    const face = model?.face ?? .25;
    if (model) drop(model);
    model = { ...person(id, '#fff'), id, face, hop: 1 }; model.root.position.set(FIT.x, 0, FIT.z); scene.add(model.root);
  }
  function drawPanel(id, focus) {
    const L = lookOf(id), all = [data.me, ...data.members], top = panel.querySelector('.parts')?.scrollTop || 0;
    const chip = (k, v, name) => `<button data-part="${k}" data-val="${v}" aria-pressed="${L[k] === v}"${name ? `>${name}` : ` class="dot" style="--c:${v}" aria-label="${PARTS[k][0]} ${choices(k).indexOf(v) + 1}번">`}</button>`;
    panel.innerHTML = `<header><b>캐릭터 꾸미기</b><button data-act="close" aria-label="꾸미기 닫기">×</button></header><div class="chips who">${all.map(() => `<button data-who></button>`).join('')}</div><div class="parts">` +
      Object.entries(PARTS).map(([k, [name, o]]) => `<h4>${name}</h4><div class="chips">${Array.isArray(o) ? o.map(v => chip(k, v)).join('') : Object.entries(o).map(([v, n]) => chip(k, v, n)).join('')}</div>`).join('') +
      '</div><footer><button data-act="random">무작위</button><button data-act="reset">처음 모습</button><button class="pri" data-act="close">완료</button></footer>';
    panel.querySelectorAll('[data-who]').forEach((b, i) => { b.textContent = all[i].name; b.dataset.who = all[i].id; b.setAttribute('aria-pressed', all[i].id === id); });
    panel.querySelector('.parts').scrollTop = top;
    if (focus) panel.querySelector(focus)?.focus({ preventScroll: true });
  }
  function dress(id) {
    if (!data) return;
    const open = !!id; panel.hidden = !open; el.classList.toggle('dressing', open); keys.clear();
    if (open) { tryOn(id); drawPanel(id, `[data-who="${id}"]`); } else if (model) { drop(model); model = null; el.querySelector('#dress')?.focus(); }
  }
  panel.onclick = e => {
    const b = e.target.closest('button'), d = b?.dataset;
    if (!b) return;
    if (d.act === 'close') return dress(null);
    if (d.who) return dress(d.who);
    const id = model.id;
    if (d.part) setLook(id, { ...lookOf(id), [d.part]: d.val });
    else if (d.act === 'random') setLook(id, Object.fromEntries(Object.keys(PARTS).map(k => { const c = choices(k); return [k, c[Math.floor(Math.random() * c.length)]]; })));
    else if (d.act === 'reset') setLook(id, null);
    redress(id); tryOn(id); drawPanel(id, d.part ? `[data-part="${d.part}"][data-val="${d.val}"]` : `[data-act="${d.act}"]`);
  };
  panel.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); dress(null); } };

  // ---------- 대화 내용 반영 ----------
  function update(d) {
    data = d;
    const key = JSON.stringify([d.room, d.members.map(m => [m.id, m.color])]), fresh = key !== sig;
    if (fresh) { if (model) dress(null); arrange(d.members, d.me); sig = key; }
    let nb = 0;
    for (const m of d.members) if (m.state === 'sleep') m.bed = Math.min(BEDS.length - 1, nb++);      // 자는 순서대로 침대를 준다
    for (const m of [...d.members, d.me]) {
      const p = people[m.id], u = ui[m.id], me = m.id === 'me', live = m.state === 'running';
      if (!me) { p.bed = m.bed || 0; go(p, live ? m.place : m.state === 'sleep' ? 'bed' : 'seat'); if (fresh) settle(p); }
      p.wake = m.wake;
      if (m.say?.id !== p.said && (m.state === 'idle' || fresh)) {     // 새 답이 나오면 일어나서 말한다
        if (!fresh && m.say) p.talk = Math.min(9, 2.5 + m.say.text.length / 45);
        p.said = m.say?.id;
      }
      p.state = m.state; p.picked = m.picked;
      const st = live ? m.doing : m.state === 'sleep' ? '💤 ' + wakeText(m.wake) : { queued: '차례 기다리는 중', error: '답변 못함' }[m.state] || '', h = st ? '<i></i><b></b><small></small>' : '<i></i><b></b>';
      if (u.h !== h) u.name.innerHTML = u.h = h;
      u.name.children[1].textContent = m.name; if (st) u.name.children[2].textContent = st;
      u.name.classList.toggle('live', live); u.name.classList.toggle('bad', m.state === 'error');
      if (!me) { u.name.setAttribute('aria-pressed', !!m.picked); u.name.disabled = !m.can; u.name.dataset.pick = m.id; u.name.title = m.can ? '눌러서 답할 AI로 고르기' : ''; }
      u.say.hidden = !(live || m.say && m.state !== 'queued');
      u.say.classList.toggle('wait', live); u.say.classList.toggle('bad', m.state === 'error'); u.say.classList.toggle('mine', me);
      const b = live ? `<span class="dots"><i></i><i></i><i></i></span><span data-since="${+m.since || 0}"></span>` : '<span class="cut"></span>';
      if (u.b !== b) u.say.innerHTML = u.b = b;
      if (!live && m.say) u.say.firstChild.textContent = m.say.text;
      u.say.dataset.jump = live ? m.live : m.say?.id || '';
      if (m.state === 'sleep') { u.say.hidden = false; u.say.classList.add('zz'); u.say.firstChild.textContent = 'Zzz… 사용량이 다시 차면 일어날게요'; u.say.dataset.jump = ''; }
      else u.say.classList.remove('zz');
    }
    const b = JSON.stringify(d.board);
    if (set.b !== b) { set.b = b; drawBoard(d.board); }
  }
  function drawBoard(b) {
    if (b.dash) return drawDash(b.dash);
    set.note.redraw((g, w, h) => {
      const f = 'Pretendard,"Malgun Gothic",sans-serif';
      g.fillStyle = '#fbfcfa'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#9aa6b4'; g.font = `600 30px ${f}`; g.textAlign = 'right'; g.fillText('누르면 대시보드 📊', w - 40, h - 30); g.textAlign = 'left';
      g.fillStyle = '#17202b'; g.font = `800 92px ${f}`; wrap(g, b.title, 70, 140, w - 140, 100, 1);
      g.fillStyle = '#ffd21f'; g.fillRect(70, 170, 420, 12);
      g.fillStyle = '#4c5a6b'; g.font = `500 52px ${f}`; wrap(g, b.text, 70, b.steps ? 420 : 265, w - 140, 70, b.steps ? 2 : 4);
      if (!b.steps) return;
      const s = (w - 140 - 40 * (b.steps.length - 1)) / b.steps.length;
      g.textAlign = 'center'; g.font = `700 46px ${f}`;
      b.steps.forEach((t, i) => {
        const x = 70 + i * (s + 40), now = i === b.now;
        g.fillStyle = now ? '#17202b' : i < b.now ? '#cfe6d6' : '#e8edf2'; g.beginPath(); g.roundRect(x, 222, s, 108, 30); g.fill();
        g.fillStyle = now ? '#ffe352' : '#3b4856'; g.fillText(`${i + 1}. ${t}`, x + s / 2, 293);
      });
      g.textAlign = 'left';
    });
  }

  // 칠판에 그리는 대시보드: 제목, 카드 4개, 첫 그래프(없으면 첫 목록)
  function drawDash(d) {
    set.note.redraw((g, w, h) => {
      const f = 'Pretendard,"Malgun Gothic",sans-serif', P = 56, tone = { good: '#2f9e60', warn: '#e0a100', bad: '#c2321f' };
      g.fillStyle = '#fbfcfa'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#17202b'; g.font = `800 64px ${f}`; wrap(g, '📊 ' + d.title, P, 84, w - 2 * P - 260, 70, 1);
      g.fillStyle = '#9aa6b4'; g.font = `600 28px ${f}`; g.textAlign = 'right'; g.fillText('누르면 크게 보기', w - P, 78); g.textAlign = 'left';
      let y = 108;
      if (d.summary) { g.fillStyle = '#4c5a6b'; g.font = `500 32px ${f}`; wrap(g, d.summary, P, y + 34, w - 2 * P, 40, 1); y += 52; }
      const cards = d.cards || [];
      if (cards.length) {
        const n = cards.length, cw = (w - 2 * P - 20 * (n - 1)) / n, ch = 150;
        cards.forEach((c, i) => {
          const x = P + i * (cw + 20);
          g.fillStyle = '#eef2f6'; g.beginPath(); g.roundRect(x, y, cw, ch, 22); g.fill();
          g.fillStyle = tone[c.tone] || '#c5ced8'; g.beginPath(); g.roundRect(x, y, 10, ch, [22, 0, 0, 22]); g.fill();
          g.fillStyle = '#5b6776'; g.font = `600 28px ${f}`; wrap(g, c.label, x + 30, y + 44, cw - 44, 30, 1);
          g.fillStyle = '#17202b'; g.font = `800 ${n > 3 ? 50 : 58}px ${f}`; wrap(g, c.value, x + 30, y + 108, cw - 44, 50, 1);
          if (c.progress != null) { g.fillStyle = '#d5dce4'; g.fillRect(x + 30, y + 126, cw - 60, 9); g.fillStyle = '#2d6be4'; g.fillRect(x + 30, y + 126, (cw - 60) * c.progress / 100, 9); }
        });
        y += ch + 22;
      }
      const top = y, bottom = h - 34;
      if (d.chart && bottom - top > 90) {
        const it = d.chart.items, lo = Math.min(0, ...it.map(i => i.value)), hi = Math.max(0, ...it.map(i => i.value)), span = hi - lo || 1;
        const cy = top + 34, base = bottom - 34, Y = v => cy + (hi - v) / span * (base - cy), band = (w - 2 * P) / it.length, bw = Math.min(90, band - 14);
        g.fillStyle = '#17202b'; g.font = `700 30px ${f}`; g.fillText(d.chart.title + (d.chart.unit ? ` (${d.chart.unit})` : ''), P, top + 22);
        g.strokeStyle = '#8a96a5'; g.lineWidth = 2; g.beginPath(); g.moveTo(P, Y(0)); g.lineTo(w - P, Y(0)); g.stroke();
        g.textAlign = 'center';
        if (d.chart.type === 'line') {
          g.strokeStyle = '#2d6be4'; g.lineWidth = 6; g.beginPath(); it.forEach((i, k) => g[k ? 'lineTo' : 'moveTo'](P + band * (k + .5), Y(i.value))); g.stroke();
          it.forEach((i, k) => { g.fillStyle = '#2d6be4'; g.beginPath(); g.arc(P + band * (k + .5), Y(i.value), 9, 0, 7); g.fill(); });
        } else it.forEach((i, k) => {
          const x = P + band * k + (band - bw) / 2, y0 = Y(Math.max(0, i.value)), bh = Math.max(2, Math.abs(Y(i.value) - Y(0)));
          g.fillStyle = '#2d6be4'; g.beginPath(); g.roundRect(x, y0, bw, bh, 8); g.fill();
          if (it.length <= 8) { g.fillStyle = '#17202b'; g.font = `700 24px ${f}`; g.fillText((+i.value.toFixed(1)).toLocaleString('ko-KR'), x + bw / 2, y0 - 8); }
        });
        g.fillStyle = '#5b6776'; g.font = `500 ${it.length > 8 ? 20 : 24}px ${f}`;
        it.forEach((i, k) => g.fillText(i.name.slice(0, it.length > 8 ? 5 : 9), P + band * (k + .5), bottom));
        g.textAlign = 'left';
      } else if (d.list && bottom - top > 60) {
        g.fillStyle = '#17202b'; g.font = `700 30px ${f}`; g.fillText(d.list.title || '', P, top + 22);
        g.font = `500 30px ${f}`;
        d.list.items.forEach((i, k) => {
          const x = P + (k % 2) * (w - 2 * P) / 2, yy = top + 66 + Math.floor(k / 2) * 44;
          if (yy > bottom) return;
          g.fillStyle = i.done ? '#8a96a5' : '#17202b'; wrap(g, (i.done === true ? '✅ ' : i.done === false ? '⬜ ' : '• ') + i.text, x, yy, (w - 2 * P) / 2 - 20, 40, 1);
        });
      }
    });
  }

  // ---------- 움직임 ----------
  const ease = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt)), swing = a => Math.atan2(Math.sin(a), Math.cos(a));
  const turn = (a, b, k, dt) => a + swing(b - a) * (1 - Math.exp(-k * dt));
  function move(p, dt) {
    const pos = p.root.position, me = p.id === 'me', f = keys.has('ArrowUp') - keys.has('ArrowDown'), s = keys.has('ArrowRight') - keys.has('ArrowLeft');
    if (me && (f || s)) {       // 방향키: 화면에서 보이는 쪽으로 걷는다
      standUp(p); p.path = [];
      const a = Math.atan2(s, -f) + view.yaw, c = clear(pos.x + Math.sin(a) * 2.8 * dt, pos.z + Math.cos(a) * 2.8 * dt);
      pos.x = c.x; pos.z = c.z; p.face = turn(p.face, a, 12, dt);
      return true;
    }
    const t = p.path[0];
    if (!t) { if (p.want !== undefined) p.face = turn(p.face, p.want, 8, dt); return false; }
    const dx = t.x - pos.x, dz = t.z - pos.z, d = Math.hypot(dx, dz), v = 2.7 * dt;
    if (d <= v || p.stuck > 1) {
      if (d <= v) { pos.x = t.x; pos.z = t.z; }
      p.path.shift(); p.stuck = 0; p.far = undefined; p.want = t.face;
      if (t.seat) p.place = 'seat';
      return true;
    }
    let nx = pos.x + dx / d * v, nz = pos.z + dz / d * v;
    if (me && !t.seat) {        // 탁자나 가구에 닿으면 가장자리를 따라 돈다
      const c = clear(nx, nz), ox = c.x - nx, oz = c.z - nz, o = Math.hypot(ox, oz);
      if (o > .001) {
        let tx = -oz / o, tz = ox / o;
        if (tx * dx + tz * dz < 0) { tx = -tx; tz = -tz; }
        const e = clear(pos.x + tx * v, pos.z + tz * v);
        nx = e.x; nz = e.z;
      }
      p.stuck = p.far !== undefined && Math.abs(d - p.far) < v * .05 ? (p.stuck || 0) + dt : 0; p.far = d;
    }
    p.face = turn(p.face, Math.atan2(nx - pos.x, nz - pos.z), 10, dt); pos.x = nx; pos.z = nz;
    return true;
  }
  function lie(p, dt, t) {      // 이불 없이 침대 위에 등을 대고 눕는다. 베개를 베고 한 손은 배에 올린 채 숨 쉰다
    const b = BEDS[p.inBed || 0], seat = seats[p.id], breath = Math.sin(t * 1.3);
    seat.chair.position.set(seat.x - Math.sin(seat.face) * .5, 0, seat.z - Math.cos(seat.face) * .5); seat.chair.rotation.y = seat.face;
    p.root.position.set(b.x, .8, -2.86); p.root.rotation.set(-PI / 2, 0, 0); p.sit = 0; p.hip.position.y = .52; p.talk = 0;
    p.body.rotation.x = .1; p.body.scale.set(1, 1, 1 + breath * .025);
    p.head.rotation.set(.3, .22 + Math.sin(t * .2) * .06, .1);
    p.legL.rotation.set(.27, 0, .2); p.legR.rotation.set(.27, 0, -.12);
    p.armL.rotation.set(.05, 0, .5); p.armR.rotation.set(-.75 - breath * .03, 0, .55);
    if (p.skirt) p.skirt.scale.set(1, 1, .6);
    p.eyes.scale.y = .1; p.mouth.scale.y = .18 + Math.max(0, breath) * .12;
    p.ring.material.opacity = ease(p.ring.material.opacity, 0, 8, dt);
  }
  function pose(p, dt, speaker) {
    const still = CALM.matches, walking = move(p, dt), t = still ? 0 : clock + p.phase, working = p.state === 'running' && !walking;
    p.lying = p.place === 'bed' && !walking && !p.path.length;
    if (p.lying) return lie(p, dt, t);
    if (p.root.rotation.x) { p.root.rotation.x = 0; p.root.rotation.z = 0; p.root.position.y = 0; p.legL.rotation.z = p.legR.rotation.z = 0; p.body.scale.z = 1; if (p.skirt) p.skirt.scale.z = 1; }
    if (p.talk > 0) p.talk -= dt;
    const talking = p.talk > 0 && !walking, seated = !walking && p.place === 'seat' && !(talking && p.id !== 'me');
    p.sit = ease(p.sit, seated ? 1 : 0, 9, dt);
    const s = p.sit, w = walking ? Math.sin(t * 11) : 0, seat = seats[p.id], back = (1 - s) * .5;
    // 일어서면 의자가 뒤로 밀린다
    seat.chair.position.set(seat.x - Math.sin(seat.face) * back, 0, seat.z - Math.cos(seat.face) * back); seat.chair.rotation.y = seat.face;
    p.root.rotation.y = p.face; p.hip.position.y = .52 + s * .08 + (walking ? Math.abs(Math.cos(t * 11)) * .05 : 0);
    p.legL.rotation.x = -s * 1.45 + w * .75; p.legR.rotation.x = -s * 1.45 - w * .75;
    if (p.skirt) p.skirt.scale.y = 1 - s * .5;       // 앉으면 치마와 코트 자락이 접힌다
    p.body.rotation.x = ease(p.body.rotation.x, working ? .1 : 0, 6, dt); p.body.scale.y = 1 + Math.sin(t * 1.9) * .009;
    let aL = -w * .7, aR = w * .7, zL = .14, zR = -.14, hx = 0, hy = Math.sin(t * .5) * .22, hz = 0;
    if (working) {
      if (p.place === 'shelf') { aL = -2.1 + Math.sin(t * 1.4) * .5; aR = -.9; hx = -.2 + Math.sin(t * .9) * .25; hy = Math.sin(t * .8) * .4; }
      else if (p.place === 'board') { aL = -2 + Math.sin(t * 3) * .25; aR = -.4; zL = .6; }
      else if (p.place === 'server') { aL = -1.35 + Math.sin(t * 5) * .12; aR = -1.7 + Math.sin(t * 2.2) * .4; hy *= .6; }
      else { aL = -1.25 + Math.sin(t * 17) * .09; aR = -1.25 - Math.sin(t * 17 + 1) * .09; zL = -.12; zR = .12; hx = .12; hy *= .5; }
    } else if (p.state === 'queued' && !walking) { aR = -2.85 + Math.sin(t * 2) * .08; aL = -s * .9; }     // 손을 들고 차례를 기다린다
    else if (talking) { aR = -1.15 + Math.sin(t * 4.3) * .4; aL = -.7 + Math.sin(t * 3.1 + 2) * .3; zR = -.35; zL = .35; hz = Math.sin(t * 3) * .05; hx = Math.sin(t * 5) * .05; hy = 0; }
    else if (s > .5) { aL = aR = -.85; zL = -.06; zR = .06; }
    if (p.state === 'error') { hx = .32; hy *= .3; }
    if (speaker && speaker !== p && !working && !walking) {     // 말하는 사람을 쳐다보고 가끔 끄덕인다
      const q = speaker.root.position, o = p.root.position;
      hy = Math.max(-1.1, Math.min(1.1, swing(Math.atan2(q.x - o.x, q.z - o.z) - p.face))); hx = Math.max(0, Math.sin(t * 2.2) - .6) * .35;
    }
    const k = walking || working ? 22 : 9;
    for (const [a, x, z] of [[p.armL, aL, zL], [p.armR, aR, zR]]) { a.rotation.x = ease(a.rotation.x, x, k, dt); a.rotation.z = ease(a.rotation.z, z, 9, dt); }
    for (const [a, v] of [['x', hx], ['y', hy], ['z', hz]]) p.head.rotation[a] = ease(p.head.rotation[a], v, 5, dt);
    p.blink -= dt; if (p.blink < -.13) p.blink = 2 + Math.random() * 4;
    p.eyes.scale.y = p.blink < 0 && !still ? .12 : 1;
    p.mouth.scale.y = talking && !still ? .35 + Math.abs(Math.sin(t * 12)) * .75 : .4;
    p.ring.material.opacity = ease(p.ring.material.opacity, p.picked ? .95 : 0, 8, dt);
  }

  function poseModel(dt) {
    const m = model, t = CALM.matches ? 0 : clock;
    m.hop = Math.max(0, m.hop - dt * 2.5); const up = CALM.matches ? 0 : Math.sin(m.hop * PI);
    m.root.rotation.y = m.face + Math.sin(t * .8) * .18; m.hip.position.y = .52 + up * .1; m.body.scale.y = 1 + Math.sin(t * 1.9) * .009;
    m.armL.rotation.z = .16 + up * .5; m.armR.rotation.z = -.16 - up * .5; m.mouth.scale.y = .3 + up * .5; m.head.rotation.z = Math.sin(t * 1.1) * .04;
  }
  // 이름표와 말풍선을 머리 위에 붙이고, 서로 겹치지 않게 옮긴다
  const tmp = V();
  function label() {
    const placed = [], mid = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const list = Object.values(people).map(p => {
      const u = ui[p.id], q = tmp.copy(p.root.position); q.y = p.lying ? 1.7 : 1.95; if (p.lying) q.z -= 1.1; q.project(cam);
      const o = { p, u, x: (q.x + 1) / 2 * W, y: (1 - q.y) / 2 * H, nw: u.name.offsetWidth, nh: u.name.offsetHeight, w: u.say.offsetWidth, h: u.say.offsetHeight };
      o.nx = mid(o.x - o.nw / 2, 6, W - o.nw - 6); o.ny = o.y - o.nh; placed.push([o.nx, o.ny, o.nw, o.nh]);
      return o;
    }).filter(o => { o.u.name.style.transform = `translate(${o.nx.toFixed(1)}px,${o.ny.toFixed(1)}px)`; return o.w; });
    const me = list.findIndex(o => o.p.id === 'me');
    if (me > 0) list.unshift(...list.splice(me, 1));
    for (const o of list) {
      let x = mid(o.x - o.w / 2, 8, W - o.w - 8), y = o.ny - o.h - 12;
      if (o.p.id === 'me') { x = mid(o.x + o.nw / 2 + 14, 8, W - o.w - 8); y = o.ny + o.nh + 12; }     // 내 말은 옆에 띄워 건너편 얼굴을 가리지 않는다
      else for (let i = 0; i < 6; i++) {
        const hit = placed.find(([a, b, w, h]) => x < a + w + 8 && a < x + o.w + 8 && y < b + h + 6 && b < y + o.h + 6);
        if (!hit) break;
        const l = hit[0] - o.w - 10, r = hit[0] + hit[2] + 10, dl = l > 6 ? Math.abs(l - x) : 1e9, dr = r + o.w < W - 6 ? Math.abs(r - x) : 1e9;
        if (Math.min(dl, dr) < o.w * .6) x = dl < dr ? l : r; else y = hit[1] - o.h - 10;
      }
      y = mid(y, 8, H - o.h - 8); placed.push([x, y, o.w, o.h]);
      // 캐릭터가 움직이지 않을 때 글자가 떨리지 않게 부드럽게 따라간다
      const c = o.u.at ||= { x, y }; c.x = Math.abs(c.x - x) > 260 ? x : c.x + (x - c.x) * .3; c.y = Math.abs(c.y - y) > 260 ? y : c.y + (y - c.y) * .3;
      o.u.say.style.transform = `translate(${c.x.toFixed(1)}px,${c.y.toFixed(1)}px)`;
      o.u.say.style.setProperty('--tail', mid(o.x - c.x, 22, o.w - 22) + 'px');
    }
  }
  function camera(dt) {
    const want = bedView ? { ...BED_VIEW, far: Math.max(BED_VIEW.far, 10 / cam.aspect) * view.zoom, yaw: BED_VIEW.yaw + (view.yaw - HOME.yaw) * .5 }
      : { yaw: view.yaw, tilt: view.tilt, far: Math.max(12.4, 17 / cam.aspect) * view.zoom, x: aim.x, y: aim.y, z: aim.z };
    if (model) {        // 꾸미기 창에 가리지 않는 쪽 가운데에 모델을 크게 보여 준다
      const far = 4.7, w = Math.min(WIDE, W * .56);
      Object.assign(want, { yaw: 0, tilt: .13, far, x: FIT.x + w / W * Math.tan(cam.fov * PI / 360) * far * cam.aspect, y: .95, z: FIT.z });
    }
    const n = view.now ||= { ...want };
    for (const k in want) n[k] = ease(n[k], want[k], CALM.matches ? 1e3 : 7, dt);
    const r = Math.cos(n.tilt) * n.far;
    cam.position.set(n.x + Math.sin(n.yaw) * r, n.y + Math.sin(n.tilt) * n.far, n.z + Math.cos(n.yaw) * r);
    cam.lookAt(n.x, n.y, n.z); cam.updateMatrixWorld();
  }
  function frame(now) {
    if (!on) return;
    raf = requestAnimationFrame(frame);
    if (now - last < 30) return;        // 1초에 30번이면 충분하다
    const dt = Math.min(.08, (now - last) / 1000), all = Object.values(people);
    last = now; clock += dt;
    if (el.clientWidth !== W || el.clientHeight !== H) resize();
    if (!W || !H || !all.length) return;
    const speaker = all.filter(p => p.talk > 0).sort((a, b) => b.talk - a.talk)[0];
    for (const p of all) pose(p, dt, speaker);
    const at = k => all.some(p => p.state === 'running' && p.place === k && !p.path.length), busy = at('server'), typing = at('desk');
    for (const s of set.screens) s.material.color.set(typing ? '#ffffff' : '#4a5566');
    if (typing && !CALM.matches) set.code.offset.y -= dt * .25;
    set.leds.forEach((m, i) => m.color.set(CALM.matches ? '#4fc98f' : busy ? (Math.sin(clock * 9 + i * 1.7) > 0 ? '#5dffb0' : '#ffb84d') : Math.sin(clock * 1.2 + i) > .6 ? '#4fc98f' : '#2f6b50'));
    for (const p of all) seats[p.id].pc.glow.color.set(p.state === 'running' && p.place === 'seat' ? '#9fe0ff' : '#33404f');
    if (!people.me.path.length) marker.material.opacity = Math.max(0, marker.material.opacity - dt * 2);
    const seated = people.me.place === 'seat', b = el.querySelector('#sit');
    if (b && seated !== sitting) { sitting = seated; b.textContent = seated ? '일어서기' : '앉기'; }
    if (clock - (set.tick || 0) > 1) {      // 자는 AI의 남은 시간을 1초마다 고친다
      set.tick = clock;
      const n = nowAt();
      if (n.getHours() + n.getMinutes() / 60 !== set.min) daylight(); else tickClock();
      for (const p of all) if (p.state === 'sleep') { const s = ui[p.id]?.name.children[2]; if (s) s.textContent = '💤 ' + wakeText(p.wake); }
    }
    if (model) poseModel(dt);
    camera(dt); if (!model) label(); gl.render(scene, cam);
  }
  function resize() {
    W = el.clientWidth; H = el.clientHeight;
    if (!W || !H) return;
    gl.setPixelRatio(Math.min(devicePixelRatio, 2)); gl.setSize(W, H, false);
    cam.aspect = W / H; cam.updateProjectionMatrix(); view.now = null;
  }

  // ---------- 조작: 끌면 시점이 돌고, 바닥을 누르면 걷고, 캐릭터를 누르면 답할 AI로 고른다 ----------
  const what = e => {
    const r = cv.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), cam);
    return ray.intersectObjects(scene.children, true).find(h => h.object !== marker);
  };
  let drag = null;
  cv.onpointerdown = e => { if (!e.button) { cv.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, yaw: view.yaw, tilt: view.tilt, face: model?.face }; } };
  cv.onpointermove = e => {
    if (!drag) { const h = !model && what(e), id = h?.object.userData.who; cv.style.cursor = id && id !== 'me' || h?.object.userData.board || h?.object.userData.clock ? 'pointer' : 'grab'; return; }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 5) drag.moved = true;
    if (model) { if (drag.face !== undefined) model.face = drag.face + dx * .012; return; }
    if (drag.moved) { view.yaw = Math.max(-.35, Math.min(.9, drag.yaw - dx * .005)); view.tilt = Math.max(.2, Math.min(1.15, drag.tilt + dy * .004)); cv.style.cursor = 'grabbing'; }
  };
  cv.onpointerup = e => {
    const d = drag, h = d && !d.moved && !model && what(e), id = h && h.object.userData.who;
    drag = null;
    if (id && id !== 'me') pick(id);
    else if (h?.object.userData.board) board?.();
    else if (h?.object.userData.clock) peekNext();
    else if (h && !id && h.point.y < .6) walkTo(h.point.x, h.point.z);
  };
  cv.onpointercancel = () => { drag = null; };
  cv.addEventListener('wheel', e => { e.preventDefault(); if (!model) view.zoom = Math.max(.5, Math.min(1.3, view.zoom * (1 + Math.sign(e.deltaY) * .08))); }, { passive: false });
  cv.onkeydown = e => { if (e.key.startsWith('Arrow') && !model) { e.preventDefault(); keys.add(e.key); } };
  cv.onkeyup = e => keys.delete(e.key);
  cv.onblur = () => keys.clear();
  DARK.addEventListener('change', () => { const id = model?.id; model = null; world(); if (data) update(data); if (id) dress(id); });
  world();
  document.fonts.load('800 92px Pretendard', '가').then(() => { if (data) drawBoard(data.board); }, () => {});
  return {
    update,
    show(v) { if (v === on) return; on = v; keys.clear(); if (v) { last = performance.now(); raf = requestAnimationFrame(frame); } else cancelAnimationFrame(raf); },
    home() { Object.assign(view, HOME); bedView = false; }, sit, dress: () => dress('me'),
    bed(v) { if (v === undefined) return bedView; bedView = v; Object.assign(view, HOME); view.now = view.now; },
    time(h) { peek = h === undefined ? null : { h, end: Infinity }; daylight(); },      // 시험용: 시각을 고정한다
    look: id => { const p = people[id]; return p && { place: p.place, x: p.root.position.x, z: p.root.position.z, walking: p.path.length > 0 }; },
  };
}
