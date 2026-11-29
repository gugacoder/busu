[← índice da frente](README.md)

# Desenho de tela: Explorar

App: Busu · Data: 29/11/2026 · Rota: `/explorar`

Folha da skill `mobile-first-app`, preenchida antes de escrever a tela. O desenho vem de `04-preview/v2.html` (seção Explorar); as decisões do dono estão em `05-decisoes-do-dono.md` (visão B, história 17).

## O que mudou em 29/11: a entrada por endereço

O dono usou o Explorar e reclamou de duas coisas (`05-decisoes-do-dono.md`, "O Explorar e a entrada por endereço"): os campos "de" e "para" não pareciam caixa de endereço, e a busca só conhecia os nomes do cadastro dos ônibus (bairro, ponto, fim de linha), que é ruim e tem nomes errados. O pedido: dizer onde se está e aonde se quer ir por **endereço** ou apontando num **mapa**, e só depois ver os ônibus.

O que mudou, e só isto:

- O "de" e o "para" viraram **duas caixas de endereço de verdade** (campo de texto com rótulo). As sugestões vêm do OpenStreetMap (`GET /api/geocode`), sempre com o bairro na linha de baixo.
- Os nomes do cadastro dos ônibus **saíram** das sugestões. A busca antiga (`/api/places/search`) continua no servidor, mas esta tela não a chama mais.
- Cada caixa tem **"apontar no mapa"**: um mapa em tela cheia, com um pino que se põe com um toque e se arrasta, e os pontos de ônibus em volta dele.
- Um lugar escolhido pode ser **guardado com um nome** ("Casa", "Trabalho"); os guardados vêm primeiro nas sugestões.
- A regra 8 mudou (a "altura" de uma rua agora se acerta no mapa, não pelos pontos do cadastro) e a regra 9 deixou de valer. Entraram as regras 10 a 13.

As capturas do passeio no navegador (celular de 360 px, claro e escuro) não foram publicadas.

## O que mudou depois: procurar pontos mais longe

Num teste de uso, saindo de uma rua residencial de bairro (aqui, a fictícia "Rua do Exemplo") para a Av. Barão do Rio Branco, o Explorar só mostrava uma linha: a origem só olhava pontos a 250 m, e a outra linha que serve embarca a uns 750 m. O dono pediu para poder **ampliar o raio**, porque a distância que vale a pena andar depende do lugar. A regra 7 foi reescrita (o raio da origem amplia em degraus, 250 → 500 → 1000 m, por um botão que fica sempre abaixo da lista), a regra 6 passou a levar o raio para o trajeto guardado, e o servidor ganhou um limite de tempo por pedido para um raio grande não travar a tela. As capturas não foram publicadas.

O que **não** mudou: a conta por trás (coordenada → pontos no raio → linhas → as que chegam no raio do destino), o resultado, os raios, os cartões de embarque, a URL. Só mudou como se chega às duas coordenadas.

## 1. O trabalho da pessoa

- Tarefa principal: apontar de onde e para onde, e ver quais linhas me levam direto, quais estão na rua agora e **em que ponto eu embarco**. Sem guardar nada.
- Em que situação ela usa: na rua, num lugar com linhas demais para mapear ("da Rio Branco para a rodoviária"), com pressa; ou ajudando outra pessoa, com o celular na mão.
- Ações primárias (1 ou 2): dizer o "de" e o "para"; ler o resultado (não é toque).
- Ações secundárias (até 4): atualizar; abrir o detalhe de uma linha; trocar um dos lugares (ou acertá-lo no mapa); guardar este trajeto.
- Raras: guardar um lugar com nome; renomear ou remover um lugar guardado (uma gaveta pequena, a um toque da caixa).
- O que precisa sobreviver a um recarregar (vai para a URL): os dois lugares (coordenada e nome), o raio da origem e o do destino, e a linha com a gaveta aberta. O link pode ser mandado para outra pessoa.

## 2. Dores e ruído

- Onde ela se confunde hoje: num ponto central passam dezenas de linhas e quase nenhuma tem o destino no nome; o ponto mais perto pode ser o do lado errado da avenida, onde nenhuma linha serve. E os nomes do cadastro dos ônibus não são os que ela usa: há regiões que aparecem lá com nomes que ninguém usa ("zona rural", ruas numeradas).
- Essencial: **onde embarcar** (o ponto, a distância, e se é do outro lado); quantas linhas chegam lá e quantas estão na rua agora; a lista, com as de verdade primeiro; onde cada uma deixa.
- Ruído, sai da tela: as dezenas de linhas que passam ali e não chegam ao destino; os nomes do cadastro dos ônibus como jeito de dizer um lugar; baldeação (fora, por decisão do dono). O mapa de ruas **entrou** em 29/11 (o dono autorizou o OpenStreetMap), mas só como jeito de apontar um lugar: o resultado continua sendo lista.

