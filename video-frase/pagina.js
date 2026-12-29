// Página da aplicação: a mesma validada no PC (codigo/web/index.html), falando com o servidor.js.
import { api, endereco, ligar, arquivoPronto, edicaoAtiva, historico, log } from "./servidor.js?v=202612291800";
import { escolherTamanho, suportaEdicao } from "./editor.js?v=202612291800";
import { VERSAO, CONTATO } from "./config.js?v=202612291800";
import { PERGUNTAS, falta, montarRegras } from "./perguntas.js?v=202612291800";

const ABAS = [
  { id: "editar", nome: "Para editar" },
  { id: "processadas", nome: "Em andamento" },
  { id: "aprovar", nome: "Para aprovar" },
  { id: "prontas", nome: "Prontos" },
];
const OUTRAS = [   // só aparecem, como link no fim da página, quando têm alguma coisa
  { id: "incompletas", nome: "Sem o vídeo original" },
  { id: "excluidas", nome: "Excluídas" },
];
const SITUACAO = {
  NOVO: "Pronta para editar", INCOMPLETO: "Incompleta", EDITANDO: "Editando",
  AGUARDANDO_APROVACAO: "Aguardando aprovação", PRONTO: "Pronto", ERRO: "Erro na edição",
};
const EM_ANDAMENTO = ["EDITANDO", "ERRO"];

let dados = null;
const TELAS = ["inicio", ...ABAS.concat(OUTRAS).map(a => a.id)];
const doEndereco = () => TELAS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "inicio";
let abaAtual = doEndereco();   // "inicio" ou uma das listas
const pendentes = new Map();   // chave → {texto, timer}

// ---------- utilidades ----------
function h(tag, props = {}, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if ((k === "src" || k === "poster") && typeof v === "string" && v.startsWith("/api/")) ligar(el, k, v);
    else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v);
  }
  for (const f of filhos.flat(Infinity)) if (f !== null && f !== undefined && f !== false) el.append(f);
  return el;
}
function svg(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; }
function mb(bytes) { return bytes ? (bytes / 1048576).toFixed(1).replace(".", ",") + " MB" : ""; }
// o vídeo original, inteiro, no player
function verOriginal(i) {
  trechoPlayer = null;
  player.querySelector("img").hidden = true;
  document.getElementById("player-info").textContent = "Vídeo original";
  playerSom.checked = true;
  tocarNoPlayer(`/api/proxy/${i.video.id}`);
}

// ---------- dados ----------
async function carregar() {
  document.getElementById("erro").replaceChildren();
  try {
    await salvarPendentes();
    const r = await api("/api/ideias");
    const corpo = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(corpo.erro || `Erro ${r.status}`);
    dados = corpo;
    render();
    acompanharCortes();
    if (dados.edicao_ativa || dados.ideias.some(i => i.status === "EDITANDO")) acompanharEdicao();
  } catch (e) {
    document.getElementById("erro").replaceChildren(
      h("div", { class: "aviso-erro" }, "Não consegui carregar as ideias. ", e.message,
        " Recarregue a página."));
    if (!dados) document.getElementById("conteudo").replaceChildren(h("div", { class: "vazio-aba" }, "Sem dados."));
  }
}

function grupos() {
  const ideias = dados.ideias;
  return {
    editar: ideias.filter(i => i.status === "NOVO"),
    incompletas: ideias.filter(i => i.status === "INCOMPLETO").concat(dados.pares_incompletos),
    processadas: ideias.filter(i => EM_ANDAMENTO.includes(i.status)),
    aprovar: aguardando(),
    prontas: ideias.filter(i => i.status === "PRONTO")
      .sort((a, b) => ((b.edicao || {}).aprovado_em || "").localeCompare((a.edicao || {}).aprovado_em || "")),
    excluidas: dados.excluidas,
  };
}

// ---------- frase final ----------
function agendarSalvar(chave, texto, indicador) {
  const p = pendentes.get(chave);
  if (p) clearTimeout(p.timer);
  indicador.className = ""; indicador.textContent = "salvando…";
  const timer = setTimeout(() => salvar(chave, texto, indicador), 700);
  pendentes.set(chave, { texto, timer, indicador });
}
async function salvar(chave, texto, indicador) {
  pendentes.delete(chave);
  try {
    const r = await api("/api/frase_final", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chave, frase_final: texto }),
    });
    if (!r.ok) throw new Error();
    const ideia = dados.ideias.find(i => i.chave === chave);
    if (ideia) ideia.frase_final = texto.trim();
    if (indicador) { indicador.className = "salvo"; indicador.textContent = "salvo ✓"; }
  } catch {
    if (indicador) { indicador.className = "erro"; indicador.textContent = "não salvou — recarregue a página"; }
  }
}
function salvarPendentes() {
  const tarefas = [...pendentes.entries()].map(([chave, p]) => { clearTimeout(p.timer); return salvar(chave, p.texto, p.indicador); });
  return Promise.all(tarefas);
}
document.addEventListener("visibilitychange", () => { if (document.hidden) salvarPendentes(); });
window.addEventListener("pagehide", salvarPendentes);
window.addEventListener("beforeunload", e => { if (edicaoAtiva()) e.preventDefault(); });   // avisa antes de interromper a edição

// ---------- peças da tabela ----------
function celulaOrigem(i, ...extra) {
  const daPasta = i.origem === "PASTA";
  return h("td", { class: "origem" },
    h("div", { class: "tipo" }, daPasta ? "Print + vídeo" : "Frase + vídeo"),
    h("div", { class: "nome" }, daPasta ? i.nome_base : `Ideia ${i.linha}`), extra);
}

function miniatura(arquivo, { video = false, onclick, titulo } = {}) {
  if (!arquivo) return h("div", { class: "mini" }, h("div", { class: "vazio" }, "sem arquivo"));
  const img = h("img", { src: `/api/miniatura/${arquivo.id}`, alt: "" });
  const botao = h("button", { class: "mini", title: titulo, onclick }, img);
  img.addEventListener("error", () => img.replaceWith(
    h("div", { class: "vazio" }, video ? "miniatura ainda não disponível" : "sem miniatura")));
  if (video) botao.append(h("div", { class: "play" }, svg('<svg width="14" height="14" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>')));
  return botao;
}

function celulaVideo(i) {
  if (!i.video) return h("td", {}, miniatura(null));
  return h("td", {},
    miniatura(i.video, { video: true, titulo: "Ver o vídeo original", onclick: () => verOriginal(i) }),
    h("div", { class: "arquivo" }, i.video.nome, h("br"), mb(i.video.tamanho)));
}

// "Copiar frase": copia a frase (do print ou da planilha) e já põe na caixa da frase final
const semAspas = t => t.trim().replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/g, "").trim();
function botaoCopiarFrase(texto, ctx) {
  const aviso = h("span", { class: "copiado" });
  return h("div", { class: "copiar-frase" },
    h("button", {
      class: "botao pequeno", type: "button", title: "Copia a frase e coloca na caixa da frase final, para você finalizar lá",
      onclick: async () => {
        if (ctx.usar) { ctx.usar(texto); ctx.campo.focus(); }
        try { await navigator.clipboard.writeText(texto); } catch { /* celular sem https: só vai para a caixa */ }
        aviso.textContent = "foi para a frase final ✓";
        setTimeout(() => { aviso.textContent = ""; }, 2500);
      },
    }, "Copiar frase"), aviso);
}

function celulaFraseOriginal(i, ctx) {
  if (i.origem === "PASTA") {
    const lida = i.ia && i.ia.frase_lida;
    return h("td", {},
      h("div", { class: "print" },
        miniatura(i.imagem, { titulo: "Ampliar o print", onclick: () => ampliar(i.imagem.id) }),
        h("div", { class: "nota" }, lida ? "Frase lida do print pela IA:" : "A frase está no print. Clique em \"Copiar frase\" para a IA ler e colocar na caixa.",
          lida ? h("div", { class: "frase-original", style: "color:var(--texto);margin-top:4px" }, lida) : null,
          lida ? botaoCopiarFrase(lida, ctx) : null,
          h("div", { class: "arquivo", style: "width:auto" }, i.imagem ? i.imagem.nome : ""))));
  }
  const original = semAspas(i.frase_original || "");
  return h("td", {}, h("div", { class: "frase-original" }, i.frase_original),
    original ? botaoCopiarFrase(original, ctx) : null);
}

// ctx liga as células da mesma linha (sugestões ↔ frase final)
function celulaFraseFinal(i, ctx) {
  const indicador = h("span", {});
  const contador = h("span", {}, `${i.frase_final.length} caracteres`);
  const campo = h("textarea", {
    placeholder: i.origem === "PASTA" ? "Digite a frase do vídeo ou peça para a IA ler o print" : "Frase que vai no vídeo",
    oninput: e => {
      contador.textContent = `${e.target.value.trim().length} caracteres`;
      agendarSalvar(i.chave, e.target.value, indicador);
      if (ctx.marcarEscolhida) ctx.marcarEscolhida();
      if (ctx.atualizarPrevia) ctx.atualizarPrevia();
    },
  });
  campo.value = i.frase_final;
  ctx.campo = campo;
  ctx.usar = texto => {
    campo.value = texto;
    campo.dispatchEvent(new Event("input"));
  };
  return h("td", { class: "editor" }, campo,
    h("div", { class: "rodape" }, h("span", {}, h("span", { class: "dica" }, "finalize a frase aqui"), " ", indicador), contador));
}

