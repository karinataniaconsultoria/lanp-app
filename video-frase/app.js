import { abrir, quadro, editar, escolherTamanho, suportaEdicao } from './editor.js?v=202612281217';
import { desenharCamada, carregarFontes, limpar, ESTILOS } from './frase.js?v=202612281217';
import { analisar, MINIATURAS } from './analise.js?v=202612281217';
import * as banco from './banco.js?v=202612281217';
import { VERSAO, CONTATO } from './config.js?v=202612281217';

const $ = (id) => document.getElementById(id);
const LARG = 540, ALT = 960;
const DUR_MIN = 4, DUR_MAX = 10;
const ua = navigator.userAgent;
const ehIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ehCelular = ehIOS || /Android/.test(ua);

let p = null;            // projeto aberto (o que vai para o banco)
let aberto = null;       // vídeo aberto pelo motor
let urlOriginal = null, urlPronto = null, arquivoPronto = null;
let sessao = 0;          // muda a cada vídeo aberto: descarta respostas atrasadas
let gerando = false, cancelar = false, tocando = false;

// ---------- histórico técnico (só vai na mensagem de "Problema ou ideia") ----------
const historico = [];
function log(txt) {
  historico.push(`[${(performance.now() / 1000).toFixed(1)}s] ${txt}`);
  if (historico.length > 14) historico.shift();
}
addEventListener('error', (e) => log(`ERRO: ${e.message}`));
addEventListener('unhandledrejection', (e) => log(`ERRO: ${e.reason?.message || e.reason}`));

const mb = (b) => `${(b / 1048576).toFixed(1).replace('.', ',')} MB`;
const seg = (s) => `${(Math.round(s * 10) / 10).toString().replace('.', ',')} s`;
const relogio = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0').replace('.', ',')}`;

let recadoTempo;
function recado(txt) {
  $('recado').textContent = txt;
  $('recado').hidden = false;
  clearTimeout(recadoTempo);
  recadoTempo = setTimeout(() => { $('recado').hidden = true; }, 4500);
}

// aoSim roda dentro do toque: o iPhone só abre a galeria a partir de um toque direto.
function perguntar(titulo, texto, sim, nao = 'Cancelar', aoSim = null) {
  const d = $('dlgPergunta');
  $('perguntaTitulo').textContent = titulo;
  $('perguntaTexto').textContent = texto;
  $('perguntaSim').textContent = sim;
  $('perguntaNao').textContent = nao;
  $('perguntaNao').hidden = !nao;
  return new Promise((ok) => {
    $('perguntaSim').onclick = () => { d.close('sim'); aoSim?.(); };
    $('perguntaNao').onclick = () => d.close('nao');
    d.returnValue = '';
    d.onclose = () => ok(d.returnValue === 'sim');
    d.showModal();
  });
}

// ---------- telas ----------
function mostrar(tela) {
  $('recado').hidden = true;
  for (const t of ['inicio', 'editar', 'pronto']) $(t).hidden = t !== tela;
  document.body.classList.toggle('editando', tela === 'editar');
  scrollTo(0, 0);
}
function irPara(tela) {
  if (history.state?.tela) history.replaceState({ tela }, '');
  else history.pushState({ tela }, '');
  mostrar(tela);
}
const voltar = () => { if (history.state?.tela) history.back(); else telaInicio(); };
addEventListener('popstate', () => {
  if (gerando) { // o botão voltar do Android durante a geração cancela, sem sair do editor
    history.pushState({ tela: 'editar' }, '');
    cancelar = true;
    return;
  }
  telaInicio();
});
$('voltarEditar').onclick = voltar;
$('voltarPronto').onclick = voltar;

function telaInicio() {
  salvarJa();
  fechar();
  mostrar('inicio');
  desenharLista();
}

function fechar() {
  sessao++;
  parar();
  $('video').removeAttribute('src');
  $('videoPronto').pause();
  $('videoPronto').removeAttribute('src');
  if (urlOriginal) URL.revokeObjectURL(urlOriginal);
  if (urlPronto) URL.revokeObjectURL(urlPronto);
  urlOriginal = urlPronto = arquivoPronto = null;
  try { aberto?.input.dispose?.(); } catch { /* já liberado */ }
  aberto = null;
  p = null;
}