## 3. O celular (~360)

- O que aparece sem toque nenhum: no começo, as duas caixas de endereço, com a do "de" aberta ("onde estou", os lugares guardados e os usados há pouco). Com os dois lugares ditos: as duas caixas preenchidas, onde embarcar, a contagem e a lista. **Enquanto uma caixa está aberta, o resultado some**: primeiro os dois lugares, depois os ônibus.
- O que fica embaixo, no polegar: "Atualizar" com a hora do dado; a barra do app. No mapa, "Usar este lugar".
- O que sobe como gaveta: o detalhe de uma linha, a mesma de Meus trajetos, sem "é uma das minhas linhas"; guardar um lugar com nome; renomear ou remover um lugar guardado.
- O que cobre a tela inteira: o mapa de apontar um lugar (no celular não sobra espaço para um mapa útil dentro de uma gaveta).
- Carregando: "Procurando entre as linhas que passam aqui…", com esqueleto.
- Incompleto: o que já foi achado, a frase "Ainda estou conhecendo as linhas deste lugar", e o pedido repetido sozinho (a cada 3 s, até 5 vezes; depois, "Tentar de novo").
- Vazio (começo): as duas caixas; na do "de", aberta, "onde estou", os lugares guardados, uma linha dizendo o que digitar ("a rua, com o número se souber, ou o nome de um lugar; se não achar, aponte no mapa") e os atalhos dos lugares usados há pouco (até 6).
- A busca de endereço, dentro da caixa aberta: com 1 ou 2 letras, "digite pelo menos 3 letras"; **carregando**, esqueleto; **nada achado**, "Não achei esse endereço" com o botão de apontar no mapa; **erro do serviço**, faixa de erro dizendo quem falhou (o serviço de endereços, ou o servidor do app), com "Tentar de novo" e o botão do mapa; **sem rede**, "não dá para buscar endereços agora" (os guardados e os usados há pouco continuam valendo).
- O mapa: "Abrindo o mapa…" enquanto o Leaflet baixa; se não baixar, faixa de erro com "Tentar de novo"; sem pino, "toque no mapa onde fica o lugar" e o botão de usar desligado; com pino, quantos pontos de ônibus há em volta dele (ou que não há nenhum).
- Nenhuma linha direta: dito com todas as letras (com o raio que foi olhado), com "procurar pontos mais longe" (regra 7), "procurar até 600 m do destino" e "trocar o lugar".
- Erro: faixa de erro dizendo quem falhou, com "Tentar de novo".
- Sem rede: explorar precisa de rede; a tela diz isso.
- Localização negada: explica e deixa o endereço e o mapa.
- Esboço do resultado:

```
┌──────────────────────────────────────┐
│ Explorar                             │
│ De onde                              │
│ ┌───────────────────────┬─────┬────┐ │
│ │ Rua do Exemplo        │ajust│guar│ │
│ └───────────────────────┴─────┴────┘ │
│ É o meio da rua. Toque em "ajustar"  │
│ Para onde                            │
│ ┌───────────────────────┬─────┬────┐ │
│ │ Rodoviária            │mapa │guar│ │
│ └───────────────────────┴─────┴────┘ │
│ ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓ │
│ ┃ EMBARQUE NO PONTO                ┃ │
│ ┃ Av. Barão do Rio Branco 2017     ┃ │
│ ┃ a 250 m                          ┃ │
│ ┃ O ponto mais perto de você fica  ┃ │
│ ┃ a 0 m, mas por ele passam 76     ┃ │
│ ┃ linhas e nenhuma vai para lá.    ┃ │
│ ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛ │
│ 7 LINHAS CHEGAM LÁ · 1 NA RUA AGORA  │
│ [ Longe · a hora | No ponto · … ]    │
│ ┏ 766  previsão 21:32  ● DE VERDADE ┓│
│ ┃ a 1 ponto · visto há 30 s         ┃│
│ ┗ ↓ desce em …, a 97 m              ┛│
│ ┌╌ 640  tabela 22:05   ╎SÓ TABELA╎ ╌┐│
│ └╌ ↓ desce em Av. Brasil 410        ┘│
│ …                                    │
│ [ ☆ Guardar este trajeto ]           │
├──────────────────────────────────────┤
│ [ ↻ Atualizar   dado das 21:31:10 ]  │
├──────────────────────────────────────┤
│ Meus trajetos │ + Novo │ Explorar    │
└──────────────────────────────────────┘
```