// ---------- convite: alguns testes da IA para quem ainda não tem chave ----------
const testesTexto = n => `${n} ${n === 1 ? "teste" : "testes"} com IA`;
/** Com chave, pode sempre. Com convite, só print + vídeo, dentro do limite. op: "ler" ou "sugerir". */
function podeIA(i, op) {
  if (dados.ia_configurada) return true;
  const c = dados.convite;
  if (i.origem !== "PASTA" || !c || !c.usos) return false;
  const u = c.usos[i.chave];
  if (u && u.ler) return u[op] < c.limites[op];
  return op === "ler" && c.restam > 0;
}
/** O que aparece embaixo do botão da IA. */
function custoIA(i, op) {
  if (dados.ia_configurada) return op === "ler" ? "Lê o print. Usa a chave: menos de 1 centavo de dólar" : "Usa a chave: cerca de US$ 0,01 a 0,02";
  const c = dados.convite;
  if (!c) return "Falta a chave da IA (Configurações).";
  if (c.carregando) return "Conferindo o seu convite…";
  if (c.erro) return c.erro;
  if (i.origem !== "PASTA") return "No convite, a IA funciona em Print + vídeo. Aqui, use a sua chave (Configurações).";
  const u = c.usos[i.chave];
  if (podeIA(i, op)) return op === "sugerir" ? "Incluída neste teste." : u && u.ler ? "Já descontado: ler de novo não gasta outro teste." : `Usa 1 teste. Você ainda tem ${testesTexto(c.restam)}.`;
  if (u && u.ler) return "Este vídeo já usou a IA incluída no teste.";
  return "Seus testes com IA acabaram. Para continuar, cole a sua chave em Configurações.";
}
function avisoConvite() {   // frase da página inicial
  const c = dados.convite;
  if (!c) return "As sugestões da IA estão desligadas.";
  if (c.carregando) return "Conferindo o seu convite…";
  if (c.erro) return c.erro;
  return c.restam ? `Você ainda tem ${testesTexto(c.restam)}. Use Print + vídeo em Nova ideia.` : "Seus testes com IA acabaram. Escrever a frase e editar continua liberado.";
}
function mostrarConvite(c) {
  if (!dados || JSON.stringify(c) === JSON.stringify(dados.convite)) return;
  dados.convite = c;
  renderInicio(grupos());
  dados.ideias.filter(i => i.origem === "PASTA").forEach(i => atualizarLinha(i.chave));
}
async function conferirConvite(id) {
  const r = await api("/api/convite", { method: "POST", body: JSON.stringify({ id }) });
  mostrarConvite((await r.json()).convite);
}
const lerConvite = async () => mostrarConvite((await (await api("/api/convite")).json()).convite);
/** O link é …/video-frase/#convite=CODIGO. O código sai do endereço depois de guardado. */
function conviteDoEndereco() {
  const m = location.hash.match(/^#convite=([\w-]{10,40})$/);
  if (m) history.replaceState(null, "", location.pathname + location.search);
  return m ? m[1] : undefined;
}

const gerando = new Map();   // chave → "gerando" | mensagem de erro

function celulaSugestoes(i, ctx) {
  const td = h("td", {});
  const situacao = gerando.get(i.chave);
  if (situacao === "gerando" || situacao === "lendo") {
    td.append(h("div", { class: "pensando" }, h("span", { class: "spinner" }),
      situacao === "lendo" ? "Lendo o print…" : "Pensando na frase…"));
    return td;
  }
  if (situacao) td.append(h("div", { class: "erro-ia" }, situacao));
  // par da pasta sem o print lido: primeiro "Copiar frase" (só lê, sem sugerir nada)
  if (i.origem === "PASTA" && !(i.ia && i.ia.frase_lida)) {
    td.append(h("button", {
      class: "botao pequeno", disabled: podeIA(i, "ler") ? null : "",
      title: podeIA(i, "ler") ? "A IA lê a frase do print e coloca na caixa da frase final, sem alterar nada" : custoIA(i, "ler"),
      onclick: () => lerFrase(i.chave),
    }, situacao ? "Tentar de novo" : "Copiar frase"));
    td.append(h("div", { class: "custo" }, custoIA(i, "ler")));
    return td;
  }
  if (!i.ia || !i.ia.sugestoes.length) {
    td.append(h("button", {
      class: "botao pequeno", disabled: podeIA(i, "sugerir") ? null : "",
      title: podeIA(i, "sugerir") ? "Gerar uma sugestão de frase para este vídeo" : custoIA(i, "sugerir"),
      onclick: () => gerarUma(i.chave),
    }, situacao ? "Tentar de novo" : i.origem === "PASTA" ? (dados.ia_configurada ? "Gerar outra (usa a chave)" : "Gerar outra") : "Sugerir frase"));
    td.append(h("div", { class: "custo" }, custoIA(i, "sugerir")));
    return td;
  }
  const botoes = i.ia.sugestoes.slice(0, 1).map(texto => {   // uma sugestão por vez (pedido dela)
    const marca = h("span", { class: "marca-uso" }, svg('<svg width="10" height="10" viewBox="0 0 24 24"><path d="M5 12l5 5L20 7" fill="none" stroke="currentColor" stroke-width="3"/></svg>'));
    return h("button", { class: "sugestao", title: "Usar esta frase", onclick: () => ctx.usar(texto) }, marca, h("span", {}, texto));
  });
  ctx.marcarEscolhida = () => {
    const atual = ctx.campo ? ctx.campo.value.trim() : i.frase_final;
    botoes.forEach((b, n) => b.classList.toggle("escolhida", i.ia.sugestoes[n] === atual));
  };
  td.append(h("div", { class: "sugestoes" }, botoes,
    h("button", {
      class: "link", disabled: podeIA(i, "sugerir") ? null : "",
      title: "Trocar por outra frase, diferente das já sugeridas",
      onclick: () => gerarUma(i.chave),
    }, dados.ia_configurada ? "Gerar outra (usa a chave)" : "Gerar outra"),
    podeIA(i, "sugerir") ? null : h("div", { class: "custo" }, custoIA(i, "sugerir"))));
  return td;
}

// ---------- estilo, áudio e prévia ----------
async function salvarEscolha(chave, campos, aviso) {
  try {
    const r = await api("/api/escolha", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chave, ...campos }),
    });
    if (!r.ok) throw new Error();
    aviso.style.color = ""; aviso.textContent = "salvo ✓";
  } catch {
    aviso.style.color = "var(--vermelho)"; aviso.textContent = "não salvou — recarregue a página";
  }
  setTimeout(() => { if (aviso.textContent === "salvo ✓") aviso.textContent = ""; }, 2000);
}

function grupoOpcoes(titulo, opcoes, atual, aoEscolher, lado = false) {
  const botoes = opcoes.map(([valor, nome], n) => h("button", {
    class: "opcao" + (valor === atual ? " ativa" : ""), title: nome,
    onclick: () => { botoes.forEach((b, k) => b.classList.toggle("ativa", k === n)); aoEscolher(valor); },
  }, h("span", { class: "bolinha" }), nome));
  return h("div", { class: "grupo-opcoes" }, h("div", { class: "titulo" }, titulo),
    h("div", { class: "opcoes" + (lado ? " lado" : "") }, botoes));
}

// lista que cresce (estilos): caixa de seleção em vez de botões
function grupoSeletor(titulo, opcoes, atual, aoEscolher) {
  const sel = h("select", { class: "seletor", "aria-label": titulo, onchange: () => aoEscolher(sel.value) },
    opcoes.map(([valor, nome]) => h("option", { value: valor }, nome)));
  sel.value = atual;
  return h("div", { class: "grupo-opcoes" }, h("div", { class: "titulo" }, titulo), sel);
}

function celulaEstilo(i, ctx) {
  const aviso = h("div", { class: "escolha-salva" });
  return h("td", {},
    grupoSeletor("Estilo", dados.estilos.map(e => [e.id, e.nome]), i.estilo, valor => {
      i.estilo = valor;
      salvarEscolha(i.chave, { estilo: valor }, aviso);
      if (ctx.atualizarPrevia) ctx.atualizarPrevia(0);
    }),
    grupoOpcoes("Posição da frase", dados.posicoes, i.posicao, valor => {
      i.posicao = valor;
      salvarEscolha(i.chave, { posicao: valor }, aviso);
      if (ctx.atualizarPrevia) ctx.atualizarPrevia(0);
    }, true),
    grupoOpcoes("Áudio", dados.audios, i.audio, valor => {
      i.audio = valor;
      salvarEscolha(i.chave, { audio: valor }, aviso);
    }),
    aviso);
}

let versaoEstilos = Date.now();   // muda quando um estilo é cadastrado, apagado ou troca de fonte (evita imagem antiga do cache)
function urlPrevia({ video, estilo, frase, posicao = "meio", t = "p", guia = false, tempo = null }) {
  const p = new URLSearchParams({ estilo, frase: frase || "", posicao, t, v: versaoEstilos });
  if (video) p.set("video", video);
  if (tempo !== null) p.set("tempo", tempo);
  if (guia) p.set("guia", "1");
  return "/api/previa?" + p;
}
const LEGENDA_GUIA = "A parte escurecida fica fora da faixa segura do Reels: ali o Instagram põe o topo do app, "
  + "o nome, a legenda e os botões. Ela só aparece aqui, não no vídeo.";

function celulaPrevia(i, ctx) {
  const fraseAtual = () => (ctx.campo ? ctx.campo.value : i.frase_final);
  const params = extra => ({ video: i.video && i.video.id, estilo: i.estilo, posicao: i.posicao, frase: fraseAtual(),
    tempo: tempoPrevia(i), ...extra });
  const img = h("img", { alt: "Prévia do vídeo com a frase", src: urlPrevia(params()) });
  const caixa = h("button", {
    class: "previa", title: "Ampliar a prévia (mostra a faixa segura)",
    onclick: () => ampliarUrl(urlPrevia(params({ t: "g", guia: true })), LEGENDA_GUIA),
  }, img);
  let timer = null, pedido = 0;
  ctx.atualizarPrevia = (espera = 350) => {
    clearTimeout(timer);
    caixa.classList.add("atualizando");
    timer = setTimeout(() => {
      const n = ++pedido;
      const url = urlPrevia(params());
      endereco(url).then(pronta => { if (n === pedido) img.src = pronta; }, () => {})
        .then(() => { if (n === pedido) caixa.classList.remove("atualizando"); });
    }, espera);
  };
  return h("td", {}, caixa,
    i.video ? h("button", { class: "link link-video", onclick: () => verOriginal(i) }, "Ver vídeo original") : null);
}

// quadro do meio do trecho escolhido (fundo da prévia), quando o corte está pronto
function tempoPrevia(i) {
  const c = i.corte;
  return c && c.situacao === "pronto" ? (c.inicio + c.duracao / 2).toFixed(1) : null;
}

const contextos = new Map();   // chave → ctx da linha (para o trecho atualizar a prévia)

function linhaEditar(i) {
  const ctx = {};
  contextos.set(i.chave, ctx);
  const fraseFinal = celulaFraseFinal(i, ctx);
  const sugestoes = celulaSugestoes(i, ctx);
  if (ctx.marcarEscolhida) ctx.marcarEscolhida();
  return h("tr", { "data-chave": i.chave }, celulaOrigem(i, botaoExcluir(i)), celulaFraseOriginal(i, ctx), sugestoes, fraseFinal,
    celulaEstilo(i, ctx), celulaPrevia(i, ctx));
}

function atualizarLinha(chave) {
  const tr = document.querySelector(`tr[data-chave="${CSS.escape(chave)}"]`);
  const i = dados.ideias.find(x => x.chave === chave);
  if (!tr || !i) return;
  const campo = tr.querySelector("textarea");
  if (campo) i.frase_final = campo.value;   // não perder o que está sendo digitado
  tr.replaceWith(linhaEditar(i));
}

// ---------- trecho do vídeo (corte) ----------
const DURACOES = [4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];   // a sugestão automática continua de 7 a 10 s
const num = v => (Math.round(v * 10) / 10).toString().replace(".", ",");
const SITUACAO_CORTE = {
  nao_analisado: "Aguardando a análise…", fila: "Na fila para analisar (um vídeo por vez)…",
  analisando: "Procurando o melhor trecho…",
};

function linhaTrecho(i) {
  return h("tr", { class: "linha-trecho", "data-trecho": i.chave }, h("td", { colspan: "6" }, conteudoTrecho(i)));
}

function atualizarTrecho(chave) {
  const tr = document.querySelector(`tr[data-trecho="${CSS.escape(chave)}"]`);
  const i = dados.ideias.find(x => x.chave === chave);
  if (tr && i) tr.replaceWith(linhaTrecho(i));
}

