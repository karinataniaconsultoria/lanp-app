// Uma passada só pelo vídeo: tira de miniaturas e sugestão do melhor trecho.
import { CanvasSink } from './vendor/mediabunny.min.js';

const FPS = 10;
const LIMITE = 120; // segundos analisados: em vídeo longo, o celular levaria tempo demais
const W = 90, H = 160;
export const MINIATURAS = innerWidth < 760 ? 12 : 32; // tira da linha do tempo
export const MINI_W = 54, MINI_H = 96;

/** aoQuadro(indice, canvas) para a tira; cancelado() interrompe. Devolve {sugestao, ruins, analisado} ou null. */
export async function analisar(aberto, { aoQuadro, cancelado = () => false }) {
  const total = aberto.info.duracao;
  const ate = Math.min(total, LIMITE);
  const momentos = Array.from({ length: MINIATURAS }, (_, i) => ((i + 0.5) * total) / MINIATURAS);
  let proxima = 0;

  const worker = new Worker(new URL('./analise-worker.js?v=202612281405', import.meta.url));
  let feitos = 0, avisar, resolver, quebrar;
  const resultado = new Promise((ok, falha) => { resolver = ok; quebrar = falha; });
  resultado.catch(() => {});
  let falhou = null;
  worker.onmessage = ({ data }) => {
    if (data.feito) { feitos = data.feito; avisar?.(); } else resolver(data.resultado);
  };
  worker.onerror = (e) => { falhou = new Error(e.message || 'falha na análise'); quebrar(falhou); avisar?.(); };

  try {
    const pequeno = document.createElement('canvas');
    pequeno.width = W; pequeno.height = H;
    const ctx = pequeno.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high'; // reduzir mal cria ruído que parece movimento
    const sink = new CanvasSink(aberto.video, { width: W * 2, height: H * 2, fit: 'cover', poolSize: 2 });
    const n = Math.max(2, Math.floor(ate * FPS));
    let enviados = 0;
    let ultimo = null;
    for await (const w of sink.canvasesAtTimestamps(Array.from({ length: n }, (_, i) => i / FPS + 0.017))) { // meio quadro à frente: na divisa, o arredondamento repetia quadros
      if (cancelado()) return null;
      if (falhou) throw falhou;
      if (w) {
        ctx.drawImage(w.canvas, 0, 0, W, H);
        const px = ctx.getImageData(0, 0, W, H).data;
        ultimo = new Uint8Array(W * H);
        for (let i = 0; i < ultimo.length; i++) ultimo[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
        while (proxima < MINIATURAS && momentos[proxima] <= enviados / FPS + 0.05) aoQuadro(proxima++, pequeno);
      }
      worker.postMessage({ quadro: ultimo ? ultimo.slice() : new Uint8Array(W * H) });
      enviados++;
      while (enviados - feitos > 20 && !falhou) await new Promise((r) => { avisar = r; });
    }
    if (proxima < MINIATURAS) {
      const resto = momentos.slice(proxima).map((t) => Math.min(t, Math.max(0, total - 0.1)));
      for await (const w of sink.canvasesAtTimestamps(resto)) {
        if (cancelado()) return null;
        if (w) aoQuadro(proxima, w.canvas);
        proxima++;
      }
    }
    worker.postMessage({ fim: true, total: ate });
    return { ...(await resultado), analisado: ate };
  } finally {
    worker.terminate();
  }
}
