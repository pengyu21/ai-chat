// 3D 회의실. 대화 내용은 index.html이 정리해서 update()로 넘겨 주고, 여기서는 보여 주기만 한다
import * as T from './three.module.js';

const CALM = matchMedia('(prefers-reduced-motion:reduce)'), DARK = matchMedia('(prefers-color-scheme:dark)');
const V = (x, y, z) => new T.Vector3(x, y, z), PI = Math.PI;
// 캐릭터마다 다른 생김새
const LOOK = {
  claude: { hair: '#5a3423', style: 'short', suit: true, skin: '#ffd9bd' },
  codex: { hair: '#1b2029', style: 'spiky', glasses: true, headset: true, skin: '#f3c9a5' },
  agy: { hair: '#e9b44c', style: 'bob', cap: true, skin: '#ffe0c8' },
  muse: { hair: '#3b2350', style: 'bob', skin: '#eebf9c' },
  pickle: { hair: '#6f4a2a', style: 'short', skin: '#ffd9bd' },
  me: { hair: '#2c211c', style: 'short', skin: '#ffd7b8' },
};
// 일하는 자리: 서는 곳(x, z)과 바라보는 쪽
const SPOT = {
  desk: { x: 4.0, z: -3.0, face: PI },       // 컴퓨터 책상: 파일을 만들고 고칠 때
  server: { x: 6.3, z: -3.1, face: PI },      // 서버 장비: 프로그램을 실행할 때
  shelf: { x: -5.1, z: -3.4, face: PI },      // 책장: 자료를 조사할 때
  board: { x: -2.9, z: -3.9, face: .4 },      // 칠판: 회의 결론을 낼 때
};
const TABLE = { x: 2.5, z: 1.25, top: .8 };   // 타원 탁자의 반지름과 높이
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