// ---------- lista ----------
async function desenharLista() {
  let projetos = [];
  try { projetos = await banco.listar(); } catch (e) { log(`ERRO no banco: ${e?.message}`); }
  const ul = $('lista');
  ul.replaceChildren();
  $('vazio').hidden = projetos.length > 0;
  ul.hidden = !projetos.length;
  for (const pr of projetos) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'item';
    const foto = document.createElement(pr.miniatura ? 'img' : 'span');
    if (pr.miniatura) { foto.src = pr.miniatura; foto.alt = ''; } else foto.className = 'semfoto';
    const t = document.createElement('span');
    t.className = 't';
    const f = document.createElement('span');
    f.className = 'f';
    f.textContent = limpar(pr.frase).replace(/\n/g, ' ') || 'Sem frase ainda';
    const s = document.createElement('span');
    s.className = 's';
    const situacao = document.createElement('b');
    situacao.textContent = pr.status === 'pronto' ? 'Pronto' : 'Rascunho';
    s.append(situacao, ` · ${new Date(pr.mudou).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })}`);
    t.append(f, s);
    b.append(foto, t);
    b.onclick = () => abrirProjeto(pr);
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'excluir';
    x.setAttribute('aria-label', `Excluir: ${f.textContent}`);
    x.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3.5 5.5h13M8 5.5v-2h4v2M5.5 5.5l.7 11h7.6l.7-11M8.3 8.5v5M11.7 8.5v5"/></svg>';
    x.onclick = async () => {
      if (!await perguntar('Excluir este vídeo?', 'Ele sai do Vídeo Frase. O que você já salvou no aparelho continua lá.', 'Excluir')) return;
      await banco.excluir(pr.id);
      desenharLista();
    };
    li.append(b, x);
    ul.append(li);
  }
}

async function abrirProjeto(pr) {
  if (pr.status === 'pronto') {
    const feito = await banco.ler('prontos', pr.id).catch(() => null);
    if (feito) { p = pr; mostrarPronto(feito.blob, feito.nome); return; }
  }
  await retomar(pr);
}

async function retomar(pr) {
  const original = await banco.ler('originais', pr.id).catch(() => null);
  if (original) {
    try { await carregar(original.blob, pr); return; } catch (e) { log(`original guardado não abriu: ${e.message}`); }
    telaInicioSemHistorico();
  }
  await perguntar('Escolha o vídeo de novo', `Este aparelho não guardou o vídeo original (${pr.nome}). A frase e o estilo continuam salvos.`, 'Escolher vídeo', 'Cancelar', () => escolherVideo(pr));
}
function telaInicioSemHistorico() {
  if (history.state?.tela) history.back(); else telaInicio();
}

// ---------- escolher o vídeo ----------
let alvo = null;
function escolherVideo(projeto = null) {
  alvo = projeto;
  $('arquivo').value = '';
  $('arquivo').click();
}
$('novo').onclick = () => escolherVideo();
$('outro').onclick = () => escolherVideo();

$('arquivo').onchange = async (ev) => {
  const arquivo = ev.target.files?.[0];
  if (!arquivo) return;
  const agora = Date.now();
  const projeto = alvo || {
    id: `${agora}-${Math.random().toString(36).slice(2, 7)}`, criado: agora, status: 'rascunho',
    frase: '', estilo: localStorage.getItem('estilo') || 'delicado', posicao: 'meio', audio: 'sem_som',
    inicio: 0, len: 8, manual: false,
  };
  if (projeto.nome !== arquivo.name || projeto.tamanho !== arquivo.size) {
    Object.assign(projeto, { nome: arquivo.name, tamanho: arquivo.size, analise: null, manual: false, inicio: 0, len: 8, miniatura: null });
  }
  try {
    await carregar(arquivo, projeto);
  } catch (e) {
    log(`ERRO ao ler ${arquivo.type || 'vídeo'} de ${mb(arquivo.size)}: ${e.message}${e.info ? ` ${e.info.codec} ${e.info.largura}×${e.info.altura}` : ''}`);
    telaInicioSemHistorico();
    if (await perguntar('Este vídeo não abriu', 'O navegador não conseguiu ler o arquivo. Tente outro vídeo ou conte para a gente o que aconteceu.', 'Avisar o problema', 'Fechar')) avisar('problema');
    return;
  }
  navigator.storage?.persist?.().catch(() => {});
  try {
    await banco.guardar('originais', { id: projeto.id, blob: arquivo });
    await banco.liberarEspaco();
  } catch (e) {
    log(`original não guardado: ${e?.message}`);
    recado('Sem espaço para guardar o vídeo. Termine a edição sem fechar esta tela.');
  }
};