function conteudoTrecho(i) {
  const c = i.corte;
  const titulo = h("span", { class: "trecho-titulo" }, "Trecho do vídeo");
  if (!c) return h("div", { class: "trecho" }, h("div", { class: "trecho-topo" }, titulo, h("span", { class: "trecho-msg" }, "Sem vídeo.")));
  if (c.situacao === "erro") {
    return h("div", { class: "trecho" }, h("div", { class: "trecho-topo" }, titulo,
      h("span", { class: "trecho-msg erro" }, c.erro),
      h("button", { class: "botao pequeno", onclick: () => reanalisar(i.chave) }, "Tentar de novo")));
  }
  if (c.situacao !== "pronto") {
    const texto = (SITUACAO_CORTE[c.situacao] || "Analisando…") + (c.situacao === "baixando" && c.progresso ? ` ${c.progresso}%` : "");
    return h("div", { class: "trecho" }, h("div", { class: "trecho-topo" }, titulo,
      h("span", { class: "trecho-msg" }, h("span", { class: "spinner" }), texto)));
  }

  const total = c.total;
  const pct = s => `${(s / total) * 100}%`;
  let ini = c.inicio, dur = c.duracao;
  const limitar = v => Math.round(Math.min(Math.max(0, v), Math.max(0, total - dur)) * 10) / 10;

  const linha = h("div", { class: "linha-tempo", title: "Clique para levar o trecho até ali" });
  endereco(`/api/filme/${i.video.id}`).then(url => { linha.style.backgroundImage = `url(${url})`; }, () => {});
  for (const r of c.ruins) {
    linha.append(h("div", { class: "zona-ruim", style: `left:${pct(r.inicio)};width:${pct(Math.max(r.fim - r.inicio, total / 400))}`,
      title: `${r.motivo}: ${num(r.inicio)} s a ${num(r.fim)} s` }));
  }
  const janela = h("div", { class: "janela-trecho", title: "Arraste para mudar o início do trecho" });
  linha.append(janela);

  const passo = total <= 30 ? 5 : total <= 90 ? 10 : 30;
  const regua = h("div", { class: "regua" });
  for (let s = 0; s <= total; s += passo) regua.append(h("span", { style: `left:${pct(s)}` }, `${s}s`));

  const info = h("span", { class: "trecho-info" });
  const aviso = h("span", { class: "trecho-aviso" });
  const restaurar = h("button", { class: "link", onclick: () => restaurarTrecho(i.chave) }, "Voltar à sugestão");

  function desenhar() {
    janela.style.left = pct(ini);
    janela.style.width = pct(dur);
    info.replaceChildren(`${num(ini)} s → ${num(ini + dur)} s · ${num(dur)} s `,
      h("span", { class: "tipo" }, c.manual ? "(ajustado por você)" : "(sugestão)"));
    const pega = c.ruins.some(r => r.inicio < ini + dur && r.fim > ini);
    const curto = total < 7 ? `O vídeo tem só ${num(total)} s. Para pular um pedaço, escolha uma duração menor e arraste o trecho.` : "";
    aviso.textContent = pega ? "Atenção: o trecho pega uma parte marcada em vermelho."
      : (!c.manual && (curto || c.sugestao.aviso)) || "";
    restaurar.hidden = !c.manual;
  }

  async function salvar() {
    c.inicio = ini; c.duracao = dur; c.manual = true;
    desenhar();
    try {
      const r = await api("/api/corte", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chave: i.chave, inicio: ini, duracao: dur }) });
      if (!r.ok) throw new Error();
      i.corte = await r.json();
    } catch {
      aviso.textContent = "Não salvou o trecho. Recarregue a página.";
    }
    const ctx = contextos.get(i.chave);
    if (ctx && ctx.atualizarPrevia) ctx.atualizarPrevia(0);
  }

  janela.addEventListener("pointerdown", e => {
    e.preventDefault(); e.stopPropagation();
    janela.setPointerCapture(e.pointerId);
    const largura = linha.getBoundingClientRect().width, x0 = e.clientX, ini0 = ini;
    let mexeu = false;
    const mover = ev => { mexeu = true; ini = limitar(ini0 + ((ev.clientX - x0) / largura) * total); desenhar(); };
    const soltar = () => {
      janela.removeEventListener("pointermove", mover);
      janela.removeEventListener("pointerup", soltar);
      if (mexeu && ini !== ini0) salvar();
    };
    janela.addEventListener("pointermove", mover);
    janela.addEventListener("pointerup", soltar);
    janela.addEventListener("pointercancel", soltar, { once: true });
  });
  linha.addEventListener("pointerdown", e => {
    if (e.target === janela) return;
    const caixa = linha.getBoundingClientRect();
    ini = limitar(((e.clientX - caixa.left) / caixa.width) * total - dur / 2);
    salvar();
  });

  // "Inteiro": o vídeo todo, de qualquer duração
  const inteiro = c.inteiro;
  const duracoes = DURACOES.filter(d => d < inteiro - 0.01).map(d => [d, `${num(d)} s`]);
  duracoes.push([inteiro, `Inteiro (${num(inteiro)} s)`]);
  const topo = h("div", { class: "trecho-topo" }, titulo, info,
    duracoes.length ? grupoOpcoes("Duração", duracoes, dur, valor => {
      dur = valor; ini = limitar(ini); salvar();
    }, true) : null,
    h("button", { class: "botao pequeno", onclick: () => abrirPlayer(i, ini, dur) },
      svg('<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>'), "Ver o trecho com a frase"),
    h("button", { class: "botao pequeno principal", title: "Gera o vídeo final só deste vídeo", onclick: () => editarEmMassa([i.chave]) },
      svg('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2 3 14h9l-1 8 10-12h-9z"/></svg>'),
      "Editar só este vídeo"));
  const rodape = h("div", { class: "trecho-rodape" }, aviso, restaurar,
    h("span", { class: "legenda-cores" },
      h("span", {}, h("i", { style: "background:var(--laranja)" }), "trecho do vídeo"),
      h("span", {}, h("i", { style: "background:var(--zona-forte)" }), "câmera mexendo ou alguém passando")));
  desenhar();
  return h("div", { class: "trecho" }, topo, linha, regua, rodape);
}

async function restaurarTrecho(chave) {
  const i = dados.ideias.find(x => x.chave === chave);
  const r = await api("/api/corte/restaurar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chave }) });
  if (r.ok && i) { i.corte = await r.json(); atualizarTrecho(chave); const ctx = contextos.get(chave); if (ctx && ctx.atualizarPrevia) ctx.atualizarPrevia(0); }
}

async function reanalisar(chave) {
  const i = dados.ideias.find(x => x.chave === chave);
  const r = await api("/api/corte/analisar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chave }) });
  if (r.ok && i) { i.corte = await r.json(); atualizarTrecho(chave); acompanharCortes(); }
}

// enquanto houver vídeo sendo analisado, pergunta a situação a cada 2 s
let timerCortes = null;
function acompanharCortes() {
  clearTimeout(timerCortes);
  if (!dados) return;
  const pendentes = dados.ideias.filter(i => i.status === "NOVO" && i.corte && !["pronto", "erro"].includes(i.corte.situacao));
  if (!pendentes.length) return;
  timerCortes = setTimeout(async () => {
    try {
      const r = await api("/api/cortes?chaves=" + encodeURIComponent(pendentes.map(i => i.chave).join(",")));
      const novos = await r.json();
      for (const i of pendentes) {
        const n = novos[i.chave];
        if (!n || JSON.stringify(n) === JSON.stringify(i.corte)) continue;
        i.corte = n;
        if (abaAtual === "editar") {
          atualizarTrecho(i.chave);
          const ctx = contextos.get(i.chave);
          if (n.situacao === "pronto" && ctx && ctx.atualizarPrevia) ctx.atualizarPrevia(0);
        }
      }
      atualizarBotaoEditar();
    } catch { /* tenta de novo no próximo ciclo */ }
    acompanharCortes();
  }, 2000);
}

// ---------- player: o trecho em loop com a frase por cima ----------
const player = document.getElementById("player");
const playerVideo = player.querySelector("video");
const playerSom = document.getElementById("player-som");
let trechoPlayer = null;

function abrirPlayer(i, ini, dur) {
  i = dados.ideias.find(x => x.chave === i.chave) || i;   // escolhas atuais da linha (estilo, posição, áudio)
  const ctx = contextos.get(i.chave);
  const frase = ctx && ctx.campo ? ctx.campo.value : i.frase_final;
  trechoPlayer = { ini, fim: ini + dur };
  player.querySelector("img").hidden = false;
  ligar(player.querySelector("img"), "src", "/api/camada?" + new URLSearchParams({ frase, estilo: i.estilo, posicao: i.posicao, v: versaoEstilos }));
  document.getElementById("player-info").textContent = `${num(ini)} s → ${num(ini + dur)} s · ${num(dur)} s (em loop)`;
  playerSom.checked = i.audio === "original";
  tocarNoPlayer(`/api/proxy/${i.video.id}`);
}
async function tocarNoPlayer(rota) {
  playerVideo.muted = !playerSom.checked;
  player.showModal();
  try {
    playerVideo.src = await endereco(rota);
    await playerVideo.play();
  } catch (e) {
    if (e.name !== "NotAllowedError") return;
    playerSom.checked = false; playerVideo.muted = true;   // o celular pode barrar o som sem um toque
    playerVideo.play().catch(() => {});
  }
}
function abrirVideoFinal(i, url) {
  trechoPlayer = null;
  player.querySelector("img").hidden = true;
  document.getElementById("player-info").textContent = "Vídeo final";
  playerSom.checked = i.audio === "original" || (i.edicao && i.edicao.resultado && i.edicao.resultado.audio === "original");
  playerVideo.loop = true;
  tocarNoPlayer(url);
}
playerVideo.addEventListener("loadedmetadata", () => { if (trechoPlayer) playerVideo.currentTime = trechoPlayer.ini; });
playerVideo.addEventListener("timeupdate", () => {
  if (!trechoPlayer) return;
  const t = playerVideo.currentTime;
  if (t >= trechoPlayer.fim || t < trechoPlayer.ini - 0.3) playerVideo.currentTime = trechoPlayer.ini;
});
// trecho que vai até o fim do vídeo ("Inteiro"): recomeça quando o vídeo acaba
playerVideo.addEventListener("ended", () => {
  if (!trechoPlayer) return;
  playerVideo.currentTime = trechoPlayer.ini;
  playerVideo.play().catch(() => {});
});
playerSom.addEventListener("change", () => { playerVideo.muted = !playerSom.checked; });
function fecharPlayer() { playerVideo.loop = false; playerVideo.pause(); playerVideo.removeAttribute("src"); playerVideo.load(); trechoPlayer = null; }
document.getElementById("fechar-player").addEventListener("click", () => player.close());
player.addEventListener("close", fecharPlayer);

// ---------- IA (sempre um vídeo por vez) ----------
async function gerarUma(chave) {
  if (gerando.get(chave) === "gerando") return;
  gerando.set(chave, "gerando");
  atualizarLinha(chave);
  try {
    const r = await api("/api/ia/sugerir", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chave }),
    });
    const corpo = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(corpo.erro || `Erro ${r.status}`);
    const n = dados.ideias.findIndex(x => x.chave === chave);
    if (n >= 0) {
      const tr = document.querySelector(`tr[data-chave="${CSS.escape(chave)}"]`);
      const digitado = tr && tr.querySelector("textarea") ? tr.querySelector("textarea").value : null;
      if (digitado !== null) corpo.frase_final = digitado;   // a sugestão nunca mexe na caixa da frase final
      Object.assign(dados.ideias[n], corpo);   // mesmo objeto: o trecho e o player continuam ligados à linha
    }
    gerando.delete(chave);
  } catch (e) {
    gerando.set(chave, e.message || "Não deu certo.");
  }
  atualizarLinha(chave);
  await lerConvite();
}

// "Copiar frase" do par da pasta: a IA lê o print e a frase vai para a caixa, sem alteração
async function lerFrase(chave) {
  if (gerando.get(chave) === "lendo") return;
  const p = pendentes.get(chave);
  if (p) { clearTimeout(p.timer); pendentes.delete(chave); }   // a frase lida substitui o que estava na caixa
  gerando.set(chave, "lendo");
  atualizarLinha(chave);
  try {
    const r = await api("/api/ia/ler", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chave }),
    });
    const corpo = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(corpo.erro || `Erro ${r.status}`);
    const n = dados.ideias.findIndex(x => x.chave === chave);
    if (n >= 0) Object.assign(dados.ideias[n], corpo);   // mesmo objeto: o trecho e o player continuam ligados à linha
    const tr = document.querySelector(`tr[data-chave="${CSS.escape(chave)}"]`);
    const campo = tr && tr.querySelector("textarea");
    if (campo) campo.value = corpo.frase_final;   // atualizarLinha copia a caixa: já põe a frase lida nela
    gerando.delete(chave);
  } catch (e) {
    gerando.set(chave, e.message || "Não deu certo.");
  }
  atualizarLinha(chave);
  await lerConvite();
  const ctx = contextos.get(chave);
  if (ctx && ctx.atualizarPrevia) ctx.atualizarPrevia(0);
}

// ---------- configurações ----------
const dialogo = document.getElementById("config");
let configAtual = null;

function mostrarStatusChave(info) {
  const caixa = document.getElementById("status-chave");
  const c = dados && dados.convite;
  caixa.textContent = info.origem === "nenhuma" && c && c.usos
    ? `Convite: ${c.restam ? `você ainda tem ${testesTexto(c.restam)}` : "seus testes com IA acabaram"}. Com a sua chave, a IA fica sem limite de testes.`
    : info.origem === "nenhuma"
    ? "Nenhuma chave cadastrada. Sem ela, a edição funciona normalmente; só as sugestões de frase, a leitura de print e os estilos novos ficam desligados."
    : `✓ Usando a chave salva neste aparelho: ${info.mascara}`;
  caixa.className = "status-chave " + (info.origem === "nenhuma" ? "falta" : "ok");
  document.getElementById("remover-chave").hidden = info.origem !== "aplicacao";
  if (dados) {
    const antes = dados.ia_configurada;
    dados.ia_configurada = info.origem !== "nenhuma";
    if (antes !== dados.ia_configurada) render();
  }
}

