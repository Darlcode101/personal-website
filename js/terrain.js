// The landing page: the real K2 massif, rendered in WebGL at golden hour.
//
// Terrain: assets/terrain/k2-height.png (real elevation data, see
// tools/build_terrain.py), padded by mirroring so the world has no edge.
// Lighting: soft sun shadows, ambient occlusion and curvature are baked into
// k2-shade.jpg for a fixed low sun; normals are built here from the heights.
// Scroll (window.flight.p, set by main.js) flies the camera from Concordia up
// the Godwin-Austen glacier and past K2's east flank, then turns into the sun.
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js";

const canvas = document.querySelector(".terrain");
const sceneEl = document.querySelector(".scene");
const small = Math.min(window.innerWidth, window.innerHeight) < 700;

const smoothstep = (e0, e1, x) => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

async function loadHeights(meta) {
  const blob = await (await fetch("assets/terrain/k2-height.png")).blob();
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const c = document.createElement("canvas");
  c.width = c.height = meta.size;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const px = ctx.getImageData(0, 0, meta.size, meta.size).data;
  const h = new Float32Array(meta.size * meta.size);
  for (let i = 0; i < h.length; i++) h[i] = (px[i * 4] * 256 + px[i * 4 + 1]) * meta.unit + meta.base;
  return h;
}

// Must match the padding in tools/build_terrain.py exactly: the baked
// shading was computed on this padded grid.
function padHeights(h, meta) {
  const { size: N, pad: P, fade: F, low: L } = meta;
  const M = N + 2 * P;
  const idx = new Int32Array(M);
  for (let i = 0; i < M; i++) {
    let j = i - P;
    if (j < 0) j = -j;
    if (j > N - 1) j = 2 * (N - 1) - j;
    idx[i] = j;
  }
  const out = new Float32Array(M * M);
  for (let r = 0; r < M; r++) {
    const er = Math.min(r, M - 1 - r);
    for (let c = 0; c < M; c++) {
      const w = smoothstep(0, F, Math.min(er, c, M - 1 - c));
      out[r * M + c] = L + (h[idx[r] * N + idx[c]] - L) * w;
    }
  }
  return out;
}

function heightAt(hp, M, r, c) {
  r = Math.min(Math.max(r, 0), M - 1.001);
  c = Math.min(Math.max(c, 0), M - 1.001);
  const r0 = Math.floor(r), c0 = Math.floor(c), fr = r - r0, fc = c - c0;
  const i = r0 * M + c0;
  const top = hp[i] * (1 - fc) + hp[i + 1] * fc;
  const bot = hp[i + M] * (1 - fc) + hp[i + M + 1] * fc;
  return top * (1 - fr) + bot * fr;
}

