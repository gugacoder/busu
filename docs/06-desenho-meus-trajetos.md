[← índice da frente](README.md)

# Desenho de tela: Meus trajetos

App: Busu · Data: 28/11/2026 · Rota: `/`

Folha da skill `mobile-first-app`, preenchida antes de escrever a tela. O desenho vem de `04-preview/v2.html` (seção Meus trajetos) e de `04-preview/visual.html` (opção Sóbrio); as decisões do dono estão em `05-decisoes-do-dono.md`.

## 1. O trabalho da pessoa

- Tarefa principal: saber, sem tocar em nada, quais ônibus me levam de X a Y e quando o próximo passa no meu ponto.
- Em que situação ela usa: em casa, decidindo a hora de sair; e no ponto, de pé, com uma mão, com pressa, com sol na tela e sinal ruim.
- Ações primárias (1 ou 2): ler a lista (não é toque); atualizar.
- Ações secundárias (até 4): trocar de trajeto; trocar o destaque à mão (hora ou pontos); permitir a localização; ir para Ajustes. Entrou depois: procurar pontos de embarque mais longe (regra 8).
- Raras, escondidas em menu: nenhuma neste passo. Editar e remover trajeto, e a gaveta de detalhe de um ônibus, são os próximos marcos.
- O que precisa sobreviver a um recarregar (vai para a URL): o trajeto em destaque, `/?t=<id>`. O destaque (hora ou pontos) não vai: ele é decidido pelo lugar, e a troca à mão vale só até sair da tela.

## 2. Dores e ruído

- Onde ela se confunde hoje: horário de tabela mostrado como se fosse ônibus de verdade; previsão que erra dos dois lados; ida e volta com o mesmo nome; linha que serve e que ela nem sabia que existia.
- Essencial: a resposta grande de cada ônibus (a hora, longe do ponto; os pontos, no ponto); se é de verdade ou só tabela, sem depender de cor; a idade do GPS; onde a linha deixa; o último de hoje.
- Ruído, sai da tela: mapa, itinerário completo, todas as passagens do dia (vão para a gaveta), linhas que não chegam ao destino, o nome "Ida/Volta".

## 3. O celular (~360)

- O que aparece sem toque nenhum: o seletor de destaque com o motivo; o trajeto em destaque (apelido, de onde → para onde); **uma linha de ônibus por LINHA que serve ao trajeto**, em ordem de quem passa antes, cada uma com a próxima passagem dela em destaque e a seguinte, pequena ("depois 16:20"); o último de hoje; os outros trajetos, uma linha cada, com a próxima passagem.
- Quantas linhas: todas, se forem até 5; acima disso, as 5 primeiras e "ver as outras N", que abre o resto no lugar.
- O que fica embaixo, no polegar: "Atualizar" com a hora do dado, logo acima da barra de baixo; a barra (Meus trajetos, Novo trajeto, Explorar).
- O que sobe como gaveta: o detalhe de uma linha, ao tocar nela (seção própria, abaixo).
- Carregando: esqueleto de três linhas no lugar dos ônibus; se há dado anterior, ele continua na tela e só o botão diz "buscando…".
- Vazio: "Nenhum trajeto guardado", com o botão para Novo trajeto e o atalho para Explorar. Sem pedido à rede.
- Erro: faixa de erro no trajeto, dizendo quem falhou (o servidor do app, ou a base da cidade quando o dado veio de reserva), com "Tentar de novo". Se há dado guardado, ele aparece embaixo, no passado.
- Sem rede: o último dado guardado no aparelho, com a hora dele. Ônibus de verdade passa para o passado ("estava a 5 pontos às 13:52") e, velho demais, cai para a hora sem selo de verdade.
- Incompleto: "Ainda estou conhecendo as linhas deste lugar", com o que já se sabe embaixo; o app tenta de novo sozinho.
- Acabou por hoje: um aviso único no topo do trajeto ("Acabou por hoje. Estes são os primeiros de amanhã.") e as linhas só com a hora, sem repetir "amanhã". Quando só algumas linhas acabaram, essas vão ao fim da lista com "amanhã HH:MM".
- Esboço (longe do ponto, com um ônibus de verdade e dois de tabela):