async function carregar(blob, projeto) {
  fechar();
  const minha = sessao;
  irPara('editar');
  $('lendo').hidden = false;
  $('gerar').disabled = true;
  limparTela();
  const ab = await abrir(blob);
  if (minha !== sessao) return;
  p = projeto;
  aberto = ab;
  const i = ab.info;
  log(`Vídeo: ${mb(blob.size)} ${i.codec} ${i.largura}×${i.altura} rot ${i.rotacao} ${i.fps} fps ${seg(i.duracao)} som ${i.audio || 'nenhum'}${i.hdr ? ' HDR' : ''}`);
  p.duracao = i.duracao;
  if (p.duracao < DUR_MIN || p.len > p.duracao) { p.len = p.duracao; p.inicio = 0; }
  if (!i.audio || i.audio !== 'aac') p.audio = 'sem_som';
  urlOriginal = URL.createObjectURL(blob);
  $('video').src = urlOriginal;
  montarEditor();
  await pedirQuadro();
  if (minha !== sessao) return;
  $('gerar').disabled = false;
  if (!p.mudou) p.sujo = true;
  if (!p.miniatura) { p.miniatura = miniatura(); p.sujo = true; }
  desenharEstilos();
  salvarDepois();
  procurarTrecho(minha);
}

// ---------- salvar o rascunho ----------
let salvarTempo;
function salvarDepois() { clearTimeout(salvarTempo); salvarTempo = setTimeout(salvarJa, 500); }
function salvarJa() {
  clearTimeout(salvarTempo);
  if (!p || !p.sujo) return;
  p.sujo = false;
  p.mudou = Date.now();
  banco.guardar('projetos', { ...p }).catch((e) => log(`rascunho não guardado: ${e?.message}`));
}
function mudou() { p.sujo = true; if (p.status === 'pronto') p.status = 'rascunho'; salvarDepois(); }
addEventListener('pagehide', salvarJa);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (gerando) log('saiu da tela durante a geração');
  salvarJa();
});

function miniatura() {
  const c = document.createElement('canvas');
  c.width = 96; c.height = 171;
  c.getContext('2d').drawImage($('quadro'), 0, 0, 96, 171);
  return c.toDataURL('image/jpeg', 0.75);
}

// ---------- editor ----------
function aba(nome) {
  for (const b of document.querySelectorAll('[data-aba]')) {
    const ativa = b.dataset.aba === nome;
    b.setAttribute('aria-selected', ativa);
    b.tabIndex = ativa ? 0 : -1;
    $(`painel-${b.dataset.aba}`).hidden = !ativa;
  }
  if (nome === 'estilo' && p) desenharEstilos();
}
const abas = [...document.querySelectorAll('[data-aba]')];
abas.forEach((b, i) => {
  b.onclick = () => aba(b.dataset.aba);
  b.onkeydown = (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!d) return;
    const outra = abas[(i + d + abas.length) % abas.length];
    aba(outra.dataset.aba);
    outra.focus();
  };
});

function marcar(grupo, valor) {
  for (const b of $(grupo).querySelectorAll('button')) b.setAttribute('aria-pressed', b.dataset.v === String(valor));
}
function escolha(grupo, depois) {
  $(grupo).addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b || !p) return;
    depois(b.dataset.v);
    marcar(grupo, b.dataset.v);
  });
}

function limparTela() {
  for (const id of ['quadro', 'camada', 'tiraImagem']) $(id).getContext('2d').clearRect(0, 0, $(id).width, $(id).height);
  $('notaTrecho').textContent = '';
  $('usarSugestao').hidden = true;
  aba('frase');
}

