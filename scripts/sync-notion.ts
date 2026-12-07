/**
 * scripts/sync-notion.ts
 *
 * Sincroniza os bancos do Notion (acervo e vídeos) com o banco Prisma do site.
 * Substitui o fluxo "CSV -> import-acervo.ts": a fonte passa a ser o Notion.
 *
 * Uso:
 *   npm run sync-notion              # IMPORTA o que ainda não está no banco (acervo + vídeos).
 *       # O que já foi importado não é tocado: edições feitas no painel são preservadas.
 *   npm run sync-notion -- --update  # sobrescreve com o Notion o que já está no banco
 *       # (apaga as edições do painel nas peças e vídeos que vieram do Notion)
 *   npm run sync-notion -- acervo    # só o acervo
 *   npm run sync-notion -- videos    # só os vídeos
 *   npm run sync-notion -- --force   # baixa as imagens de novo
 *   npm run sync-notion -- --clean-legacy
 *       # desativa registros antigos (importados do CSV) que não existem no Notion
 *   npm run sync-notion -- --check
 *       # não grava nada: compara o Notion com o banco (colunas, classificações, mídias)
 *
 * Variáveis (.env): NOTION_TOKEN, NOTION_ACERVO_DATABASE_ID,
 * NOTION_VIDEOS_DATABASE_ID e, opcionalmente, MEDIA_DIR
 * (padrão: ./uploads/notion, que fica no volume uploads_data do Docker).
 *
 * Imagens e vídeos baixados são servidos pela rota /media/* do Next
 * (src/app/media/[...path]/route.ts).
 *
 * Requer `notionId String? @unique` nos models Acervo e VideoEspecial.
 */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Client, collectPaginatedAPI, isFullPage } from '@notionhq/client';
import { PrismaClient } from '@prisma/client';
import convert from 'heic-convert';
import sharp from 'sharp';

const notion = new Client({ auth: process.env.NOTION_TOKEN });
const prisma = new PrismaClient();

const FORCE = process.argv.includes('--force');
const CLEAN_LEGACY = process.argv.includes('--clean-legacy');
const CHECK = process.argv.includes('--check');
const UPDATE = process.argv.includes('--update');
const TARGET = process.argv.slice(2).find((a) => !a.startsWith('--'));

const MEDIA_DIR = path.resolve(process.env.MEDIA_DIR ?? path.join(process.cwd(), 'uploads', 'notion'));
const IMG_DIR = path.join(MEDIA_DIR, 'acervo');
const VIDEO_DIR = path.join(MEDIA_DIR, 'videos');
const MODEL_DIR = path.join(MEDIA_DIR, 'modelos');
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|tiff?|heic|heif)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v)$/i;
const MODEL_EXT = /\.glb$/i;

// ---------- nomes das colunas no Notion ----------
// Acervo: iguais aos cabeçalhos do CSV que você já usava, mais as colunas
// opcionais Descrição, Artista, Localização, Forma de Aquisição e Modelo 3D
// (só são gravadas se a coluna existir no Notion).
const ACERVO = {
  nome: 'Nome',
  acervo: 'Acervo',
  add: 'Add',
  arquivos: 'Arquivos e mídia',
  colecao: 'Coleção',
  contexto: 'Contexto Historico',
  dataProducao: 'Data de Produção',
  dimensoes: 'Dimensões',
  doador: 'Doador',
  estado: 'Estado de Conservação',
  local: 'Local de Origem',
  material: 'Material',
  inventario: 'Nº de Inventário',
  periodo: 'Período/Época',
  tecnica: 'Técnica',
  descricao: 'Descrição',
  artista: 'Artista',
  localizacao: 'Localização',
  formaAquisicao: 'Forma de Aquisição',
  modelo3d: 'Modelo 3D', // arquivo .glb anexado
} as const;

// Vídeos: colunas do banco "Metadados - vídeos".
// "Tipo" e "Ordem" são opcionais: se a coluna não existir, usa 'especial' e a
// ordem da lista. Créditos, Créditos adicionais, Duração e Produção exigem os
// campos creditos, creditosAdicionais, duracao e producao no model VideoEspecial.
const VIDEOS = {
  thumbnail: 'thumbnail', // imagem anexada (ou link)
  titulo: 'Nome',
  descricao: 'Descrição',
  creditos: 'Créditos',
  creditosAdicionais: 'Créditos adicionais',
  duracao: 'Duração',
  producao: 'Produção',
  tipo: 'Tipo',
  arquivo: 'Arquivos e mídia', // arquivo anexado (preferido)
  url: 'URL', // usado só se não houver arquivo anexado
  ordem: 'Ordem',
  ativo: 'Add',
} as const;

