// Perguntas que montam as regras das sugestões de frase. Não usa a IA: cada resposta vira uma linha das regras.
export const PERGUNTAS = [
  { id: 'assunto', tipo: 'texto', titulo: 'Sobre o que você fala nos seus vídeos?', exemplo: 'Ex.: confeitaria para quem vende em casa', obrigatoria: true },
  { id: 'publico', tipo: 'texto', titulo: 'Quem você quer alcançar?', exemplo: 'Ex.: mulheres que começaram a vender bolos e ainda têm outro emprego', obrigatoria: true },
  { id: 'dores', tipo: 'longo', titulo: 'O que essa pessoa vive, sente ou deseja?', exemplo: 'Ex.: tem medo de cobrar caro, vive sem tempo, sonha em largar o emprego' },
  { id: 'objetivo', tipo: 'varias', max: 2, titulo: 'O que a frase deve provocar?', opcoes: [
    ['identificacao', 'Identificação', 'identificação imediata ("isso sou eu")'],
    ['salvar', 'Vontade de salvar ou enviar', 'vontade de salvar ou mandar para alguém'],
    ['curiosidade', 'Curiosidade', 'curiosidade para ver o vídeo até o fim e ler a legenda'],
    ['comentar', 'Vontade de comentar', 'vontade de comentar e contar a própria experiência'],
    ['reflexao', 'Reflexão', 'uma reflexão rápida'],
    ['comprar', 'Interesse no que eu vendo', 'interesse no que é oferecido, sem parecer anúncio'],
  ] },
  { id: 'tom', tipo: 'varias', max: 2, titulo: 'Como você costuma falar?', opcoes: [
    ['leve', 'Leve e próximo', 'leve e próximo, como numa conversa entre amigos'],
    ['direto', 'Direto', 'direto'],
    ['humor', 'Com humor', 'bem-humorado'],
    ['emotivo', 'Emotivo', 'emotivo e sensível'],
    ['inspirador', 'Inspirador', 'inspirador, sem exagero'],
    ['provocador', 'Provocador', 'provocador, que faz pensar'],
    ['especialista', 'De especialista', 'seguro, de quem entende do assunto, com palavras simples'],
  ] },
  { id: 'tamanho', tipo: 'uma', padrao: 'media', titulo: 'Qual o tamanho da frase?', opcoes: [
    ['curta', 'Bem curta', 'no máximo 50 caracteres'],
    ['media', 'Média', 'no máximo 90 caracteres'],
    ['longa', 'Mais longa', 'no máximo 140 caracteres'],
  ] },
  { id: 'pode', tipo: 'varias', titulo: 'O que pode aparecer?', ajuda: 'O que você não marcar fica de fora.', opcoes: [
    ['emoji', 'Emoji'], ['girias', 'Gírias'], ['pergunta', 'Perguntas'],
  ] },
  { id: 'jeito', tipo: 'texto', titulo: 'Tem palavras ou expressões que são a sua cara?', exemplo: 'Ex.: "bora", "minha gente", "sem frescura"' },
  { id: 'evitar', tipo: 'texto', titulo: 'O que nunca deve aparecer?', exemplo: 'Ex.: promessas de dinheiro fácil, a palavra "guerreira"' },
  { id: 'exemplos', tipo: 'longo', titulo: 'Cole 1 a 3 frases que você gostaria de ter escrito', exemplo: 'Uma por linha' },
];

const limpo = (t) => (t || '').replace(/\s+/g, ' ').trim().replace(/[.;,\s]+$/, '');
const juntar = (l, e = 'e') => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} ${e} ${l.at(-1)}`);

export function falta(r) {
  return PERGUNTAS.find((p) => p.obrigatoria && !limpo(r[p.id])) || null;
}

export function montarRegras(r) {
  const op = Object.fromEntries(PERGUNTAS.filter((p) => p.opcoes).map((p) => [p.id,
    p.opcoes.filter(([id]) => [].concat(r[p.id] ?? p.padrao ?? []).includes(id)).map(([, nome, regra]) => regra || nome)]));
  const pode = [].concat(r.pode || []);
  const exemplos = (r.exemplos || '').split('\n').map(limpo).filter(Boolean).slice(0, 5);
  const proibido = ['hashtags', 'aspas', 'ponto final', !pode.includes('emoji') && 'emoji', !pode.includes('girias') && 'gírias'].filter(Boolean);
  return [
    `Assunto dos vídeos: ${limpo(r.assunto)}.`,
    `Público: ${limpo(r.publico)}.`,
    limpo(r.dores) && `O que esse público vive, sente ou deseja: ${limpo(r.dores)}.`,
    `Objetivo: a frase deve provocar ${juntar(op.objetivo.length ? op.objetivo : ['identificação imediata ("isso sou eu")'])}.`,
    `Tom: ${juntar(op.tom.length ? op.tom : ['leve e próximo, como numa conversa entre amigos'])}. Nada de tom de propaganda.`,
    `Tamanho: ${op.tamanho[0]}. A frase precisa ser lida em poucos segundos na tela.`,
    limpo(r.jeito) && `Palavras e expressões do jeito de falar de quem publica (use só quando couber, sem forçar): ${limpo(r.jeito)}.`,
    exemplos.length && `Frases de referência (siga o estilo, sem copiar): ${exemplos.map((e) => `«${e}»`).join(' ')}`,
    `Não use ${juntar(proibido, 'nem')}.${pode.includes('emoji') ? ' No máximo 1 emoji.' : ''}`,
    pode.includes('pergunta') ? 'A frase pode ser uma pergunta.' : 'Não escreva em forma de pergunta.',
    limpo(r.evitar) && `Nunca use: ${limpo(r.evitar)}.`,
    'Mantenha a ideia central da frase original; melhore a leitura, o ritmo e o impacto.',
    'Quando pedirem outra, a nova frase deve ser bem diferente das já sugeridas.',
    'Evite clichês de autoajuda e palavras difíceis.',
  ].filter(Boolean).join('\n');
}
