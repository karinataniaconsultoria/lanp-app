// Projetos guardados no próprio aparelho (IndexedDB): nada vai para servidor.
const NOME = 'labcontent-video-frase';
let conexao;

function abrirBanco() {
  conexao ??= new Promise((ok, falha) => {
    const r = indexedDB.open(NOME, 1);
    r.onupgradeneeded = () => {
      for (const s of ['projetos', 'originais', 'prontos']) r.result.createObjectStore(s, { keyPath: 'id' });
    };
    r.onsuccess = () => {
      r.result.onclose = () => { conexao = undefined; };
      ok(r.result);
    };
    r.onerror = () => { conexao = undefined; falha(r.error); };
  });
  return conexao;
}

async function operar(loja, modo, acao) {
  const db = await abrirBanco();
  return new Promise((ok, falha) => {
    const t = db.transaction(loja, modo);
    const r = acao(t.objectStore(loja));
    t.oncomplete = () => ok(r?.result);
    t.onerror = () => falha(t.error);
    t.onabort = () => falha(t.error || new Error('Sem espaço para guardar no aparelho.'));
  });
}

export const guardar = (loja, dado) => operar(loja, 'readwrite', (s) => s.put(dado));
export const ler = (loja, id) => operar(loja, 'readonly', (s) => s.get(id));
export const apagar = (loja, id) => operar(loja, 'readwrite', (s) => s.delete(id));
export const chaves = (loja) => operar(loja, 'readonly', (s) => s.getAllKeys());

export async function listar() {
  const todos = await operar('projetos', 'readonly', (s) => s.getAll());
  return todos.sort((a, b) => b.mudou - a.mudou);
}

export async function excluir(id) {
  for (const loja of ['originais', 'prontos', 'projetos']) await apagar(loja, id);
}

// Os originais são pesados (150 MB ou mais): ficam só os dos rascunhos e dos prontos mais recentes.
// Quem perde o original continua na lista; para editar, a pessoa escolhe o vídeo de novo.
export async function liberarEspaco({ rascunhos = 5, prontos = 2 } = {}) {
  const com = new Set(await chaves('originais'));
  const lista = (await listar()).filter((p) => com.has(p.id));
  const sobra = [
    ...lista.filter((p) => p.status !== 'pronto').slice(rascunhos),
    ...lista.filter((p) => p.status === 'pronto').slice(prontos),
  ];
  for (const p of sobra) await apagar('originais', p.id);
}
