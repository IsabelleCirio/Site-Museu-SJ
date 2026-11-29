/**
 * src/app/api/colecoes/route.ts
 *
 * Lista cada coleção uma única vez. O Notion exporta as coleções de uma peça
 * em um só texto ("Cerâmica, Religioso"); aqui o texto é separado, para o
 * seletor mostrar "Cerâmica" e "Religioso" e não a combinação.
 * (O Notion não permite vírgula no nome de uma opção, então separar por
 * vírgula é seguro.)
 */
import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';

export async function GET() {
  try {
    const itens = await prisma.acervo.findMany({
      where: {
        ativo: true,
        colecao: {
          not: null,
        },
      },
      select: {
        colecao: true,
      },
    });

    const unicas = new Map<string, string>();
    for (const { colecao } of itens) {
      for (const parte of (colecao ?? '').split(',')) {
        const nome = parte.trim();
        const chave = nome.toLowerCase();
        if (nome && !unicas.has(chave)) unicas.set(chave, nome);
      }
    }

    const colecoes = Array.from(unicas.values()).sort((a, b) =>
      a.localeCompare(b, 'pt-BR'),
    );

    return NextResponse.json(colecoes);
  } catch (error) {
    console.error('Erro ao buscar coleções:', error);
    return NextResponse.json(
      { error: 'Erro interno do servidor' },
      { status: 500 },
    );
  }
}