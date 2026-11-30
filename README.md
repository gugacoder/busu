# Busu

**Busu: ônibus de Juiz de Fora.** Um app para saber quando passa o seu ônibus, no seu sentido, no seu ponto. Esta primeira versão atende só Juiz de Fora (MG).

- A documentação da frente está em [`docs/`](docs/README.md): o problema, o inventário e as histórias de usuário.
- O código está em `apps/` (npm workspaces). `apps/server` (API) e `apps/web` (o app de celular, Vite + Preact).

## Como usar

Precisa de Node 24 ou mais novo.

```
npm install          # instala tudo, na raiz
npm run typecheck    # confere os tipos
npm test             # roda os testes (sem rede: usam respostas gravadas)
npm run dev:server   # sobe o servidor em http://localhost:8787 (PORT muda a porta), com AUTH_DEV_LOG_CODES=1
```

### O app inteiro numa porta só

```
npm run start        # constrói o front (apps/web/dist) e sobe o servidor, que entrega front e API
```

Porta em `PORT` (padrão 8787); endereço em `HOST` (padrão `127.0.0.1`, ou seja, só este computador: para abrir no celular, defina `HOST=0.0.0.0` de propósito). `WEB_DIST` muda a pasta do build (padrão `apps/web/dist`). Sem a pasta do build, o servidor sobe só com a API e avisa ao subir. `/api/*` e `/health` têm precedência; qualquer outro GET sem extensão devolve o `index.html` (app de uma página), e arquivo com extensão que não existe dá 404. `index.html`, `sw.js`, `manifest.webmanifest` e `registerSW.js` vão com `no-cache`; `assets/` com cache de 1 ano e `immutable`; o resto, 1 hora. Respostas de texto saem comprimidas.

Teste rápido do servidor: `GET http://localhost:8787/health` devolve `{"ok":true}`.

### Login por e-mail com código

Ao abrir sem sessão, o app mostra a tela de entrada: e-mail, depois o código de 6 números que chega por e-mail. Não há senha.

| variável | para quê | padrão |
|---|---|---|
| `OPERATOR_EMAIL` | o operator fixo, que aprova a entrada dos outros | vazia fora de produção; em produção, o servidor recusa subir sem ela |
| `PUBLIC_URL` | o endereço do app, sem caminho (`https://busu.example.com`): os links dos e-mails saem daqui | `http://127.0.0.1:<PORT>`; em produção é obrigatória, com `https` |
| `ACCESS_KEY` | chave dos registros derivados do e-mail (32 caracteres ou mais) | gerada em `DATA_DIR/access.key` |
| `MAIL_MAX_NOTICES_PER_DAY` | teto de avisos e convites a cada 24 h, separado do dos códigos | `200` |
| `AUTH_MAX_CODES_PER_HOUR` | teto de códigos enviados por hora, somando todos os e-mails | `30` |
| `AUTH_MAX_CODES_PER_DAY` | o mesmo teto, por dia | `500` |
| `DATA_DIR_MAX_MB` | teto de `DATA_DIR`, em MB ocupados no disco (blocos de 4 KB) | `500` |
| `AUTH_DEV_LOG_CODES` | `1`: sem chave de e-mail, escreve o código no registro do servidor (só desenvolvimento; `npm run dev:server` liga, por `apps/server/dev.env`) | desligado |
| `HOSTINGER_MAIL_API_KEY` | chave da Hostinger Mail API, que envia o código | sem ela: ver abaixo |
| `MAIL_FROM` | a caixa que envia (tem de ser uma caixa dessa chave) | sem ela: ver abaixo |
| `MAIL_API_BASE` | endereço da API de e-mail (nos testes, um servidor falso) | `https://api.mail.hostinger.com` |
| `SESSION_TTL_DAYS` | dias sem uso até a sessão vencer (cada uso renova) | `60` |
| `SESSION_MAX_DAYS` | teto absoluto: dias desde a entrada até a sessão vencer, mesmo em uso | `365` |
| `DATA_DIR` | pasta das sessões e dos dados de cada conta (não regenerável) | `apps/server/.data/`; na imagem Docker, `/data/accounts` |