function resultado(id, texto, ok) {
  const el = document.getElementById(id);
  el.textContent = texto;
  el.className = "resultado " + (ok === undefined ? "" : ok ? "ok" : "falha");
}

async function abrirConfig() {
  dialogo.showModal();
  resultado("resultado-chave", ""); resultado("resultado-regras", "");
  const r = await api("/api/config");
  configAtual = await r.json();
  mostrarStatusChave(configAtual.chave);
  document.getElementById("regras").value = configAtual.regras;
  document.getElementById("info-modelo").textContent = `Modelo: ${configAtual.modelo}`;
  mostrarAprovacao(configAtual.aprovacao);
}

function mostrarAprovacao(ligada) {
  document.getElementById("aprovacao").checked = ligada;
  document.getElementById("ajuda-aprovacao").textContent = ligada
    ? "Ligada: o vídeo editado espera na aba Para aprovar até você clicar em Aprovar."
    : "Desligada: assim que fica pronto, o vídeo vai direto para a aba Prontos, de onde você salva no aparelho. Vale para os próximos vídeos editados.";
}

document.getElementById("aprovacao").addEventListener("change", async ev => {
  try {
    const r = await salvarConfig({ aprovacao: ev.target.checked });
    mostrarAprovacao(r.aprovacao);
    if (dados) dados.aprovacao = r.aprovacao;
  } catch {
    mostrarAprovacao(!ev.target.checked);
  }
});

async function salvarConfig(corpo) {
  const r = await api("/api/config", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo),
  });
  if (!r.ok) throw new Error();
  return configAtual = await r.json();
}

document.getElementById("abrir-config").addEventListener("click", abrirConfig);
document.getElementById("fechar-config").addEventListener("click", () => dialogo.close());
document.getElementById("salvar-chave").addEventListener("click", async () => {
  const campo = document.getElementById("nova-chave");
  const chave = campo.value.trim();
  if (!chave) { resultado("resultado-chave", "Cole a chave no campo antes de salvar.", false); return; }
  if (!chave.startsWith("sk-ant-")) { resultado("resultado-chave", "Essa não parece uma chave da Claude (começa com sk-ant-).", false); return; }
  const r = await salvarConfig({ chave });
  campo.value = "";
  mostrarStatusChave(r.chave);
  resultado("resultado-chave", "Chave salva só neste aparelho.", true);
});
document.getElementById("remover-chave").addEventListener("click", async () => {
  const r = await salvarConfig({ chave: "" });
  mostrarStatusChave(r.chave);
  resultado("resultado-chave", "Chave removida.", true);
});
document.getElementById("testar-chave").addEventListener("click", async () => {
  resultado("resultado-chave", "Testando…");
  const r = await api("/api/config/testar", { method: "POST" });
  const corpo = await r.json();
  resultado("resultado-chave", corpo.mensagem, corpo.ok);
});
document.getElementById("salvar-regras").addEventListener("click", async () => {
  const r = await salvarConfig({ regras: document.getElementById("regras").value });
  document.getElementById("regras").value = r.regras;
  resultado("resultado-regras", r.regras ? "Regras salvas. Valem para as próximas sugestões." : "Salvo sem regras. A IA vai usar regras gerais até você preencher.", true);
});
document.getElementById("limpar-regras").addEventListener("click", () => {
  document.getElementById("regras").value = "";
  resultado("resultado-regras", "Campo limpo. Toque em \"Salvar regras\" para valer.");
});

// ---------- perguntas que preenchem as regras ----------
const janelaPerguntas = document.getElementById("perguntas");

function campoPergunta(p, n, valor) {
  const titulo = `${n + 1}. ${p.titulo}`, id = `pergunta-${p.id}`;
  if (!p.opcoes) {
    const campo = p.tipo === "longo" ? h("textarea", { id, maxlength: String(p.limite || 500), placeholder: p.exemplo })
      : h("input", { id, type: "text", maxlength: "200", placeholder: p.exemplo, autocomplete: "off" });
    campo.value = valor || "";
    return h("div", { class: "campo-nova pergunta" }, h("label", { for: id }, titulo, p.obrigatoria ? null : h("small", {}, " (opcional)")), campo, p.imagens ? enviarImagens(id) : null);
  }
  const marcados = [].concat(valor ?? p.padrao ?? []);
  const caixas = p.opcoes.map(([v, nome]) => {
    const c = h("input", { type: p.tipo === "uma" ? "radio" : "checkbox", name: id, value: v });
    c.checked = marcados.includes(v);
    return h("label", {}, c, h("span", {}, nome));
  });
  const grupo = h("fieldset", { class: "campo-nova pergunta", id }, h("legend", {}, titulo,
    p.max ? h("small", {}, ` (até ${p.max})`) : null), p.ajuda ? h("p", { class: "ajuda" }, p.ajuda) : null, h("div", { class: "chips" }, caixas));
  if (p.max) {
    const limitar = () => {   // chegou ao máximo: as outras apagam até desmarcar uma
      const todas = [...grupo.querySelectorAll("input")], cheio = todas.filter(c => c.checked).length >= p.max;
      todas.forEach(c => { c.disabled = cheio && !c.checked; });
    };
    grupo.addEventListener("change", limitar); limitar();
  }
  return grupo;
}

// imagens com frase: a IA lê cada uma e a frase entra no campo, uma por linha
function enviarImagens(idCampo) {
  const aviso = h("p", { class: "ajuda", role: "status" }, configAtual.chave.origem === "nenhuma"
    ? "Para ler imagens, salve antes a sua chave da IA em Configurações." : "Pode ser post salvo, print ou foto. A IA lê a frase e coloca no campo. Até 5 por vez, menos de 1 centavo de dólar cada.");
  const entrada = h("input", { type: "file", accept: "image/*", multiple: "", hidden: "", id: "imagens-frases" });
  const botao = h("button", { class: "botao", type: "button", onclick: () => entrada.click() }, "Enviar imagens com frase");
  botao.disabled = configAtual.chave.origem === "nenhuma";
  entrada.addEventListener("change", async () => {
    const imagens = [...entrada.files].slice(0, 5), sobraram = entrada.files.length - imagens.length;
    if (!imagens.length) return;
    botao.disabled = true;
    let lidas = 0, erro = "";
    for (const [n, imagem] of imagens.entries()) {
      aviso.textContent = `Lendo ${n + 1} de ${imagens.length}…`;
      const corpo = new FormData();
      corpo.append("imagem", imagem);
      const r = await api("/api/ia/ler-imagem", { method: "POST", body: corpo });
      const j = await r.json();
      if (!r.ok) { erro = j.erro; continue; }
      const campo = document.getElementById(idCampo);
      campo.value = [campo.value.trim(), j.frase].filter(Boolean).join("\n");
      lidas++;
    }
    entrada.value = ""; botao.disabled = false;
    aviso.textContent = [lidas ? `${lidas} ${lidas === 1 ? "frase adicionada" : "frases adicionadas"}. Confira o texto acima.` : "",
      erro && `${imagens.length - lidas} não ${imagens.length - lidas === 1 ? "foi lida" : "foram lidas"}: ${erro}`,
      sobraram > 0 && `Envie as outras ${sobraram} depois.`].filter(Boolean).join(" ");
    if (!janelaPerguntas.open) configAtual = await salvarConfig({ perguntas: respostasPerguntas() });   // fechou durante a leitura
  });
  return h("div", { class: "enviar-imagens" }, botao, entrada, aviso);
}

function respostasPerguntas() {
  return Object.fromEntries(PERGUNTAS.map(p => {
    const el = document.getElementById(`pergunta-${p.id}`);
    if (!p.opcoes) return [p.id, el.value.trim()];
    const v = [...el.querySelectorAll("input:checked")].map(c => c.value);
    return [p.id, p.tipo === "uma" ? v[0] : v];
  }));
}

document.getElementById("abrir-perguntas").addEventListener("click", () => {
  if (!configAtual) return;
  resultado("resultado-perguntas", "");
  document.getElementById("lista-perguntas").replaceChildren(...PERGUNTAS.map((p, n) => campoPergunta(p, n, configAtual.perguntas[p.id])));
  janelaPerguntas.showModal();
  document.getElementById("lista-perguntas").scrollTop = 0;
});
document.getElementById("lista-perguntas").addEventListener("input", () => resultado("resultado-perguntas", ""));
// fechar sem preencher guarda as respostas, para continuar depois
janelaPerguntas.addEventListener("close", async () => { configAtual = await salvarConfig({ perguntas: respostasPerguntas() }); });
document.getElementById("fechar-perguntas").addEventListener("click", () => janelaPerguntas.close());
document.getElementById("preencher-regras").addEventListener("click", async () => {
  const respostas = respostasPerguntas(), vazia = falta(respostas);
  if (vazia) {
    resultado("resultado-perguntas", `Responda: ${vazia.titulo}`, false);
    document.getElementById(`pergunta-${vazia.id}`).focus();
    return;
  }
  const campo = document.getElementById("regras"), atual = campo.value.trim();
  const mexido = atual && atual !== configAtual.regras_geradas;
  if (mexido && !confirm("O campo de regras tem um texto escrito por você. Trocar pelo texto das respostas?")) return;
  const regras = montarRegras(respostas);
  configAtual = await salvarConfig({ perguntas: respostas, regras, regras_geradas: regras });
  campo.value = regras;
  janelaPerguntas.close();
  resultado("resultado-regras", "Regras preenchidas e salvas. Valem para as próximas sugestões.", true);
  campo.scrollTop = 0;
  campo.scrollIntoView({ block: "center" });
});

function celulaSituacao(i) {
  return h("td", {}, h("span", { class: `selo ${i.status}` }, SITUACAO[i.status] || i.status),
    i.problema ? h("div", { class: "problema" }, i.problema) : null);
}

// No celular cada linha vira cartão: cada célula ganha o nome da coluna (data-rotulo), inclusive as redesenhadas depois.
function rotularCelulas(raiz) {
  (raiz.matches && raiz.matches("table") ? [raiz] : raiz.querySelectorAll ? [...raiz.querySelectorAll("table")] : []).forEach(t => {
    const nomes = [...t.querySelectorAll("thead th")].map(th => th.textContent.trim());
    t.querySelectorAll("tbody > tr").forEach(tr => {
      [...tr.children].forEach((td, n) => { if (!td.hasAttribute("colspan") && nomes[n]) td.dataset.rotulo = nomes[n]; });
    });
  });
}
new MutationObserver(mudancas => {
  for (const m of mudancas) for (const no of m.addedNodes) {
    if (no.nodeType !== 1) continue;
    const t = no.closest ? no.closest("table") : null;
    rotularCelulas(t || no);
  }
}).observe(document.body, { childList: true, subtree: true });

function tabela(cabecalho, linhas) {
  return h("table", {},
    h("thead", {}, h("tr", {}, cabecalho.map(([nome, classe]) => h("th", { class: classe || "" }, nome)))),
    h("tbody", {}, linhas));
}

function vazio(titulo, texto) {
  return h("div", { class: "vazio-aba" }, h("strong", {}, titulo), texto);
}

// ---------- abas ----------
function renderEditar(lista) {
  if (!lista.length) return vazio("Nenhuma ideia pronta para editar",
    "Volte ao Início e toque em Nova ideia para escolher um vídeo e escrever a frase.");
  return tabela(
    [["Origem", "col-origem"], ["Frase original"], ["Sugestão da IA"], ["Frase final"],
     ["Estilo, posição e áudio", "col-estilo"], ["Prévia", "col-previa"]],
    lista.map(i => [linhaEditar(i), linhaTrecho(i)]));
}

