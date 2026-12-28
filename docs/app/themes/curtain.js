// The Curtain theme's curtain. The fabric is drawn with WebGL; without it, the gradients in curtain.css are left.
// Everything is measured on a stage 1920 wide: S is where the opening is on the fabric and X where it shows on the screen, W how wide it
// opens, and O how far the row of apps has moved when they do not all fit.
const FRAG = `precision highp float;
uniform float X, W, S, T, ONLY, H; uniform vec3 L;
float h2(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
vec3 fabric(float u, float comp, float y, float side, float d, float lam){
  float ph = u/lam*6.2832 + 1.7*sin(u*.011+.7) + 1.0*sin(u*.0271+2.) + .34*sin(y*.0046+u*.016+T) + .20*sin(y*.0125+u*.05);
  float c = cos(ph), s = sin(ph);
  float nx = clamp(s*clamp(.66*comp,.42,.97) + .13*sin(ph*2.+1.1+u*.02), -.985, .985), nz = sqrt(1.-nx*nx);
  float occ = mix(.12, 1., pow(.5+.5*c, .72));
  float dif = max(0., dot(vec2(nx,nz), normalize(vec2(-.44,.90))));
  vec3 col = mix(vec3(.070,.004,.024), vec3(.560,.040,.130), smoothstep(.02,.98,dif*occ));
  col += vec3(.98,.24,.32)*pow(1.-nz,1.6)*.40*occ;
  float toward = max(nx*side, 0.);
  col += L*(toward*exp(-d/150.)*1.05*occ + exp(-d/11.)*.42);
  return col; }
void main(){
  vec2 p = vec2(gl_FragCoord.x, H-gl_FragCoord.y); float x = p.x, y = p.y;
  float ww = W*(1.-exp(-max(0.,(y-40.)/1040.)*3.2))/.959, xl = X-ww, xr = X+ww, o = 91.*clamp(W/300.,0.,1.);
  float left = smoothstep(.8,-.8,x-xl), right = smoothstep(.8,-.8,xr-x), a = W<1. ? 1. : max(left,right);
  vec3 col = vec3(0.);
  if(a > 0.){
    bool l = W<1. ? x<X : left>0.; float an = l ? max(xl,1.) : max(1920.-xr,1.), total = max(l ? S-o : 1920.-S-o, an);
    float comp = total/an, u = l ? S-o-(xl-x)*comp : S+o+(x-xr)*comp;
    float d = W<1. ? 4000. : (l ? xl-x : x-xr); d = mix(4000., max(d,0.), clamp(W/60.,0.,1.));
    col = fabric(u, comp, y, l?1.:-1., d, 60.);
    col *= mix(.34, 1., smoothstep(110., 330., y)); // shadow of the valance
    float fx = (fract(x/160.)-.5)*160.; float spot = exp(-fx*fx/5200.)*exp(-(946.-y)/120.) + .35*exp(-(946.-y)/210.);
    col += vec3(1.,.58,.30)*spot*(.10+.55*dot(col,vec3(.5)));
    float cen = (x-960.)/1180.; col *= 1.-.55*cen*cen;
    col += (h2(p)-.5)*.030;
  }
  float shade = 0.; if(a < 1. && W>=1.){ float m = min(x-xl, xr-x); shade = .50*exp(-max(m,0.)/38.) + .42*smoothstep(300.,120.,y); }
  vec4 c = vec4(col*a, a + (1.-a)*shade);
  if(ONLY > .5) c = vec4(0.);
  // valance with fringe
  float f = abs(2.*fract(x/240.)-1.), yv = 112.+34.*(1.-pow(f,2.3)), fringe = 15.;
  float so = smoothstep(yv+fringe+54., yv+fringe, y)*.62; c = vec4(c.rgb*(1.-so), c.a+(1.-c.a)*so);
  float av = smoothstep(.8,-.8,y-yv-fringe);
  if(av > 0.){ vec3 v = fabric(x*1.0+sin(y*.03)*3., 1.25, y*1.6, 1., 4000., 40.)*(.46+.34*smoothstep(0.,120.,y)); v += (h2(p)-.5)*.024;
    v *= 1.-.45*smoothstep(26.,0.,yv-y);
    float g = step(yv, y); vec3 gold = mix(vec3(.52,.27,.10), vec3(1.,.76,.42), .5+.5*cos(x*1.18))*(.72+.28*smoothstep(yv+fringe,yv,y));
    v = mix(v, gold, g); c = vec4(mix(c.rgb, v, av), max(c.a, av)); }
  gl_FragColor = c;
}`;

