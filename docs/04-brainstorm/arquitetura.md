[← índice da frente](../README.md)

# 4. Brainstorming: opções de arquitetura

Só opções, nenhuma decisão. Nada foi construído nem instalado. Aqui "PWA" é o app no celular do usuário (uma pessoa, na rua, sinal ruim) e "proxy" é o que fica no meio entre ele e a API da Mobilibus (`https://mobilibus.com/api/`, projeto 916), que não tem CORS.

## 0. Conferido x suposição

**Conferido nos documentos da frente (inventário de 28/11):** a API responde sem login; não tem cabeçalho CORS; devolve `Cache-Control: max-age=30`; termos da Bus2 omissos; existem os endpoints `routes`, `timetable`, `trip-details`, `vehicles`, `departures`; só parte dos horários tem carro por trás; o GPS é fresco (~1 min).

**Conferido na web hoje (28/11, páginas oficiais dos fornecedores):**
- Cloudflare Workers, plano gratuito: 100.000 requisições por dia; 10 ms de CPU por requisição; 50 subrequisições por chamada.
- Cloudflare Workers, Cache API: a doc diz que Workers em **domínio próprio** têm cache funcional; **não confirmei** se vale em `*.workers.dev`; o cache **não replica** entre data centers; no editor/Playground do painel ele não tem efeito.
- Cloudflare Quick Tunnel (`trycloudflare.com`): "para teste e desenvolvimento", produção não suportada, URL muda a cada execução e some quando o processo para, sem garantia de disponibilidade. **Descartado para este uso.**
- Render, plano gratuito: o serviço dorme após 15 min sem tráfego; acordar leva cerca de 1 minuto; 750 h/mês.
- Tailscale Funnel: disponível em todos os planos, inclusive gratuito, ainda em beta; URL `nome.ts.net` com HTTPS válido; só portas 443/8443/10000; limite de banda não configurável. A doc não diz com todas as letras que a máquina precisa estar ligada, mas o funcionamento (relé até o aparelho) implica que sim.

**De memória, NÃO conferido (tratar como suposição):**
- preço de VPS e de planos pagos (ordem de US$ 4 a 7/mês) e de domínio (~R$ 40/ano);
- limites do KV gratuito da Cloudflare;
- planos gratuitos hoje do Fly.io, Railway, Vercel, Netlify;
- que o navegador exige HTTPS (contexto seguro) para geolocalização; `localhost` é exceção, mas só vale no próprio aparelho;
- que a Mobilibus não bloqueia IPs de datacenter (**não testado**; é o primeiro risco a verificar em qualquer opção hospedada);
- que o `departures` traz a próxima e a seguinte passagem de cada linha (o inventário diz "próximas passagens");
- que o `timetable` de uma linha é pequeno o bastante para caber nos 10 ms de CPU.

## 1. As arquiteturas

### A. Função de borda gratuita (Cloudflare Workers) servindo o app e o proxy

```
celular (PWA) --HTTPS--> Worker (borda) --> mobilibus.com/api
   |                        |
   IndexedDB: meus ônibus   cache curto + cache longo
```
O mesmo Worker entrega os arquivos do PWA e responde `/api/...`: mesma origem, sem CORS.