function renderIncompletas(lista) {
  if (!lista.length) return vazio("Nenhuma ideia incompleta", "Todas as ideias estão com o vídeo guardado neste aparelho.");
  return tabela(
    [["Origem", "col-origem"], ["O que falta"], ["Frase"], ["Como resolver", "col-situacao"]],
    lista.map(i => h("tr", {}, celulaOrigem(i, botaoExcluir(i)),
      h("td", {}, h("span", { class: "selo INCOMPLETO" }, "Incompleta"), h("div", { class: "problema" }, i.problema), h("div", { class: "arquivo", style: "width:auto" }, i.video.nome)),
      h("td", {}, i.frase_final || "—"),
      h("td", {}, h("button", { class: "botao", onclick: () => escolherDeNovo(i.chave) }, "Escolher o vídeo")))));
}

let trocando = null;
function escolherDeNovo(chave) { trocando = chave; const c = document.getElementById("arquivo-video-trocar"); c.value = ""; c.click(); }
document.getElementById("arquivo-video-trocar").addEventListener("change", async ev => {
  const video = ev.target.files[0];
  if (!video) return;
  const corpo = new FormData();
  corpo.append("chave", trocando); corpo.append("video", video);
  const r = await api("/api/video", { method: "POST", body: corpo });
  if (!r.ok) { mostrarErro((await r.json()).erro); return; }
  await carregar();
  irParaAba("editar");
});

const COLUNAS_PROCESSADAS = [["Origem", "col-origem"], ["Vídeo final", "col-final"], ["Frase e escolhas"], ["Situação", "col-situacao"]];

function renderProcessadas(lista) {
  if (!lista.length) return vazio("Nada em andamento", "Os vídeos ficam aqui enquanto são gerados. Depois vão para a aba Para aprovar.");
  return tabela(COLUNAS_PROCESSADAS, lista.map(linhaProcessada));
}

function renderAprovar(lista) {
  if (!lista.length) return vazio("Nada para aprovar", "Os vídeos gerados ficam aqui até você aprovar. Os aprovados vão para a aba Prontos.");
  return h("div", {}, h("div", { class: "barra-aprovar", id: "barra-aprovar" }), tabela(COLUNAS_PROCESSADAS, lista.map(linhaProcessada)));
}

function aguardando() {
  return dados.ideias.filter(i => i.status === "AGUARDANDO_APROVACAO");
}

function atualizarBarraAprovar() {
  const barra = document.getElementById("barra-aprovar");
  if (!barra) return;
  const lista = aguardando();
  barra.hidden = !lista.length;
  barra.replaceChildren(
    h("p", { class: "ajuda" }, lista.length === 1 ? "1 vídeo esperando a sua aprovação." : `${lista.length} vídeos esperando a sua aprovação.`,
      " Ao aprovar, o vídeo é salvo no aparelho e vai para a aba Prontos."),
    ...(lista.length > 1 ? [h("button", { class: "botao pequeno principal", onclick: () => {
      if (confirm(`Aprovar os ${lista.length} vídeos e salvar todos no aparelho?`)) aprovar(lista.map(i => i.chave));
    } }, `Aprovar todos (${lista.length})`)] : []));
}

function renderProntas(lista) {
  if (!lista.length) return vazio("Nenhum vídeo aprovado ainda", "Os vídeos aprovados ficam aqui, para salvar ou compartilhar quando quiser.");
  return tabela(COLUNAS_PROCESSADAS, lista.map(linhaProcessada));
}

function renderExcluidas(lista) {
  if (!lista.length) return vazio("Nenhuma ideia excluída",
    `As ideias excluídas ficam aqui por ${dados.dias_excluidas} dias e depois são apagadas deste aplicativo. A sua galeria não muda.`);
  return tabela([["Origem", "col-origem"], ["Vídeo"], ["Frase"], ["Situação", "col-situacao"]],
    lista.map(i => {
      const dias = Math.max(1, Math.ceil((new Date(i.sai_em) - Date.now()) / 86400000));
      return h("tr", {}, celulaOrigem(i),
        h("td", {}, i.video ? miniatura(i.video, { video: true, titulo: "Ver o vídeo original",
          onclick: () => verOriginal(i) }) : miniatura(null)),
        h("td", {}, h("div", { class: "frase-original" }, i.frase || "—")),
        h("td", {}, h("div", { class: "situacao-msg" }, `Excluída em ${dataHora(i.excluida_em)}`, h("br"),
          dias === 1 ? "Sai da aplicação em 1 dia" : `Sai da aplicação em ${dias} dias`),
          h("div", { class: "acoes" }, h("button", { class: "botao pequeno", onclick: ev => restaurarIdeia(i, ev.currentTarget) }, "Restaurar"))));
    }));
}

function botaoExcluir(i) {
  return h("button", { class: "botao pequeno excluir", title: "Tira a ideia da lista. A sua galeria não muda.",
    onclick: ev => excluirIdeia(i, ev.currentTarget) }, "Excluir");
}

async function enviarChave(rota, chave) {
  const r = await api(rota, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chave }) });
  const corpo = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(corpo.erro || `Erro ${r.status}`);
  return corpo;
}

async function excluirIdeia(i, botao) {
  const nome = i.origem === "PASTA" ? `"${i.nome_base}"` : `${i.linha}`;
  if (!confirm(`Excluir a ideia ${nome}? Ela fica ${dados.dias_excluidas} dias na aba Excluídas, onde dá para restaurar. A sua galeria não muda.`)) return;
  document.getElementById("erro").replaceChildren();
  botao.disabled = true;
  try {
    await salvarPendentes();
    const excluida = await enviarChave("/api/excluir", i.chave);
    dados.ideias = dados.ideias.filter(x => x.chave !== i.chave);
    dados.excluidas = [excluida, ...dados.excluidas.filter(x => x.chave !== i.chave)];
    render();
  } catch (e) {
    botao.disabled = false;
    mostrarErro("Não consegui excluir. " + e.message);
  }
}

async function restaurarIdeia(i, botao) {
  botao.disabled = true;
  try {
    await enviarChave("/api/restaurar", i.chave);
  } catch (e) {
    botao.disabled = false;
    mostrarErro("Não consegui restaurar. " + e.message);
    return;
  }
  await carregar();
}

// entrar numa lista a partir do início cria um passo no histórico: o botão voltar do celular volta ao início
function irParaAba(id) {
  if (abaAtual === "inicio" && id !== "inicio") history.pushState({ doInicio: true }, "", "#" + id);
  else history.replaceState(history.state, "", "#" + id);
  const mudouTela = telaDe(id) !== telaDe(abaAtual);
  abaAtual = id;
  render();
  if (mudouTela) scrollTo(0, 0);
}
const telaDe = id => id === "inicio" ? id : "edicoes";
addEventListener("popstate", () => {
  document.querySelectorAll("dialog[open]").forEach(d => d.close());
  abaAtual = doEndereco();
  if (dados) render();
});
document.getElementById("voltar-inicio").addEventListener("click", () => {
  if (history.state && history.state.doInicio) history.back(); else irParaAba("inicio");
});
document.getElementById("ver-prontas").addEventListener("click", () => irParaAba("prontas"));
document.getElementById("ver-edicoes").addEventListener("click", () => {
  const g = grupos();
  irParaAba(["editar", "processadas", "aprovar"].find(a => g[a].length) || "editar");
});
document.getElementById("colar-chave").addEventListener("click", () => document.getElementById("abrir-config").click());

function renderInicio(g) {
  const esperando = g.aprovar.length, fazendo = g.processadas.length;
  document.getElementById("resumo-edicoes").textContent = [
    g.editar.length && `${g.editar.length} para editar`, esperando && `${esperando} para aprovar`,
    fazendo && `${fazendo} em andamento`, g.incompletas.length && `${g.incompletas.length} sem vídeo`,
  ].filter(Boolean).join(" · ") || "Nenhuma edição no momento";
  const n = g.prontas.length;
  document.getElementById("resumo-prontas").textContent = n ? `${n} ${n === 1 ? "vídeo pronto" : "vídeos prontos"}` : "Nenhum vídeo pronto ainda";
  document.getElementById("aviso-chave").hidden = abaAtual !== "inicio" || dados.ia_configurada;
  document.getElementById("aviso-ia").textContent = avisoConvite();
  document.getElementById("colar-chave").hidden = !!(dados.convite && (dados.convite.restam || dados.convite.carregando));
}

function renderAbas() {
  const g = grupos();
  document.body.dataset.tela = telaDe(abaAtual);
  document.getElementById("titulo-tela").textContent = (OUTRAS.find(a => a.id === abaAtual) || { nome: "Edições" }).nome;
  renderInicio(g);
  document.getElementById("outras-listas").replaceChildren(...OUTRAS.filter(a => a.id !== abaAtual && g[a.id].length).map(a =>
    h("button", { class: "link", onclick: () => irParaAba(a.id) }, `${a.nome} (${g[a.id].length})`)));
  document.getElementById("abas").replaceChildren(...ABAS.map(a =>
    h("button", { class: "aba" + (a.id === abaAtual ? " ativa" : ""), onclick: () => irParaAba(a.id) },
      a.nome, h("span", { class: "qtd" }, String(g[a.id].length)))));
  const caixaAbas = document.getElementById("abas"), ativa = caixaAbas.querySelector(".ativa");   // no celular as abas rolam para o lado
  if (ativa) caixaAbas.scrollLeft = ativa.offsetLeft - caixaAbas.offsetLeft - (caixaAbas.clientWidth - ativa.offsetWidth) / 2;
  atualizarBotaoEditar();
  return g;
}

function render() {
  const g = renderAbas();
  const conteudo = document.getElementById("conteudo");
  // terminou a edição: o resumo dela some na próxima mudança de tela, para não mostrar números antigos
  if (!dados.ideias.some(i => i.status === "EDITANDO")) document.getElementById("progresso-edicao").hidden = true;
  if (abaAtual === "inicio") { conteudo.replaceChildren(); return; }
  const corpo = { editar: renderEditar, incompletas: renderIncompletas, processadas: renderProcessadas, aprovar: renderAprovar, prontas: renderProntas,
    excluidas: renderExcluidas }[abaAtual](g[abaAtual]);
  conteudo.replaceChildren(corpo);
  atualizarBarraAprovar();
}

// ---------- Editar em massa: vídeo final (trecho + frase + áudio) ----------
const ETAPA_EDICAO = { fila: "Na fila", editando: "Gerando o vídeo" };
const dataHora = iso => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)} às ${iso.slice(11, 16)}` : "";
const NOME_POSICAO = () => Object.fromEntries(dados.posicoes || []);
const NOME_AUDIO = () => Object.fromEntries(dados.audios || []);
const nomeEstilo = id => ((dados.estilos || []).find(e => e.id === id) || {}).nome || id;
let pulados = [];

// frase que está no campo agora (mesmo antes de salvar)
function fraseDaTela(i) {
  const ctx = contextos.get(i.chave);
  return ctx && ctx.campo && ctx.campo.isConnected ? ctx.campo.value : (i.frase_final || "");
}

function porQueNaoEdita(i) {
  if (!i.corte || i.corte.situacao !== "pronto") return "o trecho do vídeo ainda está sendo analisado";
  if (!fraseDaTela(i).trim()) return "falta a frase final";
  return "";
}

function prontaParaEditar(i) { return i.status === "NOVO" && !porQueNaoEdita(i); }

function atualizarBotaoEditar() {
  const botao = document.getElementById("editar-massa");
  if (!dados) return;
  const novas = dados.ideias.filter(i => i.status === "NOVO");
  const prontas = novas.filter(prontaParaEditar);
  botao.disabled = !prontas.length;
  botao.hidden = abaAtual !== "editar" || !novas.length;
  botao.querySelector("span").textContent = prontas.length ? `Editar em massa (${prontas.length})` : "Editar em massa";
  const faltam = novas.length - prontas.length;
  botao.title = !novas.length ? "Nenhum vídeo para editar"
    : prontas.length ? "Abre a lista para conferir e escolher quais vídeos editar"
      + (faltam ? ` (${faltam} ainda sem trecho analisado ou sem frase)` : "")
    : "Aguardando a análise do trecho dos vídeos";
}

async function editarEmMassa(chaves = null) {
  const botao = document.getElementById("editar-massa");
  botao.disabled = true;
  try {
    await salvarPendentes();
    const r = await api("/api/editar", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(chaves ? { chaves } : {}) });
    if (!r.ok) throw new Error(`Erro ${r.status}`);
    const res = await r.json();
    pulados = res.pulados;
    for (const chave of res.enfileirados) {
      const i = dados.ideias.find(x => x.chave === chave);
      if (i) { i.status = "EDITANDO"; i.edicao = { ...(i.edicao || {}), etapa: "fila", progresso: 0, erro: "" }; }
    }
    if (res.enfileirados.length && !grupos().editar.length) irParaAba("processadas"); else render();
    if (!res.enfileirados.length && res.pulados.length) {
      document.getElementById("erro").replaceChildren(h("div", { class: "aviso-erro" }, "Não deu para editar: ",
        res.pulados.map(p => `${p.rotulo.replace(/"/g, "")} (${p.motivo})`).join("; "), "."));
    }
    acompanharEdicao(true);
  } catch (e) {
    document.getElementById("erro").replaceChildren(h("div", { class: "aviso-erro" },
      "Não consegui começar a edição. ", e.message, " Recarregue a página e tente de novo."));
    atualizarBotaoEditar();
  }
}
// janela de confirmação: lista os vídeos, todos marcados; ela desmarca o que não for editar agora
const janelaEdicao = document.getElementById("confirmar-edicao");
const listaEdicao = document.getElementById("lista-edicao");
const botaoConfirmar = document.getElementById("confirmar-edicao-botao");