// ---------- leitura de propriedades do Notion ----------
const norm = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

function getProp(props: Record<string, any>, name: string): any {
  if (props[name]) return props[name];
  const target = norm(name);
  const key = Object.keys(props).find((k) => norm(k) === target);
  return key ? props[key] : undefined;
}

const plain = (arr: any[] = []) => arr.map((t) => t.plain_text).join('');

function readText(prop: any): string | null {
  if (!prop) return null;
  let value: string | null | undefined;
  switch (prop.type) {
    case 'title':
      value = plain(prop.title);
      break;
    case 'rich_text':
      value = plain(prop.rich_text);
      break;
    case 'select':
      value = prop.select?.name;
      break;
    case 'status':
      value = prop.status?.name;
      break;
    case 'multi_select':
      value = prop.multi_select.map((s: any) => s.name).join(', ');
      break;
    case 'number':
      value = prop.number?.toString();
      break;
    case 'url':
      value = prop.url;
      break;
    case 'date':
      value = prop.date?.start;
      break;
    default:
      value = null;
  }
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

// Como readText, mas devolve undefined quando a coluna não existe no Notion:
// assim o Prisma não mexe no campo.
function optText(prop: any): string | null | undefined {
  return prop === undefined ? undefined : readText(prop);
}

function readBool(prop: any): boolean {
  if (!prop) return true;
  if (prop.type === 'checkbox') return prop.checkbox;
  const text = readText(prop);
  if (!text) return true;
  return !['no', 'não', 'nao', 'false'].includes(norm(text));
}

function readNumber(prop: any): number | null {
  if (!prop) return null;
  if (prop.type === 'number') return prop.number;
  const n = Number(readText(prop));
  return Number.isFinite(n) ? n : null;
}

function readFiles(prop: any): { name: string; url: string }[] {
  if (!prop || prop.type !== 'files') return [];
  return prop.files.map((f: any) => ({
    name: f.name as string,
    url: (f.type === 'file' ? f.file.url : f.external.url) as string,
  }));
}

// ---------- parsers (mesmos do import-acervo.ts) ----------
function parseLocalOrigem(text: string | null) {
  const empty = { cidadeOrigem: null, estadoOrigem: null, paisOrigem: null };
  if (!text) return empty;
  const cleaned = text.trim();
  if (cleaned.toLowerCase() === 'brasil') {
    return { cidadeOrigem: null, estadoOrigem: null, paisOrigem: 'Brasil' };
  }
  const parts = cleaned.split('-').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return empty;
  if (parts.length === 1) {
    return { cidadeOrigem: parts[0], estadoOrigem: null, paisOrigem: 'Brasil' };
  }
  return {
    cidadeOrigem: parts[0] || null,
    estadoOrigem: parts[1] || null,
    paisOrigem: parts[2] || 'Brasil',
  };
}

function parseDimensoes(text: string | null) {
  if (!text) return { altura: null, largura: null, profundidade: null };
  const pick = (re: RegExp) => text.match(re)?.[1]?.trim() ?? null;
  const altura = pick(/altura\s*[:\-]?\s*([^,;]+)/i);
  const largura = pick(/largura\s*[:\-]?\s*([^,;]+)/i);
  const profundidade = pick(/profundidade\s*[:\-]?\s*([^,;]+)/i);
  if (!altura && !largura && !profundidade) {
    return { altura: text, largura: null, profundidade: null };
  }
  return { altura, largura, profundidade };
}

// ---------- arquivos ----------
// Arquivo vazio (0 bytes) conta como inexistente: será baixado de novo.
const exists = (file: string) =>
  stat(file).then(
    (info) => info.size > 0,
    () => false,
  );

// O caminho da URL do Notion muda quando o arquivo é trocado, e a assinatura
// (?X-Amz-...) muda a cada consulta. Por isso o hash usa só o caminho: foto
// nova = nome novo; foto igual = reaproveita o arquivo já baixado.
const hashOf = (url: string) =>
  createHash('sha1').update(new URL(url).pathname).digest('hex').slice(0, 12);

// Mostra a causa real de erros genéricos como "fetch failed" (DNS, timeout...).
function errMsg(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = (err as any).cause;
  return cause ? `${err.message} (${cause.code ?? cause.message ?? cause})` : err.message;
}

// Baixa com timeout e até 3 tentativas.
async function download(url: string, timeoutMs = 120_000): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, attempt * 1500));
    }
  }
  throw lastErr;
}

