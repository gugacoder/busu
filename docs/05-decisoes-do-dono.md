[← índice da frente](README.md)

# 5. O que o dono decidiu e ajustou depois de ver o preview (28/11)

Fonte: as respostas do dono do projeto às quatro perguntas do preview. Aqui elas estão resumidas, não transcritas.

## As respostas

| pergunta | resposta do dono |
|---|---|
| 1. Qual conceito organiza a primeira tela? | Gostou das recomendações, mas achou difícil decidir: descreveu **duas visões diferentes** (abaixo). O conceito 4 ("Onde estou") fica como base, mas precisa crescer. |
| 2. Como o app chama o sentido? | A recomendação (um bairro do caminho, escolhido pelo usuário) **mais** a possibilidade de **apelidar**. |
| 3. O app pode pedir a localização? | Aceita a recomendação: pode pedir, com mapa e lista como reserva. |
| 4. A previsão em minutos aparece? | **As duas coisas, cada uma no seu momento** (abaixo). |

## Ajuste 1: a previsão e os pontos servem a momentos diferentes

O app serve muito para decidir a hora de sair de casa. Exemplo: se o ônibus passa no ponto às 14:20, a pessoa sai de casa às 14:10.

- **Em casa, planejando:** o destaque é a **hora prevista** no ponto. É com ela que o usuário decide quando sair.
- **Já no ponto:** o destaque é a **distância em pontos**, que ajuda a controlar a ansiedade da espera.

O que isso muda: a tela tem dois modos de destaque, e o que decide entre eles é **onde o usuário está**. Longe do ponto, a hora é grande e os pontos são pequenos; no ponto, o inverso. A regra do preview ("ônibus de verdade é distância, tabela é hora") deixa de ser absoluta: com ônibus de verdade e o usuário em casa, a hora prevista sobe, com a ressalva de que pode errar.

## Ajuste 2: apelidar

Há linhas que a pessoa pega com o nome do bairro X quando, na verdade, quer ir para Y, que fica no caminho.

O nome da linha não diz aonde o usuário vai. Ele quer dar o próprio nome. A escolha de um bairro do caminho já resolve o caso "quero ir para Y"; o apelido livre cobre o resto. A história 12 ("os meus nomes") sobe de "depois" para essencial.

## Ajuste 3: são duas visões, e as duas valem

**Visão A: o que eu já mapeei.** No dia a dia o usuário já sabe de onde para onde vai (por exemplo, do bairro para o Centro e do Centro para o bairro). Só precisa planejar e pegar o ônibus certo.

Saber que está em X querendo ir para Y e ver todos os ônibus que levam até lá, tanto os já mapeados quanto os ainda não mapeados, ajuda muito.

Então a unidade que o usuário guarda não é um ônibus nem só um ponto: é um **trajeto**, "de X para Y". E a resposta do trajeto inclui **todas** as linhas que fazem esse caminho, não só as que ele escolheu.

**Visão B: o que não vale a pena mapear.** Há trechos com linhas demais.

Exemplo: da Av. Rio Branco para a rodoviária passam inúmeros ônibus, e não compensa mapear. É mais fácil saber quais linhas estão realmente passando por lá e estudar os horários.

Aqui o usuário quer **explorar na hora**: de onde estou (ou de um lugar que eu aponto) para um destino, quais linhas estão passando de verdade agora, e os horários. Serve também para ajudar outra pessoa a achar um ônibus.

**Fora, por decisão do dono:** baldeação. O Google Maps faz um bom plano porque considera baldeação; isso não é cobrado deste app.

## O que isso faz com as histórias

Isto é peça nova: volta para as histórias antes de virar tela.

**Mudam:**

- **História 1 (guardar o meu ônibus)** passa a ser **guardar o meu trajeto**: um lugar de embarque e um destino, com o nome que o usuário der. As linhas vêm sozinhas.
- **História 6 (ver onde o ônibus está)** e **história 4 (ver quando passa)** ganham a regra dos dois momentos: longe do ponto destaca a hora, no ponto destaca os pontos.
- **História 12 (os meus nomes)** sobe para essencial.
- **História 11 (um trajeto, várias linhas)** sobe para essencial e fica mais forte: são todas as linhas que servem ao trajeto, mapeadas ou não.

