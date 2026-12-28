// IA (Claude), com os mesmos pedidos e regras da aplicação do PC (vfa/ia.py).
// A chave é a que a pessoa cola em Configurações: fica só neste aparelho e vai direto para a Anthropic.
export const MODELO = 'claude-opus-5-5';
const API = 'https://api.anthropic.com/v1';

export const REGRAS_PADRAO = `Público: mães e famílias que acompanham conteúdo de maternidade e rotina com crianças.
Tom: coloquial, leve e próximo, como uma mãe conversando com outra. Nada de tom de propaganda.
Tamanho: no máximo 90 caracteres. A frase precisa ser lida em poucos segundos na tela.
Objetivo: gerar identificação imediata ("isso sou eu") e vontade de salvar ou mandar para alguém.
Mantenha a ideia central da frase original; melhore a leitura, o ritmo e o impacto.
Quando pedirem outra, a nova frase deve ser bem diferente das já sugeridas (por exemplo: mais direta, mais emotiva ou com humor leve).
Sem emoji, sem hashtags, sem aspas e sem ponto final.
Evite clichês de autoajuda e palavras difíceis.`;

export class ErroIA extends Error {}

async function chamar(chave, caminho, corpo) {
  if (!chave) throw new ErroIA('Nenhuma chave da IA encontrada. Cadastre em Configurações.');
  let r;
  for (let tentativa = 0; ; tentativa++) {
    try {
      r = await fetch(API + caminho, {
        method: corpo ? 'POST' : 'GET',
        headers: {
          'x-api-key': chave, 'anthropic-version': '2023-06-01', 'content-type': 'application/json',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: corpo ? JSON.stringify(corpo) : undefined,
        signal: AbortSignal.timeout?.(180000),
      });
    } catch {
      throw new ErroIA('Sem conexão com a IA. Confira a internet.');
    }
    if (r.status < 500 || tentativa >= 2) break;
    await new Promise((ok) => setTimeout(ok, 1000 * 2 ** tentativa));
  }
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  const msg = j.error?.message || '';
  if (r.status === 401) throw new ErroIA('A chave da IA não foi aceita. Confira se copiou a chave inteira.');
  if (r.status === 403) throw new ErroIA('A chave da IA não tem permissão para este modelo.');
  if (r.status === 429) throw new ErroIA('Muitos pedidos seguidos para a IA. Espere um minuto e tente de novo.');
  if (r.status === 400 && /credit balance/i.test(msg)) throw new ErroIA('A conta da IA está sem créditos. Coloque créditos em platform.claude.com → Billing.');
  if (r.status >= 500) throw new ErroIA(`A IA está instável agora (erro ${r.status}). Tente de novo em instantes.`);
  throw new ErroIA(`A IA recusou o pedido: ${msg || r.status}`);
}

export async function testar(chave) {
  const m = await chamar(chave, `/models/${MODELO}`);
  return `Chave funcionando. Modelo disponível: ${m.display_name}.`;
}

/** Imagem menor = menos custo. Devolve o JPEG em base64 e o tamanho. */
async function reduzir(blob, lado) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return { dados: c.toDataURL('image/jpeg', 0.85).split(',')[1], largura: c.width, altura: c.height };
  } catch {
    throw new ErroIA('Não consegui abrir essa imagem.');
  } finally { URL.revokeObjectURL(url); }
}
const bloco = (img) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img.dados } });

async function pedir(chave, corpo, recusa) {
  const r = await chamar(chave, '/messages', { model: MODELO, ...corpo });
  if (r.stop_reason === 'refusal') throw new ErroIA(recusa);
  if (r.stop_reason === 'max_tokens') throw new ErroIA('A resposta da IA ficou incompleta. Tente de novo.');
  try {
    return JSON.parse(r.content.find((b) => b.type === 'text').text);
  } catch { throw new ErroIA('A IA respondeu num formato inesperado. Tente de novo.'); }
}
const objeto = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const texto = (description) => (description ? { type: 'string', description } : { type: 'string' });

export async function lerFrase(chave, print) {
  const j = await pedir(chave, {
    max_tokens: 4000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: objeto({ frase_lida: texto() }) } },
    messages: [{ role: 'user', content: [bloco(await reduzir(print, 1000)), { type: 'text', text:
      'Este é o print de um vídeo com uma frase escrita na tela. Em frase_lida, transcreva exatamente a frase principal escrita no vídeo, '
      + 'sem mudar nenhuma palavra, com a pontuação, os acentos e as letras maiúsculas e minúsculas como estão, juntando as linhas numa frase só. '
      + 'Ignore a interface do aplicativo (nome de perfil, legenda, curtidas, botões, música).' }] }],
  }, 'A IA se recusou a ler este print.');
  const frase = (j.frase_lida || '').trim();
  if (!frase) throw new ErroIA('Não achei frase escrita neste print.');
  return frase;
}