function montarEditor() {
  $('frase').value = p.frase;
  marcar('posicoes', p.posicao);
  marcar('sons', p.audio);
  notaSom();
  const caixa = $('duracoes');
  caixa.replaceChildren();
  const novo = (v, txt) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.v = v;
    b.textContent = txt;
    caixa.append(b);
  };
  for (let s = DUR_MIN; s <= DUR_MAX; s++) if (s < p.duracao) novo(s, `${s} s`);
  if (p.duracao <= DUR_MAX || p.duracao < DUR_MIN) novo('inteiro', `Inteiro (${seg(p.duracao)})`);
  atualizarTrecho();
  desenharFrase();
}

function desenharFrase() {
  const ctx = $('camada').getContext('2d');
  ctx.clearRect(0, 0, LARG, ALT);
  if (p) ctx.drawImage(desenharCamada($('frase').value, p.estilo, LARG, p.posicao), 0, 0);
}
$('frase').oninput = () => { if (!p) return; p.frase = $('frase').value; desenharFrase(); mudou(); };
escolha('posicoes', (v) => { p.posicao = v; desenharFrase(); mudou(); });

function desenharEstilos() {
  const caixa = $('estilos');
  caixa.replaceChildren();
  const texto = limpar($('frase').value) || 'Sua frase aqui';
  for (const e of Object.values(ESTILOS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.v = e.id;
    b.setAttribute('aria-pressed', e.id === p.estilo);
    // recorte em volta da frase, para dar para ler em tamanho pequeno
    const camada = desenharCamada(texto, e.id, LARG, 'meio');
    const c = document.createElement('canvas');
    c.width = 400; c.height = 500;
    const y = Math.min(ALT - 550, Math.max(0, ESTILOS[e.id].centro_y * ALT - 275));
    const ctx = c.getContext('2d');
    ctx.drawImage($('quadro'), 50, y, 440, 550, 0, 0, 400, 500);
    ctx.drawImage(camada, 50, y, 440, 550, 0, 0, 400, 500);
    b.append(c, e.nome);
    caixa.append(b);
  }
}
escolha('estilos', (v) => { p.estilo = v; localStorage.setItem('estilo', v); desenharFrase(); mudou(); });

function notaSom() {
  const som = aberto?.info.audio;
  const [sem, com] = $('sons').querySelectorAll('button');
  sem.disabled = false;
  com.disabled = som !== 'aac';
  $('notaSom').textContent = !som ? 'Este vídeo não tem som gravado.'
    : som !== 'aac' ? 'O som deste vídeo está num formato que ainda não dá para copiar. Ele vai sair sem som.'
      : p.audio === 'original' ? 'O vídeo sai com o som gravado nele.'
        : 'O vídeo sai mudo, bom para pôr uma música em alta na hora de postar.';
}
escolha('sons', (v) => { p.audio = v; $('video').muted = v !== 'original'; notaSom(); mudou(); });

// ---------- trecho ----------
const inicioMax = () => Math.max(0, p.duracao - p.len);
function atualizarTrecho() {
  p.inicio = Math.min(Math.max(0, p.inicio), inicioMax());
  const fim = p.inicio + p.len;
  $('janela').style.left = `${(p.inicio / p.duracao) * 100}%`;
  $('janela').style.width = `${(p.len / p.duracao) * 100}%`;
  $('tempo').textContent = `${relogio(p.inicio)} a ${relogio(fim)}`;
  const t = $('tira');
  t.setAttribute('aria-valuemin', 0);
  t.setAttribute('aria-valuemax', inicioMax().toFixed(1));
  t.setAttribute('aria-valuenow', p.inicio.toFixed(1));
  t.setAttribute('aria-valuetext', $('tempo').textContent);
  $('antes').disabled = p.inicio <= 0;
  $('depois').disabled = p.inicio >= inicioMax() - 0.01;
  marcar('duracoes', p.len >= p.duracao - 0.01 ? 'inteiro' : p.len);
}
function moverPara(s) {
  if (!p) return;
  p.inicio = Math.round(Math.min(Math.max(0, s), inicioMax()) * 10) / 10;
  p.manual = true;
  atualizarTrecho();
  notaTrecho();
  if (tocando) $('video').currentTime = p.inicio; else pedirQuadro();
  mudou();
}
$('antes').onclick = () => moverPara(p.inicio - 0.5);
$('depois').onclick = () => moverPara(p.inicio + 0.5);
$('tira').onkeydown = (e) => {
  const d = { ArrowLeft: -0.5, ArrowDown: -0.5, ArrowRight: 0.5, ArrowUp: 0.5 }[e.key];
  if (d) { e.preventDefault(); moverPara(p.inicio + d); }
};
let arrasto = null;
$('tira').onpointerdown = (e) => {
  if (!p) return;
  const r = $('tira').getBoundingClientRect();
  const s = ((e.clientX - r.left) / r.width) * p.duracao;
  const dentro = s >= p.inicio && s <= p.inicio + p.len;
  arrasto = { x: e.clientX, inicio: dentro ? p.inicio : s - p.len / 2, largura: r.width };
  $('tira').setPointerCapture(e.pointerId);
  if (!dentro) moverPara(arrasto.inicio);
};
$('tira').onpointermove = (e) => { if (arrasto) moverPara(arrasto.inicio + ((e.clientX - arrasto.x) / arrasto.largura) * p.duracao); };
$('tira').onpointerup = $('tira').onpointercancel = () => { arrasto = null; };
escolha('duracoes', (v) => {
  p.len = v === 'inteiro' ? p.duracao : Number(v);
  moverPara(p.inicio);
});

function notaTrecho(txt) {
  const a = p?.analise;
  if (txt === undefined && a) {
    const igual = Math.abs(p.inicio - a.sugestao.inicio) < 0.06 && Math.abs(p.len - duracaoSugerida()) < 0.06;
    txt = !igual ? '' : a.sugestao.limpo ? 'Sugerido: câmera parada e ninguém na frente'
      : 'Não achei 7 s de câmera parada. Confira o trecho.';
    $('usarSugestao').hidden = igual;
  }
  if (txt !== undefined) $('notaTrecho').textContent = txt;
}
const duracaoSugerida = () => (p.duracao < 7 ? p.duracao : Math.floor(p.analise.sugestao.duracao));
function aplicarSugestao() {
  p.inicio = p.analise.sugestao.inicio;
  p.len = duracaoSugerida();
  p.manual = false;
  atualizarTrecho();
  notaTrecho();
  if (tocando) $('video').currentTime = p.inicio; else pedirQuadro();
  mudou();
}
$('usarSugestao').onclick = aplicarSugestao;

async function procurarTrecho(minha) {
  const ctx = $('tiraImagem').getContext('2d');
  const lw = $('tiraImagem').width / MINIATURAS, lh = $('tiraImagem').height;
  if (!p.analise) notaTrecho('Procurando o melhor trecho…');
  const t0 = performance.now();
  try {
    const r = await analisar(aberto, {
      // o quadro é 9:16 e a casa da tira é mais larga: mostra a faixa do meio
      aoQuadro: (i, c) => {
        if (minha !== sessao) return;
        const alto = (c.width * lh) / lw;
        ctx.drawImage(c, 0, (c.height - alto) / 2, c.width, alto, i * lw, 0, lw, lh);
      },
      cancelado: () => minha !== sessao || gerando,
    });
    if (minha !== sessao) return;
    if (!r) { analisePendente = true; notaTrecho(p.analise ? undefined : ''); return; }
    log(`Trecho sugerido: ${seg(r.sugestao.inicio)} + ${seg(r.sugestao.duracao)} em ${seg((performance.now() - t0) / 1000)}`);
    const nova = !p.analise;
    p.analise = { sugestao: r.sugestao };
    if (nova && !p.manual) aplicarSugestao(); else notaTrecho();
  } catch (e) {
    if (minha !== sessao) return;
    log(`análise do trecho falhou: ${e.message}`);
    if (!p.analise) notaTrecho('Escolha o trecho arrastando a tira.');
  }
}
let analisePendente = false;

// ---------- prévia ----------
let ocupado = null, pendente = false;
function pedirQuadro() {
  if (ocupado) { pendente = true; return ocupado; }
  ocupado = (async () => {
    await null; // garante que 'ocupado' já foi atribuído quando a função terminar
    do {
      pendente = false;
      const minha = sessao;
      if (!aberto || !p) break;
      try {
        const c = await quadro(aberto, p.inicio + 0.05, LARG);
        if (minha === sessao && c) {
          $('quadro').getContext('2d').drawImage(c, 0, 0, LARG, ALT);
          $('lendo').hidden = true;
        }
      } catch (e) { if (minha === sessao) { log(`ERRO na prévia: ${e.message}`); $('lendo').hidden = true; } }
    } while (pendente);
    ocupado = null;
  })();
  return ocupado;
}
function parar() {
  tocando = false;
  $('video').pause();
  $('video').hidden = true;
  $('quadro').hidden = false;
  $('tocar').setAttribute('aria-label', 'Ver o trecho');
  $('tocarIcone').setAttribute('d', 'M6 3.5v13l11-6.5z');
}
$('tocar').onclick = async () => {
  if (tocando) { parar(); pedirQuadro(); return; }
  if (!p) return;
  const v = $('video');
  tocando = true;
  v.muted = p.audio !== 'original';
  v.currentTime = p.inicio;
  v.hidden = false;
  $('quadro').hidden = true;
  $('tocar').setAttribute('aria-label', 'Parar');
  $('tocarIcone').setAttribute('d', 'M5 5h10v10H5z');
  try { await v.play(); } catch (e) { if (tocando) { log(`prévia não tocou: ${e.message}`); parar(); } }
};
$('video').ontimeupdate = () => {
  if (tocando && p && $('video').currentTime >= p.inicio + p.len - 0.05) $('video').currentTime = p.inicio;
};
$('video').onended = () => { if (tocando && p) { $('video').currentTime = p.inicio; $('video').play().catch(parar); } };

// Teclado aberto: o editor acompanha a área visível, e a prévia encolhe em vez de sumir.
function ajustarAltura() {
  const v = window.visualViewport;
  if (!v || $('editar').hidden) return;
  const teclado = document.activeElement === $('frase') && ehCelular;
  document.body.classList.toggle('teclado', teclado);
  $('editar').style.setProperty('--altura', teclado ? `${v.height}px` : '100dvh');
  $('editar').style.top = teclado ? `${v.offsetTop}px` : '0';
}
window.visualViewport?.addEventListener('resize', ajustarAltura);
window.visualViewport?.addEventListener('scroll', ajustarAltura);
$('frase').addEventListener('focus', ajustarAltura);
$('frase').addEventListener('blur', () => setTimeout(ajustarAltura, 60));

// ---------- gerar ----------
let trava = null;
async function telaAcesa(ligar) {
  try {
    if (ligar) trava = await navigator.wakeLock?.request('screen');
    else { await trava?.release(); trava = null; }
  } catch { /* sem suporte */ }
}
function progresso(f) {
  const n = Math.round(f * 100);
  $('porcento').textContent = `${n}%`;
  $('barra').style.transform = `scaleX(${f})`;
  $('trilho').setAttribute('aria-valuenow', n);
}

async function tentar(opcoes) {
  let ultimo = Date.now(), travou = false, vigia;
  const parado = new Promise((_, falha) => {
    vigia = setInterval(() => {
      if (document.hidden) { ultimo = Date.now(); return; }
      if (Date.now() - ultimo > 25000) { travou = true; falha(new Error('a geração parou de avançar')); }
    }, 1000);
  });
  try {
    return await Promise.race([parado, editar(aberto, {
      ...opcoes,
      cancelado: () => cancelar || travou,
      aoProgresso: (f) => { ultimo = Date.now(); if (!travou) progresso(f); },
    })]);
  } finally { clearInterval(vigia); }
}

$('gerar').onclick = async () => {
  if (!p || gerando) return;
  if (!limpar(p.frase)) { aba('frase'); $('frase').focus(); recado('Escreva a frase antes de gerar.'); return; }
  $('frase').blur();
  parar();
  gerando = true;
  cancelar = false;
  progresso(0);
  $('recado').hidden = true;
  $('gerando').hidden = false;
  $('cancelar').focus();
  await telaAcesa(true);
  const t0 = performance.now();
  const opcoes = {
    inicio: p.inicio, fim: Math.min(p.duracao, p.inicio + p.len),
    camada: null, comSom: p.audio === 'original',
  };
  let falha = null;
  try {
    await fontes;
    opcoes.camada = desenharCamada(p.frase, p.estilo, 1080, p.posicao);
    let r;
    try {
      r = await tentar(opcoes);
    } catch (e) {
      if (cancelar) throw e;
      log(`1ª tentativa falhou: ${e.message}`); // aparelho fraco: tenta uma vez em 720p
      progresso(0);
      r = await tentar({ ...opcoes, maxLargura: 720 });
    }
    log(`Pronto: ${r.largura}×${r.altura} ${mb(r.blob.size)} em ${seg((performance.now() - t0) / 1000)} · ${r.audio}`);
    const nome = nomeArquivo();
    p.status = 'pronto';
    p.sujo = true;
    p.miniatura = miniatura();
    salvarJa();
    try {
      await banco.guardar('prontos', { id: p.id, blob: r.blob, nome });
    } catch (e) {
      log(`pronto não guardado: ${e?.message}`);
      recado('Salve o vídeo agora: não há espaço para guardar uma cópia aqui.');
    }
    gerando = false;
    mostrarPronto(r.blob, nome);
  } catch (e) {
    falha = cancelar ? null : e;
    if (cancelar) recado('Geração cancelada. A edição continua salva.');
  } finally {
    gerando = false;
    $('gerando').hidden = true;
    telaAcesa(false);
  }
  if (!$('editar').hidden && analisePendente) { analisePendente = false; procurarTrecho(sessao); }
  if (falha) {
    log(`ERRO ao gerar: ${falha.message}`);
    if (await perguntar('O vídeo não foi gerado', 'Sua edição está salva. Feche outros aplicativos, deixe esta tela aberta e tente de novo.', 'Avisar o problema', 'Fechar')) avisar('problema');
  }
};
$('cancelar').onclick = () => { cancelar = true; };

function nomeArquivo() {
  const base = limpar(p.frase).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '');
  return `${base || 'video-frase'}.mp4`;
}

