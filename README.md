# Museu Histórico de São José — Site
 
## Visão Geral
 
Este projeto é uma landing page responsiva para o **Museu Histórico de São José**, desenvolvida com **Next.js** e **Tailwind CSS**. O objetivo é proporcionar uma experiência imersiva aos visitantes, com acervo de peças (fotos e **modelos 3D interativos**), vídeos, artigos, tour virtual e jogos.
 
O acervo e os vídeos foram cadastrados no **Notion** e **exportados** para o banco de dados do site por um script. **Depois da exportação, o site não precisa mais do Notion**: ele lê tudo do próprio banco (MySQL) e dos arquivos guardados no Docker, e o conteúdo passa a ser editado pelo painel administrativo. O Notion só é usado se houver novas peças para importar (veja [Como funciona o conteúdo](#como-funciona-o-conteúdo)).
 
## Documentação funcional
 
- [Casos de uso observados no código](docs/casos-de-uso.md) — documentação reversa dos fluxos de visitantes e administradores, com pontos ainda pendentes de validação.
 
## Tecnologias Utilizadas
 
- **Next.js 14** (React Framework, App Router)
- **Tailwind CSS** (Estilização)
- **TypeScript** (Tipagem)
- **Three.js** (Visualizador de modelos 3D e tour virtual)
- **Prisma + MySQL** (Banco de dados)
- **Notion API** (Origem da exportação do acervo e dos vídeos)
- **sharp** e **heic-convert** (Conversão de imagens para WebP)
- **Docker e Docker Compose** (Containerização)
- **Caddy** (Proxy reverso em produção)
- **Biome** (Lint e formatação)
 
## Sumário
 
1. [Como funciona o conteúdo](#como-funciona-o-conteúdo)
2. [Pré-requisitos](#pré-requisitos)
3. [Como rodar o projeto com Docker (recomendado)](#como-rodar-o-projeto-com-docker-recomendado)
4. [Configurando o Notion](#configurando-o-notion)
5. [Rotina do dia a dia](#rotina-do-dia-a-dia)
6. [Rodar o projeto sem Docker](#rodar-o-projeto-sem-docker)
7. [Banco de dados: MySQL + Prisma](#banco-de-dados-mysql--prisma)
8. [Produção e backup](#produção-e-backup)
9. [Estrutura do projeto](#estrutura-do-projeto)
10. [Diagrama do banco de dados](#diagrama-do-banco-de-dados)
11. [Boas práticas](#boas-práticas)
12. [Segurança](#segurança)
13. [Futuras alterações](#futuras-alterações)
 
---
 
## Como funciona o conteúdo
 
```mermaid
flowchart LR
    N[("Notion<br/>acervo e vídeos")] -->|"npm run sync-notion<br/>(importação)"| S["scripts/sync-notion.ts"]
    S -->|"cria o que ainda não existe"| DB[("MySQL (Prisma)")]
    S -->|"fotos WebP, vídeos e modelos .glb"| V[("Volume uploads_data")]
    P["Painel administrativo"] -->|"edições"| DB
    P -->|"uploads"| V
    V --> M["Rota /media/*"]
    DB --> A["Site Next.js"]
    M --> A
```
 
### Princípios
 
- **O site nunca consulta o Notion quando alguém o visita.** Ele lê o MySQL e os arquivos do volume do Docker.
- **O Notion é a origem da exportação.** O comando `sync-notion` lê os bancos do Notion (acervo e vídeos) e grava tudo no MySQL, baixando fotos, vídeos e modelos 3D para o volume do Docker.
- **Depois da exportação, o painel manda.** O que for editado no painel fica salvo no MySQL e **não é desfeito** por novas importações. Não é preciso atualizar o Notion depois de uma edição.
- **O Notion só é necessário para importar peças novas** ou, de propósito, para sobrescrever dados com `--update`.
 
Se o Notion sair do ar ou o token for revogado, o site continua funcionando normalmente.
 
### Comandos de importação
 
Dentro do container (prefixe com `docker compose exec app`):
 
```bash
npm run sync-notion                  # IMPORTA o que ainda não está no banco; não toca no que já existe
npm run sync-notion -- --update      # SOBRESCREVE com o Notion o que já está no banco
npm run sync-notion -- acervo        # só o acervo (também aceita: videos)
npm run sync-notion -- --force       # baixa as mídias de novo
npm run sync-notion -- --check       # não grava nada: compara o Notion com o banco
npm run sync-notion -- --clean-legacy  # veja o aviso abaixo
```
 
- **Modo padrão (importação):** peças e vídeos novos no Notion são criados; os que já estão no banco (identificados pelo `notionId`) são mantidos como estão, inclusive com as edições feitas no painel. Nada é desativado ou apagado.
- **`--update`:** regrava no banco tudo o que vem do Notion e desativa o que foi removido de lá. **Apaga as edições feitas pelo painel** nas peças e vídeos que vieram do Notion. Use só quando essa for a intenção (por exemplo, na primeira carga, para trazer colunas novas como o modelo 3D).
- **`--check`:** mostra as colunas do Notion que o sync não consegue ler, compara as classificações (coleção, acervo, período, material, técnica, doador, estado) valor a valor, a quantidade de peças e se há mídias com link externo. Serve de evidência logo após uma exportação; depois de edições pelo painel, diferenças são esperadas.
- **`--clean-legacy`:** desativa **toda** peça e vídeo sem `notionId`, ou seja, os que existiam antes da integração e **também os criados diretamente pelo painel**. Use no máximo uma vez, logo após a primeira importação e antes de usar o painel para criar peças.
 
Peças antigas (de antes da integração) com o mesmo `Nº de Inventário` de uma peça do Notion são vinculadas a ela, mantendo o mesmo `id`.
 
### O que cada coluna do Notion vira no banco
 
**Acervo** (`Acervo` e `AcervoMidia`):
 
| Coluna no Notion | Campo no banco |
|---|---|
| `Nome` | `titulo` e `nome` |
| `Acervo` | `tags` (usada no filtro "Acervo") |
| `Add` (caixa de seleção) | `ativo` (peça visível ou não) |
| `Arquivos e mídia` | `imagem`, `imagemCapa` (primeira foto) e uma linha em `AcervoMidia` por foto |
| `Coleção` | `colecao` (usada no filtro "Coleção") |
| `Contexto Historico` | `contextoHistorico` |
| `Data de Produção` | `dataProducao` |
| `Dimensões` | `altura`, `largura` e `profundidade` (veja abaixo) |
| `Doador` | `doador` |
| `Estado de Conservação` | `estadoConservacao` |
| `Local de Origem` | `cidadeOrigem`, `estadoOrigem` e `paisOrigem` (veja abaixo) |
| `Material` | `material` |
| `Nº de Inventário` | `numeroInventario` |
| `Período/Época` | `periodo` |
| `Técnica` | `tecnica` |
| `Descrição` (opcional) | `descricao` |
| `Artista` (opcional) | `artista` |
| `Localização` (opcional) | `localizacao` |
| `Forma de Aquisição` (opcional) | `formaAquisicao` |
| `Modelo 3D` (opcional, arquivo `.glb`) | `modelo3d` (arquivo baixado e servido em `/media/modelos/...`) |
 
As colunas marcadas como opcionais só são lidas se existirem no Notion.
 
- **Dimensões:** se o texto tiver o formato `Altura: 30 cm, Largura: 20 cm, Profundidade: 10 cm`, cada medida vai para o seu campo. Caso contrário, o texto inteiro vai para `altura`.
- **Local de Origem:** o formato esperado é `Cidade - UF - País`. Se houver só a cidade, o país assume "Brasil".
- **Coleções e acervos múltiplos:** o Notion exporta várias opções de uma coluna em um só texto separado por vírgula (`Cerâmica, Religioso`). O site separa esses valores nos filtros.
- **Ordem:** as peças são numeradas pela ordem de criação no Notion.
 
**Vídeos** (`VideoEspecial`):
 
| Coluna no Notion | Campo no banco |
|---|---|
| `Nome` | `titulo` |
| `Descrição` | `descricao` |
| `tipo` | `tipo` (padrão: `especial`). Vídeos do tipo `banner` não aparecem na galeria de vídeos |
| `thumbnail` | `thumbnail` (imagem baixada e convertida para WebP) |
| `Arquivos e mídia` | `video` (arquivo baixado e servido em `/media/videos/...`). **É o preferido.** |
| `URL` | `video`, usada só se não houver arquivo anexado (YouTube, Drive etc.) |
| `Ordem` (opcional) | `ordem` (padrão: posição na lista) |
| `Add` | `ativo` |
| `Créditos`, `Créditos adicionais`, `Duração`, `Produção` | `creditos`, `creditosAdicionais`, `duracao`, `producao` |
 
A galeria de vídeos exibe título, descrição e créditos (completos).
 
Os nomes das colunas estão no topo de `scripts/sync-notion.ts` (constantes `ACERVO` e `VIDEOS`) e podem ser ajustados.
 
---
 
### Decodificador Draco (modelos 3D)
 
Os modelos `.glb` do museu usam compressão Draco. O decodificador fica em `public/draco/` e **precisa estar no repositório**. Se a pasta estiver faltando:
 
```bash
mkdir -p public/draco
cp node_modules/three/examples/jsm/libs/draco/gltf/* public/draco/
git add public/draco
```
 
Devem ficar três arquivos: `draco_decoder.js`, `draco_decoder.wasm` e `draco_wasm_wrapper.js`. Modelos com compressão Meshopt ou texturas KTX2 ainda não são suportados.
 
---
 
## Pré-requisitos
 
- [Git](https://git-scm.com/)
- [Docker](https://docs.docker.com/engine/install/) com o plugin **Docker Compose** (`docker compose version` deve funcionar)
- Para importar do Notion: acesso aos bancos do museu (veja [Configurando o Notion](#configurando-o-notion))
- Para rodar sem Docker: Node.js 20+ e um servidor MySQL
 
No Linux, para usar o Docker sem `sudo`:
 
```bash
sudo usermod -aG docker $USER
```
 
Depois saia da sessão e entre de novo.
 
## Como rodar o projeto com Docker (recomendado)
 
### 1. Clonar o repositório
 
```bash
git clone https://github.com/Projeto-Site-do-Museu/ifsc-museu-saojose.git
cd ifsc-museu-saojose
```
 
(Se estiver usando um fork, troque pelo endereço do seu fork.)
 
### 2. Criar o arquivo `.env`
 
```bash
cp .env.example .env
```
 
Preencha as variáveis, **sem aspas e sem espaços ao redor do `=`**:
 
| Variável | Descrição |
|---|---|
| `JWT_SECRET` | Frase longa e aleatória usada para assinar os logins do painel |
| `MY_DATABASE` | Nome do banco MySQL (ex.: `museu`) |
| `MY_SECRET_PW` | Senha do usuário `root` do MySQL. Você escolhe; use só letras e números |
| `DATABASE_URL` | `mysql://root:SENHA@mysql:3306/NOME_DO_BANCO` (mesma senha e mesmo nome acima; o host é `mysql`, o nome do serviço no Compose) |
| `ADMIN_PASSWORD` | Senha do primeiro administrador, usada pelo `setup-db` |
| `ADMIN_EMAIL` | (opcional) E-mail do primeiro administrador. Padrão: `admin@acervo.local` |
| `NOTION_TOKEN` | Token da conexão do Notion (só para importar) |
| `NOTION_ACERVO_DATABASE_ID` | ID do banco do acervo no Notion |
| `NOTION_VIDEOS_DATABASE_ID` | ID do banco de vídeos no Notion |
| `MEDIA_DIR` | (opcional) Pasta das mídias. Padrão: `uploads/notion`, dentro do volume |
 
> **Nunca envie o `.env` ao GitHub.** Confira se ele está no `.gitignore`.
 
### 3. Criar a rede do Docker (uma única vez)
 
```bash
docker network create museu_network
```
 
### 4. Subir o projeto
 
```bash
docker compose up -d --build
```
 
O primeiro build leva alguns minutos. Antes dele, confirme que a pasta `public/draco/` existe. Quando terminar, o site fica em `http://localhost:3000`.
 
### 5. Criar as tabelas do banco (primeira vez)
 
```bash
docker compose exec app npx prisma db push
```
 
Se aparecer erro de conexão, espere alguns segundos até o MySQL terminar de iniciar e tente de novo.
 
### 6. Criar o administrador (primeira vez)
 
```bash
docker compose exec app npm run setup-db
```
 
Cria o administrador (com a senha de `ADMIN_PASSWORD`), os artigos e o carrossel iniciais e as configurações do site. Não importa o acervo, não apaga nada e pode ser repetido sem duplicar dados.
 
### 7. Importar o acervo e os vídeos do Notion
 
```bash
docker compose exec app npm run sync-notion
```
 
Em um banco vazio, importa tudo. Na primeira vez, baixa e converte todas as fotos, vídeos e modelos 3D, e pode levar vários minutos; o terminal mostra o progresso (`[12/216] Nome da peça`) e, ao final, um resumo. Depois recarregue o site em `http://localhost:3000`.
 
> **Rode sempre dentro do Docker** (`docker compose exec app ...`). Fora dele, o banco (`mysql:3306`) não é encontrado e as mídias iriam para o seu computador, não para o volume que o site usa.
 
## Configurando o Notion
 
Necessário só para importar peças.
 
1. Acesse **Ferramentas do desenvolvedor → Developer connections** e crie uma conexão com autenticação por **token de API** (conexão interna). Em permissões, deixe apenas **ler conteúdo**. Esse tipo de conexão não depende da conta de uma pessoa nem expira como os tokens de acesso individuais.
2. Copie o token para `NOTION_TOKEN` no `.env`.
3. Abra cada banco (acervo e vídeos) no Notion, clique em **⋯ → Conexões** e adicione a conexão criada. Sem isso, a API responde "não encontrado".
4. O ID de cada banco é o trecho de 32 caracteres na URL da página do banco. Coloque-os em `NOTION_ACERVO_DATABASE_ID` e `NOTION_VIDEOS_DATABASE_ID`.
 
Formatos de imagem aceitos: JPG, PNG, WebP, GIF, AVIF, TIFF e HEIC. Modelos 3D: `.glb`. Os limites de tamanho de arquivo dependem do plano do Notion.
 
## Rotina do dia a dia
 
| Situação | Comando |
|---|---|
| Iniciar o projeto | `docker compose up -d` |
| Parar o projeto | `docker compose stop` |
| Mudou o código do site | `docker compose up -d --build` |
| Mudou o `schema.prisma` | `docker compose up -d --build` e depois `docker compose exec app npx prisma db push` |
| Entraram peças novas no Notion | `docker compose exec app npm run sync-notion` |
| Mudou o `.env` | `docker compose up -d` |
| Ver os logs do site | `docker compose logs -f app` |
| Ver o estado dos containers | `docker compose ps` |
 
> Evite `docker compose down -v`: o `-v` apaga os volumes (banco de dados e arquivos).
 
## Rodar o projeto sem Docker
 
Requer um MySQL acessível (veja [Banco de dados](#banco-de-dados-mysql--prisma)). No `.env.local`, use `localhost` no lugar de `mysql` na `DATABASE_URL`. O MySQL do `docker-compose.yml` não expõe a porta 3306 para fora do Docker; para usá-lo com o servidor de desenvolvimento local, adicione `ports: ["3306:3306"]` ao serviço `mysql`.
 
### Servidor de desenvolvimento
 
```bash
npm install
npx prisma generate
npx prisma db push
npm run dev
# ou
yarn install
yarn dev
```
 
Acesse `http://localhost:3000` no navegador. Se a porta 3000 estiver ocupada (por exemplo, pelo container do Docker), o Next usa a 3001 e avisa no terminal.
 
### Servidor definitivo
 
```bash
npm run build
npm run start
```
 
O `build` gera uma versão otimizada do site; qualquer erro no código pode impedi-lo e precisa ser corrigido antes.
 
## Banco de dados: MySQL + Prisma
 
### Dependências
 
- [MySQL](https://www.mysql.com/) (servidor de banco de dados relacional)
- [Prisma ORM](https://www.prisma.io/) (`prisma` e `@prisma/client`)
- [bcryptjs](https://www.npmjs.com/package/bcryptjs) (hash de senhas)
 
Com `npm install`, tudo isso já vem instalado.
 
### MySQL local (sem Docker)
 
1. Instale o MySQL:
 
```bash
sudo apt update
sudo apt install mysql-server
```
 
2. Crie um usuário e o banco:
 
```bash
sudo mysql
```
 
```sql
CREATE USER 'admin'@'localhost' IDENTIFIED BY 'SUA_SENHA';
CREATE DATABASE database_museu;
GRANT ALL PRIVILEGES ON database_museu.* TO 'admin'@'localhost';
FLUSH PRIVILEGES;
EXIT;
```
 
3. Configure a conexão no `.env`:
 
```env
DATABASE_URL="mysql://admin:SUA_SENHA@localhost:3306/database_museu"
```
 
### Comandos Prisma
 
- **Aplicar o schema ao banco** (usado no fluxo com Docker):
 
```bash
npx prisma db push
```
 
- **Criar uma migration versionada** (para manter o histórico de alterações):
 
```bash
npx prisma migrate dev --name nome-da-alteracao
```
 
- **Visualizar e editar dados pela interface web:**
 
```bash
npx prisma studio
```
 
- **Gerar o client do Prisma** (após alterar o schema):
 
```bash
npx prisma generate
```
 
> Sempre que alterar o `prisma/schema.prisma`, rode `npx prisma generate` e atualize o banco (`db push` ou `migrate dev`). Se a importação acusar `value is too long for the column's type`, o campo precisa de `@db.Text`: no MySQL, o `String` padrão do Prisma tem só 191 caracteres.

### Administradores
 
O primeiro administrador é criado pelo `npm run setup-db`. Para criar outro manualmente, gere o hash da senha:
 
```bash
node -e "console.log(require('bcryptjs').hashSync(process.argv[1], 10))" 'SUA_SENHA'
```
 
Use o resultado no campo `senhaHash` ao criar o usuário na tabela `Usuario` (com `role` igual a `admin`).
 
### Consultar o banco no Docker
 
```bash
docker compose exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE" --default-character-set=utf8mb4 -e "SELECT COUNT(*) FROM Acervo;"'
```
 
### Boas práticas
 
- **Nunca salve senhas em texto puro:** use sempre hash (`bcryptjs`).
- **Use variáveis de ambiente:** nunca coloque senhas ou tokens no código.
- **Mantenha o `schema.prisma` atualizado** sempre que alterar entidades ou relacionamentos.
- **Use o Prisma Client para as consultas:** evita SQL Injection e facilita a manutenção.
- **Faça backup regular do banco e dos arquivos**, principalmente em produção.

### Referências
 
- [Documentação Prisma](https://www.prisma.io/docs/)
- [Documentação MySQL](https://dev.mysql.com/doc/)
- [Prisma + Next.js](https://www.prisma.io/docs/guides/development-environment/nextjs)
- [Notion API](https://developers.notion.com/)
- [Three.js](https://threejs.org/docs/)

## Produção e backup
 
O `Caddyfile` do repositório configura o proxy reverso do site. Em produção:
 
1. Clone o repositório no servidor e crie o `.env` com valores próprios (senhas diferentes das de teste).
2. Siga os passos da seção "Como rodar o projeto com Docker".
3. Para publicar uma versão nova do código, rode `docker compose up -d --build`.
4. Não é preciso agendar a sincronização: depois da exportação, o conteúdo é mantido pelo painel.
 
Se alguma página lê o Prisma durante o build, ela mostrará dados antigos até o próximo build; nesse caso, use `export const dynamic = 'force-dynamic'` ou `revalidate` na página. O `mysql` deve ter `restart: unless-stopped` no `docker-compose.yml`, para voltar junto com o site depois de um reinício do servidor.
 
### Backup
 
Os dados vivem nos volumes do Docker, não no Git. Faça backup dos dois:
 
```bash
# Banco de dados
docker compose exec -T mysql sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' > backup.sql
 
# Fotos, vídeos e modelos 3D (confira o nome do volume com: docker volume ls)
docker run --rm -v ifsc-museu-saojose_uploads_data:/dados -v "$PWD":/backup alpine \
  tar czf /backup/uploads-backup.tgz -C /dados .
```

## Estrutura do projeto
 
```
/
├── prisma/              # Schema do banco (schema.prisma) e seed
├── public/              # Arquivos estáticos do site
│   └── draco/           # Decodificador Draco do visualizador 3D (deve estar no Git)
├── scripts/             # sync-notion.ts (importação) e setup-database.ts (administrador e dados iniciais)
├── docs/                # Documentação adicional
├── src/                 # Código-fonte do projeto
│   ├── app/             # Páginas e rotas da aplicação
│   │   ├── globals.css  # CSS global (use só para configurações globais; nas páginas use classes Tailwind)
│   │   ├── page.tsx     # Página principal (Home)
│   │   ├── about/       # Página Sobre
│   │   ├── acervo/      # Página Acervo
│   │   ├── tour/        # Página do Tour virtual
│   │   ├── media/       # Rota /media/* que serve fotos, vídeos e modelos 3D do volume
│   │   └── api/         # Rotas de API (acervo, vídeos, artigos, login, upload...)
│   ├── components/      # Componentes (GallerySection, ColecaoSelector, ModelViewer, VideoGallery...)
│   └── lib/             # Utilitários (prisma, autenticação, fileUtils...)
├── Dockerfile           # Imagem de produção
├── docker-compose.yml   # Site (app), MySQL e volumes
├── Caddyfile            # Proxy reverso para produção
├── next.config.mjs      # Configuração do Next.js
├── biome.jsonc          # Configuração de lint e formatação
├── tailwind.config.ts   # Configuração do Tailwind
├── tsconfig.json        # Configuração do TypeScript
└── package.json         # Dependências e scripts
```

## Diagrama do banco de dados
 
Fonte: `prisma/schema.prisma` (confira lá em caso de divergência). Campos marcados como "opcional" aceitam `NULL`. Os campos `notionId` guardam o ID da página no Notion e são preenchidos pela importação.
 
```mermaid
erDiagram
    Usuario {
        Int id PK "autoincrement()"
        String nome
        String email UK
        String senhaHash
        String role
        Boolean ativo
        DateTime createdAt
        DateTime updatedAt
    }
    Artigo {
        Int id PK "autoincrement()"
        String titulo
        String resumo "opcional; Text"
        String conteudo "LongText"
        String imagem "opcional"
        String video "opcional"
        DateTime dataPublicacao "opcional"
        Boolean ativo
        DateTime createdAt
        DateTime updatedAt
        Int usuarioId FK
    }
    Acervo {
        Int id PK "autoincrement()"
        String titulo
        String descricao "opcional; Text"
        String imagem "opcional"
        Int ordem "opcional"
        String colecao "opcional"
        Boolean ativo
        DateTime createdAt
        DateTime updatedAt
        Int usuarioId FK
        String nome "opcional"
        String numeroInventario "opcional"
        String artista "opcional"
        String tags "opcional; coluna Acervo do Notion"
        String localizacao "opcional"
        String periodo "opcional"
        String dataProducao "opcional"
        String material "opcional; Text"
        String tecnica "opcional; Text"
        String altura "opcional; Text"
        String largura "opcional"
        String profundidade "opcional"
        String cidadeOrigem "opcional"
        String estadoOrigem "opcional"
        String paisOrigem "opcional"
        String contextoHistorico "opcional; Text"
        String doador "opcional"
        String formaAquisicao "opcional"
        String estadoConservacao "opcional"
        String imagemCapa "opcional"
        String modelo3d "opcional; Text; arquivo .glb"
        String notionId UK "opcional; id da página no Notion"
    }
    AcervoMidia {
        Int id PK "autoincrement()"
        Int acervoId FK
        String tipo "imagem ou iframe"
        String url "Text"
        String titulo "opcional"
        Int ordem "opcional"
        Boolean ativo
        DateTime createdAt
    }
    VideoEspecial {
        Int id PK "autoincrement()"
        String titulo
        String descricao "opcional; Text"
        String tipo
        String video "Text"
        String thumbnail "opcional"
        String creditos "opcional; Text"
        String creditosAdicionais "opcional; Text"
        String duracao "opcional"
        String producao "opcional; Text"
        Int ordem "opcional"
        Boolean ativo
        DateTime createdAt
        DateTime updatedAt
        Int usuarioId FK
        String notionId UK "opcional; id da página no Notion"
    }
    ContadorVisitante {
        Int id PK "autoincrement()"
        Int contador
        DateTime dataRegistro
        String ipOrigem "opcional"
        String userAgent "opcional"
        DateTime createdAt
    }
    Configuracao {
        Int id PK "autoincrement()"
        String chave UK
        String valor "Text"
        String descricao "opcional"
        DateTime createdAt
        DateTime updatedAt
    }
 
    Usuario ||--o{ Artigo : "escreve"
    Usuario ||--o{ Acervo : "gerencia"
    Usuario ||--o{ VideoEspecial : "administra"
    Acervo ||--o{ AcervoMidia : "possui"
```
 
A exclusão de um `Acervo` remove suas `AcervoMidia` em cascata, conforme a relação definida no Prisma. A exclusão feita pelo painel é lógica: o item fica com `ativo = false` e deixa de aparecer no site.

## Boas práticas

### Mobile First com Tailwind CSS

O projeto foi criado em Next.js com Tailwind CSS, utilizando conceitos de **Mobile First**. Caso altere a estrutura do código, tome *MUITO* cuidado para não quebrar essas práticas. Toda a responsividade do site gira em torno do Mobile First: os estilos comuns permanecem inalterados, e os estilos que diferem entre mobile e web devem ser escritos assim:

```tsx
className="estilo-para-mobile md:estilo-para-web"
```

Mantendo essa estrutura, a responsividade do site é fácil de ajustar.

### Utilize apenas as versões novas do Next

As principais funcionalidades do site seguem as boas práticas das versões mais recentes do Next.js (App Router). Em novas alterações, observe o restante do código e não adicione sintaxe antiga, pois provavelmente estará incorreta.

### Padrões gerais

- **Componentização:** componentes reutilizáveis para facilitar a manutenção.
- **Responsividade:** Tailwind CSS para adaptação a diferentes tamanhos de tela.
- **Code style:** o projeto usa **Biome**. Rode `npm run lint` para verificar e `npm run lint:fix` / `npm run format:fix` para corrigir.
- **Performance:** imagens otimizadas (WebP) e uso de **lazy loading**.

## Segurança

- Nunca versione o `.env`, tokens ou senhas.
- Use uma conexão do Notion com permissão apenas de leitura.
- Troque a senha padrão do administrador antes de colocar o site no ar.
- Não escreva senhas reais na documentação ou nos scripts.
- Se algum token ou senha já esteve em um commit, considere-o comprometido e gere outro: o histórico do Git guarda tudo.

## Futuras alterações

- Ampliar o painel para editar os demais metadados do acervo (material, técnica, período, tags  do filtro "Acervo"...).
- Salvar no banco os campos `Créditos`, `Duração` e `Produção` dos vídeos.
- Novos jogos, usando os mesmos dados do acervo.

## Considerações finais

Caso precise adicionar novas funcionalidades ou fazer manutenção, siga os padrões estabelecidos e consulte a documentação do Next.js e do Tailwind CSS.

## Créditos

Projeto de extensão do Instituto Federal de Santa Catarina (IFSC) em parceria com o Museu Histórico de São José. Adicione aqui a equipe, os orientadores e a licença do projeto.'