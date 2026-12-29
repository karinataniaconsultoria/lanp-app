// O "servidor" da aplicação, dentro do navegador: responde às mesmas rotas /api do programa do PC
// (vfa/servidor.py), com os vídeos e as escolhas guardados neste aparelho.
import * as banco from './banco.js?v=202612291800';
import * as ia from './ia.js?v=202612291800';
import * as convite from './convite.js?v=202612291800';
import { abrir, quadro as lerQuadro, editar } from './editor.js?v=202612291800';
import { analisar, MINIATURAS, MINI_W, MINI_H } from './analise.js?v=202612291800';
import { ESTILOS, FIXOS, POSICOES, desenharCamada, desenharGuia, carregarFontes } from './frase.js?v=202612291800';
import { baixarFonte, cadastrar, carregarNovos } from './estilos-novos.js?v=202612291800';

const AUDIOS = { sem_som: 'Sem som', original: 'Som original' };
const DIAS_EXCLUIDAS = 30;
const DUR_MIN = 4, DUR_MAX = 10;
const QW = 540, QH = 960;
const FALTA = 'falta';

class Erro extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

const ideias = new Map();      // chave → ideia (o que está no banco)
const analises = new Map();    // id do vídeo → {total, sugestao, ruins, filme, quadro}
const cortes = new Map();      // id do vídeo → {etapa, progresso, erro}
const edicao = new Map();      // chave → {etapa, progresso, erro}
let lote = [];
let config = { id: 'config' };
let comArquivo = new Set();    // ids com arquivo guardado

// ---------- histórico técnico (vai só na mensagem de "Problema ou ideia") ----------
export const historico = [];
export function log(txt) {
  historico.push(`[${(performance.now() / 1000).toFixed(0)}s] ${txt}`);
  if (historico.length > 16) historico.shift();
}

