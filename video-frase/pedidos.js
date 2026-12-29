// Os pedidos feitos à IA para ler a frase de um print e sugerir outra. Usado pela aplicação (com a chave da
// pessoa) e pelo servidor dos convites (convites/servidor.js), para os dois darem o mesmo resultado.
export const MODELO = 'claude-opus-5-5';

// usadas só enquanto a pessoa não preenche as regras dela; não aparecem na tela
export const REGRAS_PADRAO = `Tom: leve e próximo, como numa conversa. Nada de tom de propaganda.
Tamanho: no máximo 90 caracteres. A frase precisa ser lida em poucos segundos na tela.
Objetivo: gerar identificação imediata ("isso sou eu") e vontade de salvar ou mandar para alguém.
Mantenha a ideia central da frase original; melhore a leitura, o ritmo e o impacto.
Quando pedirem outra, a nova frase deve ser bem diferente das já sugeridas.
Sem emoji, sem hashtags, sem aspas e sem ponto final.
Evite clichês de autoajuda e palavras difíceis.`;

export const objeto = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
export const texto = (description) => (description ? { type: 'string', description } : { type: 'string' });
export const bloco = (dados) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: dados } });

/** imagem: JPEG em base64. */
export const pedidoLer = (imagem, oQue = 'o print de um vídeo com uma frase escrita na tela') => ({
  max_tokens: 4000,
  output_config: { effort: 'low', format: { type: 'json_schema', schema: objeto({ frase_lida: texto() }) } },
  messages: [{ role: 'user', content: [bloco(imagem), { type: 'text', text:
    `Esta imagem é ${oQue}. Em frase_lida, transcreva exatamente a frase principal, `
    + 'sem mudar nenhuma palavra, com a pontuação, os acentos e as letras maiúsculas e minúsculas como estão, juntando as linhas numa frase só. '
    + 'Ignore a interface do aplicativo (nome de perfil, legenda, curtidas, botões, música).' }] }],
});

export function pedidoSugerir({ regras, frase, imagem, evitar = [] }) {
  const system = 'Você ajuda uma criadora de conteúdo a escrever a frase curta que aparece escrita na tela de vídeos verticais curtos '
    + `(Reels e TikTok, de 7 a 10 segundos).\n\nRegras definidas por ela para as sugestões:\n${regras}\n\n`
    + 'Escreva sempre em português do Brasil, com acentuação correta.';
  let pedido = imagem
    ? 'Este é o print de um vídeo com uma frase escrita na tela.\n1. Em frase_lida, transcreva exatamente a frase principal escrita no vídeo, com a '
      + 'pontuação e os acentos originais, juntando as linhas numa frase só. Ignore a interface do aplicativo (nome de perfil, legenda, curtidas, botões, música).\n'
      + '2. Em sugestoes, escreva exatamente 1 versão melhor dessa frase, seguindo as regras.'
    : `Frase original do vídeo: «${frase}»\nEm frase_lida, devolva texto vazio. Em sugestoes, escreva exatamente 1 versão melhor dessa frase, seguindo as regras.`;
  if (evitar.length) {
    pedido += '\n\nEstas frases já foram sugeridas para este vídeo e ela pediu outra: não repita nenhuma nem escreva uma parecida.\n'
      + evitar.map((s) => `- ${s}`).join('\n');
  }
  return {
    max_tokens: 16000,
    system,
    output_config: { format: { type: 'json_schema', schema: objeto({ frase_lida: texto(), sugestoes: { type: 'array', items: texto() } }) } },
    messages: [{ role: 'user', content: [...(imagem ? [bloco(imagem)] : []), { type: 'text', text: pedido }] }],
  };
}

/** Uma sugestão por vez, sem aspas em volta. */
export const limparSugestoes = (lista) => (lista || []).map((s) => s.trim().replace(/^["“”«»]+|["“”«»]+$/g, '').trim()).filter(Boolean).slice(0, 1);