**Novas:**

- **16. Todos os ônibus que me levam.** Estando em X e querendo ir a Y, quero ver todos os ônibus que passam em X e chegam a Y, inclusive os que nunca guardei, para pegar o primeiro que servir. *(dor 1 e dor 3)*
  Pronto quando: num trajeto guardado aparece uma linha que eu não escolhi e que de fato passa nos dois lugares.
- **17. Explorar sem guardar.** Para um trecho com linhas demais, quero apontar a origem e o destino e ver quais linhas estão passando de verdade agora, e os horários de cada uma, sem guardar nada. *(dor 1)*
  Pronto quando: da Av. Rio Branco para a rodoviária eu vejo as linhas que servem, quais têm ônibus na rua agora, e consigo abrir os horários de uma delas.
- **18. Planejar a saída de casa.** Longe do ponto, quero ver em destaque a que horas o ônibus passa no meu ponto, para decidir quando sair. *(a pergunta do problema)*
  Pronto quando: em casa, a hora prevista é o que eu leio primeiro; no ponto, é a distância em pontos.

**Continua fora:** baldeação (trajeto com troca de ônibus).

## O que ainda não se sabe (técnico, não é pergunta para o dono)

- Se dá para responder "quais linhas vão de X a Y" com a base, e a que custo. A ideia: `departures` de um ponto traz todas as linhas que passam nele; para saber quais chegam a Y é preciso a lista de pontos de cada viagem (`trip-details`, que pode ficar guardada). Num ponto da Rio Branco podem ser dezenas de linhas. Está sendo conferido.
- Um "lugar" numa avenida como a Rio Branco não é um ponto: são vários pontos próximos. O desenho precisa tratar lugar como um grupo de pontos.

## Depois do preview 2 (28/11, 22h15)

O dono deu a estrutura por fechada, disse que gostou e pediu opções de visual, com bom contraste, para escolher.

- A estrutura do preview 2 está aceita: trajeto de X para Y, duas visões, dois destaques, apelido.
- As três perguntas do preview 2 não foram respondidas uma a uma. Como a estrutura foi dada por fechada, valem as recomendações que estavam marcadas: linhas até uns 400 m do destino com a distância escrita; linhas não marcadas misturadas, em ordem de chegada; em casa, só a hora no ponto, sem "saia até". Se o dono quiser outra coisa em alguma, é só dizer.
- Pedido novo: opções de visual, com bom contraste, para escolher.

## O visual (28/11, 22h45)

O dono escolheu o visual sóbrio e pediu três temas: claro, automático (o padrão) e escuro.

- **Visual: Sóbrio.** As cores e a tipografia são as da opção 1 de `04-preview/visual.html` (aba "1 · Sóbrio"), com a tabela de contraste que está lá.
- **Três temas, com seletor: claro, automático e escuro.** O padrão é o automático, que acompanha o celular. A escolha do usuário fica guardada no aparelho.
- O Sóbrio já tem as duas versões desenhadas e medidas (clara e escura), então nada novo precisa ser desenhado para isso; falta só decidir onde o seletor mora na tela.

## O Explorar e a entrada por endereço (29/11, manhã)

O dono, depois de usar o Explorar:

- A entrada de origem e destino não pode se apoiar no cadastro dos ônibus: o cadastro é ruim e tem nomes errados. Há regiões da cidade que aparecem lá com nomes que ninguém usa (zona rural, rua numerada, o nome do bairro vizinho). A relação sólida é o endereço e a posição dos pontos; o erro está só nos nomes.
- Ordem pedida: primeiro indicar origem e destino, só depois ver os ônibus.
- Tempo de caminhada é cosmético. Onde o usuário conhece a região, quer as linhas e os horários; onde não conhece, um mapa ajuda mais.
- **Permissão registrada: pode consultar o OpenStreetMap à vontade e usá-lo no app.**
- Conferido em 29/11: o OpenStreetMap (Nominatim e Photon) não conhece todas as ruas e loteamentos da cidade; no Centro acha a rua sem o número; acha a rodoviária. Proposta enviada: OpenStreetMap + apontar no mapa + lugares guardados com nome; alternativa, busca do Google. **Nada em andamento até o dono responder.**