const OPEN = 300, FULL = 4200, STEP = 182, FIT = 10;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
// where app i of n goes, and how far the row has to move for it to show
const place = (i, n) => (n >= FIT ? 141 : (1920 - (n - 1) * STEP) / 2) + i * STEP;
const shift = (i, n) => clamp((i - (FIT - 1) / 2) * STEP, 0, Math.max(0, n - FIT) * STEP);

// a fabric on a canvas: returns the function that draws it, or null without WebGL
function weave(canvas, height) {
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
  if (!gl) return null;
  const p = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, 'attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }'], [gl.FRAGMENT_SHADER, FRAG]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    gl.attachShader(p, s);
  }
  gl.bindAttribLocation(p, 0, 'a');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
  gl.useProgram(p);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const u = Object.fromEntries(['X', 'W', 'S', 'T', 'ONLY', 'H', 'L'].map((n) => [n, gl.getUniformLocation(p, n)]));
  return ({ L = [0, 0, 0], ...v }) => {
    for (const n of ['X', 'W', 'S', 'T', 'ONLY']) gl.uniform1f(u[n], v[n] ?? 0);
    gl.uniform1f(u.H, height);
    gl.uniform3f(u.L, ...L);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

// tiles(): the apps in order; show(tile): it appears in the opening; light(tile): its color [r, g, b] from 0 to 1
function createCurtain({ fabric, valance, tiles, show, light }) {
  const root = document.documentElement, reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const v = { S: 960, X: 960, W: 0, T: 0, O: 0 }, goal = { ...v };
  let draw, L = null, frame = 0, leg = null, phase = 'menu', chosen = 0, since = 0, timer;

  function paint() {
    if (draw === undefined) {
      draw = weave(fabric, 946);
      const bar = draw && weave(valance, 230);
      if (!bar) { draw = null; root.classList.add('no-gl'); } else bar({ ONLY: 1 });
    }
    const list = tiles(), n = list.length;
    const k = phase === 'menu' ? clamp(Math.round((v.S + v.O - place(0, n)) / STEP), 0, n - 1) : chosen;
    show(list[k]);
    const color = light(list[k]);
    L = L && !reduced.matches ? L.map((c, j) => c + (color[j] - c) * .22) : color;
    draw?.({ ...v, L });

    const opened = Math.min(1, v.W / OPEN), w = v.W * (1 - Math.exp(-(758 / 1040) * 3.2)) / .959, o = 91 * opened;
    const left = Math.max(0, v.X - w), right = Math.min(1920, v.X + w);
    list.forEach((tile, j) => {
      const u = place(j, n) - v.O, d = u - v.S;
      let x, alpha = 1;
      if (d < -o) x = u * left / Math.max(1, v.S - o);
      else if (d > o) x = right + (d - o) * (1920 - right) / Math.max(1, 1920 - v.S - o);
      else { const q = o ? d / o : 0; x = v.X + q * w; alpha = 1 - opened * (1 - Math.abs(q)) * 1.6; }
      alpha = clamp(alpha, 0, 1) * clamp((620 - v.W) / 200, 0, 1);
      tile.style.transform = `translateX(calc(${x.toFixed(1)} * var(--px) - 5rem)) scale(${(.8 + .2 * alpha).toFixed(3)})`;
      tile.style.opacity = alpha.toFixed(3);
      tile.style.pointerEvents = alpha > .6 ? '' : 'none';
    });
    for (const [name, value] of Object.entries({ '--light-now': `rgb(${L.map((c) => Math.round(c * 255))})`, '--x': v.X, '--left': left, '--right': right, '--show': phase === 'menu' ? clamp((v.W - 110) / 110, 0, 1) : 0, '--stage': `${clamp((v.W - 420) * .03, 0, 14)}rem` })) {
      root.style.setProperty(name, value);
    }
    return Math.abs(L[0] - color[0]) + Math.abs(L[1] - color[1]) + Math.abs(L[2] - color[2]) < .01;
  }

  function move(change, seconds) {
    Object.assign(goal, change);
    leg = seconds ? { from: v.W, t: 0, seconds } : null;
    if (reduced.matches) { Object.assign(v, goal, { T: v.T }); paint(); return; }
    if (frame) return;
    let before = performance.now();
    const step = (now) => {
      const dt = Math.min(.04, Math.max(0, now - before) / 1000), W0 = v.W;
      before = now;
      const distance = Math.abs(goal.S - v.S) + Math.abs(goal.O - v.O), k = (r) => 1 - Math.exp(-dt * r);
      const W = distance > 40 && goal.W === OPEN ? 96 : goal.W; // while it moves, the opening narrows
      for (const n of ['S', 'X', 'O']) v[n] += (goal[n] - v[n]) * k(10);
      // opening or closing all the way takes its time: it starts slowly and picks up speed, and the other way around when closing
      if (leg) { leg.t = Math.min(1, leg.t + dt / leg.seconds); v.W = goal.W > leg.from ? goal.W * leg.t ** 2.3 : leg.from * (1 - leg.t) ** 2.3; }
      else v.W += (W - v.W) * k(9);
      v.T += dt * 1.6 * Math.min(1, distance / 60 + Math.abs(v.W - W0) / 6);
      const ready = distance < .4 && Math.abs(W - v.W) < .4;
      if (ready) for (const n of ['S', 'X', 'O', 'W']) v[n] = goal[n];
      frame = paint() && ready ? 0 : requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }
  function toward(i) {
    const n = tiles().length, O = shift(i, n), S = place(i, n) - O;
    return { S, O, X: clamp(S, 520, 1400) };
  }
  // with the fabric closed, the opening can jump without anyone noticing
  const jump = (a) => { Object.assign(v, a, { W: 0 }); Object.assign(goal, a); };
  const setPhase = (p) => { phase = root.dataset.phase = p; };

  return {
    choose(i) { chosen = i; if (phase === 'menu') move({ ...toward(i), W: OPEN }); },
    close() { if (phase === 'menu') move({ W: 0, X: goal.S }); },
    still: () => Math.abs(goal.S - v.S) + Math.abs(goal.O - v.O) < 12,
    opening() { clearTimeout(timer); setPhase('opening'); since = performance.now(); move({ W: 0, X: goal.S }); },
    // Android has a picture now: the fabric finishes closing and then opens all the way from the center. ready(): show the picture
    open(ready) {
      clearTimeout(timer);
      const wait = reduced.matches || phase !== 'opening' ? 0 : Math.max(0, 600 - (performance.now() - since));
      timer = setTimeout(() => {
        if (reduced.matches) { ready(); return setPhase('watching'); }
        jump({ S: 960, X: 960 });
        setPhase('parting');
        ready();
        move({ W: FULL }, 1);
        timer = setTimeout(() => setPhase('watching'), 1050);
      }, wait);
    },
    // back to the menu. ready(): take Android's picture away
    back(ready) {
      clearTimeout(timer);
      const toMenu = () => { ready(); jump(toward(chosen)); setPhase('menu'); move({ ...toward(chosen), W: OPEN }); };
      if (reduced.matches || phase === 'opening' || phase === 'menu') return toMenu();
      if (phase === 'watching') v.W = FULL;
      setPhase('parting');
      move({ W: 0 }, .8);
      timer = setTimeout(toMenu, 850);
    },
    release() { clearTimeout(timer); cancelAnimationFrame(frame); frame = 0; phase = 'menu'; for (const f of tiles()) for (const p of ['transform', 'opacity', 'pointer-events']) f.style.removeProperty(p); },
  };
}

if (typeof module !== 'undefined') module.exports = { place, shift };