E a caixa do "de" aberta, digitando:

```
│ De onde                              │
│ ┌──────────────────────┬──────┬────┐ │
│ │ Rua do Exemplo       │limpar│mapa│ │
│ └──────────────────────┴──────┴────┘ │
│ [ ◎ Onde estou ]                     │
│ LUGARES GUARDADOS                    │
│ [ ★ Casa                 ] [editar]  │
│ ┌──────────────────────────────────┐ │
│ │ Rua do Exemplo                   │ │
│ │ rua · Outro Bairro               │ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ Rua do Exemplo                   │ │
│ │ rua · Bairro Exemplo             │ │
│ └──────────────────────────────────┘ │
│ Endereços: © OpenStreetMap           │
│ Para onde                            │
│ ┌────────────────────────────┬────┐  │
│ │ Rua, número ou nome do lug…│mapa│  │
│ └────────────────────────────┴────┘  │
```

**O conceito** (elementos e como se agrupam): uma pergunta de dois lugares e uma resposta em três partes, nesta ordem: onde embarcar, quantas servem, quais são. A origem é um lugar (todos os pontos em volta, dos dois lados da rua); quem descobre o lado é o app. Cada lugar é, no fim, **uma coordenada com um nome**, e há três jeitos de chegar a ela: digitar o endereço, apontar no mapa, ou tocar num lugar guardado ou usado há pouco.

Regras que a tela obedece:

1. Onde embarcar vem antes da lista, num cartão enxuto: o ponto, a distância e "N linhas vão para lá deste ponto"; os números ficam recolhidos atrás de "ver quais". Com mais de um ponto de embarque, cada um ganha uma letra (A, B, C, do mais perto ao mais longe) e cada linha da lista leva a letra do ponto onde se embarca nela. **A lista começa só com as linhas do ponto mais perto**; as dos outros ficam atrás de um toque ("mais 55 linhas no ponto B, a 230 m"). Exceção: linha de outro ponto com ônibus de verdade chegando antes de todas as do ponto mais perto sobe para a lista, com a letra dela. O filtro pelo número procura em todas. Se há ponto mais perto que não serve, a tela diz quantas linhas passam nele e que nenhuma vai para lá.
2. Ônibus de verdade antes de tabela; dentro de cada grupo, por horário. A lista mostra as 6 primeiras e "ver as outras N"; com mais de 10 linhas, um filtro pelo número acima dela. Mesma linha de ônibus, mesmos selos e mesmos dois destaques de Meus trajetos.
3. Nada é guardado sozinho, a não ser os lugares usados há pouco (no aparelho, até 6). Um lugar com nome só é guardado quando a pessoa pede (regra 12).
4. A localização só é pedida depois do toque em "onde estou".
5. Resultado incompleto se repete sozinho com 3 s de intervalo, no máximo 5 vezes; depois para, e oferece "tentar de novo". Fora isso, atualização a cada 30 s com a tela visível. A tela que nasce oculta busca uma vez ao abrir.
7. **(mudou)** A origem é procurada de perto: a busca começa sempre com os pontos a até **250 m**. Abaixo da lista de linhas, **sempre** (e não só quando nada serve), a tela diz até onde procurou ("Procurando pontos de embarque a até 250 m da origem.") e oferece **"Procurar pontos mais longe"**, que amplia em degraus: 250 → 500 → 1000 m. O botão diz o próximo degrau ("até 500 m"); no último ele some, e a frase diz que é o mais longe que o app procura. Com o raio ampliado aparece "Voltar a 250 m". O raio mora na URL (`raioDe`); trocar o lugar de origem volta a 250 m. Um link antigo com outro valor (400) continua valendo, e o próximo degrau dele é o primeiro acima. Cada ponto de embarque continua dizendo a distância: no cartão ("a 750 m") e no botão que abre as linhas dele ("mais 1 linha no ponto B, a 750 m"). Antes, a tela só oferecia ir a 400 m, e só quando nenhuma linha servia: quem tinha uma linha perto nunca ficava sabendo da outra, mais longe.
   - **No servidor.** Cada ponto consultado é uma chamada à base da cidade, uma por vez; a 1000 m do Centro há 77 pontos. Por isso: (a) até 400 m da origem todos os pontos são consultados, como sempre; mais longe, só o ponto de onde sai alguma viagem **já conhecida** que chega ao destino e que não embarca num ponto mais perto (os outros não mudariam a resposta); (b) cada pedido tem uns 12 s para chamar a base: o que não couber (viagens novas, pontos) o servidor continua buscando depois de responder, a resposta vem marcada como incompleta, e a tela mostra o aviso de sempre ("Ainda estou conhecendo as linhas deste lugar") e repete o pedido (regra 5). Consequência de (a): uma linha que só embarca longe e que o servidor ainda não conhece não aparece ao ampliar; ela passa a aparecer depois que alguém explora perto do ponto dela (ou depois do `npm run warmup`).