function normalTexture(hp, M, mpp) {
  const data = new Uint8Array(M * M * 4);
  for (let r = 0; r < M; r++) {
    const ru = Math.max(r - 1, 0), rd = Math.min(r + 1, M - 1);
    for (let c = 0; c < M; c++) {
      const cl = Math.max(c - 1, 0), cr = Math.min(c + 1, M - 1);
      const dx = (hp[r * M + cr] - hp[r * M + cl]) / ((cr - cl) * mpp);
      const dz = (hp[rd * M + c] - hp[ru * M + c]) / ((rd - ru) * mpp);
      const len = Math.hypot(dx, 1, dz);
      const o = (r * M + c) * 4;
      data[o] = ((-dx / len) * 0.5 + 0.5) * 255;
      data[o + 1] = ((1 / len) * 0.5 + 0.5) * 255;
      data[o + 2] = ((-dz / len) * 0.5 + 0.5) * 255;
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, M, M, THREE.RGBAFormat);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function terrainGeometry(hp, M, mpp, step) {
  const G = Math.floor((M - 1) / step) + 1;
  const pos = new Float32Array(G * G * 3);
  const uv = new Float32Array(G * G * 2);
  const half = (M - 1) / 2;
  for (let j = 0; j < G; j++) {
    for (let i = 0; i < G; i++) {
      const r = j * step, c = i * step, k = j * G + i;
      pos[k * 3] = (c - half) * mpp;
      pos[k * 3 + 1] = hp[r * M + c];
      pos[k * 3 + 2] = (r - half) * mpp;
      uv[k * 2] = (c + 0.5) / M;
      uv[k * 2 + 1] = (r + 0.5) / M;
    }
  }
  const index = new Uint32Array((G - 1) * (G - 1) * 6);
  let o = 0;
  for (let j = 0; j < G - 1; j++) {
    for (let i = 0; i < G - 1; i++) {
      const a = j * G + i, b = a + 1, c = a + G, d = c + 1;
      index[o++] = a; index[o++] = c; index[o++] = b;
      index[o++] = b; index[o++] = c; index[o++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeBoundingSphere();
  return geo;
}

// Sky, haze and tone mapping shared by the sky dome and the terrain, so the
// distant terrain melts into exactly the colour of the sky behind it.
const COMMON = /* glsl */ `
  uniform vec3 uSun;
  uniform float uExposure;

  vec3 skyCol(vec3 d) {
    float y = d.y;
    float up = max(y, 0.0);
    vec3 zenith = vec3(0.05, 0.14, 0.38);
    vec3 mid = vec3(0.22, 0.40, 0.72);
    vec3 horizon = vec3(1.15, 0.66, 0.36);
    vec3 c = mix(horizon, mid, smoothstep(0.0, 0.16, up));
    c = mix(c, zenith, smoothstep(0.12, 0.75, up));
    float s = max(dot(d, uSun), 0.0);
    c += vec3(1.00, 0.50, 0.18) * pow(s, 4.0) * 0.50;
    c += vec3(1.00, 0.68, 0.36) * pow(s, 32.0) * 1.3;
    c = mix(c, vec3(1.0, 0.72, 0.48), (1.0 - smoothstep(-0.25, 0.0, y)) * 0.6);
    return c;
  }

  vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 finish(vec3 c, vec2 frag) {
    c = pow(aces(c * uExposure), vec3(1.0 / 2.2));
    return c + (hash12(frag) - 0.5) / 255.0;   // dither away banding
  }
`;

const skyMaterial = (uniforms) => new THREE.ShaderMaterial({
  uniforms,
  side: THREE.BackSide,
  depthWrite: false,
  depthTest: false,
  vertexShader: /* glsl */ `
    varying vec3 vDir;
    void main() {
      vDir = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    ${COMMON}
    varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      vec3 c = skyCol(d);
      float s = dot(d, uSun);
      c += vec3(30.0, 21.0, 12.0) * smoothstep(0.99972, 0.99988, s);
      gl_FragColor = vec4(finish(c, gl_FragCoord.xy), 1.0);
    }`,
});

const terrainMaterial = (uniforms) => new THREE.ShaderMaterial({
  uniforms,
  vertexShader: /* glsl */ `
    varying vec3 vWorld;
    varying vec2 vUv;
    void main() {
      vUv = uv;
      vec4 w = modelMatrix * vec4(position, 1.0);
      vWorld = w.xyz;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: /* glsl */ `
    ${COMMON}
    uniform sampler2D uNormal;
    uniform sampler2D uShade;
    uniform sampler2D uFlow;    // glacier flow direction (xz), baked
    uniform float uFog;
    uniform float uPix;   // radians per pixel, to fade detail finer than a pixel
    varying vec3 vWorld;
    varying vec2 vUv;

    float vnoise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
                 mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
    }
    float fbm(vec2 p) {
      float s = 0.0, a = 0.5;
      for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
      return s;
    }

    // tilt a normal by a height field's screen-space slope (bump mapping)
    vec3 bump(vec3 pos, vec3 nrm, float hgt) {
      vec3 sx = dFdx(pos), sy = dFdy(pos);
      vec3 r1 = cross(sy, nrm), r2 = cross(nrm, sx);
      float det = dot(sx, r1);
      vec3 grad = sign(det) * (dFdx(hgt) * r1 + dFdy(hgt) * r2);
      return normalize(abs(det) * nrm - grad);
    }

    void main() {
      vec3 nm = normalize(texture2D(uNormal, vUv).xyz * 2.0 - 1.0);   // terrain-scale normal
      vec3 n = nm;
      vec3 sh = texture2D(uShade, vUv).rgb;
      float vis = sh.r, ao = sh.g, curv = sh.b * 2.0 - 1.0;

      vec3 toCam = cameraPosition - vWorld;
      float dist = length(toCam);
      vec3 V = toCam / dist;
      vec2 wp = vWorld.xz;
      float h = vWorld.y;

      // texture coordinates that run along steep faces instead of being
      // stretched down them: blend a top-down and a face-on projection
      float steep = smoothstep(0.35, 0.75, 1.0 - nm.y);
      vec2 faceUv = abs(nm.x) > abs(nm.z) ? vec2(vWorld.z, h) : vec2(vWorld.x, h);

      // fine relief the 39 m data can't hold: crags on rock, ripples on snow
      float near = 1.0 - smoothstep(3000.0, 16000.0, dist);
      if (near > 0.0) {
        float e = 8.0;
        float n0 = fbm(wp / 110.0);
        vec2 g = vec2(fbm((wp + vec2(e, 0.0)) / 110.0) - n0, fbm((wp + vec2(0.0, e)) / 110.0) - n0) / e;
        n = normalize(n - vec3(g.x, 0.0, g.y) * 34.0 * near * (1.0 - steep * 0.75));
      }

      // snow and ice judge the slope over ~200 m, so they settle in coherent
      // snowfields instead of speckling with every bump in the data
      vec3 nb = normalize(texture2D(uNormal, vUv, 3.0).xyz * 2.0 - 1.0);
      float slope = nb.y;
      float big = fbm(wp / 420.0);
      float mid = mix(fbm(wp / 130.0), fbm(faceUv / vec2(130.0, 60.0)), steep);

      // rock: warm brown-grey, paler granite high on the peaks
      vec3 rock = mix(vec3(0.10, 0.075, 0.06), vec3(0.24, 0.19, 0.15), smoothstep(0.25, 0.8, mid));
      rock = mix(rock, vec3(0.32, 0.28, 0.24), smoothstep(6200.0, 8000.0, h) * 0.6);
      // gullies and ribs running down steep rock
      rock *= mix(1.0, 0.6 + 0.8 * fbm(faceUv / vec2(28.0, 260.0)), steep);

      // valley glaciers
      float flatness = smoothstep(0.90, 0.975, slope);
      float glacier = flatness * (1.0 - smoothstep(5500.0, 5950.0, h));

      // The ice is drawn along its flow (baked by build_terrain.py). Each pattern is drawn in six fixed orientations and
      // blended by how well each lines up with the flow, so nothing shears.
      //  - medial moraines: long dark debris stripes down the glacier
      //  - crevasses: wavy cracks across the flow, open blue-black
      //  - seracs: where the ice steepens, the cracks cross and break it
      //    into tilted blocks tens of metres high
      float foot = dist * uPix;                       // metres per pixel here
      float sharp = 1.0 - smoothstep(4.0, 9.0, foot); // detail fades past a pixel
      float relief = 0.0, debris = 0.0, crack = 0.0;
      float icefall = 1.0 - smoothstep(0.925, 0.965, slope);
      if (glacier > 0.01) {
        vec2 flow = texture2D(uFlow, vUv).rg * 2.0 - 1.0;
        flow /= max(length(flow), 1e-4);
        float wsum = 0.0;
        for (int k = 0; k < 6; k++) {
          float th = float(k) * 0.5236;
          vec2 d = vec2(cos(th), sin(th));
          float w = pow(abs(dot(flow, d)), 12.0);
          if (w < 0.01) continue;
          float o = float(k) * 17.3;
          vec2 q = vec2(dot(wp, d), dot(wp, vec2(-d.y, d.x)));      // along, across
          // medial moraines: rubble bands that wander down the glacier
          float qy = q.y + (vnoise(vec2(q.x / 900.0, o)) - 0.5) * 180.0;
          float m = max(vnoise(vec2(qy / 90.0, q.x / 2600.0) + o),
                        vnoise(vec2(qy / 190.0, q.x / 4200.0) + o + 40.0));
          float stripe = smoothstep(0.66, 0.76, m + (vnoise(q / 260.0 + o) - 0.5) * 0.14);
          // ice sails and hummocks, crests running down-glacier, in fields
          float sail = 1.0 - abs(vnoise(q / vec2(150.0, 55.0) + o + 3.0) * 2.0 - 1.0);
          sail = sail * sail * sail * smoothstep(0.2, 0.6, vnoise(q / 420.0 + o + 21.0));
          float swell = vnoise(q / vec2(320.0, 180.0) + o + 13.0);          // broad undulation
          // crevasses across the flow, in clusters
          float cw = q.x / 34.0 + vnoise(q / vec2(120.0, 160.0) + o) * 2.5;   // crack phase
          float cx = abs(fract(cw) - 0.5) * 2.0;                             // 0 = crack
          float open = smoothstep(0.55, 0.85, vnoise(q / vec2(90.0, 70.0) + o + 9.0));
          float cr = (1.0 - smoothstep(0.0, 0.24, cx)) * mix(open, 1.0, icefall);
          // seracs where the ice steepens: tilted blocks between crossing cracks
          vec2 sq = vec2(cw, q.y / 42.0 + vnoise(q / 90.0 + o) * 1.4);
          vec2 sf = fract(sq);
          float blk = smoothstep(0.0, 0.22, sf.x) * smoothstep(1.0, 0.78, sf.x)
                    * smoothstep(0.0, 0.25, sf.y) * smoothstep(1.0, 0.75, sf.y);
          float lean = (hash12(floor(sq) + o) - 0.5) * 2.0;
          float block = blk * (16.0 + 10.0 * lean + 8.0 * (sf.x - 0.5) * lean);
          relief += w * mix(sail * 30.0 + swell * 14.0 + stripe * 7.0 - cr * 8.0, block - 6.0, icefall);
          crack += w * mix(cr, max(cr, 1.0 - blk), icefall);
          debris += w * stripe;
          wsum += w;
        }
        relief /= max(wsum, 1e-4);
        crack /= max(wsum, 1e-4);
        debris /= max(wsum, 1e-4);
      }
      // lateral moraines along the margins; debris thickens down-valley
      debris = max(debris, smoothstep(0.15, 0.5, glacier) * (1.0 - smoothstep(0.55, 0.9, glacier)));
      debris = max(debris, smoothstep(5000.0, 4500.0, h) * smoothstep(0.35, 0.7, fbm(wp / 180.0 + 11.0)));
      crack *= glacier * sharp * (1.0 - debris);
      relief *= glacier * sharp * (1.0 - 0.7 * debris);

      vec3 ice = mix(vec3(0.66, 0.71, 0.77), vec3(0.80, 0.83, 0.87), smoothstep(0.3, 0.8, fbm(wp / 90.0 + 3.0)));
      vec3 rubble = mix(vec3(0.24, 0.21, 0.18), vec3(0.46, 0.41, 0.36), fbm(wp / 26.0 + 7.0));
      ice = mix(ice, rubble, debris);
      ice = mix(ice, vec3(0.05, 0.13, 0.20), crack * 0.85);   // deep blue in the cracks

      // snow: settles on gentler slopes above the snow line and in hollows
      // first; ribs and steep faces stay bare
      // higher up, snow and ice cling to steeper ground (n.y 0.8 is ~37 deg,
      // 0.55 is ~57 deg); the steepest faces and ridge crests stay rock
      float snowLine = 5300.0 + (big - 0.5) * 300.0;
      // on steep faces the boundary is broken into streaks down the fall line,
      // like the fluted ice on Karakoram walls
      float flutes = fbm(faceUv / vec2(45.0, 420.0)) - 0.5;
      float stick = mix(0.80, 0.26, smoothstep(5200.0, 7600.0, h));
      float snow = smoothstep(stick - 0.08, stick + 0.06,
                              slope + curv * 0.14 + (mid - 0.5) * 0.03 + flutes * 0.30 * steep)
                 * smoothstep(snowLine - 80.0, snowLine + 160.0, h);

      // summer: the valley glaciers are bare ice up to ~5,600 m
      snow *= 1.0 - glacier * (1.0 - smoothstep(5450.0, 5800.0, h));
      vec3 albedo = mix(rock, ice, glacier);
      albedo = mix(albedo, vec3(0.90, 0.93, 0.98), snow);

      // the glacier relief, lit by the low sun, is what gives the ice volume
      n = bump(vWorld, n, relief);

      // light: low warm sun, cool sky, a little warm bounce from the valley
      float ndl = max(dot(n, uSun), 0.0);
      // the sky is brightest high on the sun's side: a soft fill from there
      // keeps relief readable in shadow
      vec3 fillDir = normalize(vec3(uSun.x, 1.3, uSun.z));
      vec3 sunC = vec3(1.0, 0.60, 0.30) * 4.2;
      vec3 skyC = vec3(0.20, 0.32, 0.62) * 0.62;
      // cracks and the gaps between seracs see less sky
      float amb = mix(0.30, 1.0, ao) * (1.0 - 0.7 * crack) * mix(1.0, 0.55 + 0.45 * smoothstep(-8.0, 14.0, relief), glacier);
      vec3 col = albedo * (sunC * ndl * vis
                         + skyC * amb * (0.30 + 0.45 * n.y + 0.45 * max(dot(n, fillDir), 0.0))
                         + vec3(0.40, 0.25, 0.14) * 0.16 * amb * (1.0 - n.y));
      vec3 hv = normalize(uSun + V);
      col += snow * sunC * pow(max(dot(n, hv), 0.0), 60.0) * 0.30 * vis;

      // aerial perspective, thicker low in the valleys
      float hAvg = 0.5 * (cameraPosition.y + h);
      float dens = uFog * exp(-(hAvg - 4500.0) / 2600.0);
      float f = 1.0 - exp(-dist * dens);
      vec3 rd = -V;
      vec3 fogC = skyCol(normalize(vec3(rd.x, max(rd.y, 0.015), rd.z)));
      col = mix(col, fogC, f);

      gl_FragColor = vec4(finish(col, gl_FragCoord.xy), 1.0);
    }`,
});

async function init() {
  const meta = await (await fetch("assets/terrain/k2-height.json")).json();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  const [h, shade, flow] = await Promise.all([
    loadHeights(meta),
    new THREE.TextureLoader().loadAsync("assets/terrain/k2-shade.jpg"),
    new THREE.TextureLoader().loadAsync("assets/terrain/k2-flow.png"),
  ]);
  flow.flipY = false;
  flow.needsUpdate = true;

  const M = meta.padded, mpp = meta.metresPerPixel, P = meta.pad;
  const hp = padHeights(h, meta);
  const half = (M - 1) / 2;
  const toWorld = (px, py, alt) => new THREE.Vector3((px + P - half) * mpp, alt, (py + P - half) * mpp);
  const groundAt = (x, z) => {
    let top = -Infinity;
    for (const [ox, oz] of [[0, 0], [160, 0], [-160, 0], [0, 160], [0, -160]]) {
      top = Math.max(top, heightAt(hp, M, (z + oz) / mpp + half, (x + ox) / mpp + half));
    }
    return top;
  };

  const az = THREE.MathUtils.degToRad(meta.sun.azimuth), el = THREE.MathUtils.degToRad(meta.sun.elevation);
  const sun = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  const aniso = renderer.capabilities.getMaxAnisotropy();

  const normals = normalTexture(hp, M, mpp);
  normals.anisotropy = aniso;
  shade.flipY = false;
  shade.generateMipmaps = true;
  shade.minFilter = THREE.LinearMipmapLinearFilter;
  shade.anisotropy = aniso;
  shade.needsUpdate = true;

  const shared = { uSun: { value: sun }, uExposure: { value: 0.92 } };
  const terrain = new THREE.Mesh(
    terrainGeometry(hp, M, mpp, small ? 4 : 2),
    terrainMaterial({ ...shared, uNormal: { value: normals }, uShade: { value: shade }, uFlow: { value: flow }, uFog: { value: 1 / 62000 }, uPix: { value: 0.001 } }),
  );
  terrain.frustumCulled = false;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(100000, 48, 24), skyMaterial(shared));
  sky.renderOrder = -1;
  sky.frustumCulled = false;

  const scene = new THREE.Scene();
  scene.add(sky, terrain);
  const camera = new THREE.PerspectiveCamera(38, 1, 20, 160000);

  // The flight, in data pixels and metres: from Concordia up the
  // Godwin-Austen glacier, between K2 and Broad Peak, wide past K2's east
  // flank (~7 km off, where the data still looks sharp through a long lens),
  // then climbing north-east until K2 stands right in front of the low sun.
  const L = meta.landmarks;
  const path = new THREE.CatmullRomCurve3([
    toWorld(528, 905, 5900),
    toWorld(532, 765, 6300),
    toWorld(552, 625, 6850),
    toWorld(600, 545, 8000),
    toWorld(690, 470, 8300),
    toWorld(770, 372, 8600),
    toWorld(810, 292, 8800),
  ], false, "centripetal");
  const look = new THREE.CatmullRomCurve3([
    toWorld(L.k2[0], 600, 6100),
    toWorld(L.k2[0], 520, 6700),
    toWorld(L.k2[0], 462, 7300),
    toWorld(L.k2[0], 440, 7700),
    toWorld(L.k2[0], L.k2[1], 7900),
    toWorld(L.k2[0], L.k2[1], 8000),
    toWorld(L.k2[0] - 10, L.k2[1] + 12, 8150),
  ], false, "centripetal");

  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
  const pos = new THREE.Vector3(), tgt = new THREE.Vector3();

  function place(p, t) {
    const u = ease(Math.min(p / 0.94, 1));
    path.getPointAt(u, pos);
    look.getPointAt(u, tgt);
    // a slow drift so the view breathes even when you stop scrolling
    if (!still) {
      pos.x += Math.sin(t * 0.19) * 35;
      pos.y += Math.sin(t * 0.15) * 14;
      tgt.y += Math.sin(t * 0.11) * 12;
    }
    pos.y = Math.max(pos.y, groundAt(pos.x, pos.z) + 240);
    camera.position.copy(pos);
    camera.up.set(0, 1, 0);
    camera.lookAt(tgt);
    camera.rotateZ(0.06 * Math.sin(Math.PI * smoothstep(0.3, 0.95, u)));
    sky.position.copy(pos);
  }

  let ratio = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 1.75);
  function resize() {
    const w = sceneEl.clientWidth, hgt = sceneEl.clientHeight;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, hgt, false);
    camera.aspect = w / hgt;
    camera.fov = camera.aspect < 0.8 ? 52 : camera.aspect < 1.3 ? 40 : 30;
    camera.updateProjectionMatrix();
    terrain.material.uniforms.uPix.value = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / (hgt * ratio);
  }
  resize();
  window.addEventListener("resize", resize);

  let visible = true;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(sceneEl);

  // keep frames smooth: step the resolution down if the GPU is struggling
  let slow = 0, lastT = performance.now(), first = true;
  function frame(now) {
    requestAnimationFrame(frame);
    if (!visible) { lastT = now; return; }
    const dt = now - lastT;
    lastT = now;
    if (!first && dt > 28 && dt < 200) slow++;
    else slow = Math.max(0, slow - 1);
    if (slow > 25 && ratio > 0.75) { ratio = Math.max(0.75, ratio * 0.8); slow = 0; resize(); }
    place(window.flight ? window.flight.p : 0, now / 1000);
    renderer.render(scene, camera);
    if (first) { first = false; canvas.classList.add("is-ready"); }
  }
  requestAnimationFrame(frame);
  window.__terrain = { renderer, camera, groundAt, path, toWorld, terrain };
}

init().catch((err) => {
  console.warn("3D terrain unavailable, showing the fallback:", err);
  sceneEl.classList.add("no-webgl");
});