function contarMarcados() {
  const caixas = [...listaEdicao.querySelectorAll("input:not(:disabled)")];
  const n = caixas.filter(c => c.checked).length;
  botaoConfirmar.disabled = !n;
  botaoConfirmar.textContent = n ? `Editar ${n} ${n === 1 ? "vídeo" : "vídeos"}` : "Nenhum vídeo marcado";
  document.getElementById("contagem-edicao").textContent = `${n} de ${caixas.length} marcados`;
  for (const c of caixas) c.closest(".item-edicao").classList.toggle("desmarcado", !c.checked);
}

function itemEdicao(i) {
  const motivo = porQueNaoEdita(i);
  const c = i.corte || {};
  const frase = fraseDaTela(i);
  const caixa = h("input", { type: "checkbox", value: i.chave });
  caixa.checked = !motivo;
  caixa.disabled = !!motivo;
  caixa.addEventListener("change", contarMarcados);
  const capa = h("img", { alt: "", src: urlPrevia({ video: i.video && i.video.id, estilo: i.estilo, frase,
    posicao: i.posicao, tempo: tempoPrevia(i) }) });
  const det = [nomeEstilo(i.estilo), NOME_POSICAO()[i.posicao], NOME_AUDIO()[i.audio]].filter(Boolean).join(" · ");
  return h("label", { class: "item-edicao" + (motivo ? " indisponivel" : "") }, caixa, capa,
    h("div", {},
      h("div", { class: "rotulo" }, i.origem === "PASTA" ? `Par ${i.nome_base}` : `Ideia ${i.linha}`),
      h("div", { class: "frase" }, frase || "—"),
      h("div", { class: "det" }, det, c.situacao === "pronto"
        ? [h("br"), `Trecho: ${num(c.inicio)} s → ${num(c.inicio + c.duracao)} s (${num(c.duracao)} s)`] : null),
      motivo ? h("div", { class: "motivo" }, `Fica de fora: ${motivo}.`) : null));
}

async function abrirConfirmacao() {
  await salvarPendentes();
  listaEdicao.replaceChildren(...dados.ideias.filter(i => i.status === "NOVO").map(itemEdicao));
  contarMarcados();
  janelaEdicao.showModal();
}
document.getElementById("editar-massa").addEventListener("click", abrirConfirmacao);
document.getElementById("marcar-todos").addEventListener("click", () => {
  listaEdicao.querySelectorAll("input:not(:disabled)").forEach(c => { c.checked = true; }); contarMarcados();
});
document.getElementById("desmarcar-todos").addEventListener("click", () => {
  listaEdicao.querySelectorAll("input:not(:disabled)").forEach(c => { c.checked = false; }); contarMarcados();
});
for (const id of ["cancelar-edicao", "cancelar-edicao-topo"]) document.getElementById(id).addEventListener("click", () => janelaEdicao.close());
botaoConfirmar.addEventListener("click", () => {
  const chaves = [...listaEdicao.querySelectorAll("input:checked:not(:disabled)")].map(c => c.value);
  janelaEdicao.close();
  if (chaves.length) editarEmMassa(chaves);
});

// pergunta o andamento a cada segundo enquanto houver vídeo na fila
let timerEdicao = null;
function acompanharEdicao(agora = false) {
  clearTimeout(timerEdicao);
  timerEdicao = setTimeout(async () => {
    let ativa = true;
    try {
      const r = await api("/api/edicao");
      const res = await r.json();
      ativa = res.ativa;
      let mudouGrupo = false;
      for (const [chave, v] of Object.entries(res.videos)) {
        const i = dados.ideias.find(x => x.chave === chave);
        if (!i) continue;
        const { status, ...novo } = v;   // mesmas chaves, na mesma ordem, de i.edicao
        if (i.status === status && JSON.stringify(novo) === JSON.stringify(i.edicao)) continue;
        if (i.status !== status) mudouGrupo = true;
        i.status = status;
        i.edicao = novo;
        if (["processadas", "aprovar"].includes(abaAtual)) {
          const fica = (abaAtual === "aprovar" ? ["AGUARDANDO_APROVACAO"] : EM_ANDAMENTO).includes(status);
          const tr = document.querySelector(`tr[data-proc="${CSS.escape(chave)}"]`);
          if (tr && fica) tr.replaceWith(linhaProcessada(i));
          else if (tr) tr.remove();   // foi para outra aba
          else if (fica && abaAtual === "aprovar") {   // chegou mais um: entra no fim, sem interromper o vídeo que está tocando
            const corpo = document.querySelector("#conteudo tbody");
            if (corpo) corpo.append(linhaProcessada(i));
          }
        }
      }
      if (mudouGrupo) {
        const g = renderAbas();
        const semTabela = !document.querySelector("#conteudo tbody tr");
        if (abaAtual === "processadas" && !g.processadas.length) irParaAba(g.aprovar.length ? "aprovar" : "prontas");   // terminou: mostra o resultado
        else if (abaAtual === "prontas" || (abaAtual !== "inicio" && semTabela)) render();
        else if (abaAtual === "aprovar") atualizarBarraAprovar();
      }
      painelEdicao(res);
    } catch { /* tenta de novo no próximo ciclo */ }
    if (ativa) acompanharEdicao();
  }, agora ? 0 : 1000);
}