// Converte para WebP gravando em arquivo temporário, para nunca deixar um
// arquivo vazio ou pela metade no destino se a conversão falhar.
async function toWebp(input: Buffer, dest: string) {
  const tmp = `${dest}.part`;
  try {
    try {
      await sharp(input).rotate().webp({ quality: 82 }).toFile(tmp);
    } catch {
      // Foto de iPhone (HEIC) com outra extensão: converte para JPEG e tenta de novo.
      const jpeg = Buffer.from(await convert({ buffer: input as any, format: 'JPEG', quality: 0.92 }));
      await sharp(jpeg).rotate().webp({ quality: 82 }).toFile(tmp);
    }
    await rename(tmp, dest);
  } finally {
    await rm(tmp, { force: true });
  }
}

async function saveImage(url: string, subdir: 'acervo' | 'videos' = 'acervo'): Promise<string> {
  const fileName = `${hashOf(url)}.webp`;
  const dest = path.join(MEDIA_DIR, subdir, fileName);
  if (FORCE || !(await exists(dest))) {
    const res = await download(url);
    let input = Buffer.from(await res.arrayBuffer());
    // O sharp não decodifica HEIC/HEIF (fotos de iPhone): converte antes para JPEG.
    if (/\.hei[cf]$/i.test(new URL(url).pathname)) {
      input = Buffer.from(await convert({ buffer: input as any, format: 'JPEG', quality: 0.92 }));
    }
    await toWebp(input, dest);
  }
  return `/media/${subdir}/${fileName}`;
}

// Baixa um arquivo grande (vídeo ou modelo 3D) em streaming, com arquivo
// temporário: se a conexão cair, não fica arquivo pela metade.
async function saveFile(url: string, name: string, subdir: 'videos' | 'modelos'): Promise<string> {
  const safe = path.basename(name).replace(/[^\w.\-]+/g, '_');
  const fileName = `${hashOf(url)}-${safe}`;
  const dest = path.join(MEDIA_DIR, subdir, fileName);
  if (FORCE || !(await exists(dest))) {
    const res = await download(url, 15 * 60_000);
    if (!res.body) throw new Error('resposta sem corpo');
    const tmp = `${dest}.part`;
    await pipeline(Readable.fromWeb(res.body as any), createWriteStream(tmp));
    await rename(tmp, dest);
  }
  return `/media/${subdir}/${fileName}`;
}

const saveVideo = (url: string, name: string) => saveFile(url, name, 'videos');

// Modelo 3D (.glb) da peça. undefined = não mexe no campo (coluna ausente ou falha).
async function resolveModel(prop: any): Promise<string | null | undefined> {
  if (prop === undefined) return undefined;
  if (prop.type === 'files') {
    const file = readFiles(prop).find((f) => MODEL_EXT.test(new URL(f.url).pathname));
    if (!file) return null;
    try {
      return await saveFile(file.url, file.name, 'modelos');
    } catch (err) {
      console.warn(`  ⚠️ modelo 3D "${file.name}" falhou:`, errMsg(err));
      return undefined;
    }
  }
  return readText(prop); // coluna de texto/URL: guarda como está
}

// Miniatura do vídeo: imagem anexada (convertida para WebP) ou link.
async function resolveThumb(prop: any): Promise<string | null | undefined> {
  if (prop === undefined) return undefined;
  const file = readFiles(prop).find((f) => IMAGE_EXT.test(new URL(f.url).pathname));
  if (file) {
    try {
      return await saveImage(file.url, 'videos');
    } catch (err) {
      console.warn(`  ⚠️ thumbnail "${file.name}" falhou:`, errMsg(err));
      return undefined;
    }
  }
  return readText(prop);
}

