// Ajustes da aplicação. O repositório publicado é aberto: tudo que estiver aqui fica visível.
export const VERSAO = 'v=202612291800'.slice(2); // trocado pelo script de publicação
// Servidor dos convites (pasta convites/): guarda a chave da IA de quem convida e confere o limite de cada convite.
export const CONVITES = ['127.0.0.1', 'localhost'].includes(globalThis.location?.hostname) ? 'http://127.0.0.1:8810' : 'https://lanp-ia.outcorp.com.br';
export const CONTATO = {
  whatsapp: '', // só números, com 55 e DDD. Vazio: o botão não aparece.
  email: '',
};