function painelEdicao(res) {
  const painel = document.getElementById("progresso-edicao");
  if (!res.lote.length) { painel.hidden = true; return; }
  const itens = res.lote.filter(c => res.videos[c]).map(c => ({ chave: c, ...res.videos[c] }));
  const feitos = itens.filter(v => ["pronto", "erro"].includes(v.etapa));
  const erros = itens.filter(v => v.etapa === "erro").length;
  const frac = itens.reduce((s, v) => s + (["pronto", "erro"].includes(v.etapa) ? 1 : v.etapa === "editando" ? v.progresso / 100 : 0), 0) / itens.length;
  const atual = itens.find(v => ["baixando", "editando"].includes(v.etapa));
  const rotulo = c => ((dados.ideias.find(x => x.chave === c) || {}).rotulo || "").replace(/"/g, "");
  let texto, detalhe = `${Math.round(frac * 100)}%`;
  if (res.edicao_ativa) {
    texto = `Editando ${Math.min(feitos.length + 1, itens.length)} de ${itens.length}`
      + (atual ? ` · ${rotulo(atual.chave)} · ${ETAPA_EDICAO[atual.etapa].toLowerCase()}${atual.etapa === "baixando" ? ` ${atual.progresso}%` : ""}` : "");
  } else {
    const ok = feitos.length - erros;
    const esperando = itens.filter(v => v.status === "AGUARDANDO_APROVACAO").length;
    texto = `Edição concluída: ${ok} ${ok === 1 ? "vídeo pronto" : "vídeos prontos"}` + (erros ? `, ${erros} com erro` : "") + (
      !esperando ? (ok ? (ok === 1 ? ". Já está" : ". Já estão") + " na aba Prontos." : ".")
      : esperando === 1 ? ". 1 vídeo esperando a sua aprovação na aba Para aprovar."
      : `. ${esperando} vídeos esperando a sua aprovação na aba Para aprovar.`);
    detalhe = "";
  }
  // na aba Para aprovar, a barra de aprovação já diz a mesma coisa
  if (!res.edicao_ativa && !erros && !pulados.length && abaAtual === "aprovar") { painel.hidden = true; return; }
  painel.replaceChildren(
    h("div", { class: "linha" }, h("span", {}, texto), h("span", {}, detalhe)),
    h("div", { class: "barra-progresso" }, h("i", { style: `width:${frac * 100}%` })),
    ...(pulados.length ? [h("div", { class: "pulados" }, "Ficaram de fora: ",
      pulados.map(p => `${p.rotulo.replace(/"/g, "")} (${p.motivo})`).join("; "), ".")] : []));
  painel.hidden = false;
}

function linhaProcessada(i) {
  const e = i.edicao || {};
  const r = e.resultado;
  const escolhas = r || e.pedido || { frase: i.frase_final, estilo: i.estilo, posicao: i.posicao, audio: i.audio,
    inicio: i.corte && i.corte.inicio, duracao: i.corte && i.corte.duracao };
  const urlFinal = r ? `/api/resultado?chave=${encodeURIComponent(i.chave)}&v=${encodeURIComponent(r.gerado_em)}` : "";

  const video = r && i.status !== "ERRO"
    ? h("video", { class: "video-final", src: urlFinal, controls: "", preload: "none", playsinline: "",
        poster: r.video_id ? urlPrevia({ video: r.video_id, estilo: r.estilo, frase: r.frase, posicao: r.posicao,
          tempo: (r.inicio + r.duracao / 2).toFixed(1) }) : null })
    : h("div", { class: "video-espera" }, i.status === "EDITANDO"
      ? [h("span", { class: "spinner" }), h("br"), ETAPA_EDICAO[e.etapa] || "Na fila"]
      : "Sem vídeo gerado");

  const detalhes = [nomeEstilo(escolhas.estilo), NOME_POSICAO()[escolhas.posicao], NOME_AUDIO()[escolhas.audio]].filter(Boolean).join(" · ");
  const trecho = escolhas.inicio != null ? `Trecho: ${num(escolhas.inicio)} s → ${num(escolhas.inicio + escolhas.duracao)} s (${num(escolhas.duracao)} s)` : "";

  const situacao = [h("span", { class: `selo ${i.status}` }, SITUACAO[i.status] || i.status)];
  if (i.status === "EDITANDO") {
    const pct = e.etapa === "editando" || e.etapa === "baixando" ? e.progresso : 0;
    situacao.push(h("div", { class: "situacao-msg" }, `${ETAPA_EDICAO[e.etapa] || "Na fila"}${pct ? ` · ${pct}%` : ""}`),
      h("div", { class: "barra-progresso mini" }, h("i", { style: `width:${e.etapa === "editando" ? pct : 0}%` })));
  } else if (i.status === "ERRO") {
    situacao.push(h("div", { class: "situacao-msg erro" }, e.erro || "Erro na edição."),
      h("div", { class: "acoes" },
        h("button", { class: "botao pequeno principal", onclick: () => editarEmMassa([i.chave]) }, "Tentar de novo"),
        h("button", { class: "botao pequeno", onclick: () => voltarParaEditar(i.chave) }, "Voltar para editar"),
        botaoExcluir(i)));
  } else if (i.status === "PRONTO") {
    situacao.push(h("div", { class: "situacao-msg" }, `Aprovado em ${dataHora(e.aprovado_em)}`, h("br"), (r && r.arquivo) || ""),
      h("div", { class: "acoes" }, botoesSalvar(i),
        h("button", { class: "botao pequeno", onclick: () => abrirVideoFinal(i, urlFinal) }, "Ver grande"),
        h("button", { class: "botao pequeno excluir", onclick: () => apagarPronto(i) }, "Apagar")));
  } else if (r) {
    const hora = (r.gerado_em || "").slice(11, 16);
    situacao.push(h("div", { class: "situacao-msg" }, "Assista ao vídeo. Se estiver bom, clique em Aprovar para salvar no aparelho."));
    situacao.push(h("div", { class: "situacao-msg" }, `Gerado às ${hora} · ${mb(r.tamanho)}`, h("br"), r.arquivo),
      h("div", { class: "acoes" },
        h("button", { class: "botao pequeno principal", onclick: () => aprovar([i.chave]) }, "Aprovar"),
        h("button", { class: "botao pequeno", onclick: () => abrirVideoFinal(i, urlFinal) }, "Ver grande"),
        h("button", { class: "botao pequeno", title: "Volta para a aba Para editar com as escolhas atuais. O vídeo novo substitui este.",
          onclick: () => voltarParaEditar(i.chave) }, "Editar de novo"),
        botaoExcluir(i)));
  }
  return h("tr", { "data-proc": i.chave }, celulaOrigem(i), h("td", {}, video),
    h("td", {}, h("div", { class: "frase-original" }, escolhas.frase || "—"),
      h("div", { class: "detalhes" }, detalhes, trecho ? [h("br"), trecho] : null)),
    h("td", {}, situacao));
}

function mostrarErro(texto) {
  document.getElementById("erro").replaceChildren(h("div", { class: "aviso-erro" }, texto));
}

async function aprovar(chaves) {
  document.getElementById("erro").replaceChildren();
  let res;
  try {
    const r = await api("/api/aprovar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chaves }) });
    if (!r.ok) throw new Error();
    res = await r.json();
  } catch {
    mostrarErro("Não consegui aprovar. Recarregue a página e tente de novo.");
    return;
  }
  if (res.enviados.length) await salvarNoAparelho(res.enviados);
  await carregar();
  if (!grupos().aprovar.length) irParaAba("prontas");
  if (res.pulados.length) mostrarErro("Não deu para aprovar: " + res.pulados.map(p => p.motivo).join("; ") + ".");
}

// ---------- salvar e compartilhar ----------
const ehIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const ehCelular = ehIOS || /Android/.test(navigator.userAgent);
function podeCompartilhar(arquivos) {
  try { return !!(navigator.canShare && navigator.canShare({ files: arquivos })); } catch { return false; }
}
const COMPARTILHA = podeCompartilhar([new File([new Uint8Array(1)], "x.mp4", { type: "video/mp4" })]);

async function compartilhar(arquivos) {
  try { await navigator.share({ files: arquivos }); }
  catch (e) {
    if (e.name === "AbortError") return;
    log(`compartilhar: ${e.name} ${e.message}`);
    mostrarErro('O menu de salvar não abriu. Na aba Prontos, toque em "Salvar" para tentar de novo.');
  }
}
function baixar(arquivo) {
  const url = URL.createObjectURL(arquivo);
  const a = h("a", { href: url, download: arquivo.name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// iPhone: só o menu do aparelho leva o vídeo para o app Fotos ("Salvar vídeo"). Android e computador: Downloads.
async function salvarNoAparelho(chaves) {
  try {
    const arquivos = await Promise.all(chaves.map(arquivoPronto));
    if (ehIOS && podeCompartilhar(arquivos)) { await compartilhar(arquivos); return; }
    for (const a of arquivos) { baixar(a); await new Promise(r => setTimeout(r, 400)); }
  } catch (e) { mostrarErro("Não consegui salvar o vídeo. " + e.message); }
}
function botoesSalvar(i) {
  return [
    h("button", { class: "botao pequeno principal", title: ehIOS ? 'No menu, toque em "Salvar vídeo"' : "Vai para a pasta Downloads",
      onclick: () => salvarNoAparelho([i.chave]) }, ehCelular ? "Salvar no celular" : "Baixar vídeo"),
    COMPARTILHA && !ehIOS ? h("button", { class: "botao pequeno", onclick: async () => compartilhar([await arquivoPronto(i.chave)]) }, "Compartilhar") : null,
  ];
}
async function apagarPronto(i) {
  if (!confirm("Apagar este vídeo do aplicativo? O que você já salvou no aparelho continua lá.")) return;
  await enviarChave("/api/apagar", i.chave);
  carregar();
}

async function voltarParaEditar(chave) {
  const r = await api("/api/edicao/voltar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chave }) });
  if (!r.ok) return;
  await carregar();   // a ideia volta para "Para editar"
  irParaAba("editar");
  const tr = document.querySelector(`tr[data-chave="${CSS.escape(chave)}"]`);
  if (tr) {
    tr.scrollIntoView({ block: "center" });
    tr.classList.add("realce");
    setTimeout(() => tr.classList.remove("realce"), 2500);
  }
}

// ---------- ampliar print ou prévia ----------
const lightbox = document.getElementById("lightbox");
function ampliarUrl(url, legenda = "") {
  lightbox.querySelector("img").removeAttribute("src");
  ligar(lightbox.querySelector("img"), "src", url);
  const p = lightbox.querySelector(".legenda");
  p.textContent = legenda;
  p.hidden = !legenda;
  lightbox.showModal();
}
function ampliar(id) { ampliarUrl(`/api/miniatura/${id}?t=g`); }
lightbox.addEventListener("click", () => lightbox.close());

// ---------- janela Estilos ----------
const janelaEstilos = document.getElementById("estilos");
const FRASE_EXEMPLO = "Essa frase é apenas um teste para você saber como ela vai ficar por cima do seu vídeo";
let infoEstilos = null;
const previasGaleria = new Map();   // id do estilo → <img>
let posicaoTeste = "meio";

function videoExemplo() {
  if (!dados) return null;
  const i = dados.ideias.find(x => x.status === "NOVO" && x.video) || dados.ideias.find(x => x.video);
  return i ? i : null;
}

function atualizarGaleria() {
  const frase = document.getElementById("frase-teste").value;
  const exemplo = videoExemplo();
  for (const [id, img] of previasGaleria) {
    ligar(img, "src", urlPrevia({ video: exemplo && exemplo.video.id, estilo: id, frase, posicao: posicaoTeste, t: "g", tempo: exemplo && tempoPrevia(exemplo) }));
  }
}

async function abrirEstilos(recarregar = false) {
  if (!recarregar) {
    janelaEstilos.showModal();
    listaPrints.replaceChildren();
  }
  resultado("resultado-estilos", "");
  const campo = document.getElementById("frase-teste");
  if (!campo.value.trim()) campo.value = FRASE_EXEMPLO;
  const r = await api("/api/estilos");
  infoEstilos = await r.json();
  document.getElementById("posicao-teste").replaceChildren(
    grupoOpcoes("Posição", infoEstilos.posicoes, posicaoTeste, valor => { posicaoTeste = valor; atualizarGaleria(); }, true));
  previasGaleria.clear();
  const radios = [];
  const cartoes = infoEstilos.estilos.map((e, n) => {
    const previa = h("img", { alt: `Prévia do estilo ${e.nome}` });
    previasGaleria.set(e.id, previa);
    const radio = h("input", { type: "radio", name: "estilo-padrao", value: e.id });
    radio.checked = e.id === infoEstilos.padrao;
    radios.push(radio);
    const cartao = h("div", { class: "cartao-estilo" + (radio.checked ? " padrao" : ""), "data-id": e.id },
      h("div", { class: "numero" }, e.novo ? `Estilo ${n + 1} · fonte ${e.familia || ""}` : `Estilo ${n + 1}`),
      h("div", { class: "par-imagens" },
        !e.referencia_id ? null : h("figure", {},
          h("button", { title: "Ampliar o print de referência", onclick: () => ampliar(e.referencia_id) },
            h("img", { src: `/api/miniatura/${e.referencia_id}?t=g`, alt: "Print de referência" })),
          h("figcaption", {}, "Referência")),
        h("figure", {},
          h("button", { title: "Ampliar a prévia (mostra a faixa segura)", onclick: () => ampliarUrl(previa.dataset.rota + "&guia=1", LEGENDA_GUIA) }, previa),
          h("figcaption", {}, "Como fica"))),
      h("input", { type: "text", value: e.nome, placeholder: e.nome_padrao, maxlength: "40", "data-nome": e.id }),
      h("div", { class: "descricao" }, e.descricao),
      h("label", { class: "radio" }, radio, "Já vem escolhido nos vídeos"),
      e.novo ? seletorFonte(e) : null,
      e.novo ? h("button", { class: "botao pequeno apagar", type: "button", onclick: () => apagarEstilo(e) }, "Apagar estilo") : null);
    radio.addEventListener("change", () => {
      document.querySelectorAll(".cartao-estilo").forEach(c => c.classList.toggle("padrao", c.dataset.id === radio.value));
    });
    return cartao;
  });
  document.getElementById("galeria").replaceChildren(...cartoes);
  atualizarGaleria();
}

let timerGaleria = null;
document.getElementById("frase-teste").addEventListener("input", () => {
  clearTimeout(timerGaleria);
  timerGaleria = setTimeout(atualizarGaleria, 350);
});
document.getElementById("abrir-estilos").addEventListener("click", () => abrirEstilos());

// ---------- nova ideia: frase + vídeo (planilha) ou print + vídeo (pasta de pares) ----------
const janelaNova = document.getElementById("nova-ideia");
const $n = id => document.getElementById(id);
let tipoNova = "planilha", enviandoNova = false;

function mostrarTipoNova(tipo) {
  tipoNova = tipo;
  janelaNova.querySelectorAll(".opcao-tipo").forEach(b => b.classList.toggle("ativa", b.dataset.tipo === tipo));
  janelaNova.querySelectorAll("[data-para]").forEach(el => { el.hidden = el.dataset.para !== tipo; });
}
janelaNova.querySelectorAll(".opcao-tipo").forEach(b => b.addEventListener("click", () => mostrarTipoNova(b.dataset.tipo)));
$n("abrir-nova").addEventListener("click", () => {
  if (!enviandoNova) { $n("resultado-nova").textContent = ""; $n("resultado-nova").className = "resultado"; }
  janelaNova.showModal();
});
$n("fechar-nova").addEventListener("click", () => janelaNova.close());
$n("escolher-imagem-nova").addEventListener("click", () => $n("arquivo-imagem-nova").click());
$n("escolher-video-nova").addEventListener("click", () => $n("arquivo-video-nova").click());
$n("arquivo-imagem-nova").addEventListener("change", e => {
  const f = e.target.files[0], img = $n("previa-imagem-nova");
  if (img.src) URL.revokeObjectURL(img.src);
  img.hidden = !f; if (f) img.src = URL.createObjectURL(f);
  $n("nome-imagem-nova").textContent = f ? `${f.name} · ${mb(f.size)}` : "nenhum print escolhido";
});
$n("arquivo-video-nova").addEventListener("change", e => {
  const f = e.target.files[0];
  $n("nome-video-nova").textContent = f ? `${f.name} · ${mb(f.size)}` : "nenhum vídeo escolhido";
});
$n("nova-nome").addEventListener("input", e => {
  const base = e.target.value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").match(/[A-Za-z0-9]+/g);
  const nome = base ? base.slice(0, 6).join("_").toUpperCase() : "";
  $n("ajuda-nome").textContent = nome ? `Aparece como ${nome}` : "Serve para você reconhecer o par na lista.";
});

function andamentoNova(texto, pct) {
  const caixa = $n("andamento-nova");
  caixa.hidden = false;
  caixa.querySelector("i").style.width = `${pct}%`;
  caixa.querySelector("span").textContent = texto;
}
function resultadoNova(texto, ok) {
  const r = $n("resultado-nova");
  r.textContent = texto; r.className = "resultado " + (ok ? "ok" : "falha");
}
function fimNova() { enviandoNova = false; $n("enviar-nova").disabled = false; }

$n("enviar-nova").addEventListener("click", async () => {
  if (enviandoNova) return;
  const frase = $n("nova-frase").value.trim(), nome = $n("nova-nome").value.trim();
  const video = $n("arquivo-video-nova").files[0], imagem = $n("arquivo-imagem-nova").files[0];
  const falta = tipoNova === "planilha" ? (!frase ? "Escreva a frase." : !video ? "Escolha o vídeo." : "")
    : (!nome ? "Dê um nome curto para o par." : !imagem ? "Escolha o print." : !video ? "Escolha o vídeo." : "");
  if (falta) { resultadoNova(falta, false); return; }
  const dados = new FormData();
  dados.append("tipo", tipoNova);
  if (tipoNova === "planilha") dados.append("frase", frase);
  else { dados.append("nome_par", nome); dados.append("imagem", imagem); }
  dados.append("video", video);

  enviandoNova = true; $n("enviar-nova").disabled = true; resultadoNova("", true);
  andamentoNova("Guardando o vídeo neste aparelho…", 40);
  const r = await api("/api/nova-ideia", { method: "POST", body: dados });
  const s = await r.json();
  if (!r.ok) { resultadoNova(s.erro || "Não deu certo.", false); $n("andamento-nova").hidden = true; fimNova(); return; }
  andamentoNova("Guardado ✓", 100);
  resultadoNova(`Pronto! A ideia entrou como ${s.rotulo} e já aparece em "Para editar".`, true);
  $n("nova-frase").value = ""; $n("nova-nome").value = ""; $n("nova-nome").dispatchEvent(new Event("input"));
  for (const id of ["arquivo-imagem-nova", "arquivo-video-nova"]) { $n(id).value = ""; $n(id).dispatchEvent(new Event("change")); }
  fimNova();
  janelaNova.close();
  $n("andamento-nova").hidden = true;
  await carregar();
  irParaAba("editar");
});
document.getElementById("fechar-estilos").addEventListener("click", () => janelaEstilos.close());
document.getElementById("salvar-estilos").addEventListener("click", async () => {
  const nomes = {};
  document.querySelectorAll("[data-nome]").forEach(c => { nomes[c.dataset.nome] = c.value; });
  const marcado = document.querySelector("input[name=estilo-padrao]:checked");
  try {
    const r = await api("/api/estilos", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nomes, padrao: marcado ? marcado.value : null }),
    });
    if (!r.ok) throw new Error();
    const corpo = await r.json();
    corpo.estilos.forEach(e => { const c = document.querySelector(`[data-nome="${e.id}"]`); if (c) c.value = e.nome; });
    resultado("resultado-estilos", "Salvo. A tabela foi atualizada com os nomes novos.", true);
    carregar();
  } catch {
    resultado("resultado-estilos", "Não salvou. Recarregue a página.", false);
  }
});

// ---------- cadastrar estilos novos a partir de prints (um por vez, para mostrar o andamento) ----------
const caixaPrints = document.getElementById("novos-estilos");
const listaPrints = document.getElementById("andamento-prints");
let enviandoPrints = false;

async function enviarPrints(arquivos) {
  arquivos = [...arquivos].filter(a => /^image\//.test(a.type));
  if (!arquivos.length || enviandoPrints) return;
  enviandoPrints = true;
  listaPrints.replaceChildren();
  let criados = 0;
  for (const [n, arq] of arquivos.entries()) {
    const item = h("li", {}, `Lendo ${arq.name} (${n + 1} de ${arquivos.length})…`);
    listaPrints.append(item);
    try {
      const corpo = new FormData();
      corpo.append("print", arq);
      const r = await api("/api/estilos/print", { method: "POST", body: corpo });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro || "Não deu certo.");
      item.className = "ok";
      item.textContent = `${arq.name}: estilo "${j.nome}" cadastrado, fonte ${j.fonte}.` + (j.aviso ? " " + j.aviso : "");
      criados++;
    } catch (erro) {
      item.className = "falha";
      item.textContent = `${arq.name}: ${erro.message}`;
    }
  }
  enviandoPrints = false;
  if (criados) { versaoEstilos = Date.now(); await abrirEstilos(true); carregar(); }
}

// fonte de um estilo novo: as 3 candidatas da IA ou outra do Google Fonts digitada (sem custo de IA)
function seletorFonte(e) {
  const opcoes = [...new Set([e.familia, ...(e.fontes || [])].filter(Boolean))];
  const sel = h("select", { class: "seletor-fonte", title: "Trocar a fonte deste estilo" },
    opcoes.map(f => h("option", { value: f }, f)), h("option", { value: "__outra" }, "Outra fonte do Google Fonts…"));
  sel.value = e.familia;
  const aviso = h("span", { class: "resultado" });
  sel.addEventListener("change", async () => {
    let familia = sel.value;
    if (familia === "__outra") {
      familia = (prompt("Nome da fonte no Google Fonts (ex.: Lora, Bebas Neue):") || "").trim();
      if (!familia) { sel.value = e.familia; return; }
    }
    sel.disabled = true;
    aviso.className = "resultado"; aviso.textContent = "Baixando a fonte…";
    const r = await api("/api/estilos/fonte", { method: "POST", headers: { "Content-Type": "application/json" },
                                                   body: JSON.stringify({ id: e.id, familia }) });
    const j = await r.json().catch(() => ({}));
    sel.disabled = false;
    if (!r.ok) { aviso.className = "resultado falha"; aviso.textContent = j.erro || "Não deu certo."; sel.value = e.familia; return; }
    versaoEstilos = Date.now();
    await abrirEstilos(true);
    carregar();
  });
  return h("label", { class: "linha-fonte" }, "Fonte: ", sel, aviso);
}

async function apagarEstilo(e) {
  if (!confirm(`Apagar o estilo "${e.nome}"? Os vídeos que usavam esse estilo voltam para o estilo padrão.`)) return;
  const r = await api("/api/estilos/apagar", { method: "POST", headers: { "Content-Type": "application/json" },
                                                  body: JSON.stringify({ id: e.id }) });
  if (!r.ok) { resultado("resultado-estilos", "Não consegui apagar.", false); return; }
  versaoEstilos = Date.now();
  await abrirEstilos(true);
  carregar();
}

document.getElementById("escolher-prints").addEventListener("click", () => document.getElementById("arquivo-prints").click());
document.getElementById("arquivo-prints").addEventListener("change", ev => { enviarPrints(ev.target.files); ev.target.value = ""; });
caixaPrints.addEventListener("dragover", ev => { ev.preventDefault(); caixaPrints.classList.add("arrastando"); });
caixaPrints.addEventListener("dragleave", () => caixaPrints.classList.remove("arrastando"));
caixaPrints.addEventListener("drop", ev => { ev.preventDefault(); caixaPrints.classList.remove("arrastando"); enviarPrints(ev.dataTransfer.files); });



// ---------- problema ou ideia ----------
const janelaAviso = document.getElementById("aviso");
let tipoAviso = "problema";
function mensagemAviso() {
  return [`Vídeo Frase · ${tipoAviso === "ideia" ? "IDEIA" : "PROBLEMA"}`, "", document.getElementById("texto-aviso").value.trim() || "(sem descrição)", "",
    "--- dados técnicos ---",
    `Versão ${VERSAO} · tela ${screen.width}×${screen.height} · ${matchMedia("(display-mode: standalone)").matches ? "instalado" : "navegador"}`,
    navigator.userAgent, ...(tipoAviso === "ideia" ? [] : historico)].join("\n");
}
function atualizarAviso() {
  const txt = encodeURIComponent(mensagemAviso());
  const w = document.getElementById("aviso-whats"), m = document.getElementById("aviso-email");
  w.hidden = !CONTATO.whatsapp; m.hidden = !CONTATO.email;
  if (CONTATO.whatsapp) w.href = `https://wa.me/${CONTATO.whatsapp}?text=${txt}`;
  if (CONTATO.email) m.href = `mailto:${CONTATO.email}?subject=${encodeURIComponent("Vídeo Frase: " + tipoAviso)}&body=${txt}`;
}
document.getElementById("abrir-aviso").addEventListener("click", () => { resultado("resultado-aviso", ""); atualizarAviso(); janelaAviso.showModal(); });
document.getElementById("fechar-aviso").addEventListener("click", () => janelaAviso.close());
document.getElementById("texto-aviso").addEventListener("input", atualizarAviso);
document.querySelectorAll("#tipo-aviso button").forEach(b => b.addEventListener("click", () => {
  tipoAviso = b.dataset.tipo;
  document.querySelectorAll("#tipo-aviso button").forEach(x => x.classList.toggle("ativa", x === b));
  atualizarAviso();
}));
document.getElementById("aviso-copiar").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(mensagemAviso()); resultado("resultado-aviso", "Mensagem copiada.", true); }
  catch { resultado("resultado-aviso", "Não deu para copiar.", false); }
});
addEventListener("error", e => log(`ERRO: ${e.message}`));
addEventListener("unhandledrejection", e => log(`ERRO: ${(e.reason && e.reason.message) || e.reason}`));