- **Roda onde / o que o dono precisa:** tudo na Cloudflare. Conta gratuita da Cloudflare. Sem domínio, dá para usar `nome.workers.dev` (HTTPS incluso), mas aí o Cache API é incerto (ver acima); com domínio próprio o cache é garantido. Nenhuma máquina ligada. No Windows só a ferramenta de publicação (`wrangler`, em Node), usada quando se publica.
- **Custo:** zero no gratuito (100 mil req/dia contra um uso de dezenas por dia: folga enorme, conferido). Domínio opcional.
- **Quando falha:** se a Cloudflare cair ou o limite estourar (improvável), o PWA abre do cache do aparelho com o último dado. Se a Mobilibus cair, o Worker devolve o último dado que guardou, com a hora. Risco próprio: o limite de 10 ms de CPU (esperar a rede não conta; processar o `timetable` pode contar; testar).
- **Meus ônibus:** no aparelho (IndexedDB). Trocar de celular = perder, a menos que haja exportar/importar (um JSON ou um código para colar). Opcional depois: guardar no KV da Cloudflare atrás de um código secreto, para restaurar em outro aparelho (limites do KV não conferidos).
- **Sem rede / sinal ruim:** o service worker guarda o esqueleto; o painel mostra o último dado com a hora. Com sinal ruim: uma única chamada pequena (`/api/painel`) em vez de várias, com prazo curto e queda para o dado guardado. A borda fica perto, o que ajuda na latência.
- **Gentileza com a API:** boa se o cache funcionar. O cache de borda não replica entre data centers, mas para um usuário só isso quase não pesa. Chamadas à origem por abertura: de 0 (cache vivo, 30 s) a cerca de 5 no frio (um `departures` por ponto cadastrado + um `vehicles` por viagem com carro); `timetable` e `trip-details` vêm do cache longo (horas).
- **As 9 histórias:** 1 e 9 no aparelho (IndexedDB + service worker). 2 e 3: o proxy entrega, por linha e sentido, "sai de X, termina em Y" e a lista de pontos com coordenadas; **a distância até o ponto é calculada no aparelho**, então a localização do usuário não precisa sair do celular. Geolocalização exige HTTPS: `workers.dev` e domínio na Cloudflare têm. 4 a 8: uma resposta de painel já pronta (seção 3).

### B. Servidor pequeno próprio (Node) hospedado

```
celular (PWA) --HTTPS--> Node (VPS ou plataforma) --> mobilibus.com/api
   |                        |
   IndexedDB (ou)           arquivo/SQLite no servidor
```
- **Roda onde / o que o dono precisa:** um serviço Node 24 h numa hospedagem. Conta na hospedagem; HTTPS vem da plataforma (Render e similares) ou de um Caddy numa VPS com domínio. Deploy por git ou contêiner. Sem máquina ligada em casa.
- **Custo:** o gratuito conferido (Render) **dorme após 15 min e leva ~1 min para acordar**: abrir o app na rua e esperar um minuto não serve ao problema. Para não dormir: plano pago ou VPS pequena (ordem de US$ 5 a 7/mês, de memória). Não há plano gratuito conferido que fique acordado.
- **Quando falha:** o processo cai ou reinicia: o cache em memória some (perde-se a gentileza com a API por alguns minutos) e, se houver dados em disco efêmero, somem junto. O PWA continua abrindo do cache do aparelho.
- **Meus ônibus:** no aparelho (igual à A) ou no servidor (arquivo/SQLite, com um código secreto no lugar de login). No servidor facilita trocar de celular, mas pede disco que persista (nem todo plano gratuito dá) e uma defesa mínima.
- **Sem rede / sinal ruim:** igual à A no aparelho. Diferença: um servidor único num só lugar (não na borda) pode ter latência maior, e servidor dormindo é pior que sinal ruim.
- **Gentileza com a API:** a melhor em controle: cache em memória compartilhado, coalescência de pedidos, limite de taxa e até cópia diária das tabelas em disco. Mesmas ~5 chamadas à origem no frio.
- **As 9 histórias:** todas atendidas; HTTPS vem da plataforma. É a opção com mais liberdade (processo longo; "avisar que o ônibus parou", história 10, fica mais fácil), ao custo de ter algo para manter.

### C. Servidor em casa (Windows) exposto por túnel

```
celular (PWA) --HTTPS--> Cloudflare Tunnel nomeado ou Tailscale Funnel
                                   |
                           Node no PC de casa --> mobilibus.com/api
```
- **Roda onde / o que o dono precisa:** Node no PC de casa, **ligado e conectado sempre** (a pergunta central: sem isso, nada de fora funciona). Mais um túnel de fora para dentro:
  - Cloudflare Tunnel **nomeado**: conta Cloudflare + **domínio próprio** na Cloudflare. (O Quick Tunnel foi descartado: URL muda, "só para teste", conferido.)
  - Tailscale Funnel: conta Tailscale gratuita, URL `.ts.net` estável com HTTPS, beta (conferido).
  - O serviço tem de subir sozinho com o Windows e sobreviver a reinício, queda de luz e atualização.