const agora = (d = new Date()) => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
const novoId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const arred = (v) => Math.round(v * 10) / 10;
const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;
const semAspas = (t) => (t || '').trim().replace(/^(["'“”‘’«»])+|(["'“”‘’«»])+$/g, '').trim();
const paraBlob = (c, tipo = 'image/jpeg', q = 0.88) => new Promise((ok, falha) => c.toBlob((b) => (b ? ok(b) : falha(new Error('imagem vazia'))), tipo, q));
function tela(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

const guardar = (i) => banco.gravar('ideias', i);
async function guardarConfig() { await banco.gravar('ajustes', config); }

// ---------- partida ----------
const pronta = (async () => {
  const [lista, ans, cfg, arqs] = await Promise.all([banco.todos('ideias'), banco.todos('analises'), banco.ler('ajustes', 'config'), banco.chaves('arquivos')]);
  if (cfg) config = cfg;
  comArquivo = new Set(arqs);
  for (const a of ans) analises.set(a.id, a);
  for (const i of lista) {
    if (i.status === 'EDITANDO') {
      i.status = 'ERRO';
      i.erro_edicao = 'A edição parou no meio (a página foi fechada). Clique em Tentar de novo.';
      await guardar(i);
    }
    ideias.set(i.chave, i);
  }
  await carregarFontes().catch((e) => log(`fonte não carregou: ${e.message}`));
  await carregarNovos();
  for (const i of [...ideias.values()]) {
    if (i.excluida && Date.now() - i.excluida > DIAS_EXCLUIDAS * 86400000) await sumir(i);
  }
})();

async function sumir(i) {
  for (const id of [i.video?.id, i.imagem?.id].filter(Boolean)) { await banco.apagar('arquivos', id); comArquivo.delete(id); }
  if (i.video) { await banco.apagar('analises', i.video.id); analises.delete(i.video.id); }
  await banco.apagar('prontos', i.chave);
  await banco.apagar('ideias', i.chave);
  ideias.delete(i.chave);
}

// ---------- motor de vídeo: uma tarefa pesada por vez; edição passa na frente da análise ----------
const espera = [];
let ocupado = false;
function motor(prioridade, tarefa) {
  return new Promise((ok, falha) => {
    espera.push({ prioridade, tarefa, ok, falha });
    espera.sort((a, b) => a.prioridade - b.prioridade);
    girar();
  });
}
async function girar() {
  if (ocupado || !espera.length) return;
  ocupado = true;
  const t = espera.shift();
  try { t.ok(await t.tarefa()); } catch (e) { t.falha(e); }
  ocupado = false;
  girar();
}
function fechar(aberto) { try { aberto?.input.dispose?.(); } catch { /* já fechado */ } }

async function arquivoDe(id) {
  const a = await banco.ler('arquivos', id);
  if (!a) throw new Erro('O arquivo não está mais neste aparelho.', 404);
  return a.blob;
}

// ---------- quadros para a prévia ----------
const quadros = new Map();     // "vídeo|tempo" → canvas 540 x 960
let filaQuadro = Promise.resolve();
let vivo = null;               // último vídeo aberto para prévia
function pegarQuadro(id, tempo) {
  const nome = `${id}|${tempo}`;
  if (quadros.has(nome)) return Promise.resolve(quadros.get(nome));
  const r = filaQuadro.then(async () => {
    if (quadros.has(nome)) return quadros.get(nome);
    const c = tela(QW, QH), ctx = c.getContext('2d');
    const a = analises.get(id);
    if (a?.quadro?.tempo === tempo) {
      const url = URL.createObjectURL(a.quadro.blob);
      try { const img = new Image(); img.src = url; await img.decode(); ctx.drawImage(img, 0, 0, QW, QH); } finally { URL.revokeObjectURL(url); }
    } else {
      if (vivo?.id !== id) {
        fechar(vivo?.aberto);
        vivo = null;
        vivo = { id, aberto: await abrir(await arquivoDe(id)) };
      }
      const q = await lerQuadro(vivo.aberto, Number(tempo), QW);
      if (!q) throw new Error('sem quadro');
      ctx.drawImage(q, 0, 0, QW, QH);
      if (a) { a.quadro = { tempo, blob: await paraBlob(c, 'image/jpeg', 0.9) }; banco.gravar('analises', a).catch(() => {}); }
    }
    quadros.set(nome, c);
    if (quadros.size > 16) quadros.delete(quadros.keys().next().value);
    return c;
  });
  filaQuadro = r.catch(() => {});
  return r;
}

// ---------- análise do trecho ----------
function enfileirarCorte(video, forcar = false) {
  const s = cortes.get(video.id)?.etapa;
  if (s === 'fila' || s === 'analisando' || (!forcar && (analises.has(video.id) || s))) return;
  cortes.set(video.id, { etapa: 'fila', progresso: 0 });
  motor(2, async () => {
    cortes.set(video.id, { etapa: 'analisando', progresso: 0 });
    let aberto;
    const t0 = performance.now();
    try {
      aberto = await abrir(await arquivoDe(video.id));
      const filme = tela(MINI_W * MINIATURAS, MINI_H);
      const ctx = filme.getContext('2d');
      const r = await analisar(aberto, { aoQuadro: (n, c) => ctx.drawImage(c, n * MINI_W, 0, MINI_W, MINI_H) });
      const a = {
        id: video.id, total: Math.round(aberto.info.duracao * 100) / 100, sugestao: { ...r.sugestao, duracao: arred(r.sugestao.duracao) },
        ruins: r.ruins, filme: await paraBlob(filme, 'image/jpeg', 0.8), som: aberto.info.audio,
      };
      analises.set(video.id, a);
      await banco.gravar('analises', a);
      cortes.delete(video.id);
      log(`trecho analisado: ${a.total}s em ${((performance.now() - t0) / 1000).toFixed(1)}s`);
    } catch (e) {
      log(`ERRO na análise: ${e.message}`);
      cortes.set(video.id, { etapa: 'erro', erro: `Não consegui analisar o vídeo: ${e.message}` });
    } finally { fechar(aberto); }
  });
}

function escolhido(a, salvo) {
  const inteiro = arred(a.total);
  if (!salvo) return { inicio: a.sugestao.inicio, duracao: a.sugestao.duracao, manual: false };
  if (salvo.duracao >= inteiro - 0.01) return { inicio: 0, duracao: inteiro, manual: true };
  const dur = Math.min(Math.max(salvo.duracao, Math.min(DUR_MIN, a.total)), DUR_MAX, a.total);
  return { inicio: arred(Math.min(Math.max(0, salvo.inicio), Math.max(0, a.total - dur))), duracao: arred(dur), manual: true };
}
function corteJson(i) {
  if (!i.video) return null;
  const a = analises.get(i.video.id);
  if (a) return { situacao: 'pronto', total: a.total, inteiro: arred(a.total), ruins: a.ruins, sugestao: a.sugestao, ...escolhido(a, i.corte) };
  const s = cortes.get(i.video.id) || {};
  return { situacao: s.etapa || 'nao_analisado', progresso: s.progresso || 0, erro: s.erro || '' };
}

// ---------- formato das ideias para a página ----------
const rotulo = (i) => (i.origem === 'PASTA' ? `par "${i.nome_base}"` : `ideia ${i.linha}`);
const padrao = () => (ESTILOS[config.estilo_padrao] ? config.estilo_padrao : FIXOS[0]);
const estiloDe = (i) => (ESTILOS[i.estilo] ? i.estilo : padrao());
const nomeEstilo = (id) => config.nomes_estilos?.[id] || ESTILOS[id].nome;
const listaEstilos = () => Object.values(ESTILOS).map((e) => ({
  id: e.id, nome: nomeEstilo(e.id), nome_padrao: e.nome, descricao: e.descricao, novo: !!e.novo,
  referencia_id: e.referencia_id || null, familia: e.familiaGoogle, fontes: e.fontes || [],
}));
const fraseDe = (i) => i.frase_final ?? (semAspas(i.frase_original) || i.ia?.frase_lida || '');

function edicaoJson(i) {
  const s = edicao.get(i.chave) || {};
  return {
    etapa: s.etapa || '', progresso: s.progresso || 0, pedido: i.edicao_pedido || null, resultado: i.resultado || null,
    erro: i.erro_edicao || '', envio: null, erro_envio: '', pronto: null, aprovado_em: i.aprovado_em || '',
  };
}
function situacaoDe(i) {
  const s = i.status || 'NOVO';
  return s === 'NOVO' && !comArquivo.has(i.video.id) ? 'INCOMPLETO' : s;
}
function ideiaJson(i) {
  const status = situacaoDe(i);
  return {
    chave: i.chave, origem: i.origem, rotulo: rotulo(i), linha: i.linha, nome_base: i.nome_base || '', status,
    problema: status === 'INCOMPLETO' ? 'O vídeo original não está mais neste aparelho.' : '',
    frase_original: i.frase_original || '', frase_final: fraseDe(i), estilo: estiloDe(i),
    audio: AUDIOS[i.audio] ? i.audio : 'sem_som', posicao: POSICOES[i.posicao] ? i.posicao : 'meio',
    ia: i.ia || null, video: i.video, corte: corteJson(i), edicao: edicaoJson(i), imagem: i.imagem || null, arquivos: [],
  };
}
function excluidaJson(i) {
  return {
    chave: i.chave, origem: i.origem, linha: i.linha, nome_base: i.nome_base || '', video: i.video, frase: fraseDe(i),
    excluida_em: agora(new Date(i.excluida)), sai_em: agora(new Date(i.excluida + DIAS_EXCLUIDAS * 86400000)),
  };
}
function achar(chave) {
  const i = ideias.get(chave);
  if (!i) throw new Erro('Ideia não encontrada. Recarregue a página e tente de novo.', 404);
  return i;
}

// ---------- edição ----------
let trava = null;
async function telaAcesa() {
  try {
    if (edicaoAtiva()) trava ??= await navigator.wakeLock?.request('screen');
    else { await trava?.release(); trava = null; }
  } catch { trava = null; }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (edicaoAtiva()) log('saiu da tela durante a edição'); return; }
  trava = null; // o aparelho solta a trava quando a tela some
  telaAcesa();
});
export const edicaoAtiva = () => [...edicao.values()].some((s) => s.etapa === 'fila' || s.etapa === 'editando');

function nomeArquivo(i, frase) {
  let t = frase.split(/\s+/).join(' ');
  if (t.length > 60) t = t.slice(0, 61).replace(/\s\S*$/, '');
  t = t.replace(/[ ,.;:!?]+$/, '');
  return `${`${rotulo(i).replace(/"/g, '')} - ${t}`.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[ .]+$/, '')}.mp4`;
}

async function tentar(aberto, opcoes, situacao) {
  let ultimo = Date.now(), travou = false, vigia;
  const parado = new Promise((_, falha) => {
    vigia = setInterval(() => {
      if (document.hidden) ultimo = Date.now();
      else if (Date.now() - ultimo > 25000) { travou = true; falha(new Error('a geração parou de avançar')); }
    }, 1000);
  });
  try {
    return await Promise.race([parado, editar(aberto, {
      ...opcoes, cancelado: () => travou,
      aoProgresso: (f) => { ultimo = Date.now(); if (!travou) situacao.progresso = Math.floor(f * 100); },
    })]);
  } finally { clearInterval(vigia); }
}

async function editarUm(i) {
  const situacao = edicao.get(i.chave), p = i.edicao_pedido;
  situacao.etapa = 'editando';
  let aberto;
  const t0 = performance.now();
  try {
    const blob = await arquivoDe(i.video.id);
    aberto = await abrir(blob);
    const f = aberto.info;
    log(`edição: ${mb(blob.size)} ${f.codec} ${f.largura}×${f.altura} rot ${f.rotacao} ${f.fps}fps som ${f.audio || 'nenhum'}${f.hdr ? ' HDR' : ''} · ${p.duracao}s`);
    const opcoes = {
      inicio: p.inicio, fim: Math.min(f.duracao, p.inicio + p.duracao),
      camada: desenharCamada(p.frase, p.estilo, 1080, p.posicao), comSom: p.audio === 'original',
    };
    let r;
    try { r = await tentar(aberto, opcoes, situacao); } catch (e) {
      log(`1ª tentativa falhou: ${e.message}`); // aparelho fraco: tenta mais uma vez, em 720p
      fechar(aberto);
      aberto = await abrir(blob);
      situacao.progresso = 0;
      r = await tentar(aberto, { ...opcoes, maxLargura: 720 }, situacao);
    }
    await banco.gravar('prontos', { chave: i.chave, blob: r.blob });
    await pegarQuadro(i.video.id, (p.inicio + p.duracao / 2).toFixed(1)).catch(() => {}); // capa, antes de o original sair
    i.resultado = { ...p, video_id: i.video.id, arquivo: nomeArquivo(i, p.frase), tamanho: r.blob.size, gerado_em: agora() };
    i.status = 'AGUARDANDO_APROVACAO';
    delete i.erro_edicao;
    await guardar(i);
    Object.assign(situacao, { etapa: 'pronto', progresso: 100 });
    log(`pronto: ${r.largura}×${r.altura} ${mb(r.blob.size)} em ${((performance.now() - t0) / 1000).toFixed(1)}s · ${r.audio}`);
    if (config.aprovacao === false) await aprovar(i);
  } catch (e) {
    log(`ERRO na edição: ${e.message}`);
    i.status = 'ERRO';
    i.erro_edicao = /quota|espaço/i.test(`${e.name} ${e.message}`) ? 'Não há espaço no aparelho para guardar o vídeo pronto. Libere espaço e tente de novo.'
      : `Não consegui gerar o vídeo (${e.message}). Deixe esta tela aberta e tente de novo.`;
    await guardar(i).catch(() => {});
    Object.assign(situacao, { etapa: 'erro', erro: i.erro_edicao });
  } finally { fechar(aberto); telaAcesa(); }
}

async function aprovar(i) {
  i.status = 'PRONTO';
  i.aprovado_em = agora();
  await guardar(i);
  if (vivo?.id === i.video.id) { fechar(vivo.aberto); vivo = null; }
  await banco.apagar('arquivos', i.video.id); // o original (pesado) continua na galeria da pessoa
  comArquivo.delete(i.video.id);
}

/** Vídeo pronto como arquivo, para baixar ou compartilhar. */
export async function arquivoPronto(chave) {
  const i = achar(chave), r = await banco.ler('prontos', chave);
  if (!r) throw new Erro('O vídeo gerado não está mais neste aparelho.', 404);
  return new File([r.blob], i.resultado.arquivo, { type: 'video/mp4' });
}

// ---------- nova ideia ----------
const nomeLimpo = (t) => (t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[A-Za-z0-9]+/g) || []).slice(0, 6).join('_').toUpperCase().slice(0, 50);

async function guardarVideo(video) {
  let aberto;
  try { aberto = await abrir(video); } catch (e) {
    log(`ERRO ao abrir ${video.type || 'vídeo'} de ${mb(video.size)}: ${e.message}`);
    throw new Erro('Este navegador não conseguiu abrir o vídeo. Tente outro arquivo.');
  }
  const id = novoId();
  try {
    const f = aberto.info;
    log(`vídeo novo: ${mb(video.size)} ${f.codec} ${f.largura}×${f.altura} rot ${f.rotacao} ${f.duracao}s som ${f.audio || 'nenhum'}${f.hdr ? ' HDR' : ''}`);
    const e = await navigator.storage?.estimate?.().catch(() => null);
    if (e?.quota && e.quota - e.usage < video.size * 1.1) throw new Erro('Não há espaço livre no navegador para este vídeo. Aprove ou exclua vídeos antigos.');
    const q = await lerQuadro(aberto, Math.min(0.5, f.duracao / 2), QW).catch(() => null);
    if (q) {
      const c = tela(270, 480);
      c.getContext('2d').drawImage(q, 0, 0, 270, 480);
      await banco.gravar('arquivos', { id: `${id}-mini`, blob: await paraBlob(c, 'image/jpeg', 0.8) });
    }
    try { await banco.gravar('arquivos', { id, blob: video }); } catch (x) {
      log(`não guardou: ${x?.name} ${x?.message}`);
      throw new Erro('Não consegui guardar o vídeo neste aparelho. Libere espaço e tente de novo.');
    }
    comArquivo.add(id);
    navigator.storage?.persist?.().catch(() => {});
    return { id, nome: video.name, tamanho: video.size };
  } finally { fechar(aberto); }
}

async function novaIdeia(f) {
  const tipo = f.get('tipo'), video = f.get('video'), imagem = f.get('imagem');
  if (!video?.size) throw new Erro('Falta o vídeo.');
  const i = { chave: '', criado: Date.now(), status: 'NOVO', estilo: null, posicao: 'meio', audio: 'sem_som' };
  if (tipo === 'par') {
    if (!imagem?.size) throw new Erro('Falta o print.');
    if (!/^image\//.test(imagem.type)) throw new Erro('O print precisa ser uma imagem.');
    const nome = nomeLimpo(f.get('nome_par') || '');
    if (!nome) throw new Erro('Dê um nome curto para o par (ex.: praia domingo).');
    if ([...ideias.values()].some((x) => x.origem === 'PASTA' && x.nome_base === nome && !x.excluida)) throw new Erro(`Já existe um par com o nome "${nome}". Use outro nome.`);
    Object.assign(i, { origem: 'PASTA', nome_base: nome });
  } else {
    const frase = (f.get('frase') || '').trim();
    if (!frase) throw new Erro('Escreva a frase.');
    config.ultima = (config.ultima || 0) + 1;
    await guardarConfig();
    Object.assign(i, { origem: 'PLANILHA', linha: config.ultima, frase_original: frase });
  }
  i.video = await guardarVideo(video);
  if (tipo === 'par') {
    const id = novoId();
    await banco.gravar('arquivos', { id, blob: imagem });
    comArquivo.add(id);
    i.imagem = { id, nome: imagem.name, tamanho: imagem.size };
  }
  i.chave = `${tipo === 'par' ? 'pasta' : 'ideia'}:${novoId()}`;
  await guardar(i);
  ideias.set(i.chave, i);
  return { ok: true, rotulo: rotulo(i) };
}

// ---------- convite: testes da IA sem chave ----------
let situacaoConvite = null;   // {total, restam, limites, usos} ou {erro, codigo}; quem conta é o servidor dos convites
const conviteJson = () => (config.convite ? situacaoConvite || { carregando: true } : null);
/** Guarda a situação que veio na resposta, também quando deu erro. */
async function peloConvite(f) {
  try {
    const r = await f(config.convite);
    situacaoConvite = r.convite;
    return r;
  } catch (e) {
    if (e.convite) situacaoConvite = e.convite;
    else if (e.codigo === 'convite') situacaoConvite = { erro: e.message, codigo: 'convite' };
    throw e;
  }
}

// ---------- IA ----------
const configJson = () => ({
  chave: { origem: config.chave_ia ? 'aplicacao' : 'nenhuma', mascara: config.chave_ia ? `${config.chave_ia.slice(0, 7)}…${config.chave_ia.slice(-4)}` : '' },
  regras: config.regras || '', perguntas: config.perguntas || {}, regras_geradas: config.regras_geradas || '', modelo: ia.MODELO, aprovacao: config.aprovacao !== false,
});
const comoErro = (e) => { log(`IA: ${e.message}`); throw e instanceof ia.ErroIA ? new Erro(e.message, 502) : e; };

async function fonteDoEstilo(leitura, familias) {
  let aviso = '';
  for (const f of familias) {
    try { return { fonte: await baixarFonte(f, leitura.peso || 400), aviso: '' }; } catch (e) { aviso = e.message; }
  }
  return { fonte: null, aviso: `${aviso} Usei a TikTok Sans no lugar.`.trim() };
}

// ---------- rotas ----------
const ROTAS = {
  'GET /api/ideias': () => {
    const ativas = [...ideias.values()].filter((i) => !i.excluida).sort((a, b) => a.criado - b.criado);
    for (const i of ativas) if (situacaoDe(i) === 'NOVO') enfileirarCorte(i.video);
    return {
      ideias: ativas.map(ideiaJson), pares_incompletos: [], avisos: [], dias_excluidas: DIAS_EXCLUIDAS,
      excluidas: [...ideias.values()].filter((i) => i.excluida).sort((a, b) => b.excluida - a.excluida).map(excluidaJson),
      ia_configurada: !!config.chave_ia, convite: conviteJson(), edicao_ativa: edicaoAtiva(), aprovacao: config.aprovacao !== false,
      estilos: listaEstilos(), audios: Object.entries(AUDIOS), posicoes: Object.entries(POSICOES),
    };
  },
  'POST /api/frase_final': async (c) => { const i = achar(c.chave); i.frase_final = c.frase_final.trim(); await guardar(i); return { ok: true }; },
  'POST /api/escolha': async (c) => {
    const i = achar(c.chave);
    if (ESTILOS[c.estilo]) i.estilo = c.estilo;
    if (AUDIOS[c.audio]) i.audio = c.audio;
    if (POSICOES[c.posicao]) i.posicao = c.posicao;
    await guardar(i);
    return { ok: true };
  },
  'GET /api/cortes': (c) => Object.fromEntries(c.chaves.split(',').filter((k) => ideias.has(k)).map((k) => [k, corteJson(ideias.get(k))])),
  'POST /api/corte': async (c) => { const i = achar(c.chave); i.corte = { inicio: arred(c.inicio), duracao: arred(c.duracao) }; await guardar(i); return corteJson(i); },
  'POST /api/corte/restaurar': async (c) => { const i = achar(c.chave); delete i.corte; await guardar(i); return corteJson(i); },
  'POST /api/corte/analisar': (c) => { const i = achar(c.chave); analises.delete(i.video.id); enfileirarCorte(i.video, true); return corteJson(i); },

  'POST /api/editar': async (c) => {
    const pedidas = c.chaves || [...ideias.values()].filter((i) => !i.excluida && situacaoDe(i) === 'NOVO').map((i) => i.chave);
    const enfileirados = [], pulados = [];
    if (!edicaoAtiva()) lote = [];
    for (const chave of pedidas) {
      const i = achar(chave);
      if (['fila', 'editando'].includes(edicao.get(chave)?.etapa)) continue;
      const a = analises.get(i.video.id), frase = fraseDe(i).trim();
      const motivo = !['NOVO', 'ERRO'].includes(situacaoDe(i)) ? 'não está mais na lista para editar'
        : !comArquivo.has(i.video.id) ? 'o vídeo original não está mais neste aparelho'
          : !a ? 'o trecho do vídeo ainda está sendo analisado' : !frase ? 'falta a frase final' : '';
      if (motivo) { pulados.push({ chave, rotulo: rotulo(i), motivo }); continue; }
      const t = escolhido(a, i.corte);
      i.edicao_pedido = { frase, estilo: estiloDe(i), posicao: i.posicao, audio: i.audio, inicio: t.inicio, duracao: t.duracao };
      i.status = 'EDITANDO';
      delete i.erro_edicao;
      await guardar(i);
      edicao.set(chave, { etapa: 'fila', progresso: 0 });
      if (!lote.includes(chave)) lote.push(chave);
      enfileirados.push(chave);
      motor(1, () => editarUm(i));
    }
    telaAcesa();
    return { enfileirados, pulados };
  },
  'GET /api/edicao': () => ({
    ativa: edicaoAtiva(), edicao_ativa: edicaoAtiva(), lote: [...lote],
    videos: Object.fromEntries([...new Set([...lote, ...edicao.keys()])].filter((k) => ideias.has(k)).map((k) => [k, { status: situacaoDe(ideias.get(k)), ...edicaoJson(ideias.get(k)) }])),
  }),
  'POST /api/edicao/voltar': async (c) => {
    const i = achar(c.chave);
    if (!['ERRO', 'AGUARDANDO_APROVACAO'].includes(i.status)) throw new Erro('Este vídeo não pode voltar agora.');
    i.status = 'NOVO';
    delete i.erro_edicao; delete i.edicao_pedido;
    edicao.delete(i.chave);
    lote = lote.filter((k) => k !== i.chave);
    await guardar(i);
    return { ok: true };
  },
  'POST /api/aprovar': async (c) => {
    const enviados = [], pulados = [];
    for (const chave of c.chaves) {
      const i = achar(chave);
      if (i.status !== 'AGUARDANDO_APROVACAO') pulados.push({ chave, motivo: 'não está aguardando aprovação' });
      else { await aprovar(i); enviados.push(chave); }
    }
    return { enviados, pulados };
  },
  'POST /api/excluir': async (c) => {
    const i = achar(c.chave);
    if (i.status === 'EDITANDO') throw new Erro('Este vídeo está sendo editado. Espere terminar para excluir.', 409);
    i.excluida = Date.now();
    edicao.delete(i.chave);
    lote = lote.filter((k) => k !== i.chave);
    await guardar(i);
    return excluidaJson(i);
  },
  'POST /api/restaurar': async (c) => { const i = achar(c.chave); delete i.excluida; await guardar(i); return { ok: true }; },
  'POST /api/apagar': async (c) => { const i = achar(c.chave); if (!i.excluida && i.status !== 'PRONTO') throw new Erro('Exclua a ideia primeiro.'); await sumir(i); return { ok: true }; },
  'POST /api/video': async (f) => { // vídeo original escolhido de novo
    const i = achar(f.get('chave'));
    const antigo = i.video.id;
    i.video = await guardarVideo(f.get('video'));
    delete i.corte;
    await guardar(i);
    for (const id of [antigo, `${antigo}-mini`]) await banco.apagar('arquivos', id);
    await banco.apagar('analises', antigo);
    analises.delete(antigo);
    return ideiaJson(i);
  },
  'POST /api/nova-ideia': novaIdeia,

  'GET /api/estilos': () => ({ estilos: listaEstilos(), padrao: padrao(), posicoes: Object.entries(POSICOES) }),
  'POST /api/estilos': async (c) => {
    const nomes = { ...config.nomes_estilos };
    for (const [id, v] of Object.entries(c.nomes || {})) {
      const nome = String(v).split(/\s+/).join(' ').trim().slice(0, 40);
      if (ESTILOS[id] && nome && nome !== ESTILOS[id].nome) nomes[id] = nome; else delete nomes[id];
    }
    config.nomes_estilos = nomes;
    if (ESTILOS[c.padrao]) config.estilo_padrao = c.padrao;
    await guardarConfig();
    return { ok: true, estilos: listaEstilos(), padrao: padrao() };
  },
  'POST /api/estilos/print': async (f) => {
    const print = f.get('print');
    const leitura = await ia.reconhecerEstilo(config.chave_ia, print).catch(comoErro);
    leitura.fontes = (leitura.fontes || []).map((x) => x.trim()).filter(Boolean).slice(0, 3);
    const { fonte, aviso } = await fonteDoEstilo(leitura, leitura.fontes);
    const print_id = novoId();
    await banco.gravar('arquivos', { id: print_id, blob: print });
    let n = 1;
    while (ESTILOS[`novo${n}`]) n++;
    const e = await cadastrar({ id: `novo${n}`, referencia: print.name, print_id, leitura, fonte });
    return { ok: true, id: e.id, nome: e.nome, fonte: e.familiaGoogle, aviso };
  },
  'POST /api/estilos/fonte': async (c) => {
    const reg = await banco.ler('estilos', c.id);
    if (!reg) throw new Erro('Estilo não encontrado.', 404);
    let fonte;
    try { fonte = await baixarFonte(c.familia, reg.leitura.peso || 400); } catch (e) { throw new Erro(e.message, 502); }
    const e = await cadastrar({ ...reg, fonte });
    return { ok: true, fonte: e.familiaGoogle };
  },
  'POST /api/estilos/apagar': async (c) => {
    if (!ESTILOS[c.id]?.novo) throw new Erro('Esse estilo não pode ser apagado.');
    await banco.apagar('arquivos', ESTILOS[c.id].referencia_id);
    await banco.apagar('estilos', c.id);
    delete ESTILOS[c.id];
    return { ok: true };
  },

  'GET /api/convite': () => ({ convite: conviteJson() }),
  'POST /api/convite': async (c) => {   // com id: entrou por um link de convite; sem id: só confere a situação
    if (c.id && c.id !== config.convite) { config.convite = c.id; situacaoConvite = null; await guardarConfig(); }
    if (config.convite) {
      try { situacaoConvite = await convite.situacao(config.convite); } catch (e) { situacaoConvite = { erro: e.message, codigo: e.codigo }; }
    }
    return { convite: conviteJson() };
  },
  'GET /api/config': configJson,
  'POST /api/config': async (c) => {
    if ('chave' in c) config.chave_ia = c.chave.trim();
    if ('regras' in c) config.regras = c.regras.trim();
    if (c.perguntas) config.perguntas = c.perguntas;
    if ('regras_geradas' in c) config.regras_geradas = c.regras_geradas;
    if (typeof c.aprovacao === 'boolean') config.aprovacao = c.aprovacao;
    await guardarConfig();
    return { ok: true, ...configJson() };
  },
  'POST /api/config/testar': async () => {
    try { return { ok: true, mensagem: await ia.testar(config.chave_ia) }; } catch (e) { return { ok: false, mensagem: e.message }; }
  },
  'POST /api/ia/sugerir': async (c) => {
    const i = achar(c.chave), antes = i.ia || {};
    const vistas = [...new Set([...(antes.sugestoes || []), ...(i.sugestoes_anteriores || [])])].slice(0, 20);
    const lida = i.origem === 'PASTA' ? antes.frase_lida : '';
    const print = i.origem === 'PASTA' && !lida ? await arquivoDe(i.imagem.id) : null;
    const r = !config.chave_ia && config.convite && lida
      ? await peloConvite((id) => convite.sugerir(id, i.chave, { regras: config.regras || '', frase: lida, evitar: vistas })).then((x) => ({ sugestoes: [x.sugestao] })).catch(comoErro)
      : await ia.sugerir(config.chave_ia, { regras: config.regras || ia.REGRAS_PADRAO, frase: lida || semAspas(i.frase_original), print, evitar: vistas }).catch(comoErro);
    i.sugestoes_anteriores = vistas;
    i.ia = { frase_lida: r.frase_lida || antes.frase_lida || '', sugestoes: r.sugestoes };
    await guardar(i);
    return ideiaJson(i);
  },
  'POST /api/ia/ler-imagem': async (c) => ({   // frase de uma imagem qualquer, para as perguntas das regras
    frase: await ia.lerFrase(config.chave_ia, c.get('imagem'), 'uma imagem com uma frase escrita (post, print ou foto)').catch(comoErro),
  }),
  'POST /api/ia/ler': async (c) => {
    const i = achar(c.chave);
    const print = await arquivoDe(i.imagem.id);
    const frase = await (!config.chave_ia && config.convite
      ? peloConvite((id) => convite.lerFrase(id, i.chave, print)).then((x) => x.frase) : ia.lerFrase(config.chave_ia, print)).catch(comoErro);
    i.ia = { sugestoes: [], ...i.ia, frase_lida: frase };
    i.frase_final = frase;
    await guardar(i);
    return ideiaJson(i);
  },
};

/** Mesmo uso do fetch: api('/api/...', {method, body}) → Response com JSON. */
export async function api(url, { method = 'GET', body } = {}) {
  await pronta;
  const u = new URL(url, 'http://x');
  const rota = ROTAS[`${method} ${u.pathname}`];
  let status = 200, corpo;
  try {
    if (!rota) throw new Erro(`Rota desconhecida: ${u.pathname}`, 404);
    corpo = await rota(body instanceof FormData ? body : body ? JSON.parse(body) : Object.fromEntries(u.searchParams));
  } catch (e) {
    if (!(e instanceof Erro)) { log(`ERRO em ${u.pathname}: ${e.message}`); console.error(e); }
    status = e.status || 500;
    corpo = { erro: e.message };
  }
  return new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
}

// ---------- imagens e vídeos: a página pede pela rota e recebe um endereço blob: ----------
const enderecos = new Map();
async function gerarMidia(u) {
  const q = Object.fromEntries(u.searchParams), [, , tipo, id] = u.pathname.split('/');
  if (tipo === 'previa') {
    const W = q.t === 'g' ? QW : 360, H = Math.round((W * 16) / 9);
    const c = tela(W, H), ctx = c.getContext('2d');
    let fundo = null;
    if (q.video && q.tempo) fundo = await pegarQuadro(q.video, q.tempo).catch((e) => { log(`prévia: ${e.message}`); return null; });
    if (!fundo && q.video) {
      const m = await banco.ler('arquivos', `${q.video}-mini`);
      if (m) { fundo = new Image(); fundo.src = URL.createObjectURL(m.blob); await fundo.decode().catch(() => { fundo = null; }); }
    }
    if (fundo) ctx.drawImage(fundo, 0, 0, W, H);
    else { const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#46403b'); g.addColorStop(1, '#9b8f84'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
    if (q.guia === '1') desenharGuia(ctx, W, H);
    ctx.drawImage(desenharCamada(q.frase || '', q.estilo, W, q.posicao || 'meio'), 0, 0);
    return paraBlob(c);
  }
  if (tipo === 'camada') return paraBlob(desenharCamada(q.frase || '', q.estilo, QW, q.posicao || 'meio'), 'image/png');
  if (tipo === 'filme') { const a = analises.get(id); if (!a) throw new Erro('sem tira', 404); return a.filme; }
  if (tipo === 'resultado') return arquivoPronto(q.chave);
  if (tipo === 'proxy') return arquivoDe(id);
  if (tipo === 'miniatura') return ((await banco.ler('arquivos', `${id}-mini`)) || (await banco.ler('arquivos', id)))?.blob || Promise.reject(new Erro('sem miniatura', 404));
  throw new Erro('Rota desconhecida', 404);
}
export async function endereco(rota) {
  await pronta;
  if (!rota.startsWith('/api/')) return rota;
  if (enderecos.has(rota)) return enderecos.get(rota);
  const p = gerarMidia(new URL(rota, 'http://x')).then((b) => URL.createObjectURL(b));
  enderecos.set(rota, p);
  p.catch(() => enderecos.delete(rota));
  // prévias mudam a cada letra digitada: guarda só as últimas
  const previas = [...enderecos.keys()].filter((k) => /^\/api\/(previa|camada)/.test(k));
  if (previas.length > 120) {
    const velha = previas[0], v = enderecos.get(velha);
    enderecos.delete(velha);
    setTimeout(() => v.then((url) => URL.revokeObjectURL(url)).catch(() => {}), 5000);
  }
  return p;
}
export function esquecer(...pedacos) {
  for (const [k, v] of enderecos) {
    if (pedacos.some((x) => x && k.includes(x))) { enderecos.delete(k); v.then((url) => URL.revokeObjectURL(url)).catch(() => {}); }
  }
}
/** Põe a imagem/vídeo no elemento; se falhar, avisa como o navegador faria (evento error). */
export function ligar(el, atributo, rota) {
  el.dataset.rota = rota;
  endereco(rota).then((url) => { if (el.dataset.rota === rota) el.setAttribute(atributo, url); }, () => el.dispatchEvent(new Event('error')));
}