export async function sugerir(chave, { regras, frase, print, evitar }) {
  const sistema = 'Você ajuda uma criadora de conteúdo a escrever a frase curta que aparece escrita na tela de vídeos verticais curtos '
    + `(Reels e TikTok, de 7 a 10 segundos).\n\nRegras definidas por ela para as sugestões:\n${regras}\n\n`
    + 'Escreva sempre em português do Brasil, com acentuação correta.';
  let pedido = print
    ? 'Este é o print de um vídeo com uma frase escrita na tela.\n1. Em frase_lida, transcreva exatamente a frase principal escrita no vídeo, com a '
      + 'pontuação e os acentos originais, juntando as linhas numa frase só. Ignore a interface do aplicativo (nome de perfil, legenda, curtidas, botões, música).\n'
      + '2. Em sugestoes, escreva exatamente 1 versão melhor dessa frase, seguindo as regras.'
    : `Frase original do vídeo: «${frase}»\nEm frase_lida, devolva texto vazio. Em sugestoes, escreva exatamente 1 versão melhor dessa frase, seguindo as regras.`;
  if (evitar.length) {
    pedido += '\n\nEstas frases já foram sugeridas para este vídeo e ela pediu outra: não repita nenhuma nem escreva uma parecida.\n'
      + evitar.map((s) => `- ${s}`).join('\n');
  }
  const j = await pedir(chave, {
    max_tokens: 16000,
    system: sistema,
    output_config: { format: { type: 'json_schema', schema: objeto({ frase_lida: texto(), sugestoes: { type: 'array', items: texto() } }) } },
    messages: [{ role: 'user', content: [...(print ? [bloco(await reduzir(print, 1600))] : []), { type: 'text', text: pedido }] }],
  }, 'A IA se recusou a responder sobre este conteúdo.');
  return {
    frase_lida: print ? (j.frase_lida || '').trim() : '',
    sugestoes: (j.sugestoes || []).map((s) => s.trim().replace(/^["“”«»]+|["“”«»]+$/g, '').trim()).filter(Boolean).slice(0, 1),
  };
}

const cor = texto('cor em hexadecimal, ex. #ffffff');
const inteiro = (description) => ({ type: 'integer', description });
const lista = (...v) => ({ type: 'string', enum: v });
const ESTILO = objeto({
  letras: texto('antes de escolher a fonte: descreva as letras (serifa ou não, estreitas/condensadas ou largas, contraste entre traços finos e grossos, altura das minúsculas, formato do a, g, e)'),
  nome: texto('nome curto do estilo, 1 a 3 palavras'),
  descricao: texto('uma frase descrevendo a aparência do texto'),
  fontes: { type: 'array', items: texto(), description: 'as 3 famílias do Google Fonts mais parecidas, da mais parecida para a menos, com o nome exato' },
  peso: inteiro('espessura da letra: 300 fina, 400 normal, 600 seminegrito, 800 negrito'),
  maiusculas: { type: 'boolean', description: 'true se o texto está todo em letras maiúsculas' },
  cor_texto: cor,
  contorno: objeto({ ativo: { type: 'boolean' }, cor, espessura: lista('fino', 'medio', 'grosso') }),
  sombra: lista('nenhuma', 'suave', 'forte'),
  caixa: { ...objeto({ ativo: { type: 'boolean' }, cor }), description: 'fundo sólido atrás do texto' },
  alinhamento: lista('centro', 'esquerda'),
  area_texto: { ...objeto({ esquerda: { type: 'integer' }, topo: { type: 'integer' }, direita: { type: 'integer' }, base: { type: 'integer' } }),
    description: 'retângulo justo em volta de TODAS as linhas da frase, em pixels da imagem' },
  linhas: inteiro('quantas linhas a frase ocupa'),
  entrelinha: lista('junta', 'normal', 'solta'),
});

/** Lê só a aparência do texto do print; não transcreve a frase. */
export async function reconhecerEstilo(chave, print) {
  const img = await reduzir(print, 1200);
  const j = await pedir(chave, {
    max_tokens: 8000,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: ESTILO } },
    messages: [{ role: 'user', content: [bloco(img), { type: 'text', text:
      `Print de ${img.largura} x ${img.altura} pixels de um vídeo vertical com uma frase escrita na tela. Descreva só o ESTILO visual dessa frase para eu `
      + 'reproduzir com outro texto. Não transcreva nem comente o que está escrito. Ignore a interface do aplicativo (perfil, legenda, botões).\n'
      + 'Identifique a fonte: primeiro descreva as letras, depois liste as 3 famílias do Google Fonts mais parecidas (é de lá que a fonte será baixada), '
      + 'comparando principalmente a largura das letras e o contraste. Se a fonte do print for comercial, escolha as gratuitas mais parecidas.\n'
      + 'Em area_texto, dê as coordenadas em pixels desta imagem (origem no canto de cima à esquerda).' }] }],
  }, 'A IA se recusou a ler este print.');
  return { ...j, imagem: [img.largura, img.altura] };
}