- **Custo:** zero em dinheiro (domínio à parte no caso da Cloudflare); custo em energia e em atenção.
- **Quando falha:** PC desligado, em suspensão, sem internet, Windows Update ou queda do túnel: o app de fora fica sem dado novo, **justo quando o usuário está na rua e o PC está parado em casa**. O PWA abre do cache e mostra o último painel; precisa dizer "servidor fora do ar" (diferente de "sem rede"). Não há plano B, a não ser combinar com A.
- **Meus ônibus:** no aparelho, ou no PC (arquivo). No PC a troca de celular é fácil, mas depende do PC.
- **Sem rede / sinal ruim:** o caminho é mais longo (celular, relé do túnel, casa, API), com mais pontos de falha que A. Mesmas defesas no aparelho.
- **Gentileza com a API:** igual à B (cache em memória do servidor). O IP é residencial, provavelmente mais bem aceito que IP de datacenter (suposição).
- **As 9 histórias:** atendidas se o PC estiver no ar. O HTTPS vem do túnel (necessário para a geolocalização no celular; `http://192.168...` na rede de casa não serve, por não ser contexto seguro, suposição da regra geral). Serve melhor como **ambiente de desenvolvimento** (testar no celular com o PC ligado) do que como produção.

### D. Sem servidor: PWA estático chamando a API direto, ou via proxy CORS de terceiros

```
celular (PWA em hospedagem estática) --> mobilibus.com/api            (bloqueado: sem CORS)
celular (PWA) --> proxy CORS público --> mobilibus.com/api            (frágil)
```
- **Direto: inviável.** A API não tem CORS (conferido): o navegador bloqueia a leitura da resposta. Nenhum ajuste no app contorna isso.
- **Proxy CORS público de terceiros: viável tecnicamente, mal desenhado.** O app dependeria de um serviço alheio sem garantia, que vê todas as consultas, pode limitar ou sumir, e não faz os cálculos da seção 3 (o aparelho teria de fazer muitas chamadas em sinal ruim). Não recomendo.
- **O que sobra do "sem servidor":** (i) a parte **estática** da API (linhas, pontos, tabelas) pode ser gerada uma vez por dia por um agendador (por exemplo GitHub Actions, de memória; ou um cron do próprio Worker na A) e publicada como arquivos estáticos; isso é otimização da A ou da B, não substituto. (ii) O tempo real (`departures`, `vehicles`) continua exigindo algo no meio. Conclusão: sem código em algum servidor, as histórias 4 a 6 não existem.

## 2. Pilha do front

**Opção 1: React + Vite + `vite-plugin-pwa` (Workbox).** Ecossistema enorme, gera manifesto e service worker, muita referência, TypeScript fácil. Custo: pacote maior (pesa na primeira carga com sinal ruim; depois vem do cache) e mais peças para um app de poucas telas.

**Opção 2, leve: Preact (ou Svelte) + Vite + o mesmo `vite-plugin-pwa`; ou HTML/JS sem framework com service worker escrito à mão.** Pacote de dezenas de KB, abre rápido, menos dependências para manter. Custo: menos exemplos prontos; no caso sem framework, service worker e telas à mão (mais código próprio para errar, em especial atualização de versão e cache).

**Critério de escolha:** o app tem poucas telas (painel, cadastrar ônibus, escolher sentido e ponto) e estado pequeno. Pesam: (1) abrir rápido e estável na rua; (2) o quanto o dono e quem mantiver conseguem sustentar; (3) a exigência do PWA completo (manifesto, ícones, instalação, aviso de nova versão; ver `instalar-no-celular.md`). Pelo critério, inclino para a Opção 2 com Preact + Vite + `vite-plugin-pwa`: mantém o service worker pronto e testado, com pacote pequeno. A escolha da pilha é independente da arquitetura (combina com A, B e C). É opinião; nenhuma pilha foi testada.

## 3. O que o proxy deve fazer além de repassar

