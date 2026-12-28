// Estilos cadastrados a partir de print: baixa a fonte do Google Fonts e transforma a leitura da IA
// nos números que o desenho usa (tradução de montar_estilo, vfa/estilos.py).
import { ESTILOS, LARGURA } from './frase.js?v=202612281319';
import * as banco from './banco.js?v=202612281319';

const ENTRELINHAS = { junta: 0.95, normal: 1.12, solta: 1.3 };
const CONTORNOS = { fino: 2, medio: 3.5, grosso: 6 };
const SOMBRAS = {
  suave: { cor: '0,0,0', opacidade: 0.30, desfoque: 6, dy: 2 },
  forte: { cor: '0,0,0', opacidade: 0.60, desfoque: 4, dy: 4 },
};
const entre = (v, a, b) => Math.max(a, Math.min(b, v));
const hexa = (c, padrao = '#ffffff') => (/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test((c || '').trim()) ? `#${c.trim().replace('#', '')}` : padrao);

/** Fonte com os pedaços de letras latinas, para funcionar também sem internet depois. */
export async function baixarFonte(familia, pesoPedido) {
  familia = familia.trim().replace(/\s+/g, ' ');
  if (!/^[\w .'-]{1,60}$/.test(familia)) throw new Error(`A fonte ${familia} não existe no Google Fonts.`);
  const pesos = [100, 200, 300, 400, 500, 600, 700, 800, 900].sort((a, b) => Math.abs(a - pesoPedido) - Math.abs(b - pesoPedido));
  const base = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(familia).replace(/%20/g, '+')}`;
  let css = '', peso = 400;
  try {
    const simples = await fetch(base);
    if (!simples.ok) throw Object.assign(new Error(`A fonte ${familia} não existe no Google Fonts.`), { naoExiste: true });
    css = await simples.text();
    for (const p of pesos) {
      if (p === 400) break; // o normal já veio
      const r = await fetch(`${base}:wght@${p}`);
      if (r.ok) { css = await r.text(); peso = p; break; }
    }
    const partes = [];
    for (const [, nome, corpo] of css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*{([^}]*)}/g)) {
      if (!/^latin(-ext)?$/.test(nome)) continue;
      const url = corpo.match(/url\(([^)]+)\)/)?.[1].replace(/['"]/g, '');
      if (url) partes.push({ dados: await (await fetch(url)).arrayBuffer(), faixa: corpo.match(/unicode-range:\s*([^;]+)/)?.[1] });
    }
    if (!partes.length) throw new Error(`A fonte ${familia} não tem as letras do português.`);
    return { familia, peso, partes };
  } catch (e) {
    if (e instanceof TypeError) throw new Error(`Não consegui baixar a fonte ${familia}. Confira a internet.`);
    throw e;
  }
}

async function ligarFonte(id, fonte) {
  const nome = `VF ${id} ${fonte.familia} ${fonte.peso}`;
  for (const p of fonte.partes) {
    const f = new FontFace(nome, p.dados, { weight: String(fonte.peso), ...(p.faixa ? { unicodeRange: p.faixa } : {}) });
    document.fonts.add(await f.load());
  }
  return nome;
}

async function montar(reg) {
  const l = reg.leitura;
  const [W, H] = l.imagem || [450, 800];
  const entrelinha = ENTRELINHAS[l.entrelinha] ?? 1.12;
  const a = l.area_texto || {};
  let esq = Math.max(0, a.esquerda ?? 0), topo = Math.max(0, a.topo ?? 0);
  let dir = Math.min(W, a.direita ?? W), base = Math.min(H, a.base ?? H);
  if (dir - esq < 10 || base - topo < 5) [esq, dir, topo, base] = [W * 0.16, W * 0.84, H * 0.5, H * 0.6];
  const linhas = Math.max(1, l.linhas || 1);
  const e = {
    id: reg.id, novo: true, nome: (l.nome || 'Estilo novo').trim().slice(0, 40), descricao: (l.descricao || '').trim().slice(0, 200),
    referencia: reg.referencia, referencia_id: reg.print_id, familiaGoogle: reg.fonte?.familia || 'TikTok Sans', fontes: l.fontes || [],
    familia: reg.fonte ? await ligarFonte(reg.id, reg.fonte) : 'LC Sans', peso: reg.fonte ? reg.fonte.peso : 800,
    tamanho: entre(Math.round(((base - topo) * LARGURA) / W / (entrelinha * (linhas - 1) + 1)), 28, 140),
    entrelinha, espacamento: 0, engrossar: 0, maiusculas: !!l.maiusculas, cor: hexa(l.cor_texto),
    alinhamento: l.alinhamento === 'esquerda' ? 'esquerda' : 'centro',
    largura_max: entre(((dir - esq) / W) * 1.05, 0.40, 0.85), centro_y: entre((topo + base) / 2 / H, 0.30, 0.72), max_linhas: 5,
  };
  if (l.contorno?.ativo) e.contorno = { cor: hexa(l.contorno.cor, '#191919'), largura: CONTORNOS[l.contorno.espessura] ?? 3 };
  if (SOMBRAS[l.sombra]) e.sombra = SOMBRAS[l.sombra];
  if (l.caixa?.ativo) e.caixa = { cor: hexa(l.caixa.cor), x: 0.40, topo: 0.50, base: 0.42 };
  return e;
}

/** reg = {id, referencia, print_id, leitura, fonte}. Grava e coloca na lista de estilos. */
export async function cadastrar(reg) {
  const e = await montar(reg);
  await banco.gravar('estilos', reg);
  ESTILOS[reg.id] = e;
  return e;
}
export async function carregarNovos() {
  const regs = await banco.todos('estilos');
  regs.sort((a, b) => Number(a.id.slice(4)) - Number(b.id.slice(4)));
  for (const reg of regs) {
    try { ESTILOS[reg.id] = await montar(reg); } catch (e) { console.warn('estilo não carregou', reg.id, e); }
  }
}
