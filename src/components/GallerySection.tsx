'use client';

import { useAdmin } from '@/contexts/AdminContext';
import {
  Box,
  ChevronLeft,
  ChevronRight,
  Edit,
  Image as ImageIcon,
  Plus,
  Trash2,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { useEffect, useMemo, useState } from 'react';
import ColecaoSelector from './ColecaoSelector';
import ItemEditor from './ItemEditor';
import MediaCarousel from './MediaCarousel';

// O visualizador 3D usa three.js: só é carregado quando alguém abre o modelo.
const ModelViewer = dynamic(() => import('./ModelViewer'), {
  ssr: false,
  loading: () => (
    <div className="flex h-96 items-center justify-center rounded-lg bg-gray-100 text-gray-600">
      Carregando visualizador 3D…
    </div>
  ),
});

interface Item {
  id: number;
  img: string;
  text: string;
  descricao?: string;
  colecao?: string | null;
  tags?: string | null;
}

interface AcervoItem {
  id: number;
  titulo: string;
  nome?: string;
  numeroInventario?: string;

  descricao?: string;
  conteudo?: string;
  contextoHistorico?: string;

  artista?: string;
  colecao?: string;
  tags?: string;
  localizacao?: string;
  periodo?: string;

  dataProducao?: string;
  material?: string;
  tecnica?: string;

  altura?: string;
  largura?: string;
  profundidade?: string;

  cidadeOrigem?: string;
  estadoOrigem?: string;
  paisOrigem?: string;

  doador?: string;
  formaAquisicao?: string;
  estadoConservacao?: string;

  imagem?: string;
  imagemCapa?: string;
  fotosAdicionais?: string;
  midias?: Media[];
  modelo3d?: string | null;

  textosDrive?: string;
  linkDrive?: string;
  outrasFontes?: string;

  ordem?: number;
  ativo?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

interface Media {
  id?: number;
  tipo: 'imagem' | 'iframe';
  url: string;
  titulo?: string;
  ordem?: number;
}

interface ItemWithImages extends Item {
  allImages: string[];
  totalMedias: number;
  currentImageIndex: number;
}

export default function GallerySection() {
  const [items, setItems] = useState<ItemWithImages[]>([]);
  const [colecaoFilter, setColecaoFilter] = useState<string>('');
  const [acervoFilter, setAcervoFilter] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [editingItem, setEditingItem] = useState<AcervoItem | null>(null);
  const [viewingItem, setViewingItem] = useState<AcervoItem | null>(null);
  const [showCarousel, setShowCarousel] = useState(false);
  const { isAdmin, token } = useAdmin();
  const podeEditar = isAdmin;
  // Posição da foto exibida em destaque no modal (as outras ficam nas miniaturas).
  const [imagemSelecionada, setImagemSelecionada] = useState(0);
  // Alterna, no modal, entre as fotos e o modelo 3D da peça.
  const [mostrar3D, setMostrar3D] = useState(false);

  // Sugestões do filtro "Acervo": cada valor da coluna Acervo (tags), uma vez só.
  const opcoesAcervo = useMemo(() => {
    const unicas = new Map<string, string>();
    for (const it of items) {
      for (const parte of (it.tags || '').split(',')) {
        const nome = parte.trim();
        const chave = nome.toLowerCase();
        if (nome && !unicas.has(chave)) unicas.set(chave, nome);
      }
    }
    return Array.from(unicas.values()).sort((a, b) =>
      a.localeCompare(b, 'pt-BR'),
    );
  }, [items]);

  useEffect(() => {
    const fetchItems = async () => {
      try {
        const acervoResponse = await fetch('/api/acervo');
        if (!acervoResponse.ok) {
          throw new Error('Falha ao buscar itens do acervo');
        }

        const acervoData = await acervoResponse.json();

        const itemsWithImages = await Promise.all(
          acervoData.map(async (acervo: any) => {
            try {
              const mediasResponse = await fetch(
                `/api/acervo/${acervo.id}/midias`,
              );

              let allImages = [acervo.imagem || acervo.imagemCapa || null].filter(Boolean) as string[];
              let totalMedias = 1;

              if (mediasResponse.ok) {
                const midias = await mediasResponse.json();
                const imagemUrls = midias
                  .filter((m: Media) => m.tipo === 'imagem')
                  .map((m: Media) => m.url);

                if (imagemUrls.length > 0) {
                  allImages = imagemUrls;
                }

                totalMedias = midias.length;
              }

              return {
                id: acervo.id,
                img: allImages[0],
                text: acervo.titulo,
                descricao: acervo.descricao,
                colecao: acervo.colecao || null,
                tags: acervo.tags || null,
                allImages,
                totalMedias,
                currentImageIndex: 0,
              };
            } catch (error) {
              console.error(
                `Erro ao buscar mídias para item ${acervo.id}:`,
                error,
              );
              return {
                id: acervo.id,
                img: acervo.imagem || acervo.imagemCapa || '',
                text: acervo.titulo,
                descricao: acervo.descricao,
                colecao: acervo.colecao || null,
                tags: acervo.tags || null,
                allImages: [acervo.imagem || acervo.imagemCapa || ''].filter(Boolean) as string[],
                totalMedias: 1,
                currentImageIndex: 0,
              };
            }
          }),
        );

        setItems(itemsWithImages);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Erro desconhecido');
      } finally {
        setLoading(false);
      }
    };

    fetchItems();
  }, []);

  const handleAddItem = () => {
    setEditingItem(null);
    setShowEditor(true);
  };

  const handleEditItem = async (item: Item) => {
    try {
      const [itemResponse, mediasResponse] = await Promise.all([
        fetch(`/api/acervo/${item.id}`),
        fetch(`/api/acervo/${item.id}/midias`),
      ]);

      if (itemResponse.ok) {
        const itemCompleto = await itemResponse.json();
        let midias: Media[] = [];

        if (mediasResponse.ok) {
          midias = await mediasResponse.json();
        }

        setEditingItem({ ...itemCompleto, midias });
        setShowEditor(true);
      }
    } catch (error) {
      console.error('Erro ao buscar item para edição:', error);
    }
  };

  const handleViewItem = async (item: Item) => {
    try {
      const [itemResponse, mediasResponse] = await Promise.all([
        fetch(`/api/acervo/${item.id}`),
        fetch(`/api/acervo/${item.id}/midias`),
      ]);

      if (itemResponse.ok) {
        const itemCompleto = await itemResponse.json();
        let midias: Media[] = [];

        if (mediasResponse.ok) {
          midias = await mediasResponse.json();
        }

        setViewingItem({ ...itemCompleto, midias });
        setImagemSelecionada(0);
        setMostrar3D(false);
        setShowCarousel(true);
      }
    } catch (error) {
      console.error('Erro ao buscar item:', error);
    }
  };

  useEffect(() => {
    if (!showCarousel) {
      // Remove modal styles when closed
      document.documentElement.classList.remove('modal-open');
      document.documentElement.style.overflow = '';
      document.body.style.overflow = '';
      return;
    }

    // Add modal styles when opened
    document.documentElement.classList.add('modal-open');
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowCarousel(false);
        setViewingItem(null);
      }
    };

    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('keydown', handleEsc);
      document.documentElement.classList.remove('modal-open');
      document.documentElement.style.overflow = '';
      document.body.style.overflow = '';
    };
  }, [showCarousel]);

  const handleDeleteItem = async (item: Item) => {
    if (!token) return;

    const confirmDelete = window.confirm(
      `Tem certeza que deseja deletar "${item.text}"?`,
    );

    if (!confirmDelete) return;

    try {
      const response = await fetch(`/api/acervo/${item.id}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (response.ok) {
        setItems(items.filter((i) => i.id !== item.id));
      } else {
        const errorData = await response.json();
        alert(`Erro ao deletar: ${errorData.error}`);
      }
    } catch (error) {
      console.error('Erro ao deletar item:', error);
      alert('Erro ao deletar item');
    }
  };

  const handleSaveItem = (savedItem: AcervoItem) => {
    // Recarregar a galeria após salvar
    window.location.reload();
  };

  const navigateImage = (itemId: number, direction: 'prev' | 'next') => {
    setItems((prevItems) =>
      prevItems.map((item) => {
        if (item.id === itemId) {
          const totalImages = item.allImages.length;
          let newIndex = item.currentImageIndex;

          if (direction === 'prev') {
            newIndex = newIndex === 0 ? totalImages - 1 : newIndex - 1;
          } else {
            newIndex = newIndex === totalImages - 1 ? 0 : newIndex + 1;
          }

          return { ...item, currentImageIndex: newIndex };
        }
        return item;
      }),
    );
  };

  // A peça pode ter vários valores ("A, B, C"): compara um a um.
  const combina = (valor: string | null | undefined, filtro: string) => {
    const f = filtro.trim().toLowerCase();
    if (!f) return true;
    return (valor || '')
      .split(',')
      .some((v) => v.trim().toLowerCase().includes(f));
  };

  // Os dois filtros funcionam juntos (E): com os dois preenchidos, a peça precisa
  // atender aos dois; com só um preenchido, vale só aquele.
  const itensFiltrados = items.filter(
    (it) =>
      combina(it.colecao, colecaoFilter) && combina(it.tags, acervoFilter),
  );

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64">
        <div className="text-xl text-gray-600">Carregando galeria...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex justify-center items-center h-64">
        <div className="text-xl text-red-600">Erro: {error}</div>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="mb-8 space-y-3">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <h1 className="text-gray-950">Filtrar por coleção</h1>
            <ColecaoSelector
              value={colecaoFilter}
              onChange={setColecaoFilter}
            />
          </div>
          <div>
            <h1 className="text-gray-950">Filtrar por acervo</h1>
            <ColecaoSelector
              id="acervo"
              label="Acervo"
              placeholder="Digite o nome do acervo ou selecione um existente"
              options={opcoesAcervo}
              value={acervoFilter}
              onChange={setAcervoFilter}
            />
          </div>
        </div>
        {(colecaoFilter || acervoFilter) && (
          <button
            type="button"
            onClick={() => {
              setColecaoFilter('');
              setAcervoFilter('');
            }}
            className="text-sm text-blue-700 underline hover:text-blue-900"
          >
            Limpar filtros
          </button>
        )}
      </div>
      <div className="flex justify-between items-center mb-12">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 mb-2">
            Galeria do Acervo
          </h1>
          <p className="text-gray-600">
            Explore os itens do acervo do Museu Histórico de São José
          </p>
        </div>
        {podeEditar && (
          <button
            type="button"
            onClick={handleAddItem}
            className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded"
          >
            <Plus size={20} />
            Adicionar Item
          </button>
        )}
      </div>

      {items.length > 0 && itensFiltrados.length === 0 && (
        <p className="mb-6 text-gray-600">
          Nenhum item encontrado com os filtros escolhidos.
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-8">
        {items.length === 0 ? (
          <div className="col-span-full flex flex-col items-center justify-center py-16">
            <div className="text-center">
              <div className="w-16 h-16 bg-gray-200 rounded-full flex items-center justify-center mx-auto mb-4">
                <ImageIcon size={24} className="text-gray-400" />
              </div>
              <h3 className="text-lg font-medium text-gray-900 mb-2">
                Nenhum item no acervo
              </h3>
              <p className="text-gray-600 mb-4">
                Adicione itens para começar a construir sua galeria
              </p>
              {podeEditar && (
                <button
                  type="button"
                  onClick={handleAddItem}
                  className="inline-flex items-center gap-2 bg-primary text-white px-4 py-2 rounded hover:bg-primary/90 transition-colors"
                >
                  <Plus size={16} />
                  Adicionar Primeiro Item
                </button>
              )}
            </div>
          </div>
        ) : (
          itensFiltrados
            .map((item) => {
              const currentImage = item.allImages[item.currentImageIndex];
              const hasMultipleImages = item.allImages.length > 1;
              const hasMultipleMedias = item.totalMedias > 1;

              return (
                <button
                  type="button"
                  key={item.id}
                  className="group relative bg-white rounded-lg shadow-md border border-gray-200 overflow-hidden cursor-pointer transition-all duration-300 hover:shadow-lg hover:-translate-y-1 text-left w-full"
                  onClick={() => handleViewItem(item)}
                >
                  {/* Área da imagem com fundo preto */}
                  <div className="relative w-full aspect-square bg-black flex items-center justify-center p-4">
                    <Image
                      src={currentImage}
                      alt={item.text}
                      width={300}
                      height={300}
                      className="max-w-full max-h-full object-contain transition-transform duration-300 group-hover:scale-105"
                      unoptimized
                    />

                    {/* Navegação de imagens */}
                    {hasMultipleImages && (
                      <>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigateImage(item.id, 'prev');
                          }}
                          className="absolute left-2 top-1/2 -translate-y-1/2 bg-white/20 hover:bg-white/30 text-white p-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <ChevronLeft size={16} />
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigateImage(item.id, 'next');
                          }}
                          className="absolute right-2 top-1/2 -translate-y-1/2 bg-white/20 hover:bg-white/30 text-white p-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <ChevronRight size={16} />
                        </button>

                        {/* Indicadores */}
                        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex gap-1">
                          {item.allImages.map((_, index) => (
                            <div
                              key={`${item.id}-indicator-${index}`}
                              className={`w-1.5 h-1.5 rounded-full transition-colors ${index === item.currentImageIndex
                                ? 'bg-white'
                                : 'bg-white/50'
                                }`}
                            />
                          ))}
                        </div>
                      </>
                    )}

                    {/* Contador de mídias */}
                    {hasMultipleMedias && (
                      <div className="absolute top-2 right-2 bg-black/70 text-white px-2 py-1 rounded text-xs">
                        {hasMultipleImages
                          ? `${item.currentImageIndex + 1}/${item.allImages.length}${item.totalMedias > item.allImages.length ? ` • ${item.totalMedias} total` : ''}`
                          : `${item.totalMedias} mídias`}
                      </div>
                    )}

                    {/* Controles admin */}
                    {podeEditar && (
                      <div className="absolute top-2 left-2 opacity-0 group-hover:opacity-100 transition-opacity flex gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleEditItem(item);
                          }}
                          className="text-foreground p-2 rounded-full shadow-lg bg-primary"
                          title="Editar"
                        >
                          <Edit size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteItem(item);
                          }}
                          className="text-foreground p-2 rounded-full shadow-lg bg-primary"
                          title="Deletar"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Área de informações */}
                  <div className="bg-white p-4 space-y-2">
                    <h3 className="font-semibold text-gray-900 text-sm leading-tight line-clamp-2 mb-3">
                      {item.text}
                    </h3>
                    {item.colecao && (
                      <div className="text-xs text-gray-500 mb-2">
                        Coleção: {item.colecao}
                      </div>
                    )}
                    <div className="text-xs text-gray-600 space-y-1">
                      {item.descricao && (
                        <p className="text-gray-600 text-xs mt-2 line-clamp-2">
                          {item.descricao}
                        </p>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
        )}
      </div>

      {showEditor && (
        <ItemEditor
          item={editingItem || { id: 0, titulo: '' }}
          type="acervo"
          onClose={() => {
            setShowEditor(false);
            setEditingItem(null);
          }}
          onSave={handleSaveItem}
        />
      )}

      {viewingItem && showCarousel && (() => {
        const imageMedias = (viewingItem.midias || []).filter(
          (m) => m.tipo === 'imagem',
        );
        // Modelo 3D da peça: arquivo .glb (modelo3d) e/ou incorporações (iframe).
        const iframeMedias = (viewingItem.midias || []).filter(
          (m) => m.tipo === 'iframe',
        );
        const tem3D = Boolean(viewingItem.modelo3d) || iframeMedias.length > 0;
        const indiceAtual = Math.min(
          imagemSelecionada,
          Math.max(imageMedias.length - 1, 0),
        );
        const mainImageUrl =
          imageMedias[indiceAtual]?.url ||
          viewingItem.imagemCapa ||
          viewingItem.imagem ||
          '';
        const irParaFoto = (delta: number) =>
          setImagemSelecionada(
            (indiceAtual + delta + imageMedias.length) % imageMedias.length,
          );

        return (
          <div
            role="dialog"
            className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/80 w-screen h-screen pointer-events-auto"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setShowCarousel(false);
                setViewingItem(null);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setShowCarousel(false);
                setViewingItem(null);
              }
            }}
            tabIndex={-1}
          >
            <div
              role="document"
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-lg max-w-4xl w-full mx-4 overflow-y-auto max-h-[90vh] shadow-2xl flex flex-col"
            >
              {/* Header com Título - Sticky */}
              <div className="sticky top-0 bg-white border-b border-gray-200 p-6 z-10">
                <div className="flex justify-between items-start">
                  <div>
                    <h2 className="text-3xl font-bold text-gray-800">
                      {viewingItem.titulo}
                    </h2>
                    {viewingItem.nome && viewingItem.nome !== viewingItem.titulo && (
                      <p className="text-gray-600 mt-1">{viewingItem.nome}</p>
                    )}
                    {viewingItem.numeroInventario && (
                      <p className="text-sm text-gray-500 mt-2">
                        Nº Inventário: <strong>{viewingItem.numeroInventario}</strong>
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCarousel(false);
                      setViewingItem(null);
                    }}
                    className="text-gray-400 hover:text-gray-600 text-xl"
                    title="Fechar (ESC)"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* Conteúdo Principal */}
              <div className="p-6 space-y-6">
                {/* Imagem Principal / Modelo 3D */}
                {(mainImageUrl || tem3D) && (
                  <div className="space-y-3">
                    {tem3D && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => setMostrar3D((v) => !v)}
                          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700"
                        >
                          {mostrar3D ? (
                            <>
                              <ImageIcon size={16} /> Ver fotos
                            </>
                          ) : (
                            <>
                              <Box size={16} /> Ver modelo 3D
                            </>
                          )}
                        </button>
                      </div>
                    )}

                    {tem3D && mostrar3D && (
                      <div className="space-y-3">
                        {viewingItem.modelo3d && (
                          <ModelViewer
                            src={viewingItem.modelo3d}
                            title={viewingItem.titulo}
                          />
                        )}
                        {iframeMedias.map((media) => (
                          <iframe
                            key={media.id || media.url}
                            src={media.url}
                            title={
                              media.titulo ||
                              `Modelo 3D de ${viewingItem.titulo}`
                            }
                            className="h-96 w-full rounded-lg border border-gray-200 bg-gray-100"
                            allow="fullscreen; xr-spatial-tracking"
                            allowFullScreen
                            loading="lazy"
                          />
                        ))}
                      </div>
                    )}

                    {!(tem3D && mostrar3D) && mainImageUrl && (
                      <div className="space-y-2">
                        <div className="relative rounded-lg overflow-hidden bg-gray-100 border border-gray-200">
                          <Image
                            src={mainImageUrl}
                            alt={viewingItem.titulo}
                            width={800}
                            height={500}
                            className="w-full h-auto object-contain max-h-96"
                            unoptimized
                          />
                          {imageMedias.length > 1 && (
                            <>
                              <button
                                type="button"
                                onClick={() => irParaFoto(-1)}
                                aria-label="Foto anterior"
                                className="absolute left-2 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-full bg-black/50 hover:bg-black/70 text-white text-2xl"
                              >
                                ‹
                              </button>
                              <button
                                type="button"
                                onClick={() => irParaFoto(1)}
                                aria-label="Próxima foto"
                                className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-full bg-black/50 hover:bg-black/70 text-white text-2xl"
                              >
                                ›
                              </button>
                              <span className="absolute bottom-2 right-2 bg-black/60 text-white text-xs px-2 py-1 rounded">
                                {indiceAtual + 1} / {imageMedias.length}
                              </span>
                            </>
                          )}
                        </div>

                        {imageMedias.length > 1 && (
                          <div className="flex gap-2 overflow-x-auto pb-1">
                            {imageMedias.map((media, index) => (
                              <button
                                type="button"
                                key={media.id || media.url}
                                onClick={() => setImagemSelecionada(index)}
                                aria-label={`Ver foto ${index + 1}`}
                                aria-current={index === indiceAtual}
                                className={`shrink-0 overflow-hidden rounded-md border-2 transition-all ${
                                  index === indiceAtual
                                    ? 'border-blue-500 ring-2 ring-blue-300'
                                    : 'border-gray-200 hover:border-blue-400'
                                }`}
                              >
                                <Image
                                  src={media.url}
                                  alt={media.titulo || `Foto ${index + 1} do item`}
                                  width={96}
                                  height={96}
                                  className="w-20 h-20 object-cover"
                                  unoptimized
                                />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Informações Básicas */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-gray-50 p-4 rounded-lg">
                  {viewingItem.colecao && (
                    <div>
                      <p className="text-xs text-gray-500 uppercase tracking-wide">Coleção</p>
                      <p className="text-gray-800 font-medium">{viewingItem.colecao}</p>
                    </div>
                  )}
                  {viewingItem.periodo && (
                    <div>
                      <p className="text-xs text-gray-500 uppercase tracking-wide">Período</p>
                      <p className="text-gray-800 font-medium">{viewingItem.periodo}</p>
                    </div>
                  )}
                  {viewingItem.dataProducao && (
                    <div>
                      <p className="text-xs text-gray-500 uppercase tracking-wide">Data de Produção</p>
                      <p className="text-gray-800 font-medium">{viewingItem.dataProducao}</p>
                    </div>
                  )}
                  {viewingItem.artista && (
                    <div>
                      <p className="text-xs text-gray-500 uppercase tracking-wide">Artista</p>
                      <p className="text-gray-800 font-medium">{viewingItem.artista}</p>
                    </div>
                  )}
                  {viewingItem.localizacao && (
                    <div>
                      <p className="text-xs text-gray-500 uppercase tracking-wide">Localização</p>
                      <p className="text-gray-800 font-medium">{viewingItem.localizacao}</p>
                    </div>
                  )}
                  {viewingItem.doador && (
                    <div>
                      <p className="text-xs text-gray-500 uppercase tracking-wide">Doador</p>
                      <p className="text-gray-800 font-medium">{viewingItem.doador}</p>
                    </div>
                  )}
                </div>

                {/* Características Técnicas */}
                {(viewingItem.material || viewingItem.tecnica || viewingItem.estadoConservacao || viewingItem.formaAquisicao) && (
                  <div className="border-l-4 border-blue-500 pl-4">
                    <h3 className="font-semibold text-gray-800 mb-3">Características</h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm text-gray-800">
                      {viewingItem.material && (
                        <p><strong className="text-gray-900">Material:</strong> {viewingItem.material}</p>
                      )}
                      {viewingItem.tecnica && (
                        <p><strong className="text-gray-900">Técnica:</strong> {viewingItem.tecnica}</p>
                      )}
                      {viewingItem.estadoConservacao && (
                        <p><strong className="text-gray-900">Estado:</strong> {viewingItem.estadoConservacao}</p>
                      )}
                      {viewingItem.formaAquisicao && (
                        <p><strong className="text-gray-900">Aquisição:</strong> {viewingItem.formaAquisicao}</p>
                      )}
                    </div>
                  </div>
                )}

                {/* Dimensões */}
                {(viewingItem.altura || viewingItem.largura || viewingItem.profundidade) && (
                  <div className="border-l-4 border-green-500 pl-4">
                    <h3 className="font-semibold text-gray-800 mb-2">Dimensões</h3>
                    <div className="text-sm text-gray-700 space-y-1">
                      {viewingItem.altura && <p>Altura: <strong>{viewingItem.altura}</strong></p>}
                      {viewingItem.largura && <p>Largura: <strong>{viewingItem.largura}</strong></p>}
                      {viewingItem.profundidade && <p>Profundidade: <strong>{viewingItem.profundidade}</strong></p>}
                    </div>
                  </div>
                )}

                {/* Local de Origem */}
                {(viewingItem.cidadeOrigem || viewingItem.estadoOrigem || viewingItem.paisOrigem) && (
                  <div className="border-l-4 border-purple-500 pl-4">
                    <h3 className="font-semibold text-gray-800 mb-2">Local de Origem</h3>
                    <p className="text-sm text-gray-700">
                      {[viewingItem.cidadeOrigem, viewingItem.estadoOrigem, viewingItem.paisOrigem]
                        .filter(Boolean)
                        .join(', ')}
                    </p>
                  </div>
                )}

                {/* Descrição */}
                {(viewingItem.descricao || viewingItem.conteudo) && (
                  <div className="border-l-4 border-yellow-500 pl-4">
                    <h3 className="font-semibold text-gray-800 mb-2">Descrição</h3>
                    <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">
                      {viewingItem.descricao || viewingItem.conteudo}
                    </p>
                  </div>
                )}

                {/* Contexto Histórico */}
                {viewingItem.contextoHistorico && (
                  <div className="border-l-4 border-orange-500 pl-4 bg-orange-50 p-4 rounded">
                    <h3 className="font-semibold text-gray-800 mb-2">Contexto Histórico</h3>
                    <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">
                      {viewingItem.contextoHistorico}
                    </p>
                  </div>
                )}

                {/* Tags */}
                {viewingItem.tags && (
                  <div>
                    <h3 className="font-semibold text-gray-800 mb-2 text-sm">Tags</h3>
                    <div className="flex flex-wrap gap-2">
                      {viewingItem.tags.split(',').map((tag: string, index: number) => (
                        <span
                          key={index}
                          className="bg-blue-100 text-blue-800 text-xs px-3 py-1 rounded-full"
                        >
                          {tag.trim()}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Documentos */}
                {(viewingItem.textosDrive || viewingItem.linkDrive || viewingItem.outrasFontes) && (
                  <div className="bg-blue-50 p-4 rounded-lg">
                    <h3 className="font-semibold text-gray-800 mb-2">Documentação</h3>
                    <div className="space-y-2 text-sm">
                      {viewingItem.textosDrive && (
                        <p className="text-gray-700"><strong>Textos:</strong> {viewingItem.textosDrive}</p>
                      )}
                      {viewingItem.linkDrive && (
                        <p>
                          <a
                            href={viewingItem.linkDrive}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-600 hover:underline font-medium"
                          >
                            📁 Acessar Google Drive
                          </a>
                        </p>
                      )}
                      {viewingItem.outrasFontes && (
                        <p className="text-gray-700"><strong>Outras fontes:</strong> {viewingItem.outrasFontes}</p>
                      )}
                    </div>
                  </div>
                )}

              </div>

              {/* Footer com Botão Fechar */}
              <div className="sticky bottom-0 bg-white border-t border-gray-200 p-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowCarousel(false);
                    setViewingItem(null);
                  }}
                  className="px-6 py-2 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded-lg font-medium transition-colors"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}