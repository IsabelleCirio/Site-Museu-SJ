/**
 * src/lib/fileUtils.ts
 *
 * Arquivos enviados pelo painel (hoje, os vídeos) ficam no volume `uploads_data`
 * do Docker, junto com as mídias importadas do Notion, e são servidos pela rota
 * /media. Assim não se perdem quando o container é recriado, e funcionam em
 * produção (o Next não serve arquivos novos colocados em public/ depois do build).
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const MEDIA_DIR = path.resolve(
  process.env.MEDIA_DIR ?? path.join(process.cwd(), 'uploads', 'notion'),
);

export async function saveLocalFile(
  file: File,
  folder: string,
): Promise<string> {
  const buffer = Buffer.from(await file.arrayBuffer());

  const pasta = folder.replace(/[^a-zA-Z0-9_-]/g, '');
  const nome = path.basename(file.name).replace(/[^\w.\-]+/g, '-');
  const fileName = `${crypto.randomUUID()}-${nome}`;

  const dir = path.join(MEDIA_DIR, pasta);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, fileName), buffer);

  return `/media/${pasta}/${fileName}`;
}

export async function deleteLocalFile(fileUrl: string) {
  if (!fileUrl) return;
  const cleanUrl = fileUrl.split('?')[0];

  let filePath: string;
  if (cleanUrl.startsWith('/media/')) {
    // Arquivo do volume (enviado pelo painel ou importado do Notion).
    filePath = path.resolve(MEDIA_DIR, cleanUrl.slice('/media/'.length));
    if (!filePath.startsWith(MEDIA_DIR + path.sep)) return;
  } else if (cleanUrl.startsWith('/uploads/')) {
    // Arquivos antigos, gravados em public/ antes desta mudança.
    const publicDir = path.resolve(process.cwd(), 'public');
    filePath = path.resolve(publicDir, cleanUrl.slice(1));
    if (!filePath.startsWith(publicDir + path.sep)) return;
  } else {
    return; // link externo ou outro formato: não apaga nada
  }

  try {
    await fs.unlink(filePath);
  } catch (error) {
    // Se o arquivo não existir, apenas ignoramos o erro
    console.error(
      'Aviso: Arquivo não encontrado para deletar ou erro de permissão:',
      error,
    );
  }
}