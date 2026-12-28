// Sugestão de trecho, tradução de vfa/corte.py (aplicação do PC), com os mesmos limites.
// Recebe quadros 90 x 160 em cinza, 10 por segundo, e mede: câmera mexendo (correlação de fase)
// e algo passando na frente (fração da imagem que mudou).
const FPS = 10;
const AN_W = 90, AN_H = 160;
const N = AN_W, M = AN_H;
const DURACAO_MIN = 7, DURACAO_MAX = 10;
const LIMITE_CAMERA = 3.5, LIMITE_MUDANCA = 0.15, MUDANCA_X_MEDIANA = 2;
const FOLGA = 0.5, FOLGA_DEPOIS_ENTRADA = 1.5, INICIO_LIVRE = 0.3, FIM_LIVRE = 1;

const hann = (n) => Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
const hx = hann(AN_W), hy = hann(AN_H);

// FFT de tamanho 90 e 160 (fatores 2, 3 e 5), igual à conta do PC.
function preparar(n, fatores) {
  const c = new Float64Array(n), s = new Float64Array(n);
  for (let i = 0; i < n; i++) { c[i] = Math.cos((2 * Math.PI * i) / n); s[i] = -Math.sin((2 * Math.PI * i) / n); }
  return { n, fatores, c, s, re: new Float64Array(n), im: new Float64Array(n), a: new Float64Array(n), b: new Float64Array(n) };
}
const planos = { [N]: preparar(N, [2, 3, 3, 5]), [M]: preparar(M, [2, 2, 2, 2, 2, 5]) };
const tr = new Float64Array(5), ti = new Float64Array(5);

function passar(p, entrada, passo, saida, n, fi) {
  if (n === 1) { p.a[saida] = p.re[entrada]; p.b[saida] = p.im[entrada]; return; }
  const f = p.fatores[fi], m = n / f, salto = p.n / n;
  for (let r = 0; r < f; r++) passar(p, entrada + r * passo, passo * f, saida + r * m, m, fi + 1);
  for (let k = 0; k < m; k++) {
    for (let r = 0; r < f; r++) {
      const i = saida + k + r * m, w = r * k * salto;
      tr[r] = p.a[i] * p.c[w] - p.b[i] * p.s[w];
      ti[r] = p.a[i] * p.s[w] + p.b[i] * p.c[w];
    }
    for (let q = 0; q < f; q++) {
      let x = 0, y = 0;
      for (let r = 0; r < f; r++) {
        const w = ((r * q) % f) * (p.n / f);
        x += tr[r] * p.c[w] - ti[r] * p.s[w];
        y += tr[r] * p.s[w] + ti[r] * p.c[w];
      }
      p.a[saida + k + q * m] = x; p.b[saida + k + q * m] = y;
    }
  }
}
function fft1(re, im, off, passo, n) {
  const p = planos[n];
  for (let i = 0; i < n; i++) { p.re[i] = re[off + i * passo]; p.im[i] = im[off + i * passo]; }
  passar(p, 0, 1, 0, n, 0);
  for (let i = 0; i < n; i++) { re[off + i * passo] = p.a[i]; im[off + i * passo] = p.b[i]; }
}
function fft2(re, im) {
  for (let y = 0; y < M; y++) fft1(re, im, y * N, 1, N);
  for (let x = 0; x < N; x++) fft1(re, im, x, N, M);
}

let antQ = null, antR = null, antI = null;
let camera = [], mudanca = [], atividade = [];

function quadro(q) {
  let media = 0;
  for (let i = 0; i < q.length; i++) media += q[i];
  media /= q.length;
  const re = new Float32Array(N * M), im = new Float32Array(N * M);
  for (let y = 0; y < AN_H; y++) for (let x = 0; x < AN_W; x++) re[y * N + x] = (q[y * AN_W + x] - media) * hy[y] * hx[x];
  fft2(re, im);
  if (!antQ) { camera.push(0); mudanca.push(0); atividade.push(0); } else {
    let mudou = 0, soma = 0;
    for (let i = 0; i < q.length; i++) { const d = Math.abs(q[i] - antQ[i]); if (d > 25) mudou++; soma += d; }
    mudanca.push(mudou / q.length); atividade.push(soma / q.length);
    const r = new Float32Array(N * M), t = new Float32Array(N * M);
    for (let i = 0; i < r.length; i++) {
      const a = antR[i] * re[i] + antI[i] * im[i], b = antI[i] * re[i] - antR[i] * im[i];
      const m = Math.hypot(a, b) + 1e-6;
      r[i] = a / m; t[i] = b / m;
    }
    fft2(r, t); // a direta no lugar da inversa só espelha o resultado: a distância é a mesma
    let melhor = 0;
    for (let i = 1; i < r.length; i++) if (r[i] > r[melhor]) melhor = i;
    let y = Math.floor(melhor / N), x = melhor % N;
    if (y > M / 2) y -= M;
    if (x > N / 2) x -= N;
    camera.push(Math.hypot(x, y));
  }
  antQ = q; antR = re; antI = im;
}

