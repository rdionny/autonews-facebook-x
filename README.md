# AutoNews — Facebook e X

Extensão Chrome que pesquisa notícias, gera conteúdo editorial com IA, cria uma imagem no ChatGPT Web e publica automaticamente no Facebook e no X/Twitter.

## Recursos

- Pesquisa de notícias por tema no Google.
- Seleção automática de notícias em alta no Google Notícias.
- Resumo, descrição, CTA e hashtags gerados por IA.
- Geração e cópia segura da imagem produzida no ChatGPT Web.
- Publicação no Facebook, no X/Twitter ou nas duas redes.
- Verificação das publicações e exibição dos links no painel.
- Agendamento recorrente por intervalo ou por horários diários.
- Logs reais de execução e aprovação manual do resultado.

## Instalação

1. Clone ou baixe este repositório.
2. Abra `chrome://extensions` no Google Chrome.
3. Ative o **Modo do desenvolvedor**.
4. Clique em **Carregar sem compactação**.
5. Selecione a pasta deste projeto.

## Configuração

No painel da extensão:

1. Escolha o provedor de IA: Ollama local ou OpenCodeGo.
2. Configure o modelo e as credenciais necessárias.
3. Escolha entre um tema manual ou uma notícia em alta.
4. Selecione Facebook, X/Twitter ou ambas as redes.
5. Opcionalmente, configure execuções por intervalo ou horários fixos.

O Chrome deve permanecer aberto para que os agendamentos sejam executados. Também é necessário estar autenticado no ChatGPT, Facebook e X/Twitter no mesmo perfil do navegador.

## Segurança

As credenciais são armazenadas localmente pelo `chrome.storage` e não fazem parte do código-fonte. Nunca publique chaves de API em commits, issues ou logs.

## Versão

Versão atual: **1.3.1**.