async function resolveVideo(filesProp: any, urlProp: any): Promise<string | null> {
  // 1) arquivo anexado no Notion: baixa e serve por /media/videos
  const file = readFiles(filesProp).find((f) => VIDEO_EXT.test(new URL(f.url).pathname));
  if (file) return saveVideo(file.url, file.name);

  // 2) coluna URL: link externo (YouTube, Vimeo...) ou nome de arquivo em public/videos
  const text = readText(urlProp);
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return text; // YouTube, Vimeo, etc.
  return `/videos/${path.basename(text)}`; // arquivo já existente em public/videos
}

// ---------- Notion ----------
async function fetchPages(databaseId: string) {
  const db: any = await notion.databases.retrieve({ database_id: databaseId });
  const dataSourceId: string | undefined = db.data_sources?.[0]?.id;
  if (!dataSourceId) throw new Error(`Fonte de dados não encontrada (${databaseId}).`);

  const results = await collectPaginatedAPI(notion.dataSources.query, {
    data_source_id: dataSourceId,
    sorts: [{ timestamp: 'created_time', direction: 'ascending' }],
  });
  return results.filter(isFullPage);
}

async function getAdminId(): Promise<number> {
  const admin = await prisma.usuario.findFirst({ where: { role: 'admin' } });
  if (!admin) throw new Error('Nenhum usuário admin encontrado. Rode antes: npm run setup-db');
  return admin.id;
}

