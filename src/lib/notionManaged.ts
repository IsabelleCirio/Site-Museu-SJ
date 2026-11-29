/**
 * src/lib/notionManaged.ts
 *
 * Acervo e vídeos são mantidos no Notion e copiados para o banco por
 * `npm run sync-notion`. Enquanto NOTION_MANAGED for true:
 *  - as rotas de API recusam criar, editar ou apagar acervo e vídeos;
 *  - as telas escondem os botões de adicionar, editar e apagar.
 * (A próxima sincronização desfaria qualquer alteração feita pelo painel.)
 *
 * Nas rotas, na primeira linha de cada handler que altera acervo ou vídeos:
 *
 *   import { NOTION_MANAGED, blockedByNotion } from '@/lib/notionManaged';
 *   ...
 *   if (NOTION_MANAGED) return blockedByNotion();
 *
 * Para voltar a editar pelo painel, troque para false e refaça o build.
 */
export const NOTION_MANAGED = false;

export function blockedByNotion(): Response {
  return Response.json(
    {
      error:
        'Acervo e vídeos são gerenciados no Notion. Edite lá e rode a sincronização.',
    },
    { status: 403 },
  );
}