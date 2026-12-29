// Convite: link com alguns testes da IA liberados, para quem ainda não tem chave.
// O print e a frase vão para o servidor dos convites, que confere o limite e fala com a IA. O vídeo não sai do aparelho.
import { CONVITES } from './config.js?v=202612291800';
import { ErroIA, reduzir } from './ia.js?v=202612291800';

export class ErroConvite extends ErroIA { constructor(msg, codigo, convite) { super(msg); this.codigo = codigo; this.convite = convite; } }

async function falar(id, caminho, corpo) {
  let r;
  try {
    r = await fetch(`${CONVITES}/v1/${caminho}`, {
      method: corpo ? 'POST' : 'GET', headers: { 'x-convite': id, ...(corpo && { 'content-type': 'application/json' }) },
      body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout?.(corpo ? 200000 : 15000),
    });
  } catch { throw new ErroConvite('Sem conexão com o servidor do convite. Confira a internet e tente de novo.', 'rede'); }
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  throw new ErroConvite(j.erro || 'O servidor do convite não respondeu. Tente de novo em instantes.', j.codigo || 'rede', j.convite);
}

export const situacao = async (id) => (await falar(id, 'convite')).convite;
export const lerFrase = async (id, teste, print) => falar(id, 'ler', { teste, imagem: (await reduzir(print, 1000)).dados });
export const sugerir = (id, teste, { regras, frase, evitar }) => falar(id, 'sugerir', { teste, regras, frase, evitar });