// ---------- acervo ----------
async function syncAcervo(adminId: number) {
  const databaseId = process.env.NOTION_ACERVO_DATABASE_ID;
  if (!databaseId) throw new Error('NOTION_ACERVO_DATABASE_ID não configurado.');

  console.log('🖼️  Lendo acervo no Notion...');
  const pages = await fetchPages(databaseId);
  if (pages.length === 0) {
    throw new Error('Nenhuma peça retornada; abortando para não desativar o acervo.');
  }
  console.log(`   ${pages.length} peças encontradas. Baixando fotos (na primeira vez pode levar vários minutos)...`);
  await mkdir(IMG_DIR, { recursive: true });
  await mkdir(MODEL_DIR, { recursive: true });

  const seen: string[] = [];
  let ok = 0;
  let kept = 0;
  let skipped = 0;
  let failed = 0;

  for (const [index, page] of pages.entries()) {
    const p = page.properties as Record<string, any>;
    const prop = (key: keyof typeof ACERVO) => getProp(p, ACERVO[key]);

    try {
      const titulo = readText(prop('nome'));
      if (!titulo) {
        skipped++;
        continue;
      }

      // Modo padrão (importação): o que já está no banco não é tocado, para não
      // sobrescrever edições feitas pelo painel. Use --update para sobrescrever.
      if (!UPDATE) {
        const jaImportada = await prisma.acervo.findUnique({
          where: { notionId: page.id },
          select: { id: true },
        });
        if (jaImportada) {
          seen.push(page.id);
          kept++;
          continue;
        }
        // Peça antiga (do CSV) com o mesmo nº de inventário: só registra o vínculo
        // com o Notion, mantendo os dados que já estão no banco.
        const inventario = readText(prop('inventario'));
        if (inventario) {
          const antiga = await prisma.acervo.findFirst({
            where: { numeroInventario: inventario, notionId: null },
            select: { id: true },
          });
          if (antiga) {
            await prisma.acervo.update({ where: { id: antiga.id }, data: { notionId: page.id } });
            seen.push(page.id);
            kept++;
            continue;
          }
        }
      }

      console.log(`  [${index + 1}/${pages.length}] ${titulo}`);
      const imagens = new Set<string>();
      for (const file of readFiles(prop('arquivos'))) {
        if (!IMAGE_EXT.test(new URL(file.url).pathname)) {
          console.warn(`  ⚠️ arquivo ignorado em "${titulo}" (formato não suportado): ${file.name}`);
          continue;
        }
        try {
          imagens.add(await saveImage(file.url));
        } catch (err) {
          console.warn(`  ⚠️ imagem de "${titulo}" falhou:`, errMsg(err));
        }
      }
      const lista = Array.from(imagens);
      const imagem = lista[0] ?? null;

      const { cidadeOrigem, estadoOrigem, paisOrigem } = parseLocalOrigem(readText(prop('local')));
      const { altura, largura, profundidade } = parseDimensoes(readText(prop('dimensoes')));

      // Peça nova (ou modo --update): tudo que está mapeado vem do Notion. Os campos
      // opcionais (descricao, artista, localizacao, formaAquisicao e modelo3d) só
      // são gravados se a coluna existir no Notion.
      const data = {
        titulo,
        nome: titulo,
        imagem,
        imagemCapa: imagem,
        ordem: index + 1,
        colecao: readText(prop('colecao')),
        tags: readText(prop('acervo')),
        ativo: readBool(prop('add')),
        usuarioId: adminId,
        numeroInventario: readText(prop('inventario')),
        periodo: readText(prop('periodo')),
        dataProducao: readText(prop('dataProducao')),
        material: readText(prop('material')),
        tecnica: readText(prop('tecnica')),
        altura,
        largura,
        profundidade,
        cidadeOrigem,
        estadoOrigem,
        paisOrigem,
        contextoHistorico: readText(prop('contexto')),
        doador: readText(prop('doador')),
        estadoConservacao: readText(prop('estado')),
        descricao: optText(prop('descricao')),
        artista: optText(prop('artista')),
        localizacao: optText(prop('localizacao')),
        formaAquisicao: optText(prop('formaAquisicao')),
        modelo3d: await resolveModel(prop('modelo3d')),
      };

      // Peça antiga (importada do CSV) com o mesmo nº de inventário: adota o
      // registro existente em vez de duplicar, mantendo o mesmo id.
      // Só adota se esta página do Notion ainda não tem registro (evita conflito
      // quando o nº de inventário se repete).
      if (data.numeroInventario) {
        const already = await prisma.acervo.findUnique({ where: { notionId: page.id } });
        if (!already) {
          const legacy = await prisma.acervo.findFirst({
            where: { numeroInventario: data.numeroInventario, notionId: null },
          });
          if (legacy) {
            await prisma.acervo.update({ where: { id: legacy.id }, data: { notionId: page.id } });
          }
        }
      }

      const acervo = await prisma.acervo.upsert({
        where: { notionId: page.id },
        update: data,
        create: { ...data, notionId: page.id },
      });

      await prisma.acervoMidia.deleteMany({ where: { acervoId: acervo.id } });
      if (lista.length > 0) {
        await prisma.acervoMidia.createMany({
          data: lista.map((url, i) => ({
            acervoId: acervo.id,
            tipo: 'imagem',
            url,
            ordem: i + 1,
          })),
        });
      }

      seen.push(page.id);
      ok++;
    } catch (err) {
      failed++;
      seen.push(page.id); // falhou, mas continua no Notion: não pode ser desativada
      console.error(`  ❌ página ${page.id}:`, errMsg(err));
    }
  }

  // Só no modo --update: peças removidas do Notion ficam inativas (não são apagadas).
  let off = { count: 0 };
  if (UPDATE) {
    off = await prisma.acervo.updateMany({
      where: { notionId: { not: null, notIn: seen } },
      data: { ativo: false },
    });
  }

  let legacyOff = 0;
  if (CLEAN_LEGACY && failed === 0) {
    legacyOff = (await prisma.acervo.updateMany({ where: { notionId: null }, data: { ativo: false } })).count;
  }

  console.log(
    `✅ Acervo: ${ok} ${UPDATE ? 'atualizadas' : 'importadas'}, ${kept} já estavam no banco (mantidas), ${skipped} sem nome, ${failed} com erro, ${off.count} desativadas` +
      (CLEAN_LEGACY ? `, ${legacyOff} antigas desativadas.` : '.'),
  );
}