// ---------- 캐릭터 ----------
function person(id, color) {
  const L = LOOK[id] || LOOK.me, root = new T.Group(), hip = new T.Group(), body = new T.Group(), head = new T.Group();
  root.add(hip); hip.add(body);
  const cloth = mat(color), skin = mat(L.skin, { roughness: .7 }), hair = mat(L.hair), dark = mat('#22262d');
  const trousers = mat(id === 'codex' ? '#12161c' : '#39465a'), shoe = mat('#f7f7f4');
  // 몸통과 옷
  mesh(tube(.19, .27, .5), cloth, 0, .27, 0, body);
  mesh(ball(.195), cloth, 0, .51, 0, body).scale.y = .6;
  mesh(ball(.265), cloth, 0, .04, 0, body).scale.y = .55;
  if (L.suit) {
    const shirt = mesh(new T.ConeGeometry(.12, .3, 3), '#fffaf2', 0, .42, .165, body);
    shirt.rotation.set(PI - .16, 0, 0); shirt.scale.z = .35;
    mesh(rbox(.055, .25, .03, .012), '#2b3a55', 0, .38, .222, body).rotation.x = -.16;
  } else if (id === 'me') {
    mesh(rbox(.3, .08, .03, .012), '#fffdf4', 0, .3, .235, body).rotation.x = -.16;
  } else {
    mesh(rbox(.03, .36, .03, .01), '#ffffff', 0, .3, .238, body).rotation.x = -.16;
    mesh(new T.TorusGeometry(.17, .05, 10, 24), cloth, 0, .55, 0, body).rotation.x = PI / 2;
  }
  // 얼굴
  head.position.y = .62; body.add(head);
  mesh(ball(.35, 32, 24), skin, 0, .29, 0, head).scale.set(1.04, .97, .97);
  const eyes = new T.Group();
  eyes.position.y = .28; head.add(eyes);
  for (const s of [-1, 1]) {
    mesh(ball(.07, 14, 10), skin, s * .355, .26, 0, head);
    mesh(ball(.046, 16, 12), dark, s * .128, 0, .316, eyes).scale.set(.85, 1.25, .5);
    mesh(ball(.014, 8, 6), glow('#fff'), s * .128 + .014, .026, .34, eyes);
    const cheek = mesh(ball(.05, 12, 8), glow('#ff9c86', { transparent: true, opacity: .45 }), s * .212, .185, .262, head);
    cheek.scale.set(1, .6, .3);
    mesh(pill(.012, .06), hair, s * .13, .385, .315, head).rotation.z = PI / 2 + s * .12;
  }
  const mouth = mesh(ball(.04, 14, 10), '#8d3b32', 0, .16, .322, head);
  mouth.scale.set(1, .25, .4);
  // 머리카락과 소품
  const top = mesh(new T.SphereGeometry(.375, 32, 20, 0, PI * 2, 0, PI * .5), hair, 0, .33, -.03, head);
  top.scale.set(1.03, .95, 1); top.rotation.x = -.28;
  if (L.style === 'short') for (const [x, r] of [[-.17, .5], [.02, .25], [.19, -.3]]) {
    const f = mesh(ball(.125, 16, 12), hair, x, .545, .21, head);
    f.scale.set(1.15, .62, .8); f.rotation.z = r;
  }
  if (L.style === 'spiky') for (let i = 0; i < 9; i++) {
    const a = i / 8 * PI - PI / 2;
    mesh(new T.ConeGeometry(.1, .24, 8), hair, Math.sin(a) * .26, .6 + Math.cos(a) * .08, .1 - (i % 3) * .13, head).rotation.set(.45 - (i % 3) * .4, 0, -a * .75);
  }
  if (L.style === 'bob') {
    const b = mesh(new T.SphereGeometry(.4, 32, 20, PI * .93, PI * 1.14, PI * .2, PI * .52), mat(L.hair, { side: T.DoubleSide }), 0, .27, -.01, head);
    b.scale.set(1.03, 1.06, 1);
    const f = mesh(ball(.2, 18, 12), hair, -.09, .51, .18, head);
    f.scale.set(1.2, .5, .75); f.rotation.z = .25;
  }
  if (L.glasses) {
    for (const s of [-1, 1]) mesh(new T.TorusGeometry(.088, .014, 8, 26), '#f3f6fb', s * .128, .28, .345, head);
    mesh(rbox(.06, .016, .016, .005), '#f3f6fb', 0, .29, .355, head);
  }
  if (L.headset) {
    mesh(new T.TorusGeometry(.385, .024, 8, 30, PI), '#3fd0a5', 0, .31, 0, head);
    for (const s of [-1, 1]) mesh(tube(.085, .085, .07, 20), '#3fd0a5', s * .385, .27, 0, head).rotation.z = PI / 2;
  }
  if (L.cap) {
    mesh(new T.SphereGeometry(.4, 30, 16, 0, PI * 2, 0, PI * .42), cloth, 0, .36, -.03, head).rotation.x = -.14;
    const v = mesh(tube(.24, .26, .035, 26), cloth, 0, .48, .34, head);
    v.rotation.x = .16; v.scale.z = .8;
    mesh(ball(.035), '#ffffff', 0, .765, -.08, head);
  }
  // 팔다리
  const limb = (x, y, len, r, m, end, endR, parent) => {
    const g = new T.Group();
    g.position.set(x, y, 0); parent.add(g);
    mesh(pill(r, len), m, 0, -len / 2 - r * .3, 0, g);
    g.end = mesh(ball(endR, 16, 12), end, 0, -len - r, 0, g);
    return g;
  };
  const armL = limb(.235, .47, .25, .072, cloth, skin, .082, body), armR = limb(-.235, .47, .25, .072, cloth, skin, .082, body);
  const legL = limb(.115, 0, .27, .092, trousers, shoe, .105, hip), legR = limb(-.115, 0, .27, .092, trousers, shoe, .105, hip);
  for (const l of [legL, legR]) { l.end.scale.set(.95, .62, 1.35); l.end.position.set(0, -.44, .045); }
  // 말을 걸 상대로 고르면 발밑에 켜지는 고리
  const ring = mesh(new T.RingGeometry(.5, .62, 48), glow(color, { transparent: true, opacity: 0, depthWrite: false }), 0, .05, 0, root);
  ring.rotation.x = -PI / 2;
  root.traverse(o => { o.userData.who = id; });
  return { id, root, hip, body, head, eyes, mouth, armL, armR, legL, legR, ring, sit: 1, face: 0, path: [], phase: Math.random() * 9,
    blink: 2 + Math.random() * 3, state: 'idle', place: 'seat', talk: 0 };
}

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
  mesh(rbox(.25, 4.2, 10.4, .06), wall, -7.4, 2.1, 0, scene);
  mesh(rbox(14.7, 1.05, .08, .02), low, 0, .53, -4.95, scene);
  mesh(rbox(.08, 1.05, 10.1, .02), low, -7.25, .53, 0, scene);
  mesh(rbox(14.7, .08, .13, .02), trim, 0, 1.08, -4.94, scene);
  mesh(rbox(.13, .08, 10.1, .02), trim, -7.24, 1.08, 0, scene);
  // 왼쪽 벽의 창문 둘
  const sky = paint(256, 256, (g, w, h) => {
    const a = g.createLinearGradient(0, 0, 0, h);
    a.addColorStop(0, night ? '#0d1836' : '#6fb8ec'); a.addColorStop(1, night ? '#3a4a80' : '#e2f4fb');
    g.fillStyle = a; g.fillRect(0, 0, w, h);
    const dot = (x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
    if (night) {
      g.fillStyle = '#fff'; for (let i = 0; i < 40; i++) g.fillRect(i * 67 % w, i * 41 % 150, 2, 2);
      g.fillStyle = '#fff4cf'; dot(190, 55, 20);
    } else {
      g.fillStyle = '#ffffffdd';
      for (const c of [[60, 70, 22], [85, 62, 28], [112, 72, 20], [170, 115, 18], [192, 108, 24], [215, 117, 17]]) dot(...c);
    }
    for (let i = 0; i < 11; i++) {
      const b = 45 + i * 37 % 60;
      g.fillStyle = night ? '#1b2542' : '#9fc0d2'; g.fillRect(i * 25, h - b, 23, b);
      g.fillStyle = '#ffd98a';
      if (night) for (let k = 0; k < 4; k++) if ((i + k) % 3) g.fillRect(i * 25 + 4 + k % 2 * 9, h - b + 8 + k * 10, 5, 5);
    }
  });
  for (const z of [-2.4, 1.5]) {
    mesh(rbox(.14, 2.1, 2.7, .04), trim, -7.24, 2.45, z, scene);
    mesh(new T.PlaneGeometry(2.44, 1.84), glow('#fff', { map: sky }), -7.16, 2.45, z, scene).rotation.y = PI / 2;
    mesh(rbox(.06, 1.9, .06, .01), trim, -7.14, 2.45, z, scene);
    mesh(rbox(.06, .06, 2.5, .01), trim, -7.14, 2.45, z, scene);
  }
  // 칠판
  const note = paint(1400, 590);
  mesh(rbox(5, 2.15, .1, .05), metal, 0, 2.75, -4.93, scene);
  mesh(new T.PlaneGeometry(4.8, 1.97), glow(night ? '#d5dde8' : '#fff', { map: note }), 0, 2.75, -4.87, scene);
  mesh(rbox(4.2, .06, .16, .02), '#c7ced6', 0, 1.64, -4.84, scene);
  ['#d2453a', '#2d6be4', '#2f9e60'].forEach((c, i) => { mesh(pill(.025, .16), c, -1.2 + i * .3, 1.69, -4.82, scene).rotation.z = PI / 2; });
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
  // 빛. 어두운 화면 설정이면 밤이 된다
  scene.add(new T.HemisphereLight(night ? '#93a9d8' : '#ffffff', night ? '#4a3b34' : '#d8b48c', night ? 1.35 : 2.3));
  if (night) for (const x of [-1.8, 1.8]) { const l = new T.PointLight('#ffce8a', 26, 11, 1.7); l.position.set(x, 3.6, .4); scene.add(l); }
  const sun = new T.DirectionalLight(night ? '#a9bbea' : '#fff1d8', night ? 1 : 2.6);
  sun.position.set(-5, 10, 7); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -9.5, right: 9.5, top: 8, bottom: -8, far: 28 });
  sun.shadow.bias = -.0004; sun.shadow.normalBias = .03; sun.shadow.radius = 5; scene.add(sun);
  return { note, code, screens, leds };
}