// ---------- pronto ----------
function podeCompartilhar(f) {
  try { return !!navigator.canShare?.({ files: [f] }); } catch { return false; }
}
function mostrarPronto(blob, nome) {
  parar();
  arquivoPronto = new File([blob], nome, { type: 'video/mp4' });
  if (urlPronto) URL.revokeObjectURL(urlPronto);
  urlPronto = URL.createObjectURL(blob);
  $('videoPronto').src = urlPronto;
  const share = podeCompartilhar(arquivoPronto);
  $('salvar').textContent = ehIOS && share ? 'Salvar ou compartilhar' : ehCelular ? 'Salvar no celular' : 'Baixar vídeo';
  $('salvar2').textContent = ehIOS ? 'Salvar no app Arquivos' : 'Compartilhar';
  $('salvar2').hidden = !share;
  $('dicaSalvar').textContent = ehIOS && share ? 'No menu que abrir, toque em "Salvar vídeo" para ele ir para o app Fotos.'
    : ehCelular ? 'O vídeo vai para a pasta Downloads. No app de fotos, procure o álbum Download.' : '';
  irPara('pronto');
  $('tituloPronto').focus({ preventScroll: true });
}
async function compartilhar() {
  try {
    await navigator.share({ files: [arquivoPronto] });
    log('compartilhar concluído');
  } catch (e) {
    if (e.name === 'AbortError') return;
    log(`ERRO ao compartilhar: ${e.message}`);
    recado('O compartilhar não abriu. Use o outro botão para salvar.');
  }
}
function baixar() {
  const a = document.createElement('a');
  a.href = urlPronto;
  a.download = arquivoPronto.name;
  document.body.append(a);
  a.click();
  a.remove();
  log('download iniciado');
  if (!ehIOS) recado(ehCelular ? 'Salvando na pasta Downloads.' : 'Baixando o vídeo.');
}
const pelaFolha = () => ehIOS && podeCompartilhar(arquivoPronto);
$('salvar').onclick = () => (pelaFolha() ? compartilhar() : baixar());
$('salvar2').onclick = () => (pelaFolha() ? baixar() : compartilhar());
$('editarDeNovo').onclick = () => { $('videoPronto').pause(); retomar(p); };