// ---------- vídeos ----------
async function syncVideos(adminId: number) {
  const databaseId = process.env.NOTION_VIDEOS_DATABASE_ID;
  if (!databaseId) throw new Error('NOTION_VIDEOS_DATABASE_ID não configurado.');

  console.log('🎥 Lendo vídeos no Notion...');
  const pages = await fetchPages(databaseId);
  if (pages.length === 0) {
    throw new Error('Nenhum vídeo retornado; abortando para não desativar os vídeos.');
  }
  await mkdir(VIDEO_DIR, { recursive: true });

  const seen: string[] = [];
  let ok = 0;
  let kept = 0;
  let skipped = 0;
  let failed = 0;

  for (const [index, page] of pages.entries()) {
    const p = page.properties as Record<string, any>;
    const prop = (key: keyof typeof VIDEOS) => getProp(p, VIDEOS[key]);

    try {
      const titulo = readText(prop('titulo'));
      if (titulo && !UPDATE) {
        const jaImportado = await prisma.videoEspecial.findUnique({
          where: { notionId: page.id },
          select: { id: true },
        });
        if (jaImportado) {
          seen.push(page.id);
          kept++;
          continue;
        }
      }
      const video = await resolveVideo(prop('arquivo'), prop('url'));
      if (!titulo || !video) {
        skipped++;
        continue;
      }

      console.log(`  [${index + 1}/${pages.length}] ${titulo}`);
      const data = {
        titulo,
        descricao: readText(prop('descricao')) ?? '',
        creditos: readText(prop('creditos')),
        creditosAdicionais: readText(prop('creditosAdicionais')),
        duracao: readText(prop('duracao')),
        producao: readText(prop('producao')),
        tipo: readText(prop('tipo')) ?? 'especial',
        video,
        thumbnail: await resolveThumb(prop('thumbnail')),
        ordem: readNumber(prop('ordem')) ?? index + 1,
        ativo: readBool(prop('ativo')),
        usuarioId: adminId,
      };

      await prisma.videoEspecial.upsert({
        where: { notionId: page.id },
        update: data,
        create: { ...data, notionId: page.id },
      });

      seen.push(page.id);
      ok++;
    } catch (err) {
      failed++;
      seen.push(page.id); // falhou, mas continua no Notion: não pode ser desativada
      console.error(`  ❌ página ${page.id}:`, errMsg(err));
    }
  }

  let off = { count: 0 };
  if (UPDATE) {
    off = await prisma.videoEspecial.updateMany({
      where: { notionId: { not: null, notIn: seen } },
      data: { ativo: false },
    });
  }

  let legacyOff = 0;
  if (CLEAN_LEGACY && failed === 0) {
    legacyOff = (await prisma.videoEspecial.updateMany({ where: { notionId: null }, data: { ativo: false } })).count;
  }

  console.log(
    `✅ Vídeos: ${ok} ${UPDATE ? 'atualizados' : 'importados'}, ${kept} já estavam no banco (mantidos), ${skipped} incompletos, ${failed} com erro, ${off.count} desativados` +
      (CLEAN_LEGACY ? `, ${legacyOff} antigos desativados.` : '.'),
  );
}

// ---------- verificação (--check) ----------
// Não grava nada. Compara o Notion com o banco para provar que a exportação não
// perdeu informação e que o site não depende de links do Notion.
function readValues(prop: any): string[] {
  if (!prop) return [];
  if (prop.type === 'multi_select') return prop.multi_select.map((s: any) => s.name as string);
  const text = readText(prop);
  return text ? [text] : [];
}