// ---------- 무대 ----------
export function create(el, { pick }) {
  const gl = new T.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  gl.shadowMap.enabled = true; gl.toneMapping = T.ACESFilmicToneMapping;
  const cv = gl.domElement, tags = document.createElement('div');
  cv.tabIndex = 0; cv.setAttribute('role', 'application');
  cv.setAttribute('aria-label', '3D 회의실. 방향키로 내 캐릭터를 움직일 수 있습니다');
  tags.className = 'tags'; el.prepend(cv, tags);
  const cam = new T.PerspectiveCamera(34, 1, .1, 80), HOME = { yaw: 0, tilt: .48, zoom: 1 }, view = { ...HOME }, aim = V(0, 1.2, -.9), ray = new T.Raycaster(), keys = new Set();
  let scene, set, marker, people = {}, seats = {}, ui = {}, sig = '', data = null, on = false, raf = 0, last = 0, clock = 0, W = 0, H = 0;

  function world() {
    scene?.traverse(o => { o.geometry?.dispose(); if (o.material) { o.material.map?.dispose(); o.material.dispose(); } o.shadow?.dispose(); });
    mats.clear();
    const night = DARK.matches;
    scene = new T.Scene(); scene.background = new T.Color(night ? '#141c27' : '#bcd9e6'); gl.toneMappingExposure = night ? 1.05 : .98;
    set = build(scene, night); people = {}; seats = {}; ui = {}; sig = ''; tags.textContent = '';
    marker = mesh(new T.RingGeometry(.16, .24, 32), glow('#ffe352', { transparent: true, opacity: 0, depthWrite: false }), 0, .045, 0, scene);
    marker.rotation.x = -PI / 2;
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
      const face = m.id === 'me' ? Math.atan2(-.5, -2) : Math.atan2(ex * .45 - x, 2.6 - z), c = chair(m.color), pc = laptop(m.color), p = person(m.id, m.color);
      pc.position.set(ex, TABLE.top + .015, ez); pc.rotation.y = Math.atan2(ex - x, ez - z) + PI;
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
    const seat = seats[p.id], end = place === 'seat' ? { x: seat.x, z: seat.z, face: seat.face } : SPOT[place];
    p.path = p.place === 'seat' ? [{ ...seat.out }] : [];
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
  function standUp(p) {
    if (p.place === 'seat') { const o = clear(seats.me.out.x, seats.me.out.z); p.root.position.set(o.x, 0, o.z); p.sit = 0; }
    p.place = 'free'; p.want = undefined;
  }
  function walkTo(x, z) {
    const p = people.me, s = seats.me, home = Math.hypot(x - s.x, z - s.z) < .6, t = clear(x, z);
    standUp(p); p.stuck = 0; p.far = undefined;
    p.path = home ? [{ ...s.out }, { x: s.x, z: s.z, face: s.face, seat: true }] : [t];
    marker.position.set(home ? s.x : t.x, .045, home ? s.z : t.z); marker.material.opacity = .95;
    if (CALM.matches) { settle(p); if (home) p.place = 'seat'; }
  }

  // ---------- 대화 내용 반영 ----------
  function update(d) {
    data = d;
    const key = JSON.stringify([d.room, d.members.map(m => [m.id, m.color])]), fresh = key !== sig;
    if (fresh) { arrange(d.members, d.me); sig = key; }
    for (const m of [...d.members, d.me]) {
      const p = people[m.id], u = ui[m.id], me = m.id === 'me', live = m.state === 'running';
      if (!me) { go(p, live ? m.place : 'seat'); if (fresh) settle(p); }
      if (m.say?.id !== p.said && (m.state === 'idle' || fresh)) {     // 새 답이 나오면 일어나서 말한다
        if (!fresh && m.say) p.talk = Math.min(9, 2.5 + m.say.text.length / 45);
        p.said = m.say?.id;
      }
      p.state = m.state; p.picked = m.picked;
      const st = live ? m.doing : { queued: '차례 기다리는 중', error: '답변 못함' }[m.state] || '', h = st ? '<i></i><b></b><small></small>' : '<i></i><b></b>';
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
    }
    const b = JSON.stringify(d.board);
    if (set.b !== b) { set.b = b; drawBoard(d.board); }
  }
  function drawBoard(b) {
    set.note.redraw((g, w, h) => {
      const f = 'Pretendard,"Malgun Gothic",sans-serif';
      g.fillStyle = '#fbfcfa'; g.fillRect(0, 0, w, h);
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
  function pose(p, dt, speaker) {
    const still = CALM.matches, walking = move(p, dt), t = still ? 0 : clock + p.phase, working = p.state === 'running' && !walking;
    if (p.talk > 0) p.talk -= dt;
    const talking = p.talk > 0 && !walking, seated = !walking && p.place === 'seat' && !(talking && p.id !== 'me');
    p.sit = ease(p.sit, seated ? 1 : 0, 9, dt);
    const s = p.sit, w = walking ? Math.sin(t * 11) : 0, seat = seats[p.id], back = (1 - s) * .5;
    // 일어서면 의자가 뒤로 밀린다
    seat.chair.position.set(seat.x - Math.sin(seat.face) * back, 0, seat.z - Math.cos(seat.face) * back); seat.chair.rotation.y = seat.face;
    p.root.rotation.y = p.face; p.hip.position.y = .52 + s * .08 + (walking ? Math.abs(Math.cos(t * 11)) * .05 : 0);
    p.legL.rotation.x = -s * 1.45 + w * .75; p.legR.rotation.x = -s * 1.45 - w * .75;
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
    p.mouth.scale.y = talking && !still ? .35 + Math.abs(Math.sin(t * 12)) * .75 : .25;
    p.ring.material.opacity = ease(p.ring.material.opacity, p.picked ? .95 : 0, 8, dt);
  }

  // 이름표와 말풍선을 머리 위에 붙이고, 서로 겹치지 않게 옮긴다
  const tmp = V();
  function label() {
    const placed = [], mid = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const list = Object.values(people).map(p => {
      const u = ui[p.id], q = tmp.copy(p.root.position); q.y = 1.95; q.project(cam);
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
    const want = { yaw: view.yaw, tilt: view.tilt, far: Math.max(12.4, 21.5 / cam.aspect) * view.zoom }, n = view.now ||= { ...want };
    for (const k in want) n[k] = ease(n[k], want[k], 8, dt);
    const r = Math.cos(n.tilt) * n.far;
    cam.position.set(aim.x + Math.sin(n.yaw) * r, aim.y + Math.sin(n.tilt) * n.far, aim.z + Math.cos(n.yaw) * r);
    cam.lookAt(aim); cam.updateMatrixWorld();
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
    camera(dt); label(); gl.render(scene, cam);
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
  cv.onpointerdown = e => { if (!e.button) { cv.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, yaw: view.yaw, tilt: view.tilt }; } };
  cv.onpointermove = e => {
    if (!drag) { const id = what(e)?.object.userData.who; cv.style.cursor = id && id !== 'me' ? 'pointer' : 'grab'; return; }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 5) drag.moved = true;
    if (drag.moved) { view.yaw = Math.max(-.35, Math.min(.9, drag.yaw - dx * .005)); view.tilt = Math.max(.2, Math.min(1.15, drag.tilt + dy * .004)); cv.style.cursor = 'grabbing'; }
  };
  cv.onpointerup = e => {
    const d = drag, h = d && !d.moved && what(e), id = h && h.object.userData.who;
    drag = null;
    if (id && id !== 'me') pick(id);
    else if (h && !id && h.point.y < .6) walkTo(h.point.x, h.point.z);
  };
  cv.onpointercancel = () => { drag = null; };
  cv.addEventListener('wheel', e => { e.preventDefault(); view.zoom = Math.max(.5, Math.min(1.3, view.zoom * (1 + Math.sign(e.deltaY) * .08))); }, { passive: false });
  cv.onkeydown = e => { if (e.key.startsWith('Arrow')) { e.preventDefault(); keys.add(e.key); } };
  cv.onkeyup = e => keys.delete(e.key);
  cv.onblur = () => keys.clear();
  DARK.addEventListener('change', () => { world(); if (data) update(data); });
  world();
  document.fonts.load('800 92px Pretendard', '가').then(() => { if (data) drawBoard(data.board); }, () => {});
  return {
    update,
    show(v) { if (v === on) return; on = v; keys.clear(); if (v) { last = performance.now(); raf = requestAnimationFrame(frame); } else cancelAnimationFrame(raf); },
    home() { Object.assign(view, HOME); },
    look: id => { const p = people[id]; return p && { place: p.place, x: p.root.position.x, z: p.root.position.z, walking: p.path.length > 0 }; },
  };
}