// ---------- problema ou ideia ----------
let tipo = 'problema';
function mensagem() {
  const nl = '\n';
  return [
    `LabContent · Vídeo Frase · ${tipo === 'ideia' ? 'IDEIA' : 'PROBLEMA'}`, '',
    $('textoAviso').value.trim() || '(sem descrição)', '',
    '--- dados técnicos ---',
    `Versão ${VERSAO} · tela ${screen.width}×${screen.height} · ${matchMedia('(display-mode: standalone)').matches ? 'instalado' : 'navegador'}`,
    ua,
    ...(tipo === 'ideia' ? [] : historico),
  ].join(nl);
}
function atualizarAviso() {
  const t = encodeURIComponent(mensagem());
  $('porWhats').hidden = !CONTATO.whatsapp;
  $('porEmail').hidden = !CONTATO.email;
  if (CONTATO.whatsapp) $('porWhats').href = `https://wa.me/${CONTATO.whatsapp}?text=${t}`;
  if (CONTATO.email) $('porEmail').href = `mailto:${CONTATO.email}?subject=${encodeURIComponent(`Vídeo Frase: ${tipo}`)}&body=${t}`;
}
function avisar(qual = 'problema') {
  tipo = qual;
  $('textoAviso').value = '';
  marcar('tipoAviso', tipo);
  atualizarAviso();
  $('dlgAviso').showModal();
}
for (const b of document.querySelectorAll('[data-avisar]')) b.onclick = () => avisar();
$('tipoAviso').onclick = (e) => {
  const b = e.target.closest('button');
  if (b) { tipo = b.dataset.v; marcar('tipoAviso', tipo); atualizarAviso(); }
};
$('textoAviso').oninput = atualizarAviso;
$('fecharAviso').onclick = () => $('dlgAviso').close();
$('porCopia').onclick = async () => {
  try { await navigator.clipboard.writeText(mensagem()); $('porCopia').textContent = 'Mensagem copiada'; } catch { $('porCopia').textContent = 'Não deu para copiar'; }
  setTimeout(() => { $('porCopia').textContent = 'Copiar mensagem'; }, 2500);
};