- **Sem `HOSTINGER_MAIL_API_KEY` ou `MAIL_FROM`:** o código só vai para o registro do servidor com `AUTH_DEV_LOG_CODES=1` (`login (AUTH_DEV_LOG_CODES=1, sem envio de e-mail): código de ...`), para desenvolver sem e-mail; `npm run dev:server` liga essa opção (arquivo `apps/server/dev.env`; uma variável já definida no ambiente vale mais). Sem a chave e sem a opção, o app sobe normalmente, mas o pedido de código responde 503 "Login indisponível: envio de e-mail não configurado." Quem roda `node src/node.ts` direto precisa definir `AUTH_DEV_LOG_CODES=1` para ver o código.
- **Em produção (`NODE_ENV=production`, como na imagem Docker):** o servidor recusa subir (código de saída 1, motivo no registro) sem `OPERATOR_EMAIL`, sem uma `PUBLIC_URL` válida ou com `AUTH_DEV_LOG_CODES=1`; o cookie de sessão é sempre `Secure`.
- **Rotas:** `POST /api/auth/request` `{email}` (a resposta não depende de quem é a pessoa), `POST /api/auth/verify` `{email, code}`, `GET /api/auth/me`, `POST /api/auth/logout` e `POST /api/auth/logout-all` (todos os aparelhos). Quem pode chamar cada rota `/api/*` está em `apps/server/src/access/policy.ts`; uma rota fora da tabela exige acesso. Sem sessão, 401; sem acesso ou sem o papel, 403; `/health` e os arquivos do front seguem públicos.
- **Código:** 6 dígitos aleatórios, guardado só como hash, em memória; vale 10 minutos e 3 tentativas, e só no navegador que o pediu. Cada pedido aceito gera um desafio aleatório num cookie (`__Host-busu_login`: `HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=600`; por HTTP em desenvolvimento, `busu_login`, sem `Secure`). Sem esse cookie, o código certo não entra, e os erros de outra pessoa não mexem nele: não há bloqueio por e-mail. Um reenvio no mesmo navegador troca só o código dele; uma recusa por limite (429, 503) mantém o desafio que o navegador já tinha ou, se não havia, grava um novo (igual para todos; ver a reserva abaixo). O código vai no começo do assunto do e-mail ("123456 é o seu código do Busu"), para ser lido na notificação do celular.
- **Limites de envio:** por rede (IPv4 ou IPv6 /64), 6 por hora e 20 por dia; por IPv6 /48, 12 e 40; por rede + caixa, 1 por minuto, 3 em 15 minutos e 5 por dia; por caixa, 10 por dia; no total, `AUTH_MAX_CODES_PER_HOUR` e `AUTH_MAX_CODES_PER_DAY`. Um pedido recusado não gasta essas cotas. À parte, cada rede pode fazer 10 pedidos (contando os recusados) e 30 tentativas de código a cada 15 minutos. A "caixa" é o e-mail sem `+tag` (no Gmail, também sem pontos, e `googlemail.com` vale como `gmail.com`) e só serve para as cotas: a conta e o destino são o endereço digitado. As janelas são fixas, e os contadores ficam em memória (um reinício zera).
- **Total esgotado:** todos recebem o mesmo 503 "Não conseguimos enviar códigos agora. Tente mais tarde.".
- **Reserva dos operators:** quando um limite recusaria o pedido, cada operator ainda tem até 2 códigos por hora e 6 por dia, e no máximo 1 por hora a partir da mesma rede. A resposta é a mesma recusa que todos recebem (status, corpo, cabeçalhos e cookie): o operator vê o erro, o código chega e ele entra por "Já tenho um código", no mesmo navegador. Ela não sai se aquele navegador já tem um código válido, e não gasta as cotas comuns. Quem usar várias redes pode gastar também a reserva; nesse caso, só dá para entrar pelas sessões abertas até as janelas virarem (ou depois de reiniciar o servidor, que zera os contadores de códigos).
- **Total de e-mails:** códigos, avisos e a reserva (10 operators x 6) precisam somar menos de 1.000 por dia, ou o servidor recusa subir. O teto de códigos usa janelas fixas, zeradas num reinício. O de avisos vale para quaisquer 24 h e fica em disco.
- **E-mail aceito:** só um endereço simples em ASCII; aspas, controles e `<>()[],;:\` dão 400. Domínio com acento, só em punycode.
- **Tamanho do corpo:** limitado antes de ler e antes da guarda de CSRF: 4 KB em `/api/auth/*`, 128 KB em `/api/account`, 1 KB no resto de `/api/*`. Acima disso, 413 em JSON, com ou sem `Content-Length`.
- **Sessões por conta:** até 10; a menos usada sai. Entrar, sair e perder o acesso esperam a gravação que inclui a mudança.
- **Sessão:** token aleatório num cookie `HttpOnly; SameSite=Lax; Path=/`, chamado `__Host-busu_session` com HTTPS (o nome `busu_session` só vale por HTTP, em desenvolvimento); `Secure` sempre em produção e, fora dela, quando o pedido chega por HTTPS (direto ou via `X-Forwarded-Proto` com `TRUST_PROXY=1`), para `http://127.0.0.1` seguir funcionando. O servidor guarda só o hash do token e a data de criação: cada uso renova `SESSION_TTL_DAYS`, mas nunca além de `SESSION_MAX_DAYS` desde a entrada (o `Max-Age` do cookie também respeita esse teto).
- **Pedido forjado (CSRF):** `POST`/`PUT` em `/api/*` só passam com `Origin` igual ao endereço do próprio app.
- **Dados por conta:** `GET` e `PUT /api/account` guardam trajetos, lugares guardados e tema (contrato em `apps/server/src/account/contract.ts`), um arquivo JSON por conta em `DATA_DIR`, com escrita atômica: até 128 KB por arquivo (acima disso, 413) e 20 gravações por minuto por conta. No app, o servidor é a verdade e o `localStorage` é a cópia para abrir sem rede; no primeiro login num aparelho, o que já estava no `localStorage` sobe para a conta, juntado sem duplicar (`apps/web/src/account/sync.ts`).

- **Teto dos dados:** quando `DATA_DIR` chega a `DATA_DIR_MAX_MB`, uma gravação que aumentaria o uso recebe 507 e nada muda; ler e reduzir continuam funcionando. As sessões, e o que tira acesso (recusar, remover, revogar, cancelar, mudar os números ou pausar), contam no total, mas nunca são recusados. Pedido ou convite novo e aprovação recebem 507. A pasta é medida na primeira gravação que aumenta o uso; depois, o total é atualizado a cada troca e a pasta só é medida de novo após 10 minutos, ou 1 minuto antes de uma recusa. O registro avisa a partir de 80% e quando há recusa (no máximo uma linha por hora de cada).
- **Privacidade:** a tela de entrada e os Ajustes mostram o contato para excluir a conta (`apps/web/src/auth/Privacy.tsx`). A exclusão é manual: ver `deploy/README.md`. Se mudar o que o app guarda ou manda para fora, mude esse texto também.

### Entrada por aprovação ou convite

Qualquer pessoa pede o código. Só depois do código certo o servidor decide se ela já tem acesso, entra por convite ou vai para a fila. O acesso e o papel são conferidos a cada pedido.

- **Papéis:** o operator fixo (`OPERATOR_EMAIL`; sem registro, não ocupa vaga e ninguém o remove), os promovidos (até 10 operators, contando o fixo e os convites; só o fixo promove e revoga) e os members.
- **Fila:** até 200 pedidos, que vencem em 30 dias. Fila cheia dá 409, sem criar sessão. Na primeira subida com esta versão, quem tem sessão válida vai para a fila (até o limite), com os dados guardados. As outras contas passam por ela quando entrarem.
- **Vagas:** 20 no começo; os operators mudam em "Pessoas". O convite de operator reserva a vaga por 14 dias, e a reserva vale mesmo se o total for reduzido. Se alguém usa um convite de member sem vaga livre, espera na fila; enquanto houver alguém assim, os próximos convidados por members também esperam. Só entra direto quem tem vaga reservada. Ninguém sai da fila só porque abriu vaga. Quem já está na fila sem convite, e sem ter perdido o papel de operator, pode usar um que receba depois.
- **Convites de member:** 3 no começo, para um e-mail exato, por 14 dias. O convite conta até o fim do prazo, mesmo usado ou cancelado; só então volta, e só se ninguém usou. Assim, cancelar não serve para descobrir se ele foi usado. Depois do prazo, quem convidou pode deduzir se alguém usou o convite, mas não se a pessoa entrou direto ou foi para a fila. Um convite não usado é igual para quem o ignorou, já tem conta, foi recusado ou removido, ou não quer convites. A tela também não mostra se o e-mail saiu.
- **Recusa e remoção:** nenhum convite as anula. Um operator pode liberar o e-mail para um novo pedido ou, se a pessoa foi removida e há vaga, devolver o acesso. Remover encerra as sessões; elas ficam marcadas até vencer, para o app reconhecer o aparelho e apagar a cópia local.
- **Operator:** o convite vale 7 dias e só é aceito por um `POST` de quem entrou com aquele e-mail. Revogar para member sem vaga leva à fila, como "esperando vaga" e mesmo com a fila cheia, depois de uma confirmação própria.
- **Histórico:** 180 dias e até 5.000 registros (passou disso, os mais antigos saem). Nenhuma rota apaga registros.
- **Avisos:** os textos estão em `apps/server/src/mail/mailer.ts`. Cada caixa recebe no máximo 2 e-mails de convite a cada 30 dias, contando os convites para ser operator. Cada tentativa conta, mesmo se falhar. Cada operator recebe no máximo um aviso de pedido novo por hora. Uma falha não desfaz a aprovação nem o convite; "Pessoas" mostra a falha e "Reenviar". O convite para ser operator também respeita "não quero convites".
- **"Não quero mais convites":** o link abre `GET /api/invite-optout`, que só mostra a página. A mudança é um `POST` dessa página, com o mesmo `Origin`: não há exceção na proteção CSRF. O token é um HMAC da caixa e não dá acesso a nada.
- **Armazenamento:** tudo isso fica em `DATA_DIR/access.json`. Cada mudança é feita sobre uma cópia, uma por vez, e gravada em disco antes da resposta. Se `access.json` ou `sessions.json` estiver estragado, ou se a chave não for a que gerou os registros guardados, o servidor recusa subir e não mexe nos arquivos. `access.key` é criada na primeira subida, com permissão 0600, e nunca é trocada pelo app.

### Limites das fontes externas (Mobilibus e Photon)

Cada fonte recebe uma chamada por vez. Por fonte, há no máximo 1 chamada pendente por conta e 10 no total, contando a que está em execução; o segundo plano usa no máximo 1. Dados em cache não ocupam vaga. A espera conta no prazo do pedido (12 s nos trajetos, 9 s nos endereços); vencido o prazo, o que não começou sai da fila, sem derrubar quem divide a mesma chamada. Sem vaga ou sem tempo, a resposta usa o dado guardado; se não houver, é 503 ("ocupado").

Por conta: 60 pedidos de trajeto por minuto e 10 ao mesmo tempo; 30 buscas de endereço por minuto e 3 ao mesmo tempo (429 acima disso). O app busca no máximo 5 trajetos ao mesmo tempo e 30 por minuto; com mais de 15 trajetos, cada um se atualiza em intervalos maiores que 30 s.

As partidas de um ponto fora do índice (um ID inventado, ou um trajeto salvo com o cache frio) são consultadas sob os mesmos limites, mas ficam só na memória (até 60 pontos), sem virar arquivo.

### `GET /api/journeys`: de X para Y, sem baldeação

`/api/journeys?from=<lat>,<lng>&to=<lat>,<lng>`, com opcionais `fromStops=<id,id>` (pontos de embarque de um trajeto guardado), `fromRadius` e `toRadius` (metros, padrão 400). Devolve as linhas que passam perto da origem e chegam perto do destino, no sentido certo, com as próximas partidas (real ou tabela) e onde cada uma deixa. O contrato da resposta está documentado em `apps/server/src/journeys/contract.ts`. Entrada inválida dá 400 com a mensagem em português.

O servidor só conhece os pontos das viagens que já baixou (a base não busca ponto por coordenada): o índice nasce do cache em disco ao subir e cresce a cada pedido. `MAX_NEW_TRIPS` (padrão 150) limita quantas listas de pontos novas um pedido busca; se cortar, a resposta vem com `completeness.complete: false`.

### Rotas de apoio de lugares (sem chamar a base)

Respondem só do índice de pontos e das tabelas em cache; contrato em `apps/server/src/places/contract.ts`. Entrada inválida dá 400 com mensagem em português.

- `GET /api/stops/near?at=<lat>,<lng>&radius=<m>` (padrão 150, máximo 600): pontos perto, do mais perto ao mais longe, cada um com as linhas que passam e para onde seguem (bairro do último ponto e quantos pontos faltam), para desempatar os dois lados da rua.
- `GET /api/destinations?fromStops=<id,id>` (ou `from=<lat>,<lng>&fromRadius=<m>`): os bairros do caminho, sem baldeação, com as linhas que chegam, a ordem no caminho e de qual ponto de embarque se parte. Cada bairro traz `streets` (as ruas dele depois do embarque, com coordenada e linhas, para dizer em que parte do bairro chegar). `order=lines` (padrão, mais linhas primeiro) ou `order=path` (ordem do caminho; destinos do tipo rua no fim).
- `GET /api/places/search?q=<texto>&limit=<n>` (padrão 8, máximo 25; `q` com 2 letras ou mais): bairros, ruas e pontas de linha, sem acento e sem caixa. Em empate de casamento, a ponta de linha cujo nome começa com o texto vem antes da rua. **Desde 29/11/2026 o app não usa mais esta rota** (os nomes do cadastro dos ônibus saíram das caixas de origem e destino); ela continua no servidor.

O bairro sai do nome do ponto (endereço) por uma regra em 3 níveis, em `apps/server/src/places/neighborhood.ts`.

### `GET /api/geocode`: endereço pelo OpenStreetMap

`/api/geocode?q=<texto>&limit=<n>` (`q` com 3 letras ou mais e até 80 caracteres; `limit` padrão 8, máximo 10). Devolve endereços e lugares **só de Juiz de Fora**, cada um com título, uma linha de baixo com o tipo e o bairro ("rua · Centro"), e a coordenada. Os trechos de uma mesma rua viram uma sugestão só, com a coordenada do trecho do meio. Contrato em `apps/server/src/geocode/contract.ts`.

Quem responde é o Photon (`photon.komoot.io`), sobre os dados do OpenStreetMap; o dono autorizou o uso (`docs/05-decisoes-do-dono.md`). Para lá vai **só o texto digitado**, com um `User-Agent` genérico: nenhuma posição da pessoa, nenhum identificador. Uma chamada por vez, com pausa de 250 ms, limite de 8 s e cache em memória de 10 minutos (até 300 buscas). Se o serviço falha, a rota responde 502 (ou 504 se demorou demais) e o app oferece apontar no mapa.

## O que há em `apps/server`

- `src/source/mobilibus/`: o adaptador da fonte de dados (cliente HTTP com fila e pausa, tipos crus, contrato do app, conversões).
- `src/cache/`: cache em duas camadas (longo e curto) com armazenamento em memória ou em disco (`apps/server/.cache/`).
- `src/journeys/`: o cálculo "de X para Y" (índice de pontos, cálculo puro, orquestrador, rota e contrato).
- `src/places/`: bairro por ponto, linha de cada viagem e as três rotas de lugares.
- `src/source/photon/`: o adaptador do geocodificador (cliente HTTP com fila e pausa, tipos crus, contrato do app, conversões, cache em memória); `src/geocode/`: a rota `/api/geocode` e o contrato dela.
- `src/access/`: quem entra e com que papel (`policy.ts` tem as permissões, `state.ts` as regras, `service.ts` a gravação e os e-mails, `route.ts` as rotas e `key.ts` a chave).
- `src/auth/`: login por código e sessões (serviço, rotas, guarda de sessão, CSRF, armazenamento em arquivo); `src/account/`: os dados por conta; `src/mail/`: o envio de todos os e-mails (`mailer.ts` tem a interface e os textos, `hostinger.ts` fala com a Hostinger Mail API).
- `src/app.ts`: o servidor Hono (sem nada específico de Node); `src/node.ts`: o ponto de entrada em Node.
- `test/fixtures/mobilibus/`: respostas reais gravadas da API, usadas nos testes.
- `test/fixtures/photon/`: respostas gravadas do Photon ("Rua Halfeld", "rodoviária", e "Rua do Exemplo", um lugar fictício com duas ruas de mesmo nome em bairros diferentes).

## Aquecer o cache: `npm run warmup`

Num servidor novo o índice de pontos está vazio (a base não busca ponto por coordenada). `npm run warmup -- [opções]` percorre linhas, tabelas e viagens pela mesma fonte e a mesma pasta `.cache` do servidor, uma chamada por vez. É retomável: o que já está no cache e não venceu não é buscado de novo.

- `--pause-ms N`: pausa entre chamadas (padrão 1200).
- `--max-errors N`: encerra com código diferente de zero após N falhas seguidas (padrão 3).
- `--max-calls N`: para depois de N chamadas reais à base.
- `--routes 151,100,640`: só essas linhas, pelo número.
- `--seed-fixtures`: antes de tudo, grava no cache as respostas reais de `apps/server/test/fixtures/mobilibus/` (poupa cerca de 185 chamadas).
- `--dry-run`: não chama a base; diz quantas chamadas faria pelo que já está no cache.

## O que há em `apps/web`

PWA em Vite + Preact + TypeScript, CSS puro com tokens (visual Sóbrio, de `docs/04-preview/visual.html`).

- Entrada: `src/auth/` tem a tela de entrada (`Login.tsx`) e a guarda de sessão em volta do app (`Gate.tsx`); `src/account/sync.ts` leva trajetos, lugares e tema para a conta. `src/access/` tem as telas de espera, Convidar e Pessoas. "Sair" e "Sair de todos os aparelhos" ficam no fim dos Ajustes. O service worker não guarda nada de `/api/*`.
- Temas: claro, automático (padrão, segue o celular) e escuro. A escolha fica em `localStorage` (e na conta) e é aplicada antes da primeira pintura. Tokens em `src/styles/tokens.css`; o teste de contraste (`test/contrast.test.ts`) falha se um par de cores cair abaixo de 7:1 (texto principal) ou 4,5:1 (secundário e selos).
- Casca: barra de baixo (Meus trajetos, Novo trajeto, Explorar), roteador próprio sobre a History API (`/`, `/novo`, `/explorar`, `/ajustes`), faixas de aviso (sem rede, versão nova) e a régua de tier `useTier`.
- `/vitrine` (só em desenvolvimento) mostra os componentes de base nos dois temas.
- Origem e destino (Explorar e Novo trajeto) são caixas de endereço, em `src/places/`: sugestões de `/api/geocode`, "apontar no mapa" e lugares guardados com nome (na conta; cópia em `localStorage`, chave `busu:lugares`). O mapa é o Leaflet com os tiles padrão do OpenStreetMap; ele só é baixado quando alguém abre o mapa (import dinâmico em `src/places/MapPicker.tsx`), e os tiles não entram no cache do PWA.
- Marca: a fonte é `brand/busu/` (SVG, claro e escuro). Logos, favicon, ícones do PWA e imagens de abertura do iPhone em `apps/web/public` são gerados dela e ficam guardados no repositório; ninguém os edita à mão. Para regerar depois de mudar a marca: `npm run brand` (precisa de um Edge ou Chrome instalado; `BROWSER_PATH` aponta outro). As capturas do convite de instalação (`public/screenshots`) são tiradas do app rodando: `npm run screenshots`.