```
┌──────────────────────────────────────┐
│ Meus trajetos                Ajustes │
│ ┌──────────────────┬───────────────┐ │
│ │ Longe · a hora   │ No ponto ·    │ │
│ │ a 650 m dele     │ os pontos     │ │
│ └──────────────────┴───────────────┘ │
│ Descendo                             │
│ de Rua Orlando Riani, 336 · p/ Centro│
│ ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓ │
│ ┃ 151  previsão 14:08  ● DE VERDADE┃ │
│ ┃      a 5 pontos · visto há 40 s  ┃ │
│ ┃      · pode errar                ┃ │
│ ┃      [Filgueiras]                ┃ │
│ ┃      ↓ desce em Av. Rio Branco,  ┃ │
│ ┃        a 270 m                   ┃ │
│ ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛ │
│ ┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐ │
│ ╎ 105  tabela 14:16     ╎SÓ TABELA╎╎ │
│ ╎ +nova [Centro / Filgueiras]      ╎ │
│ ╎      ↓ desce em Av. Getúlio      ╎ │
│ ╎        Vargas, a 140 m           ╎ │
│ └╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┘ │
│ (as outras linhas, uma vez cada;     │
│  em cada uma, "depois HH:MM")        │
│ último de hoje: 151 21:53            │
│ ┌──────────────────────────────────┐ │
│ │ Voltando → Filgueiras 15:05 tab. │ │
│ └──────────────────────────────────┘ │
├──────────────────────────────────────┤
│ [ ↻ Atualizar   dado das 13:58:20 ]  │
├──────────────────────────────────────┤
│ Meus trajetos │ + Novo │ Explorar    │
└──────────────────────────────────────┘
```

**O conceito** (elementos e como se agrupam): a tela é um trajeto em destaque e os outros resumidos. O trajeto em destaque é a lista das linhas que servem a ele, cada linha uma vez, em ordem de quem passa antes. A unidade da lista é a linha, não a passagem: o dono pediu que a tela mostre todos os ônibus que levam ao destino, e uma linha que passa duas vezes seguidas não pode empurrar as outras para fora da tela. Cada ônibus tem uma resposta grande e uma pequena, que trocam de lugar conforme onde a pessoa está. Borda cheia é ônibus de verdade; borda tracejada é tabela; borda de aviso é dado que envelheceu.

Regras que a tela obedece:

1. Partida de tabela nunca mostra pontos nem contagem: só a hora.
2. Longe do ponto, a hora é a resposta grande; no ponto, com ônibus de verdade, "a N pontos" é a grande. O outro número fica na linha de baixo.
3. "Pode errar" acompanha toda previsão de ônibus de verdade.
4. A idade do GPS muda o que a tela afirma, em três degraus: até 90 s, presente ("visto há 40 s"); até 5 min, passado ("estava a 5 pontos às 13:55"); depois disso, "sem sinal" e só a hora.
5. A localização só é pedida depois de um toque num convite. Sem ela, o destaque é a hora e o botão diz "não sei onde você está".
6. No máximo um pedido por trajeto a cada 20 s; sozinho, a cada 30 s, e só com a tela visível.
7. O rodapé do trajeto só diz o que é do trajeto inteiro: o último de hoje, de qualquer linha.
8. **(entrou com o raio da origem)** No fim do trajeto em destaque, com rede, o mesmo controle do Explorar (`08-desenho-explorar.md`, regra 7): a frase que diz até onde o app procura pontos de embarque e o botão **"Procurar pontos mais longe"** (250 → 500 → 1000 m; no último degrau o botão some). A escolha é **gravada no trajeto** (`originRadiusM`, na chave `busu:trajetos`) e a lista é buscada de novo na hora.
   - Trajeto que veio do Explorar: a origem é um lugar, e o raio guardado é o que estava no Explorar. "Voltar a 250 m" desfaz.
   - Trajeto criado em Novo trajeto (com pontos de embarque escolhidos, sem o campo): continua olhando só os pontos escolhidos, e a frase diz isso. Ampliar passa a procurar em volta da origem guardada (o primeiro ponto escolhido), sem apagar os pontos; "Voltar aos pontos escolhidos" tira o campo e volta ao que era.
   - Trajeto antigo sem o campo e sem pontos escolhidos: vale 250 m.
   - Quando a origem é um lugar e há mais de um ponto de embarque, cada linha diz a que distância se embarca nela ("embarque a 750 m"). As linhas que aparecem ao ampliar vêm com "+ nova", como qualquer linha que a pessoa ainda não marcou como dela.

### A gaveta de detalhe de uma linha

Tocar numa linha abre a gaveta, que sobe de baixo, com alça. Fecha por toque fora, pelo botão Fechar, por `Esc` e pelo voltar do aparelho. O estado mora na URL (`/?t=<id>&linha=<número>`): recarregar reabre, e o voltar fecha sem sair da tela.