async function check() {
  const databaseId = process.env.NOTION_ACERVO_DATABASE_ID;
  if (!databaseId) throw new Error('NOTION_ACERVO_DATABASE_ID não configurado.');

  const pages = await fetchPages(databaseId);
  if (pages.length === 0) throw new Error('Nenhuma peça retornada pelo Notion.');
  const props = (page: (typeof pages)[number]) => page.properties as Record<string, any>;
  let problems = 0;

  // 1) Colunas que o sync não sabe ler (ficariam vazias no site)
  console.log(`\n1) Colunas do Notion (${pages.length} peças)`);
  const SUPPORTED = new Set(['title', 'rich_text', 'select', 'status', 'multi_select', 'number', 'url', 'date', 'checkbox', 'files']);
  for (const [name, prop] of Object.entries(props(pages[0]))) {
    const ok = SUPPORTED.has(prop.type);
    if (!ok) problems++;
    console.log(`   ${ok ? '✔' : '⚠️ IGNORADA pelo sync'}  ${name} (${prop.type})`);
  }

  // 2) Quantidade de peças
  const rows = await prisma.acervo.findMany({ where: { notionId: { not: null } } });
  console.log('\n2) Quantidade de peças');
  console.log(`   Notion: ${pages.length} | Banco: ${rows.length}`);
  if (rows.length !== pages.length) problems++;

  // 3) Classificações: valor a valor, Notion x banco
  console.log('\n3) Classificações (Notion x banco)');
  const FIELDS: [keyof typeof ACERVO, string][] = [
    ['colecao', 'colecao'],
    ['acervo', 'tags'],
    ['periodo', 'periodo'],
    ['material', 'material'],
    ['tecnica', 'tecnica'],
    ['doador', 'doador'],
    ['estado', 'estadoConservacao'],
  ];
  for (const [key, field] of FIELDS) {
    const label = ACERVO[key];
    const type = getProp(props(pages[0]), label)?.type;
    if (!type) {
      problems++;
      console.log(`   ⚠️ ${label}: coluna não encontrada no Notion`);
      continue;
    }
    if (!['select', 'multi_select', 'status'].includes(type)) {
      console.log(`   –  ${label}: tipo "${type}" (texto livre, não comparado)`);
      continue;
    }
    const inNotion = new Map<string, number>();
    for (const page of pages) {
      for (const v of readValues(getProp(props(page), label))) inNotion.set(v, (inNotion.get(v) ?? 0) + 1);
    }
    const inDb = new Map<string, number>();
    for (const row of rows) {
      const text = (row as any)[field] as string | null;
      if (!text) continue;
      for (const v of text.split(', ')) inDb.set(v, (inDb.get(v) ?? 0) + 1);
    }
    const diffs = Array.from(new Set(Array.from(inNotion.keys()).concat(Array.from(inDb.keys())))).filter((v) => inNotion.get(v) !== inDb.get(v));
    if (diffs.length === 0) {
      console.log(`   ✔ ${label}: ${inNotion.size} valores, todos conferem`);
    } else {
      problems++;
      console.log(`   ⚠️ ${label}:`);
      for (const v of diffs) console.log(`      "${v}": Notion ${inNotion.get(v) ?? 0} | banco ${inDb.get(v) ?? 0}`);
    }
  }

  // 4) Independência: nenhuma mídia pode apontar para fora do servidor
  console.log('\n4) Independência do Notion (mídias)');
  const fotosExternas =
    (await prisma.acervoMidia.count({ where: { url: { startsWith: 'http' } } })) +
    (await prisma.acervo.count({ where: { imagem: { startsWith: 'http' } } }));
  console.log(`   Fotos com link externo: ${fotosExternas} (esperado: 0)`);
  if (fotosExternas > 0) problems++;

  const modelosExternos = await prisma.acervo.count({ where: { modelo3d: { startsWith: 'http' } } });
  console.log(`   Modelos 3D com link externo: ${modelosExternos} (esperado: 0)`);
  if (modelosExternos > 0) problems++;

  const videosExternos = await prisma.videoEspecial.findMany({
    where: { video: { startsWith: 'http' } },
    select: { titulo: true, video: true },
  });
  console.log(`   Vídeos com link externo: ${videosExternos.length}`);
  for (const v of videosExternos) {
    problems++;
    console.log(`      ⚠️ "${v.titulo}" depende de ${new URL(v.video).hostname}`);
  }

  const semFotoNotion = pages.filter((page) => readFiles(getProp(props(page), ACERVO.arquivos)).length === 0).length;
  const semFotoBanco = rows.filter((row) => !row.imagem).length;
  console.log(`   Peças sem foto: Notion ${semFotoNotion} | banco ${semFotoBanco}`);
  if (semFotoBanco > semFotoNotion) problems++;

  console.log(problems === 0 ? '\n✅ Tudo confere.' : `\n⚠️ ${problems} ponto(s) para revisar.`);
}

// ---------- principal ----------
async function main() {
  if (!process.env.NOTION_TOKEN) throw new Error('NOTION_TOKEN não configurado.');
  if (CHECK) {
    await check();
    return;
  }
  const adminId = await getAdminId();
  if (!TARGET || TARGET === 'acervo') await syncAcervo(adminId);
  if (!TARGET || TARGET === 'videos') await syncVideos(adminId);
}

main()
  .catch((err) => {
    console.error('❌ Erro na sincronização:', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());