8. **(mudou em 29/11)** Uma RUA escolhida nas sugestões vale direto, pela coordenada do **meio dela** (o servidor junta os trechos da rua e fica com o do meio). Como uma rua é comprida, a tela oferece acertar a altura no mapa: o botão do mapa, dentro da caixa, passa a dizer "ajustar" em destaque, com uma linha embaixo ("É o meio da rua. Toque em 'ajustar' para acertar a altura no mapa."). Vale para o "de" e para o "para". Antes, a rua no "de" abria uma lista dos pontos dela, tirada do cadastro dos ônibus, para a pessoa dizer "em que altura"; saiu porque dependia dos nomes do cadastro, que as pessoas não reconhecem. Quem separa os dois lados da rua continua sendo o app, pelo resultado (cartão de embarque).
9. **(deixou de valer em 29/11)** Era sobre a busca antiga, em que a ponta de uma linha aparecia duas vezes. Pontas de linha não são mais sugestão.
10. As sugestões de endereço vêm do OpenStreetMap, pelo servidor do app (`GET /api/geocode`), **só de Juiz de Fora**. A busca sai 350 ms depois de a digitação parar, a partir de 3 letras. Cada sugestão tem o nome e, embaixo, o tipo e o bairro: é o bairro que separa duas ruas de mesmo nome (as duas "Rua do Exemplo" do desenho). **Para fora do app vai só o texto digitado**: nunca a posição da pessoa, nem a coordenada de um pino. Por isso um pino no mapa não ganha nome de rua sozinho (isso pediria mandar a coordenada para o serviço); ele se chama "Lugar no mapa" até a pessoa dar um nome. Respostas já vistas ficam guardadas enquanto o app está aberto.
11. "Apontar no mapa" abre o mapa em tela cheia, no lugar atual da caixa (com o pino nele) ou no centro da cidade (sem pino). Um toque põe o pino; arrastar o move; "Usar este lugar" confirma. Fechar, `Esc` e o voltar do aparelho saem sem mudar nada. O círculo tracejado em volta do pino é o raio em que o app procura os pontos (o da origem ou o do destino), e as bolinhas são os pontos de ônibus dentro dele, pela rota `/api/stops/near`; a frase embaixo diz quantos são, ou que não há nenhum. Ajustar um lugar no mapa mantém o nome dele; "Onde estou", ajustado, vira "Lugar no mapa". O mapa é o Leaflet com os tiles padrão do OpenStreetMap, com a atribuição à vista; só é baixado quando alguém abre o mapa, e os tiles não entram no cache do app. O mapa é sempre claro (os tiles são claros), nos dois temas.
12. Lugares guardados com nome: com um lugar na caixa, "guardar" abre uma gaveta que pede o nome (sugere "Casa" e "Trabalho"). O nome é a identidade: guardar outro lugar com um nome que já existe troca o lugar dele (a gaveta avisa). A caixa passa a mostrar o nome e "guardado"; a coordenada não muda, então a busca dos ônibus não é refeita. Os guardados aparecem **primeiro** nas sugestões das duas caixas, antes de digitar e ao digitar o nome (já com uma letra), cada um com "editar" ao lado: renomear, ou remover com confirmação. Moram no aparelho (`localStorage`, chave `busu:lugares`). Um lugar guardado não se repete nos "usados há pouco".
13. O texto na caixa: com a caixa fechada, é o nome do lugar. Tocar nela abre as sugestões e seleciona o texto (digitar troca, sem precisar apagar); o nome que já estava lá não vira busca sozinho. "limpar" esvazia; "Cancelar: manter …" (ou `Esc`) fecha sem mudar. Escolhido o "de", a caixa do "para" abre sozinha, com o cursor nela.
6. "Guardar este trajeto" não grava: entrega um rascunho pronto ao passo do nome de Novo trajeto. **O raio da origem vai junto** (`raioDe` no rascunho): o trajeto é guardado com a origem como LUGAR (a coordenada e o nome do "de", sem pontos de embarque fixos) e com o raio escolhido aqui, e Meus trajetos faz a mesma busca que o Explorar fazia. O passo de conferir diz "procura pontos a até N m da saída".

