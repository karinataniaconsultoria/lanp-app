// Tudo fica guardado no próprio aparelho (IndexedDB); nada vai para servidor.
const LOJAS = { ideias: 'chave', arquivos: 'id', analises: 'id', prontos: 'chave', estilos: 'id', ajustes: 'id' };
let conexao;

function abrirBanco() {
  conexao ??= new Promise((ok, falha) => {
    const r = indexedDB.open('video-frase-app', 1);
    r.onupgradeneeded = () => { for (const [nome, keyPath] of Object.entries(LOJAS)) r.result.createObjectStore(nome, { keyPath }); };
    r.onsuccess = () => { r.result.onclose = () => { conexao = undefined; }; ok(r.result); };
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
    t.onabort = () => falha(t.error || new Error('sem espaço no aparelho'));
  });
}
export const gravar = (loja, dado) => operar(loja, 'readwrite', (s) => s.put(dado));
export const ler = (loja, id) => operar(loja, 'readonly', (s) => s.get(id));
export const apagar = (loja, id) => operar(loja, 'readwrite', (s) => s.delete(id));
export const todos = (loja) => operar(loja, 'readonly', (s) => s.getAll());
export const chaves = (loja) => operar(loja, 'readonly', (s) => s.getAllKeys());