// ---------- aparelho e instalação ----------
async function conferirAparelho() {
  let txt = '';
  if (/Instagram|FBAN|FBAV|TikTok|musical_ly/i.test(ua)) {
    txt = `Você abriu dentro de outro aplicativo, e aqui o vídeo pode não salvar. Abra este endereço no ${ehIOS ? 'Safari' : 'Chrome'}.`;
  } else if (!suportaEdicao()) {
    txt = ehIOS ? 'Este iPhone precisa de uma versão mais nova do iOS para editar vídeos aqui. Atualize em Ajustes, Geral, Atualização de Software.'
      : 'Este navegador não edita vídeos. Abra este endereço no Chrome atualizado.';
    $('novo').disabled = true;
  } else {
    try { if ((await escolherTamanho()).w < 1080) txt = 'Neste aparelho os vídeos saem em qualidade menor (720p).'; } catch {
      txt = 'Este aparelho não consegue gerar vídeos MP4. Tente em outro celular ou no computador.';
      $('novo').disabled = true;
    }
  }
  $('avisoAparelho').textContent = txt;
  $('avisoAparelho').hidden = !txt;
}

let convite = null;
function oferecerInstalar(texto, comBotao) {
  if (localStorage.getItem('instalarNao') || matchMedia('(display-mode: standalone)').matches || navigator.standalone) return;
  $('instalarTexto').textContent = texto;
  $('instalarSim').hidden = !comBotao;
  $('instalar').hidden = false;
}
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  convite = e;
  oferecerInstalar('Quer o Vídeo Frase na tela inicial, como um aplicativo?', true);
});
$('instalarSim').onclick = async () => { $('instalar').hidden = true; await convite?.prompt(); };
$('instalarNao').onclick = () => { localStorage.setItem('instalarNao', '1'); $('instalar').hidden = true; };
if (ehIOS && !/CriOS|FxiOS|Instagram|FBAN|FBAV/.test(ua)) {
  oferecerInstalar('Para ter o ícone na tela inicial: toque em Compartilhar no Safari e depois em "Adicionar à Tela de Início".', false);
}

const fontes = carregarFontes().catch(() => log('uma fonte não carregou')).then(() => { if (p) { desenharFrase(); } });
if (history.state?.tela) history.replaceState(null, '');
conferirAparelho();
desenharLista();