## 4. Os tiers largos

Desenho futuro; aqui só os elementos e uma frase por tier.

Elementos da página (saem do passo 3):

- par "de" e "para": duas caixas de endereço, cada uma com rótulo, campo de texto, "limpar" (aberta), "mapa" (ou "ajustar", depois de uma rua) e "guardar" (ou "guardado")
- a linha que oferece ajustar no mapa, depois de escolher uma rua inteira
- filtro pelo número da linha (com mais de 10) e "ver as outras N"
- letra do ponto de embarque em cada linha (com mais de um ponto)
- sugestões de uma caixa aberta: "onde estou" (só no "de"), lugares guardados (com "editar"), endereços encontrados (nome, tipo e bairro), a atribuição do OpenStreetMap, lugares usados há pouco, a linha que diz o que digitar, "cancelar"
- mapa de apontar (tela cheia no celular; nos maiores, painel ao lado das caixas ou diálogo): título, fechar, o mapa com pino, círculo e pontos de ônibus, a frase de quantos pontos há, "usar este lugar"
- gaveta de guardar um lugar (nome, sugestões "Casa" e "Trabalho", guardar) e gaveta de lugar guardado (renomear, remover com confirmação)
- espera: a frase e o esqueleto; aviso de resultado incompleto
- cartão de embarque: a letra, o ponto, a distância, quantas linhas vão para lá, "ver quais" recolhido, a frase do ponto mais perto que não serve; um cartão por ponto
- contagem: quantas linhas chegam lá, quantas na rua agora
- seletor de destaque (hora ou pontos)
- linha de ônibus (a mesma de Meus trajetos)
- o raio da origem, abaixo da lista (e no "nenhuma linha direta"): a frase com o raio atual, "procurar pontos mais longe (até N m)" e "voltar a 250 m"
- nenhuma linha direta, com "procurar pontos mais longe", "procurar mais longe do destino" e "trocar o lugar"
- "guardar este trajeto"
- atualizar com a hora do dado
- detalhe de uma linha (gaveta no celular; painel lateral nos maiores)
- avisos: localização negada, endereço não achado, erro do serviço de endereços, erro ao abrir o mapa, erro da busca dos ônibus, sem rede

### Tablet (1024)
Os dois lugares e a faixa de embarque à esquerda, fixos; a lista de linhas à direita.

### Desktop (1440)
Três colunas: lugares e embarque, lista de linhas, e o detalhe da linha como painel ao lado; teclado para trocar de campo e percorrer a lista.

### TV / tela larga (2560)
Não é tela de TV (pede digitação); vale o desenho do desktop, centrado.

## URL

- Caminho: `/explorar`
- Query: `de=<lat,lng>`, `deNome`, `para=<lat,lng>`, `paraNome`, `raioDe` (o raio em que a origem procura pontos, quando não é 250; os degraus da tela são 500 e 1000), `raio` (do destino, quando não é 400) e `linha` (a gaveta aberta).
- Desvios (da página / livres): o texto que está sendo digitado numa caixa, qual caixa está aberta, o mapa aberto e o pino antes de confirmar, as gavetas dos lugares guardados, o filtro da lista, "ver as outras" e o destaque (hora ou pontos) ficam fora da URL. O mapa aberto ocupa uma entrada do histórico (o voltar do aparelho o fecha), sem mudar a URL. Os lugares guardados ficam no aparelho, não na URL: um link mandado para outra pessoa carrega a coordenada e o nome, como antes.

## Portão

- [ ] Validação e retorno das ações
- [ ] Carregando, vazio, erro, sem rede
- [ ] Visto em ~360 · 1024 · 1440 · 2560 (neste passo, só o celular)
- [ ] Nada esticado fora do celular; sem deserto no meio
- [ ] Estado visível na URL
- [ ] Cor por token; ícone com rótulo