function mediaMovel(v, n) {
  const d = (n - 1) >> 1;
  return v.map((_, i) => { let s = 0; for (let k = i - d; k <= i + d; k++) s += v[k] || 0; return s / n; });
}
function mediana(v) {
  const o = [...v].sort((a, b) => a - b), m = o.length >> 1;
  return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
}
function acumular(v) { const a = [0]; for (const x of v) a.push(a[a.length - 1] + Number(x)); return a; }

function sugerir(total) {
  const n = camera.length;
  const camSuave = mediaMovel(camera, 5), mudSuave = mediaMovel(mudanca, 5);
  const limite = Math.max(LIMITE_MUDANCA, MUDANCA_X_MEDIANA * mediana(mudSuave));
  const cam = camSuave.map((v) => v > LIMITE_CAMERA), mud = mudSuave.map((v) => v > limite);
  const ruins = [];
  for (let i = 0; i < n; i++) {
    if (!cam[i] && !mud[i]) continue;
    const a = i;
    while (i < n && (cam[i] || mud[i])) i++;
    const media = (m) => { let n1 = 0; for (let k = a; k < i; k++) n1 += m[k] ? 1 : 0; return n1; };
    ruins.push({ inicio: a / FPS, fim: i / FPS, motivo: media(cam) >= media(mud) ? 'câmera mexendo' : 'algo passou na frente da câmera' });
  }
  const bloq = new Array(n).fill(false);
  const bloquear = (m, antes, depois) => m.forEach((v, i) => { if (v) for (let k = Math.max(0, i - antes); k <= Math.min(n - 1, i + depois); k++) bloq[k] = true; });
  bloquear(cam, FOLGA * FPS, FOLGA * FPS);
  bloquear(mud, FOLGA * FPS, FOLGA_DEPOIS_ENTRADA * FPS);
  for (let i = 0; i < n; i++) if (i < INICIO_LIVRE * FPS || i >= n - FIM_LIVRE * FPS) bloq[i] = true;
  if (total < DURACAO_MIN) {
    const t = Math.round(total * 10) / 10;
    return { sugestao: { inicio: 0, duracao: t, aviso: `O vídeo tem só ${String(t).replace('.', ',')} s: vai inteiro. Se quiser, escolha um trecho menor (a partir de 4 s).` }, ruins };
  }

  const suaveAtiv = mediaMovel(atividade, 5);
  const nota = acumular(suaveAtiv.map((v, i) => v - 0.5 * camSuave[i])), ruim = acumular(bloq);
  const lim = Math.min(n, Math.floor(total * FPS));
  for (let dur = DURACAO_MAX; dur >= DURACAO_MIN; dur -= 0.5) {
    const L = dur * FPS;
    let melhor = -1, valor = -Infinity;
    for (let s = 0; s + L <= lim; s++) {
      if (ruim[s + L] !== ruim[s]) continue;
      const v = (nota[s + L] - nota[s]) / L;
      if (v > valor) { valor = v; melhor = s; }
    }
    if (melhor >= 0) return { sugestao: { inicio: melhor / FPS, duracao: dur, aviso: '' }, ruins };
  }
  const L = DURACAO_MIN * FPS;
  let melhor = 0, menos = Infinity;
  for (let s = 0; s + L <= lim; s++) { const v = ruim[s + L] - ruim[s]; if (v < menos) { menos = v; melhor = s; } }
  return { sugestao: { inicio: melhor / FPS, duracao: DURACAO_MIN, aviso: 'Não achei 7 s seguidos sem a câmera mexer ou alguém passar na frente. Confira o trecho.' }, ruins };
}

onmessage = ({ data }) => {
  if (data.quadro) { quadro(data.quadro); postMessage({ feito: camera.length }); }
  else if (data.fim) postMessage({ resultado: sugerir(data.total) });
};