1. **Juntar chamadas.** Uma rota de painel (`/api/painel`) recebe a lista de "meus ônibus" (linha, sentido, ponto) e devolve tudo numa resposta: o aparelho faz 1 chamada por abertura, não 5 a 10. Essencial em sinal ruim.
2. **Cache em duas camadas.** Curto (~20 a 30 s, em linha com o `max-age=30` da origem) para `departures` e `vehicles`; longo (horas, um dia para a tabela) para `routes`, `timetable`, `trip-details`. Se a origem falhar, servir o último dado guardado (stale-if-error) marcando a idade. Juntar pedidos iguais simultâneos numa só ida à origem.
3. **Calcular o que a história pede.** Próxima passagem, a seguinte e a **última do dia** (da tabela do tipo de dia correto, no fuso de Brasília, cuidando da virada de meia-noite; feriado a base pode não marcar: a conferir). Marcar cada passagem como **ônibus real** (tem `vehicleId`/`gpsTime`) ou **só tabela**. Para o carro real: a quantos pontos está e a idade do GPS. Filtrar as **variantes que não passam no ponto** (história 8). Sinalizar "carro parado" (história 10) pode ficar para depois.
4. **Descrever o sentido.** Devolver "sai de [endereço do primeiro ponto], termina em [endereço do último]" a partir de `trip-details`, já que Ida/Volta e o nome da viagem não distinguem (inventário).
5. **Esconder o formato da API.** Contrato próprio e estável (por exemplo `Painel`, `Passagem`, `Ponto`) com um adaptador isolado `fonte/mobilibus`. Trocar de fonte (outra API, GTFS, o site da PJF) mexe só no adaptador. Todo dado devolve `fonte`, `geradoEm` e `idadeDados`, o que também serve à história 15.
6. **Ser gentil e não virar proxy aberto.** Aceitar só o projeto 916 e uma lista fixa de endpoints, `User-Agent` identificado, limite de taxa, recuo se a origem responder erro. Um proxy aberto gasta a cota do dono e a paciência da Mobilibus.
7. **Entregar o catálogo para o cadastro** (histórias 2 e 3): linhas, viagens, pontos com coordenadas, em cache longo, para o aparelho achar o ponto mais próximo sem enviar a localização.

## 4. Tabela comparativa

| | A. Borda (Workers) | B. Node hospedado | C. Em casa + túnel | D. Sem servidor |
|---|---|---|---|---|
| Funciona no celular, na rua | sim | sim | só com o PC ligado | não (direto); frágil (proxy de terceiros) |
| O que o dono precisa criar | conta Cloudflare (+ domínio opcional) | conta na hospedagem (+ domínio se VPS) | conta do túnel (+ domínio, se Cloudflare) e PC sempre ligado | n/a |
| Custo | zero (conferido) | zero com sono de ~1 min (conferido); acordado: pago (não conferido) | zero em dinheiro | zero |
| Quando falha | cai para o último dado | idem; reinício perde o cache | PC fora = sem dado novo | sem dado ao vivo |
| Meus ônibus | aparelho; opcional KV | aparelho ou servidor | aparelho ou PC | aparelho |
| Gentil com a API | boa (cache de borda; incerto em workers.dev) | a melhor (cache e controle) | igual à B | pior (chamadas soltas) |
| HTTPS / localização | sim | sim | sim, pelo túnel | só se hospedado em HTTPS |
| Manutenção | baixa | média | alta | baixa |
| Risco principal | IP de datacenter bloqueado? CPU de 10 ms? (não testados) | idem; custo ou sono | disponibilidade do PC | não entrega o tempo real |

## 5. Recomendação

Para o que o dono descreveu (um usuário, na rua, sem máquina garantida ligada), eu iria de **A: Cloudflare Workers servindo o PWA e o proxy**, com os "meus ônibus" no aparelho (com exportar/importar para trocar de celular) e o catálogo estático em cache longo. É a única opção conferida como gratuita, sempre ligada, com HTTPS e sem exigir o PC de casa; **C** serve só como ambiente de teste. A **B** é o plano de saída se o Worker esbarrar nos 10 ms de CPU, se o Cache API não funcionar em `workers.dev` sem domínio, ou se a Mobilibus recusar IPs da Cloudflare; nenhum dos três foi testado, então o primeiro passo técnico, antes de qualquer tela, deve ser um teste curto de que um Worker consegue ler `departures` e cachear 30 s.

## 6. Escolhas que são do dono

1. Aceita ter conta na Cloudflare (gratuita) e, se quiser cache garantido, um domínio próprio (cerca de R$ 40/ano, de memória), ou começa em `workers.dev`?
2. Os "meus ônibus" ficam só no celular (trocar de aparelho exige exportar/importar) ou o usuário deve poder restaurar sozinho em outro aparelho (guardar também no servidor, com um código secreto)?
3. Quanto aceita pagar por mês para o app nunca dormir (zero, ou algo como US$ 5 se a opção gratuita não servir)?
4. Pilha do front: a leve (Preact) ou a mais conhecida (React)?