```
┌──────────────────────────────────────┐
│                 ▬▬▬                  │
│ 151  Filgueiras            [Fechar]  │
│ no trajeto Descendo                  │
│ embarca em Rua Orlando Riani 336     │
│ desce em Av. Barão do Rio Branco     │
│ 2004, a 270 m do destino             │
│ ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓ │
│ ┃ [ônibus]──○──○──○──○──(você)     ┃ │
│ ┃ ● DE VERDADE a 5 pontos · visto  ┃ │
│ ┃ há 40 s · previsão 14:08 pode    ┃ │
│ ┃ errar                            ┃ │
│ ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛ │
│ HOJE NESTE PONTO                     │
│ [14:08] ╎16:20╎ ╎21:53╎              │
│ AMANHÃ                               │
│ ╎05:18╎ ╎08:03╎                      │
│ ▮ de verdade  ╎╎ só tabela           │
│ VARIANTES DESTA LINHA (se houver 2+) │
│ [ ★ É uma das minhas linhas ]        │
└──────────────────────────────────────┘
```

- Conteúdo: número e nome da linha na base; o apelido do trajeto; onde embarca e onde desce, com os metros até o destino; a fila de pontos, quando há ônibus de verdade; as passagens que restam hoje e as de amanhã, marcando de verdade (cheio) e tabela (tracejado); as variantes, quando há mais de uma, dizendo onde cada uma deixa.
- A fila é esquemática: o contrato diz quantos pontos faltam, não quais são. Desenha-se o ônibus numa ponta, "você" na outra e os pontos no meio, sem nome nenhum. Fila comprida resume o meio ("25 pontos").
- Ação: "é uma das minhas linhas" liga e desliga, grava no trajeto guardado e é o que tira o "+ nova". Não faz pedido novo à rede.
- Estados: só tabela (sem fila, e a frase diz que não há ônibus de verdade); dado antigo (o verbo no passado, o ônibus da fila tracejado); sem sinal (some a fila); sem rede (diz de quando é o dado).
- Acessibilidade: é um diálogo modal; o foco entra em Fechar, fica preso na gaveta, e volta para a linha ao fechar; `Esc` fecha; alvos de 44 px.
- **Nos tamanhos maiores a gaveta vira painel lateral.** É passo futuro: aqui ela só foi desenhada para o celular.

## 4. Os tiers largos

Cada um será desenhado do zero num passo futuro, a partir da lista de elementos abaixo, e não do esboço do celular. O foco do dono agora é o celular.

Elementos da página (saem do passo 3):

- seletor de destaque ("longe · a hora" / "no ponto · os pontos"), com o motivo
- convite para usar a localização
- cabeçalho do trajeto: apelido, de onde, para onde
- linha de ônibus (uma por linha que serve): número, marca "+ nova", resposta grande, resposta pequena, selo de verdade ou tabela, idade do GPS, "pode errar", nome da linha na base, a passagem seguinte ("depois HH:MM"), onde desce e a quantos metros
- "ver as outras N", quando há mais de 5 linhas
- o raio da origem, no fim do trajeto: a frase com o raio atual (ou "só nos pontos escolhidos"), "procurar pontos mais longe (até N m)" e o voltar
- a marca "embarque a N m" na linha, quando a origem é um lugar com mais de um ponto de embarque
- aviso "acabou por hoje" no topo do trajeto
- rodapé do trajeto: o último de hoje
- detalhe de uma linha (gaveta no celular; painel lateral nos tamanhos maiores): identidade, embarque e descida, fila de pontos, passagens de hoje e de amanhã, variantes, "é uma das minhas linhas"
- avisos do trajeto: erro com nova tentativa, dado de reserva, resultado incompleto, dado guardado sem rede
- outros trajetos, resumidos, cada um com a próxima passagem
- atualizar, com a hora do dado
- navegação principal e o atalho para Ajustes

### Tablet (1024)
Lista de trajetos à esquerda e o trajeto escolhido à direita, com mais de três ônibus visíveis; a navegação continua embaixo.

### Desktop (1440)
Três colunas: trajetos, ônibus do trajeto escolhido e o detalhe do ônibus (o que no celular é gaveta) como painel ao lado; navegação na lateral e atalhos de teclado.

### TV / tela larga (2560)
Um painel de parede: todos os trajetos abertos lado a lado, cada um com a sua lista, lidos de longe, sem interação.

## URL

- Caminho: `/`
- Query: `t=<id do trajeto>` (o trajeto em destaque; sem ele, vale o primeiro guardado) e `linha=<número>` (a gaveta aberta nessa linha; abrir empilha uma entrada no histórico, para o voltar fechar)
- Desvios (da página / livres): o destaque (hora ou pontos) fica fora da URL de propósito: depende do lugar onde a pessoa está naquele momento. O raio da origem também não vai para a URL: é do trajeto, e fica guardado com ele no aparelho.

## Portão

- [ ] Validação e retorno das ações
- [ ] Carregando, vazio, erro, sem rede
- [ ] Visto em ~360 · 1024 · 1440 · 2560 (neste passo, só o celular; os outros três não foram desenhados)
- [ ] Nada esticado fora do celular; sem deserto no meio
- [ ] Estado visível na URL
- [ ] Cor por token; ícone com rótulo