// ---------- aparelho, outra aba aberta e ícone na tela inicial ----------
async function conferirAparelho() {
  let txt = "", bloqueia = false;
  if (/Instagram|FBAN|FBAV|TikTok|musical_ly/i.test(navigator.userAgent)) {
    txt = `Você abriu dentro de outro aplicativo, e aqui o vídeo pode não salvar. Abra este endereço no ${ehIOS ? "Safari" : "Chrome"}.`;
  } else if (!suportaEdicao()) {
    bloqueia = true;
    txt = ehIOS ? "Este iPhone precisa de uma versão mais nova do iOS para editar vídeos aqui. Atualize em Ajustes, Geral, Atualização de Software."
      : "Este navegador não edita vídeos. Abra este endereço no Chrome atualizado.";
  } else {
    try { if ((await escolherTamanho()).w < 1080) txt = "Neste aparelho os vídeos saem em qualidade menor (720p)."; }
    catch { bloqueia = true; txt = "Este aparelho não consegue gerar vídeos MP4. Tente em outro celular ou no computador."; }
  }
  if (navigator.locks) {
    const livre = await new Promise(ok => {
      navigator.locks.request("video-frase", { ifAvailable: true }, l => { ok(!!l); return l ? new Promise(() => {}) : null; });
    });
    if (!livre) txt = "O Vídeo Frase já está aberto em outra aba. Use uma só, para as escolhas não se misturarem.";
  }
  const caixa = document.getElementById("aviso-aparelho");
  caixa.textContent = txt; caixa.hidden = !txt;
  document.getElementById("abrir-nova").disabled = bloqueia;
}
let convite = null;
function oferecerInstalar(txt, comBotao) {
  if (localStorage.getItem("instalar-nao") || matchMedia("(display-mode: standalone)").matches || navigator.standalone) return;
  document.getElementById("instalar-texto").textContent = txt;
  document.getElementById("instalar-sim").hidden = !comBotao;
  document.getElementById("instalar").hidden = false;
}
addEventListener("beforeinstallprompt", e => { e.preventDefault(); convite = e; oferecerInstalar("Quer o Vídeo Frase na tela inicial, como um aplicativo?", true); });
document.getElementById("instalar-sim").addEventListener("click", () => { document.getElementById("instalar").hidden = true; if (convite) convite.prompt(); });
document.getElementById("instalar-nao").addEventListener("click", () => { localStorage.setItem("instalar-nao", "1"); document.getElementById("instalar").hidden = true; });
if (ehIOS && !/CriOS|FxiOS|Instagram|FBAN|FBAV/.test(navigator.userAgent)) oferecerInstalar('Para ter o ícone na tela inicial: toque em Compartilhar no Safari e depois em "Adicionar à Tela de Início".', false);
addEventListener("hashchange", () => { const id = conviteDoEndereco(); if (id && dados) conferirConvite(id); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && dados && dados.convite && dados.convite.codigo === "rede") conferirConvite(); });
const conviteNovo = conviteDoEndereco();
carregar().then(() => {
  conferirConvite(conviteNovo);
  for (const id of ["abrir-nova", "ver-edicoes", "ver-prontas", "abrir-estilos", "abrir-config", "abrir-aviso"]) document.getElementById(id).disabled = false;
  conferirAparelho();   // demora alguns segundos; apaga o Nova ideia se o aparelho não conseguir editar
  if (location.hash === "#estilos") abrirEstilos();
});
