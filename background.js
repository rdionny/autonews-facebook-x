// background.js - Service Worker da extensão
// Gerencia automação: pesquisa Google, ChatGPT, Ollama, Facebook e X/Twitter

// ===== State =====
let state = {
    running: false,
    abortController: null,
    currentTabId: null,
    openTabs: [],
    config: {
        tema: '',
        topicMode: 'manual',
        trigger: 'manual',
        targetFacebook: true,
        targetX: true,
        ollamaUrl: 'http://localhost:11434',
        ollamaModel: 'llama3',
        waitTime: 240,
        autoPublish: false
    },
    // Resultados intermediários
    newsUrl: null,
    newsTitle: null,
    newsSnippet: null,
    generatedImageUrl: null,
    generatedImageBase64: null,
    generatedDescription: null,
    articleContent: null,
    imagePrompt: null,
    facebookDescription: null,
    xDescription: null,
    publicationLinks: { facebook: null, x: null },
    executionId: null,
    startedAt: null,
    currentRunLogs: []
};

// ===== Notify popup =====
function notifyLog(message, type = 'info') {
    const entry = { timestamp: new Date().toISOString(), message, type };
    state.currentRunLogs.push(entry);
    chrome.runtime.sendMessage({
        action: 'log',
        message,
        type
    }).catch(() => {}); // Ignora se popup não está aberto
    saveLogToStorage(message, type); // Salva para recuperação futura
}

function notifyProgress(percent, step) {
    chrome.runtime.sendMessage({
        action: 'progress',
        percent,
        step
    }).catch(() => {});
}

function notifyStatus(stateName, text) {
    chrome.runtime.sendMessage({
        action: 'status',
        state: stateName,
        text
    }).catch(() => {});
}

function notifyComplete(message) {
    chrome.runtime.sendMessage({
        action: 'complete',
        message
    }).catch(() => {});
}

function notifyError(message) {
    chrome.runtime.sendMessage({
        action: 'error',
        message
    }).catch(() => {});
}

// ===== Delay Helper =====
function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ===== Abort check =====
function checkAborted() {
    if (state.abortController?.signal.aborted) {
        throw new Error('Automation cancelled by user');
    }
}

// ===== Revisão com Ollama =====
async function revisarComIA(etapa, contexto, config) {
    const prompt = `Você é um assistente de automação de redes sociais. Você está revisando a etapa "${etapa}" da automação.

Contexto atual:
${JSON.stringify(contexto, null, 2)}

Tarefa: Analise se a etapa "${etapa}" foi concluída corretamente. Se houve erro, sugira o que fazer. Se está tudo certo, confirme e diga qual o próximo passo.

Responda em português do Brasil, de forma objetiva e prática. Máximo de 150 caracteres.`;

    try {
        const response = await callAI(config, prompt, { temperature: 0.3, max_tokens: 200 });
        return response?.trim() || null;
    } catch (err) {
        console.warn('[RevisaoIA] Erro:', err.message);
        return null;
    }
}

// ===== Chamada unificada de IA (Ollama ou OpenCodeGo) =====
async function callAI(config, prompt, options = {}) {
    const provider = config.provider || 'ollama';
    
    if (provider === 'opencodego') {
        return await callOpenCodeGo(config.apiKey, config.apiUrl, config.model, prompt, options);
    } else {
        return await callOllama(config.ollamaUrl, config.ollamaModel, prompt, options);
    }
}

async function callOllama(ollamaUrl, model, prompt, options = {}) {
    try {
        const response = await fetch(`${ollamaUrl}/api/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: model,
                prompt: prompt,
                stream: false,
                think: false,
                options: {
                    temperature: options.temperature || 0.7,
                    ...(options.max_tokens ? { num_predict: Math.max(options.max_tokens, 512) } : {})
                }
            })
        });

        if (!response.ok) throw new Error(`Ollama HTTP ${response.status}: ${await response.text().catch(() => '')}`);

        const data = await response.json();
        const result = data.response?.trim();
        if (!result) throw new Error(`Ollama respondeu vazio (motivo: ${data.done_reason || 'desconhecido'})`);
        return result;
    } catch (err) {
        console.warn('[Ollama] Erro:', err.message);
        throw err;
    }
}

async function callOpenCodeGo(apiKey, apiUrl, model, prompt, options = {}) {
    try {
        const baseUrl = (apiUrl || 'https://opencode.ai/zen/go/v1').replace(/\/$/, '');
        const url = `${baseUrl}/chat/completions`;

        const messages = [];
        if (options.systemPrompt) {
            messages.push({ role: 'system', content: options.systemPrompt });
        }
        messages.push({ role: 'user', content: prompt });

        const body = {
            model: model,
            messages: messages,
            temperature: options.temperature || 0.7,
            thinking: { type: 'disabled' },
        };

        body.max_tokens = Math.max(options.max_tokens || 0, 512);

        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify(body)
        });

        if (!response.ok) {
            const errorBody = await response.text().catch(() => '');
            console.warn('[OpenCodeGo] Erro HTTP:', response.status, errorBody);
            throw new Error(`OpenCodeGo HTTP ${response.status}: ${errorBody.substring(0, 500)}`);
        }

        const data = await response.json();
        if (data.choices && data.choices.length > 0 && data.choices[0].message) {
            return data.choices[0].message.content?.trim() || null;
        }
        throw new Error(`OpenCodeGo respondeu sem conteúdo (motivo: ${data.choices?.[0]?.finish_reason || 'desconhecido'})`);
    } catch (err) {
        console.warn('[OpenCodeGo] Erro:', err.message);
        throw err;
    }
}

// ===== Persist logs no storage =====
const LOGS_STORAGE_KEY = 'automation_logs';

async function saveLogToStorage(message, type = 'info') {
    try {
        const data = await chrome.storage.local.get(LOGS_STORAGE_KEY);
        const logs = data[LOGS_STORAGE_KEY] || [];
        logs.push({
            message,
            type,
            timestamp: Date.now()
        });
        // Mantém apenas os últimos 200 logs
        if (logs.length > 200) logs.splice(0, logs.length - 200);
        await chrome.storage.local.set({ [LOGS_STORAGE_KEY]: logs });
    } catch (err) {
        console.warn('Erro ao salvar log:', err);
    }
}

async function getSavedLogs() {
    try {
        const data = await chrome.storage.local.get(LOGS_STORAGE_KEY);
        return data[LOGS_STORAGE_KEY] || [];
    } catch {
        return [];
    }
}

// ===== 1. Search Google (controlado por IA) =====
async function searchGoogle(tema) {
    notifyLog(`🔍 Pesquisando: "${tema}" no Google com controle IA...`, 'info');
    notifyProgress(5, 'Pesquisando notícia no Google...');
    notifyStatus('busy', 'Pesquisando...');

    const searchQuery = `notícia ${tema} 2026`;
    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(searchQuery)}&hl=pt-BR`;
    const tabId = await createTabAndWait(searchUrl);

    if (!tabId) throw new Error('Falha ao abrir aba do Google');

    state.currentTabId = tabId;
    state.openTabs.push(tabId);

    await delay(2000);
    checkAborted();

    // Deixa a IA encontrar e extrair o link da notícia
    const goal = `Encontrar e extrair o link da primeira notícia sobre "${tema}" na página de resultados do Google. 
Procure por links de notícias (evite links do próprio Google, YouTube, ou sites de ajuda/suporte).
O link deve ser de um site externo de notícias.
Extraia o link (href), título e trecho da notícia.`;

    // Primeiro, tenta clicar em qualquer resultado de notícia
    const result1 = await ollamaGuidedInteraction(tabId, goal, 5,
        `Tema buscado: "${tema}". Evite links de google.com, support.google.com, youtube.com, accounts.google.com.`);

    if (result1.success) {
        // IA pode ter extraído via ação 'extract'
        // Vamos fazer uma extração explícita
        const extractResult = await executeOllamaAction(tabId, {
            action: 'extract',
            what: 'link',
            match_text: '',
            match_description: 'primeiro link de notícia externa sobre ' + tema,
            fallback_index: 0
        });

        if (extractResult && extractResult.success && extractResult.href) {
            state.newsUrl = extractResult.href;
            state.newsTitle = extractResult.text || tema;
            state.newsSnippet = '';
            notifyLog(`📰 Notícia encontrada: "${state.newsTitle.substring(0, 80)}..."`, 'success');
            notifyLog(`🔗 Fonte: ${state.newsUrl}`, 'info');
            return { url: state.newsUrl, title: state.newsTitle, snippet: state.newsSnippet };
        }
    }

    // Fallback: extração manual com IA mais agressiva
    notifyLog('🔄 IA não encontrou notícia na primeira tentativa. Tentando abordagem alternativa...', 'info');

    // Tenta pesquisa de notícias diretamente
    const newsUrl = `https://www.google.com/search?q=${encodeURIComponent(tema)}&tbm=nws&hl=pt-BR`;
    await chrome.tabs.update(tabId, { url: newsUrl });
    await delay(4000);
    checkAborted();

    const result2 = await ollamaGuidedInteraction(tabId,
        `Extrair o PRIMEIRO link de notícia externa da página de notícias do Google. 
O link NÃO pode ser do google.com, youtube.com ou sites de suporte. 
Clique no primeiro link de notícia se necessário.`,
        5,
        `Tema: "${tema}". Se houver múltiplos links, escolha o primeiro de um site de notícias legítimo.`
    );

    if (result2.success) {
        const extractResult2 = await executeOllamaAction(tabId, {
            action: 'extract',
            what: 'link',
            match_text: '',
            match_description: 'link de notícia externa',
            fallback_index: 0
        });

        if (extractResult2 && extractResult2.success && extractResult2.href) {
            state.newsUrl = extractResult2.href;
            state.newsTitle = extractResult2.text || tema;
            state.newsSnippet = '';
            notifyLog(`📰 Notícia encontrada: "${state.newsTitle.substring(0, 80)}..."`, 'success');
            notifyLog(`🔗 Fonte: ${state.newsUrl}`, 'info');
            return { url: state.newsUrl, title: state.newsTitle, snippet: state.newsSnippet };
        }
    }

    // Último fallback: pega qualquer link externo
    notifyLog('⚠ Buscando qualquer link externo...', 'warning');
    const lastResort = await executeScript(tabId, () => {
        const allLinks = document.querySelectorAll('a[href^="http"]');
        for (const link of allLinks) {
            const href = link.href;
            const text = link.textContent?.trim() || '';
            if (text.length > 15 &&
                !href.includes('google.com') &&
                !href.includes('youtube.com') &&
                !href.includes('support.google') &&
                !href.includes('accounts.google') &&
                !href.includes('policies.google')) {
                return { url: href, title: text };
            }
        }
        return null;
    });

    if (!lastResort || !lastResort.url) {
        throw new Error('Nenhum resultado de notícia encontrado no Google');
    }

    state.newsUrl = lastResort.url;
    state.newsTitle = lastResort.title || tema;
    state.newsSnippet = '';

    notifyLog(`📰 Notícia encontrada: "${state.newsTitle.substring(0, 80)}..."`, 'success');
    notifyLog(`🔗 Fonte: ${state.newsUrl}`, 'info');

    return { url: state.newsUrl, title: state.newsTitle, snippet: state.newsSnippet };
}

// ===== 2. Generate image with ChatGPT (controlado por IA) =====
async function generateImage(tema, waitSeconds) {
    notifyLog('🎨 Gerando imagem no ChatGPT Web com controle IA...', 'info');
    notifyProgress(20, 'Gerando imagem com ChatGPT...');
    notifyStatus('busy', 'Gerando imagem...');

    const chatGPTUrl = 'https://chatgpt.com';
    let tabId = await createTabAndWait(chatGPTUrl);
    state.openTabs.push(tabId);
    await delay(3000);
    checkAborted();

    // Prompt para o ChatGPT
    const promptText = `Create a professional, modern, vibrant image for a social media post  que gera um alto engajamento para gera curtidas e comentarios about: "${tema}". Use DALL-E to generate it.`;

    // Passo 1: IA encontra o campo de input
    notifyLog('🤖 IA localizando campo de input...', 'info');
    const inputGoal = `Encontrar o campo de texto principal onde o usuário digita mensagens. 
Procure por textarea com placeholder contendo "Message" ou "mensagem", 
ou div contenteditable com data-placeholder similar.`;

    const inputResult = await ollamaGuidedInteraction(tabId, inputGoal, 5,
        'Campo de input do ChatGPT. O campo principal geralmente tem placeholder "Message ChatGPT" ou similar.');

    // Passo 2: IA digita o prompt
    if (inputResult.success) {
        notifyLog('⌨ IA digitando prompt no ChatGPT...', 'info');
        const typeResult = await executeOllamaAction(tabId, {
            action: 'type',
            target_type: 'textarea',
            match_placeholder: 'Message',
            text: promptText,
            fallback_index: 0
        });

        if (!typeResult || !typeResult.success) {
            // Tenta contenteditable
            await executeOllamaAction(tabId, {
                action: 'type',
                target_type: 'contenteditable',
                match_placeholder: 'Message',
                text: promptText,
                fallback_index: 0
            });
        }

        await delay(1500);
        checkAborted();
    } else {
        notifyLog('⚠ IA não encontrou campo de input. Tentando método direto...', 'warning');
        // Fallback direto
        await executeScript(tabId, (text) => {
            const el = document.querySelector('textarea, [contenteditable="true"]');
            if (el) {
                el.focus();
                if (el.tagName === 'TEXTAREA') {
                    el.value = text;
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                } else {
                    document.execCommand('insertText', false, text);
                }
            }
        }, [promptText]);
        await delay(1500);
        checkAborted();
    }

    // Passo 3: IA clica no botão de enviar
    notifyLog('🚀 IA clicando em enviar...', 'info');
    const sendGoal = 'Clicar no botão de enviar mensagem (Send). Procure por botão com texto "Send", "Enviar" ou ícone de seta para cima.';

    await ollamaGuidedInteraction(tabId, sendGoal, 5,
        'Botão de enviar no ChatGPT. Geralmente é um botão preto com seta para cima próximo ao campo de texto.');

    await delay(2000);
    checkAborted();

    // Passo 4: Aguardar geração
    notifyLog(`⏳ Aguardando ${waitSeconds}s para geração da imagem...`, 'info');
    notifyProgress(30, `Aguardando geração da imagem (${waitSeconds}s)...`);

    const waitMs = waitSeconds * 1000;
    const pollInterval = 5000;
    let waited = 0;

    while (waited < waitMs) {
        checkAborted();
        await delay(pollInterval);
        waited += pollInterval;
        const progress = 30 + (waited / waitMs) * 30;
        notifyProgress(progress, `Aguardando imagem... ${Math.round(waited / 1000)}s`);
    }

    // Passo 5: IA encontra e extrai a imagem gerada
    notifyLog('🖼 IA procurando imagem gerada...', 'info');
    const imageGoal = `Encontrar a imagem DALL-E gerada na página. 
Procure por:
1. Imagens com src contendo "oaidalle" (DALL-E)
2. Imagens base64 grandes (src começando com data:image e comprimento > 500)
3. Imagens visíveis com dimensões maiores que 100x100 pixels
Extraia a URL (src) da imagem.`;

    const imageResult = await ollamaGuidedInteraction(tabId, imageGoal, 5,
        'Imagem gerada por DALL-E. A imagem geralmente aparece na última resposta do assistente, dentro de um balão de chat.');

    // Tenta extrair a imagem
    const extractResult = await executeOllamaAction(tabId, {
        action: 'extract',
        what: 'image',
        match_description: 'imagem gerada DALL-E data:image ou oaidalle',
        fallback_index: 0
    });

    if (extractResult && extractResult.success && extractResult.src) {
        const imageSrc = extractResult.src;
        notifyLog(`🖼 Imagem encontrada: ${imageSrc.substring(0, 60)}...`, 'success');

        // Converte para base64 se for URL http
        let base64 = imageSrc;
        if (imageSrc.startsWith('http')) {
            base64 = await fetchImageAsBase64(tabId, imageSrc);
        }
        if (base64) {
            state.generatedImageBase64 = base64;
            state.generatedImageUrl = imageSrc;
        }

        // Tenta copiar para clipboard
        const copied = await copyImageToClipboard(tabId, imageSrc);
        if (copied) {
            notifyLog('✅ Imagem copiada para a área de transferência!', 'success');
        }
    } else {
        // Fallback: escaneia por qualquer imagem grande
        notifyLog('⚠ IA não encontrou imagem DALL-E. Procurando qualquer imagem...', 'warning');
        const fallbackImgs = await executeScript(tabId, () => {
            const imgs = [];
            document.querySelectorAll('img[src]').forEach(img => {
                if (img.width > 100 && img.height > 100 && img.offsetParent !== null) {
                    imgs.push({ src: img.src.substring(0, 80), width: img.width, height: img.height });
                }
            });
            return imgs;
        });

        if (fallbackImgs && fallbackImgs.length > 0) {
            const bestImg = fallbackImgs[fallbackImgs.length - 1]; // Última imagem (mais recente)
            notifyLog(`🖼 Usando imagem: ${bestImg.src}...`, 'info');

            // Pega o src completo
            const fullSrc = await executeScript(tabId, (partial) => {
                const imgs = [];
                document.querySelectorAll('img[src]').forEach(img => {
                    if (img.width > 100 && img.height > 100 && img.offsetParent !== null) {
                        imgs.push(img.src);
                    }
                });
                return imgs[imgs.length - 1] || null;
            });

            if (fullSrc) {
                let base64 = fullSrc;
                if (fullSrc.startsWith('http')) {
                    base64 = await fetchImageAsBase64(tabId, fullSrc);
                }
                state.generatedImageBase64 = base64;
                state.generatedImageUrl = fullSrc;
                await copyImageToClipboard(tabId, fullSrc);
            }
        } else {
            notifyLog('⚠ Nenhuma imagem encontrada. Continuando sem imagem...', 'warning');
            state.generatedImageBase64 = null;
        }
    }

    if (state.generatedImageBase64) {
        notifyLog('✅ Imagem gerada e armazenada!', 'success');
    }

    return state.generatedImageBase64;
}

// ===== 3. Generate description with Ollama =====
async function generateDescription(config, tema, newsTitle, newsSnippet) {
    const providerName = config.provider === 'opencodego' ? 'OpenCodeGo' : 'Ollama';
    notifyLog(`🤖 Gerando descrição viral com ${providerName}...`, 'info');
    notifyProgress(65, `Gerando descrição com ${providerName}...`);
    notifyStatus('busy', 'Gerando descrição...');

    const prompt = `Você é um especialista em criar posts virais para redes sociais. ` +
                   `Crie uma descrição envolvente e profissional para uma notícia. ` +
                   `A descrição deve ser em português do Brasil, ter entre 100 e 200 caracteres, ` +
                   `ser chamativa, ética e citar a fonte da notícia. Não invente informações. ` +
                   `Use emojis moderadamente.\n\n` +
                   `Tema: ${tema}\n` +
                   `Título da notícia: ${newsTitle || tema}\n` +
                   `Resumo: ${newsSnippet || 'Notícia recente sobre o tema'}\n` +
                   `Fonte: ${state.newsUrl || 'Não especificada'}\n\n` +
                   `Gere apenas a descrição, sem explicações adicionais.`;

    try {
        const rawResponse = await callAI(config, prompt, { temperature: 0.7, max_tokens: 300 });
        let description = rawResponse?.trim();

        // Limpa a descrição
        if (description) {
            // Remove aspas se vier encapsulada
            description = description.replace(/^["']|["']$/g, '');
            // Remove "Aqui está" ou "Descrição:" se começar com isso
            description = description.replace(/^(Aqui está|Descrição|Descricao|Post|Publicação)[:\s]*/i, '');
            state.generatedDescription = description;
            notifyLog(`📝 Descrição gerada (${description.length} chars)`, 'success');
            notifyLog(`"${description.substring(0, 100)}..."`, 'info');
        } else {
            throw new Error('Resposta vazia da IA');
        }

        return description;
    } catch (err) {
        notifyLog(`⚠ Erro ao gerar descrição: ${err.message}. Usando descrição manual.`, 'warning');
        const fallback = `📰 ${newsTitle || tema}\n\nSaiba mais: ${state.newsUrl || 'Fonte confiável'}`;
        state.generatedDescription = fallback;
        return fallback;
    }
}

// ===== 4. Publish to Facebook (controlado por IA) =====
async function publishToFacebook(autoPublish) {
    notifyLog('📘 Publicando no Facebook com controle IA...', 'info');
    notifyProgress(80, 'Publicando no Facebook...');
    notifyStatus('busy', 'Publicando no Facebook...');

    const fbUrl = 'https://www.facebook.com';
    let tabId = await createTabAndWait(fbUrl);
    state.openTabs.push(tabId);
    await delay(3000);
    checkAborted();

    let posted = false;

    if (autoPublish) {
        // Passo 1: IA encontra e clica no botão "Criar post" ou "No que você está pensando?"
        notifyLog('🤖 IA procurando botão de criar post...', 'info');
        const findPostButtonGoal = `Encontrar e clicar no botão para criar um novo post no Facebook.
Procure por:
- Botões com texto "No que você está pensando?" ou "What's on your mind?"
- Botões com aria-label contendo "No que", "Criar publicação", "Create post"
- Divs com role="button" próximas ao topo do feed
Ignore botões de navegação, menu ou header.`;

        const btnResult = await ollamaGuidedInteraction(tabId, findPostButtonGoal, 8,
            'Botão de criar post no Facebook. Geralmente é uma área clicável no topo do feed principal com o placeholder "No que você está pensando, [nome]?".');

        if (btnResult.success) {
            await delay(2000);
            checkAborted();

            // Passo 2: Se tem imagem, IA cola primeiro (Ctrl+V)
            if (state.generatedImageBase64) {
                notifyLog('🖼 IA colando imagem no Facebook...', 'info');

                const pasteGoal = `Colar a imagem da área de transferência (Ctrl+V) no campo de post aberto.
Foque no campo de texto principal (contenteditable ou textarea) e cole.`;

                await ollamaGuidedInteraction(tabId, pasteGoal, 5,
                    'Campo de post do Facebook. Após abrir o criador de post, o campo de texto geralmente é um div contenteditable.');

                await delay(2000);
                checkAborted();
            }

            // Passo 3: IA digita o texto da descrição
            if (state.generatedDescription) {
                notifyLog('📝 IA digitando descrição no Facebook...', 'info');
                const typeGoal = `Digitar o seguinte texto no campo de post: "${state.generatedDescription}"

Encontre o campo de texto principal (div contenteditable ou textarea) e insira o texto.
O campo geralmente está no modal de criação de post, centralizado na tela.`;

                const typeResult = await ollamaGuidedInteraction(tabId, typeGoal, 5,
                    `Texto a digitar: ${state.generatedDescription}`);

                if (!typeResult.success) {
                    // Fallback: digita diretamente
                    await executeOllamaAction(tabId, {
                        action: 'type',
                        target_type: 'contenteditable',
                        match_placeholder: '',
                        text: state.generatedDescription,
                        fallback_index: 0
                    });
                }

                await delay(2000);
                checkAborted();
            }

            // Passo 4: IA clica no botão "Publicar"
            notifyLog('🚀 IA procurando botão Publicar...', 'info');
            const publishGoal = `Clicar no botão de PUBLICAR do Facebook.
Procure por:
- Botões com texto "Publicar", "Post", "Compartilhar", "Share"
- Botões com aria-label contendo "Publicar" ou "Post"
- Botões azuis ou destacados (geralmente são o botão principal de ação)
- Se houver múltiplos botões, clique no que estiver no modal de criação (não em outros lugares da página)`;

            const publishResult = await ollamaGuidedInteraction(tabId, publishGoal, 8,
                'Botão Publicar do Facebook. Geralmente é um botão azul com texto "Publicar" no canto inferior direito do modal de criação de post.');

            if (publishResult.success) {
                posted = true;
                notifyLog('✅ Publicado no Facebook!', 'success');
            } else {
                // Tenta fallback manual via script
                notifyLog('⚠ IA não encontrou botão Publicar. Tentando fallback...', 'warning');
                const fallback = await executeScript(tabId, () => {
                    const allBtns = document.querySelectorAll('button, div[role="button"], span[role="button"]');
                    for (const btn of allBtns) {
                        if (btn.offsetParent !== null) {
                            const text = (btn.textContent || '').toLowerCase();
                            const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
                            if (text.includes('publicar') || text.includes('post') || text.includes('compartilhar') ||
                                text.includes('share') || aria.includes('publicar') || aria.includes('post')) {
                                btn.click();
                                return true;
                            }
                        }
                    }
                    return false;
                });
                if (fallback) {
                    posted = true;
                    notifyLog('✅ Publicado no Facebook! (fallback)', 'success');
                }
            }
        } else {
            notifyLog('⚠ IA não conseguiu encontrar o botão de criar post.', 'warning');
        }
    }

    if (!posted) {
        notifyLog('⚠ Aba do Facebook aberta para publicação manual.', 'warning');
        notifyLog('Copie o texto abaixo e publique manualmente:', 'info');
        notifyLog(`📝 ${state.generatedDescription}`, 'info');
        if (state.generatedImageBase64) {
            notifyLog('🖼️ A imagem já está na área de transferência. Cole (Ctrl+V) junto com o texto.', 'info');
        }
    }
    return posted;
}

const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html';
let offscreenCreationPromise = null;

async function ensureOffscreenDocument() {
    if (!chrome.offscreen?.createDocument) return false;
    const documentUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
    try {
        const contexts = chrome.runtime.getContexts
            ? await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [documentUrl] })
            : [];
        if (contexts.length) return true;
        if (!offscreenCreationPromise) {
            offscreenCreationPromise = chrome.offscreen.createDocument({
                url: OFFSCREEN_DOCUMENT_PATH,
                reasons: ['WORKERS'],
                justification: 'Manter a automação agendada ativa durante geração e publicação.'
            }).finally(() => { offscreenCreationPromise = null; });
        }
        await offscreenCreationPromise;
        return true;
    } catch (err) {
        if (/single offscreen|already exists/i.test(err.message || '')) return true;
        console.warn('[Offscreen] Não foi possível criar documento de apoio:', err.message);
        return false;
    }
}

async function closeOffscreenDocument() {
    if (!chrome.offscreen?.closeDocument) return;
    await chrome.offscreen.closeDocument().catch(() => {});
}

async function exportRunLog(status = 'manual') {
    const payload = {
        schemaVersion: 1,
        extensionVersion: chrome.runtime.getManifest().version,
        executionId: state.executionId,
        startedAt: state.startedAt,
        exportedAt: new Date().toISOString(),
        status,
        config: {
            tema: state.config?.tema,
            topicMode: state.config?.topicMode,
            trigger: state.config?.trigger,
            targetFacebook: state.config?.targetFacebook !== false,
            targetX: state.config?.targetX !== false,
            provider: state.config?.provider,
            model: state.config?.model || state.config?.ollamaModel,
            liveStreaming: !!state.config?.liveStreaming
        },
        results: {
            newsUrl: state.newsUrl,
            newsTitle: state.newsTitle,
            articleLength: state.articleContent?.length || 0,
            imageGenerated: !!state.generatedImageBase64,
            imageUrl: state.generatedImageUrl,
            publicationLinks: state.publicationLinks
        },
        logs: state.currentRunLogs
    };
    const json = JSON.stringify(payload, null, 2);
    const url = `data:application/json;charset=utf-8,${encodeURIComponent(json)}`;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    return await chrome.downloads.download({
        url,
        filename: `AutoNews-Logs/${stamp}-${status}.json`,
        saveAs: false,
        conflictAction: 'uniquify'
    });
}

function notifyPublicationResult(platform, url, verified, skipped = false) {
    chrome.runtime.sendMessage({ action: 'publicationResult', platform, url, verified, skipped }).catch(() => {});
    chrome.storage.local.set({
        publicationResults: {
            ...(state.publicationLinks || {}),
            [platform]: url || null
        }
    }).catch(() => {});
}

// ===== 5. Publish to X/Twitter (controlado por IA) =====
async function publishToX(autoPublish) {
    notifyLog('🐦 Publicando no X/Twitter com controle IA...', 'info');
    notifyProgress(90, 'Publicando no X/Twitter...');
    notifyStatus('busy', 'Publicando no X/Twitter...');

    const xUrl = 'https://x.com';
    let tabId = await createTabAndWait(xUrl);
    state.openTabs.push(tabId);
    await delay(3000);
    checkAborted();

    let posted = false;

    if (autoPublish) {
        // Passo 1: IA encontra e clica no botão "Postar" / "Tweet"
        notifyLog('🤖 IA procurando botão de Tweet...', 'info');
        const tweetBtnGoal = `Encontrar e clicar no botão "Postar" ou "Tweet" no X/Twitter.
Procure por:
- Botões ou links com aria-label contendo "Postar", "Post", "Tweet"
- Links com data-testid="SideNav_NewTweet_Button"
- Botões azuis com ícone de "+" ou pena
Ignore botões de menu, navegação ou configurações.`;

        const btnResult = await ollamaGuidedInteraction(tabId, tweetBtnGoal, 8,
            'Botão de criar tweet no X. Geralmente é um botão azul no canto inferior direito (mobile) ou um link "Postar" na sidebar esquerda (desktop).');

        if (btnResult.success) {
            await delay(2000);
            checkAborted();

            // Preparar texto do tweet (limite 280 caracteres)
            let tweetText = state.generatedDescription || '';
            if (tweetText.length > 280) {
                tweetText = tweetText.substring(0, 277) + '...';
            }

            // Passo 2: Se tem imagem, IA cola primeiro
            if (state.generatedImageBase64) {
                notifyLog('🖼 IA colando imagem no Twitter...', 'info');

                // Tenta clicar no botão de adicionar imagem primeiro (se necessário)
                const mediaGoal = `Adicionar uma imagem ao tweet. Se houver um botão de "Adicionar imagem", "Mídia", "Media" ou ícone de foto, clique nele primeiro.
Depois cole (Ctrl+V) a imagem da área de transferência no campo do tweet.`;

                await ollamaGuidedInteraction(tabId, mediaGoal, 6,
                    'Adicionar imagem ao tweet. O X/Twitter geralmente aceita colar diretamente no campo de texto. O botão de mídia é um ícone de imagem próximo ao campo.');

                await delay(2000);
                checkAborted();
            }

            // Passo 3: IA digita o texto do tweet
            notifyLog('📝 IA digitando texto no Twitter...', 'info');
            const typeGoal = `Digitar o seguinte texto no campo do tweet: "${tweetText}"

Encontre o campo de texto principal (div contenteditable com aria-label contendo "Postar" ou "Tweet" ou "What is happening") e insira o texto.`;

            const typeResult = await ollamaGuidedInteraction(tabId, typeGoal, 5,
                `Texto do tweet: ${tweetText}`);

            if (!typeResult.success) {
                await executeOllamaAction(tabId, {
                    action: 'type',
                    target_type: 'contenteditable',
                    match_placeholder: 'Postar',
                    text: tweetText,
                    fallback_index: 0
                });
            }

            await delay(2000);
            checkAborted();

            // Passo 4: IA clica no botão "Tweet" / "Postar"
            notifyLog('🚀 IA procurando botão Tweet/Postar...', 'info');
            const postGoal = `Clicar no botão de PUBLICAR TWEET.
Procure por:
- Botões com texto "Tweet", "Postar", "Post"
- Botões com data-testid="tweetButton" ou "tweetButtonInline"
- Botões azuis destacados próximos ao campo de texto
O botão geralmente está no canto superior direito do modal de tweet.`;

            const postResult = await ollamaGuidedInteraction(tabId, postGoal, 8,
                'Botão Tweet/Postar. É um botão azul arredondado geralmente no canto superior direito do modal de criação de tweet.');

            if (postResult.success) {
                posted = true;
                notifyLog('✅ Publicado no X/Twitter!', 'success');
            } else {
                // Fallback manual
                notifyLog('⚠ IA não encontrou botão Tweet. Tentando fallback...', 'warning');
                const fallback = await executeScript(tabId, () => {
                    const allBtns = document.querySelectorAll('button, div[role="button"]');
                    for (const btn of allBtns) {
                        if (btn.offsetParent !== null) {
                            const text = (btn.textContent || '').toLowerCase();
                            const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
                            if (text.includes('tweet') || text.includes('postar') || text.includes('enviar') ||
                                aria.includes('tweet') || aria.includes('postar') || aria.includes('enviar')) {
                                btn.click();
                                return true;
                            }
                        }
                    }
                    return false;
                });
                if (fallback) {
                    posted = true;
                    notifyLog('✅ Publicado no X/Twitter! (fallback)', 'success');
                }
            }
        } else {
            notifyLog('⚠ IA não conseguiu encontrar o botão de Tweet.', 'warning');
        }
    }

    if (!posted) {
        notifyLog('⚠ Aba do X/Twitter aberta para publicação manual.', 'warning');
        notifyLog('Copie o texto abaixo e publique manualmente:', 'info');
        notifyLog(`📝 ${state.generatedDescription?.substring(0, 280)}`, 'info');
        if (state.generatedImageBase64) {
            notifyLog('🖼️ A imagem já está na área de transferência. Cole (Ctrl+V) junto com o texto.', 'info');
        }
    }
    return posted;
}

// ===== Helper: create tab and wait =====
function createTabAndWait(url) {
    return new Promise((resolve, reject) => {
        chrome.tabs.create({ url, active: !!state.config?.liveStreaming }, (tab) => {
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
                return;
            }

            const timeout = setTimeout(() => {
                chrome.tabs.onUpdated.removeListener(listener);
                resolve(tab.id);
            }, 30000);

            const listener = (tabId, changeInfo) => {
                if (tabId === tab.id && changeInfo.status === 'complete') {
                    clearTimeout(timeout);
                    chrome.tabs.onUpdated.removeListener(listener);
                    setTimeout(() => resolve(tab.id), 1000);
                }
            };

            chrome.tabs.onUpdated.addListener(listener);
        });
    });
}

// ===== Helper: wait for element =====
function waitForElement(tabId, selector, timeout) {
    return new Promise((resolve) => {
        const checkInterval = 1000;
        let elapsed = 0;

        const check = async () => {
            try {
                const results = await chrome.scripting.executeScript({
                    target: { tabId },
                    func: (sel) => !!document.querySelector(sel),
                    args: [selector]
                });
                if (results && results[0] && results[0].result) {
                    resolve(true);
                    return;
                }
            } catch (e) {
                // Tab pode não estar pronta ainda
            }

            elapsed += checkInterval;
            if (elapsed >= timeout) {
                resolve(false);
                return;
            }

            setTimeout(check, checkInterval);
        };

        setTimeout(check, 1000);
    });
}

// ===== Helper: execute script in tab =====
async function executeScript(tabId, func, args = []) {
    try {
        const results = await chrome.scripting.executeScript({
            target: { tabId },
            func,
            args
        });
        return results?.[0]?.result;
    } catch (err) {
        notifyLog(`⚠ Erro ao executar script na aba: ${err.message}`, 'warning');
        return null;
    }
}

// ===== NOVO: Extrair resumo do DOM para enviar ao Ollama =====
async function getPageDOMSummary(tabId, maxElements = 30) {
    const summary = await executeScript(tabId, (max) => {
        const pageInfo = {
            url: window.location.href,
            title: document.title,
            inputs: [],
            buttons: [],
            links: [],
            textareas: [],
            contenteditables: [],
            images: [],
            mainText: document.body?.innerText?.substring(0, 500) || ''
        };

        // Campos de input
        document.querySelectorAll('input[type="text"], input[type="search"], input:not([type]), textarea, [contenteditable="true"]').forEach((el, i) => {
            if (i >= max) return;
            const rect = el.getBoundingClientRect();
            const tag = el.tagName.toLowerCase();
            const info = {
                index: i,
                tag: tag,
                placeholder: el.placeholder || el.getAttribute('aria-label') || el.getAttribute('data-placeholder') || '',
                visible: rect.width > 50 && rect.height > 20 && el.offsetParent !== null,
                text: (el.textContent || el.value || '').substring(0, 80),
                selector: el.id ? `#${el.id}` : (el.className?.split(' ')[0] ? `.${el.className.split(' ')[0]}` : tag)
            };

            if (tag === 'textarea') pageInfo.textareas.push(info);
            else if (el.getAttribute('contenteditable') === 'true') pageInfo.contenteditables.push(info);
            else pageInfo.inputs.push(info);
        });

        // Botões e elementos clicáveis
        document.querySelectorAll('button, [role="button"], a[role="button"], div[role="button"], span[role="button"]').forEach((el, i) => {
            if (i >= max) return;
            const rect = el.getBoundingClientRect();
            const text = el.textContent?.trim() || '';
            const aria = el.getAttribute('aria-label') || '';

            if (rect.width > 20 && rect.height > 10 && el.offsetParent !== null) {
                if (el.tagName.toLowerCase() === 'a' && el.href && !el.href.startsWith('javascript:')) {
                    pageInfo.links.push({
                        index: i,
                        text: text.substring(0, 80),
                        aria: aria.substring(0, 80),
                        href: el.href.substring(0, 150),
                        visible: true
                    });
                } else {
                    pageInfo.buttons.push({
                        index: i,
                        text: text.substring(0, 80),
                        aria: aria.substring(0, 80),
                        tag: el.tagName.toLowerCase(),
                        visible: true
                    });
                }
            }
        });

        // Links importantes
        document.querySelectorAll('a[href^="http"]').forEach((el, i) => {
            if (i >= max) return;
            const text = el.textContent?.trim() || '';
            const rect = el.getBoundingClientRect();
            // Só inclui links com texto significativo e visíveis
            if (text.length > 10 && rect.width > 50 && el.offsetParent !== null &&
                !el.closest('nav, header, footer, [role="navigation"]')) {
                const alreadyIn = pageInfo.links.some(l => l.href === el.href);
                if (!alreadyIn && !el.href.includes('google.com') && !el.href.includes('support.google')) {
                    pageInfo.links.push({
                        index: pageInfo.links.length,
                        text: text.substring(0, 150),
                        aria: el.getAttribute('aria-label') || '',
                        href: el.href,
                        visible: true
                    });
                }
            }
        });

        // Imagens
        document.querySelectorAll('img[src]').forEach((el, i) => {
            if (i >= max) return;
            const src = el.src || '';
            // Só inclui imagens visíveis e de tamanho razoável
            if (el.width > 50 && el.height > 50 && el.offsetParent !== null) {
                let type = 'normal';
                if (src.startsWith('data:image') && src.length > 500) type = 'base64_image';
                else if (src.includes('oaidalle') || src.includes('dall-e') || src.includes('dalle')) type = 'generated_image';

                pageInfo.images.push({
                    index: i,
                    src_preview: src.substring(0, 80),
                    type: type,
                    width: el.width,
                    height: el.height,
                    alt: el.alt || '',
                    visible: true
                });
            }
        });

        return pageInfo;
    }, [maxElements]);

    return summary;
}

// ===== NOVO: Consultar IA para decidir ação =====
async function ollamaDecideAction(goal, domSummary, config) {
    const prompt = `Você é um agente de automação de navegador. Analise o DOM de uma página web e decida qual ação executar para atingir um objetivo.

**Objetivo:** ${goal}

**Resumo da página:**
- URL: ${domSummary.url}
- Título: ${domSummary.title}
- Texto principal (primeiros 500 chars): ${domSummary.mainText}

**Elementos interativos encontrados:**

Campos de texto (inputs):
${JSON.stringify(domSummary.inputs.slice(0, 10), null, 2)}

Áreas de texto (textareas):
${JSON.stringify(domSummary.textareas.slice(0, 5), null, 2)}

Editáveis (contenteditable):
${JSON.stringify(domSummary.contenteditables.slice(0, 5), null, 2)}

Botões clicáveis:
${JSON.stringify(domSummary.buttons.slice(0, 15), null, 2)}

Links:
${JSON.stringify(domSummary.links.slice(0, 10), null, 2)}

Imagens:
${JSON.stringify(domSummary.images.slice(0, 5), null, 2)}

---

**Responda APENAS com um JSON válido seguindo este formato exato (sem Markdown, sem \`\`\`):**

Para clicar em um elemento:
{"action":"click","target_type":"button|link","match_text":"texto parcial para identificar","fallback_index":0}

Para digitar em um campo:
{"action":"type","target_type":"input|textarea|contenteditable","match_placeholder":"texto parcial do placeholder","text":"texto a digitar","fallback_index":0}

Para colar (Ctrl+V):
{"action":"paste","target_type":"input|textarea|contenteditable","match_placeholder":"texto parcial do placeholder","fallback_index":0}

Para esperar:
{"action":"wait","reason":"motivo da espera","seconds":5}

Para extrair dados:
{"action":"extract","what":"image|link|text","match_description":"descrição do que extrair","fallback_index":0}

Para confirmar conclusão:
{"action":"done","result":"descrição do que foi concluído"}

Para erro:
{"action":"error","reason":"motivo do erro"}

Escolha a ação mais adequada para o contexto atual. Use "match_text" para identificar o botão/link pelo texto visível. Use "match_placeholder" para identificar campos de input. Sempre inclua "fallback_index" como backup numérico.`;

    try {
        const rawResponse = await callAI(config, prompt, { temperature: 0.1, max_tokens: 300 });
        if (!rawResponse) return { action: 'error', reason: 'IA retornou resposta vazia' };

        // Remove markdown code blocks se existirem
        let cleaned = rawResponse.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();

        try {
            return JSON.parse(cleaned);
        } catch (parseErr) {
            // Tenta extrair JSON de dentro de texto
            const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                return JSON.parse(jsonMatch[0]);
            }
            return { action: 'error', reason: `Resposta não-JSON: ${cleaned.substring(0, 100)}` };
        }
    } catch (err) {
        return { action: 'error', reason: `Falha IA: ${err.message}` };
    }
}

// ===== NOVO: Executar ação decidida pelo Ollama =====
async function executeOllamaAction(tabId, action, extraParams = {}) {
    if (!action || !action.action) return { success: false, reason: 'Ação inválida' };

    notifyLog(`🤖 IA decidiu: ${action.action} ${action.match_text || action.match_placeholder || ''}`, 'info');

    const result = await executeScript(tabId, (actionParams, extras) => {
        const { action, target_type, match_text, match_placeholder, fallback_index, text } = actionParams;

        function findElement(type, matchText, matchPlaceholder, fallbackIndex) {
            let candidates = [];

            if (type === 'button') {
                candidates = Array.from(document.querySelectorAll('button, [role="button"], a[role="button"], div[role="button"], span[role="button"]'));
            } else if (type === 'link') {
                candidates = Array.from(document.querySelectorAll('a[href]'));
            } else if (type === 'input') {
                candidates = Array.from(document.querySelectorAll('input[type="text"], input[type="search"], input:not([type])'));
            } else if (type === 'textarea') {
                candidates = Array.from(document.querySelectorAll('textarea'));
            } else if (type === 'contenteditable') {
                candidates = Array.from(document.querySelectorAll('[contenteditable="true"]'));
            } else {
                return null;
            }

            // Filtra visíveis
            candidates = candidates.filter(el => el.offsetParent !== null);

            // Busca por match_text (texto visível)
            if (matchText) {
                const textLower = matchText.toLowerCase();
                for (const el of candidates) {
                    const elText = (el.textContent?.trim() || '').toLowerCase();
                    const aria = (el.getAttribute('aria-label') || '').toLowerCase();
                    const placeholder = (el.placeholder || '').toLowerCase();
                    const value = (el.value || '').toLowerCase();

                    if (elText.includes(textLower) || aria.includes(textLower) || 
                        placeholder.includes(textLower) || value.includes(textLower)) {
                        return el;
                    }
                }
            }

            // Busca por match_placeholder
            if (matchPlaceholder) {
                const phLower = matchPlaceholder.toLowerCase();
                for (const el of candidates) {
                    const placeholder = (el.placeholder || '').toLowerCase();
                    const aria = (el.getAttribute('aria-label') || '').toLowerCase();
                    const dataPlaceholder = (el.getAttribute('data-placeholder') || '').toLowerCase();
                    if (placeholder.includes(phLower) || aria.includes(phLower) || dataPlaceholder.includes(phLower)) {
                        return el;
                    }
                }
            }

            // Fallback por índice
            if (fallbackIndex !== undefined && fallbackIndex < candidates.length) {
                return candidates[fallbackIndex];
            }

            // Último recurso: primeiro elemento visível
            if (candidates.length > 0) return candidates[0];

            return null;
        }

        function findImage(matchDescription) {
            const allImgs = Array.from(document.querySelectorAll('img[src]'));
            const desc = (matchDescription || '').toLowerCase();

            // Procura por imagens DALL-E / geradas
            for (const img of allImgs) {
                const src = img.src || '';
                if (img.offsetParent !== null && img.width > 100 && img.height > 100) {
                    if (desc.includes('dalle') || desc.includes('gerada') || desc.includes('generated')) {
                        if (src.startsWith('data:image') || src.includes('oaidalle') || src.includes('dall-e')) {
                            return { element: img, src: src };
                        }
                    }
                    if (desc.includes('data:image') || desc.includes('base64')) {
                        if (src.startsWith('data:image') && src.length > 500) {
                            return { element: img, src: src };
                        }
                    }
                }
            }

            // Qualquer imagem grande na página
            const bigImages = allImgs.filter(img => img.offsetParent !== null && img.width > 200 && img.height > 150);
            if (bigImages.length > 0) {
                return { element: bigImages[0], src: bigImages[0].src };
            }

            return null;
        }

        try {
            switch (action) {
                case 'click': {
                    const el = findElement(target_type, match_text, match_placeholder, fallback_index);
                    if (!el) return { success: false, reason: 'Elemento não encontrado para clique' };
                    el.click();
                    return { success: true, clicked: true, text: el.textContent?.trim()?.substring(0, 80) || '' };
                }

                case 'type': {
                    const el = findElement(target_type || 'textarea', match_text, match_placeholder, fallback_index);
                    if (!el) return { success: false, reason: 'Campo de texto não encontrado' };

                    el.focus();
                    if (el.getAttribute('contenteditable') === 'true') {
                        document.execCommand('selectAll', false, null);
                        document.execCommand('insertText', false, text || '');
                    } else if (el.tagName.toLowerCase() === 'textarea' || el.tagName.toLowerCase() === 'input') {
                        el.value = text || '';
                        el.dispatchEvent(new Event('input', { bubbles: true }));
                        el.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                    return { success: true, typed: true, text: (text || '').substring(0, 80) };
                }

                case 'paste': {
                    const el = findElement(target_type || 'contenteditable', match_text, match_placeholder, fallback_index);
                    if (!el) return { success: false, reason: 'Campo para colar não encontrado' };
                    el.focus();
                    // Dispara Ctrl+V
                    const pasteEvent = new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, metaKey: true, bubbles: true });
                    el.dispatchEvent(pasteEvent);
                    // Tenta execCommand tbm
                    document.execCommand('paste');
                    return { success: true, pasted: true };
                }

                case 'extract': {
                    const what = actionParams.what || 'image';
                    if (what === 'image') {
                        const imgInfo = findImage(actionParams.match_description || '');
                        if (!imgInfo) return { success: false, reason: 'Imagem não encontrada' };

                        // Tenta converter para base64
                        try {
                            const response = fetch(imgInfo.src);
                            // Não pode usar fetch dentro de executeScript assíncrono facilmente
                            // Retorna o src para processamento externo
                            return { success: true, extracted: 'image', src: imgInfo.src, alt: imgInfo.element.alt || '' };
                        } catch (e) {
                            return { success: true, extracted: 'image', src: imgInfo.src };
                        }
                    }
                    if (what === 'link') {
                        const el = findElement('link', match_text, match_placeholder, fallback_index);
                        if (!el) return { success: false, reason: 'Link não encontrado' };
                        return { success: true, extracted: 'link', href: el.href, text: el.textContent?.trim()?.substring(0, 150) || '' };
                    }
                    if (what === 'text') {
                        const bodyText = document.body?.innerText?.substring(0, 500) || '';
                        return { success: true, extracted: 'text', content: bodyText };
                    }
                    return { success: false, reason: `Tipo de extração desconhecido: ${what}` };
                }

                default:
                    return { success: false, reason: `Ação desconhecida: ${action}` };
            }
        } catch (err) {
            return { success: false, reason: `Erro: ${err.message}` };
        }
    }, [action, extraParams]);

    return result;
}

// ===== NOVO: Ciclo de interação guiado por IA =====
async function ollamaGuidedInteraction(tabId, goal, maxInteractions = 10, extraPrompt = '') {
    const config = state.config;

    for (let i = 0; i < maxInteractions; i++) {
        checkAborted();
        notifyStatus('busy', `IA analisando (passo ${i + 1}/${maxInteractions})...`);

        // Extrai resumo do DOM atual
        const domSummary = await getPageDOMSummary(tabId);
        if (!domSummary) {
            notifyLog('⚠ Não foi possível extrair o DOM da página', 'warning');
            return { success: false, reason: 'Falha ao extrair DOM' };
        }

        // Consulta IA
        const fullGoal = extraPrompt ? `${goal}\n\nContexto adicional: ${extraPrompt}` : goal;
        const action = await ollamaDecideAction(fullGoal, domSummary, config);

        notifyLog(`🧠 IA passo ${i + 1}: ${action.action}`, 'info');

        // Executa ação
        if (action.action === 'done') {
            return { success: true, result: action.result || 'Concluído', steps: i + 1 };
        }

        if (action.action === 'error') {
            notifyLog(`❌ IA reportou erro: ${action.reason}`, 'error');
            return { success: false, reason: action.reason, steps: i + 1 };
        }

        if (action.action === 'wait') {
            const seconds = action.seconds || 3;
            notifyLog(`⏳ Aguardando ${seconds}s...`, 'info');
            await delay(seconds * 1000);
            continue;
        }

        // Executa ação interativa
        const result = await executeOllamaAction(tabId, action);

        if (!result || !result.success) {
            notifyLog(`⚠ Ação falhou: ${result?.reason || 'desconhecido'}`, 'warning');
            // Continua tentando - a IA pode tentar outra abordagem na próxima iteração
        }

        // Pequena pausa para a página reagir
        await delay(1500);
    }

    return { success: false, reason: 'Número máximo de interações atingido', steps: maxInteractions };
}

// ===== NOVO: Converter URL de imagem para base64 =====
async function fetchImageAsBase64(tabId, imageUrl) {
    try {
        const response = await fetch(imageUrl);
        if (response.ok) {
            const blob = await response.blob();
            const bytes = new Uint8Array(await blob.arrayBuffer());
            let binary = '';
            for (let i = 0; i < bytes.length; i += 0x8000) {
                binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            }
            return `data:${blob.type || 'image/png'};base64,${btoa(binary)}`;
        }
    } catch (_) {}
    const base64 = await executeScript(tabId, async (url) => {
        try {
            const response = await fetch(url);
            if (!response.ok) return null;
            const blob = await response.blob();
            return new Promise((resolve) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.readAsDataURL(blob);
            });
        } catch (e) {
            return null;
        }
    }, [imageUrl]);

    return base64;
}

// ===== NOVO: Copiar imagem para clipboard da página =====
async function copyImageToClipboard(tabId, imageUrl) {
    const copied = await executeScript(tabId, async (url) => {
        try {
            const response = await fetch(url);
            const blob = await response.blob();
            if (!blob.type.startsWith('image/')) return false;

            await navigator.clipboard.write([
                new ClipboardItem({ [blob.type]: blob })
            ]);
            return true;
        } catch (e) {
            // Fallback: tenta via canvas
            try {
                const img = document.querySelector(`img[src="${url}"]`);
                if (!img) return false;
                const canvas = document.createElement('canvas');
                canvas.width = img.naturalWidth || img.width;
                canvas.height = img.naturalHeight || img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
                await navigator.clipboard.write([
                    new ClipboardItem({ [blob.type]: blob })
                ]);
                return true;
            } catch (e2) {
                return false;
            }
        }
    }, [imageUrl]);

    return copied;
}

// ===== Fluxo determinístico e agente revisor persistente =====
async function waitForCondition(check, timeoutMs = 30000, intervalMs = 1000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        checkAborted();
        const value = await check();
        if (value) return value;
        await delay(intervalMs);
    }
    return null;
}

async function navigateTabAndWait(tabId, url, timeoutMs = 30000) {
    await chrome.tabs.update(tabId, { url, active: !!state.config?.liveStreaming });
    await waitForCondition(async () => {
        const tab = await chrome.tabs.get(tabId).catch(() => null);
        return tab?.status === 'complete' ? tab : null;
    }, timeoutMs, 500);
    await delay(1500);
}

function decodeGoogleNewsText(value) {
    return (value || '')
        .replace(/^<!\[CDATA\[|\]\]>$/g, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
        .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizeTopicKey(value) {
    return (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ').trim().substring(0, 120);
}

async function discoverTrendingTopic() {
    notifyLog('🔥 Buscando uma notícia em alta no Google Notícias...', 'step');
    notifyProgress(3, 'Consultando notícias em alta no Google...');
    try {
        const response = await fetch('https://news.google.com/rss?hl=pt-BR&gl=BR&ceid=BR:pt-419', { cache: 'no-store' });
        if (!response.ok) throw new Error(`Google Notícias HTTP ${response.status}`);
        const xml = await response.text();
        const candidates = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)]
            .map(match => {
                const titleMatch = match[1].match(/<title>([\s\S]*?)<\/title>/i);
                const rawTitle = decodeGoogleNewsText(titleMatch?.[1] || '');
                const title = rawTitle.replace(/\s+-\s+[^-]{2,80}$/, '').trim();
                return { title, key: normalizeTopicKey(title) };
            })
            .filter(item => item.title.length >= 25 && item.key.length >= 20);
        if (!candidates.length) throw new Error('Google Notícias não retornou manchetes utilizáveis');

        const stored = await chrome.storage.local.get('recentTrendingTopics');
        const recent = Array.isArray(stored.recentTrendingTopics) ? stored.recentTrendingTopics : [];
        const recentKeys = new Set(recent.map(item => typeof item === 'string' ? item : item.key).filter(Boolean));
        const selected = candidates.find(item => !recentKeys.has(item.key)) || candidates[0];
        const updatedRecent = [
            { key: selected.key, title: selected.title, usedAt: new Date().toISOString() },
            ...recent.filter(item => (typeof item === 'string' ? item : item.key) !== selected.key)
        ].slice(0, 40);
        await chrome.storage.local.set({ recentTrendingTopics: updatedRecent });
        notifyLog(`🔥 Notícia em alta escolhida: "${selected.title.substring(0, 120)}"`, 'success');
        return selected.title;
    } catch (err) {
        notifyLog(`⚠ Google Notícias não respondeu (${err.message}). Usando busca ampla de tendências.`, 'warning');
        return 'notícias em alta hoje no Brasil';
    }
}

async function searchGoogleV2(tema) {
    notifyLog(`🔍 Pesquisando notícia relevante: "${tema}"`, 'info');
    notifyProgress(5, 'Pesquisando notícia no Google...');
    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(tema)}&tbm=nws&hl=pt-BR`;
    const tabId = await createTabAndWait(searchUrl);
    if (!tabId) throw new Error('Falha ao abrir o Google Notícias');
    state.currentTabId = tabId;
    state.openTabs.push(tabId);
    await delay(3000);
    checkAborted();

    const result = await executeScript(tabId, query => {
        const normalize = value => (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const stopWords = new Set(['para', 'com', 'uma', 'que', 'dos', 'das', 'noticia', 'noticias', 'sobre', 'proximo']);
        const tokens = normalize(query).split(/[^a-z0-9]+/).filter(token => token.length >= 4 && !stopWords.has(token));
        const candidates = [];
        for (const anchor of document.querySelectorAll('a[href]')) {
            let href = anchor.href;
            try {
                const parsed = new URL(href);
                if (parsed.hostname.includes('google.')) href = parsed.searchParams.get('q') || parsed.searchParams.get('url') || href;
                const target = new URL(href);
                if (/google\.|youtube\.com|accounts\.google|support\.google/.test(target.hostname)) continue;
            } catch (_) { continue; }
            const cardText = (anchor.closest('article, [role="article"], div')?.innerText || anchor.innerText || '').replace(/\s+/g, ' ').trim();
            const title = (anchor.innerText || cardText).replace(/\s+/g, ' ').trim();
            if (title.length < 20 || cardText.length < 30) continue;
            const normalized = normalize(`${title} ${cardText}`);
            const hits = tokens.filter(token => normalized.includes(token)).length;
            const score = hits * 100 + Math.min(title.length, 120);
            candidates.push({ url: href.split('#')[0], title: title.substring(0, 220), snippet: cardText.substring(0, 500), hits, score });
        }
        candidates.sort((a, b) => b.score - a.score);
        const unique = candidates.filter((candidate, index, list) => list.findIndex(item => item.url === candidate.url) === index);
        const minimumHits = Math.min(2, tokens.length);
        return unique.find(candidate => candidate.hits >= minimumHits) || null;
    }, [tema]);

    if (!result?.url) throw new Error(`Google não encontrou uma notícia suficientemente relacionada a "${tema}"`);
    state.newsUrl = result.url;
    state.newsTitle = result.title;
    state.newsSnippet = result.snippet;
    notifyLog(`📰 Resultado relevante selecionado: "${result.title.substring(0, 100)}"`, 'success');
    notifyLog(`🔗 Fonte: ${result.url}`, 'info');
    return result;
}

async function extractArticleContent(tabId, url) {
    if (url) await navigateTabAndWait(tabId, url);
    const article = await executeScript(tabId, () => {
        const clean = value => (value || '').replace(/\s+/g, ' ').trim();
        const title = clean(document.querySelector('h1')?.innerText) || clean(document.title);
        const selectors = [
            'article p', '[itemprop="articleBody"] p', '[data-component="text-block"] p',
            '.article-content p', '.content p', 'main p'
        ];
        let paragraphs = [];
        for (const selector of selectors) {
            paragraphs = Array.from(document.querySelectorAll(selector))
                .map(p => clean(p.innerText))
                .filter(t => t.length > 45 && !/cookie|publicidade|assine|newsletter/i.test(t));
            if (paragraphs.join(' ').length > 500) break;
        }
        const description = clean(document.querySelector('meta[name="description"]')?.content ||
            document.querySelector('meta[property="og:description"]')?.content);
        const siteName = clean(document.querySelector('meta[property="og:site_name"]')?.content) || location.hostname.replace(/^www\./, '');
        return {
            url: location.href.split('#')[0], title, description, source: siteName,
            content: paragraphs.join('\n').substring(0, 12000)
        };
    });
    if (!article?.title || (article.content || article.description || '').length < 120) {
        throw new Error('Não foi possível extrair conteúdo suficiente do artigo');
    }
    state.newsUrl = article.url;
    state.newsTitle = article.title;
    state.newsSnippet = article.description;
    state.articleContent = article.content || article.description;
    notifyLog(`📄 Artigo extraído: ${article.title.substring(0, 100)}`, 'success');
    notifyLog(`🧾 ${state.articleContent.length} caracteres de conteúdo analisados`, 'info');
    return article;
}

async function prepareSocialPackage(config, article) {
    const prompt = `Você é um editor de redes sociais brasileiro. Leia a notícia e retorne APENAS JSON válido.
Não invente fatos. Crie CTA de engajamento natural, sem manipulação enganosa.

NOTÍCIA
Título: ${article.title}
Fonte: ${article.source}
URL: ${article.url}
Conteúdo: ${(article.content || article.description).substring(0, 9000)}

Formato exato:
{"summary":"resumo factual de 3 a 5 frases","imagePrompt":"prompt detalhado em português para o ChatGPT gerar UMA imagem quadrada 1080x1080, visual jornalístico forte, sem logotipos, com uma chamada curta em português integrada à arte e CTA visual para comentar","facebook":"post completo de 350 a 650 caracteres com gancho, resumo, pergunta forte, CTA para curtir e comentar, crédito textual da fonte e 4 a 7 hashtags relevantes; NÃO inclua URL","x":"post curto com no máximo 180 caracteres no total, pergunta/CTA e 2 a 3 hashtags; NÃO inclua URL"}`;
    const raw = await callAI(config, prompt, { temperature: 0.45, max_tokens: 1400 });
    const cleaned = raw.replace(/```json\s*/g, '').replace(/```/g, '').trim();
    const match = cleaned.match(/\{[\s\S]*\}/);
    const pack = JSON.parse(match ? match[0] : cleaned);
    for (const key of ['summary', 'imagePrompt', 'facebook', 'x']) {
        if (!pack[key] || typeof pack[key] !== 'string') throw new Error(`Pacote social sem campo ${key}`);
    }
    state.newsSnippet = pack.summary;
    state.imagePrompt = `${pack.imagePrompt}\n\nGere a imagem agora. O texto deve estar correto em português, grande, legível e com alto contraste. Não responda apenas com texto: use a ferramenta de criação de imagem.`;
    const cleanSocialText = value => value
        .replace(/https?:\/\/\S+/gi, '')
        .replace(/\b(?:www\.)?\S+\.(?:com|com\.br|net|org)\S*/gi, '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/ {2,}/g, ' ')
        .trim();
    const limitAtWord = (value, max) => {
        if (value.length <= max) return value;
        const shortened = value.substring(0, max - 1);
        const lastSpace = shortened.lastIndexOf(' ');
        return `${shortened.substring(0, lastSpace > max * 0.7 ? lastSpace : max - 1).trim()}…`;
    };
    state.facebookDescription = cleanSocialText(pack.facebook);
    state.xDescription = limitAtWord(cleanSocialText(pack.x), 200);
    state.generatedDescription = state.facebookDescription;
    notifyLog('✅ Resumo, prompt visual, CTAs e hashtags preparados', 'success');
    return pack;
}

async function typeIntoElement(tabId, selectors, text) {
    return await executeScript(tabId, (candidateSelectors, value) => {
        const visible = el => el && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
        const el = candidateSelectors.map(s => document.querySelector(s)).find(visible);
        if (!el) return false;
        el.focus();
        if (el.isContentEditable) {
            const selection = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(el);
            selection.removeAllRanges();
            selection.addRange(range);
            document.execCommand('delete', false, null);
            document.execCommand('insertText', false, value);
            el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
        } else {
            const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            setter ? setter.call(el, value) : (el.value = value);
            el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return true;
    }, [selectors, text]);
}

async function typeAndVerify(tabId, selectors, text, platform) {
    for (let attempt = 1; attempt <= 3; attempt++) {
        const debuggerTyped = await replaceTextViaDebugger(tabId, selectors, text, platform);
        if (!debuggerTyped) await typeIntoElement(tabId, selectors, text);
        await delay(700);
        const verification = await executeScript(tabId, (candidateSelectors, expected) => {
            const visible = el => el && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
            const el = candidateSelectors.map(s => document.querySelector(s)).find(visible);
            const actual = (el?.innerText || el?.textContent || el?.value || '').replace(/\s+/g, ' ').trim();
            const needle = expected.replace(/\s+/g, ' ').trim().substring(0, 35);
            const normalizedExpected = expected.replace(/\s+/g, ' ').trim();
            return {
                ok: !!el && actual === normalizedExpected,
                length: actual.length,
                expectedLength: normalizedExpected.length,
                preview: actual.substring(0, 80)
            };
        }, [selectors, text]);
        if (verification?.ok) {
            notifyLog(`✅ ${platform}: descrição confirmada no editor (${verification.length} caracteres)`, 'success');
            return true;
        }
        notifyLog(`⚠ ${platform}: texto não permaneceu no editor; nova tentativa ${attempt}/3`, 'warning');
        await delay(600);
    }
    return false;
}

async function clickFirst(tabId, selectors, textMatches = []) {
    return await executeScript(tabId, (candidateSelectors, matches) => {
        const visible = el => el && !el.disabled && el.getAttribute('aria-disabled') !== 'true' && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
        let el = candidateSelectors.map(s => document.querySelector(s)).find(visible);
        if (!el && matches.length) {
            const nodes = Array.from(document.querySelectorAll('button,[role="button"],a'));
            const label = node => (node.innerText || node.getAttribute('aria-label') || '').trim().toLowerCase();
            el = nodes.find(node => visible(node) && matches.some(m => label(node) === m.toLowerCase())) ||
                nodes.find(node => visible(node) && matches.some(m => label(node).includes(m.toLowerCase())));
        }
        if (!el) return false;
        el.scrollIntoView({ block: 'center' });
        el.click();
        return true;
    }, [selectors, textMatches]);
}

async function clickExactDialogButton(tabId, labels) {
    return await executeScript(tabId, (wanted) => {
        const normalize = v => (v || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const dialog = Array.from(document.querySelectorAll('[role="dialog"]')).find(d => d.offsetParent !== null);
        if (!dialog) return null;
        const buttons = Array.from(dialog.querySelectorAll('button,[role="button"]')).filter(el =>
            el.offsetParent !== null && !el.disabled && el.getAttribute('aria-disabled') !== 'true');
        const button = buttons.find(el => wanted.some(label =>
            normalize(el.innerText || el.getAttribute('aria-label')) === normalize(label)));
        if (!button) return null;
        const label = (button.innerText || button.getAttribute('aria-label') || '').trim();
        button.click();
        return label;
    }, [labels]);
}

async function clickExactButton(tabId, labels) {
    return await executeScript(tabId, (wanted) => {
        const normalize = v => (v || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const candidates = Array.from(document.querySelectorAll('button,[role="button"]')).filter(el =>
            el.offsetParent !== null && !el.disabled && el.getAttribute('aria-disabled') !== 'true');
        const button = candidates.find(el => wanted.some(label =>
            normalize(el.innerText || el.getAttribute('aria-label')) === normalize(label)));
        if (!button) return null;
        const label = (button.innerText || button.getAttribute('aria-label') || '').trim();
        button.scrollIntoView({ block: 'center' });
        button.click();
        return label;
    }, [labels]);
}

async function waitForMediaPreview(tabId, platform, timeoutMs = 30000) {
    return !!(await waitForCondition(() => executeScript(tabId, site => {
        if (site === 'x') {
            const root = document.querySelector('[data-testid="attachments"]') || document;
            const img = root.querySelector('img,[data-testid="tweetPhoto"] img');
            const busy = root.querySelector('[role="progressbar"],[aria-busy="true"]');
            return !!img && img.complete && img.naturalWidth > 200 && img.getBoundingClientRect().width > 150 && !busy;
        }
        const dialog = Array.from(document.querySelectorAll('[role="dialog"]')).find(d => d.offsetParent !== null);
        if (!dialog) return false;
        const busy = Array.from(dialog.querySelectorAll('[role="progressbar"],[aria-busy="true"]')).some(el => el.offsetParent !== null);
        const imageReady = Array.from(dialog.querySelectorAll('img')).some(img =>
            (img.src.startsWith('blob:') || /scontent|fbcdn/.test(img.src)) &&
            img.complete && img.naturalWidth > 200 && img.getBoundingClientRect().width > 200);
        return imageReady && !busy;
    }, [platform]), timeoutMs, 1000));
}

async function injectImageFile(tabId, dataUrl, platform) {
    if (!dataUrl) return false;
    return await executeScript(tabId, async (imageData, site) => {
        const response = await fetch(imageData);
        const blob = await response.blob();
        const file = new File([blob], `noticia-${Date.now()}.png`, { type: blob.type || 'image/png' });
        const selectors = site === 'x'
            ? ['input[data-testid="fileInput"]', 'input[type="file"][accept*="image"]']
            : ['input[type="file"][accept*="image"]', 'input[type="file"]'];
        const input = selectors.map(s => document.querySelector(s)).find(Boolean);
        if (!input) return false;
        const transfer = new DataTransfer();
        transfer.items.add(file);
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
    }, [dataUrl, platform]);
}

async function pasteClipboardImage(tabId, editorSelectors, platform) {
    const focused = await executeScript(tabId, candidateSelectors => {
        const visible = el => el && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
        const editor = candidateSelectors.map(selector => document.querySelector(selector)).find(visible);
        if (!editor) return false;
        editor.scrollIntoView({ block: 'center' });
        editor.click();
        editor.focus();
        return document.activeElement === editor || editor.contains(document.activeElement);
    }, [editorSelectors]);
    if (!focused) return false;

    const target = { tabId };
    let attached = false;
    try {
        await chrome.debugger.attach(target, '1.3');
        attached = true;
        await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
            type: 'rawKeyDown', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86,
            nativeVirtualKeyCode: 86, modifiers: 2
        });
        await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
            type: 'keyUp', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86,
            nativeVirtualKeyCode: 86, modifiers: 2
        });
        notifyLog(`📋 ${platform}: comando Ctrl+V enviado com a imagem do clipboard`, 'info');
        return true;
    } catch (err) {
        notifyLog(`⚠ ${platform}: Ctrl+V confiável indisponível (${err.message})`, 'warning');
        return false;
    } finally {
        if (attached) await chrome.debugger.detach(target).catch(() => {});
    }
}

async function replaceTextViaDebugger(tabId, editorSelectors, text, platform) {
    const focused = await executeScript(tabId, candidateSelectors => {
        const visible = el => el && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
        const editor = candidateSelectors.map(selector => document.querySelector(selector)).find(visible);
        if (!editor) return false;
        editor.scrollIntoView({ block: 'center' });
        editor.click();
        editor.focus();
        return document.activeElement === editor || editor.contains(document.activeElement);
    }, [editorSelectors]);
    if (!focused) return false;

    const target = { tabId };
    let attached = false;
    try {
        await chrome.debugger.attach(target, '1.3');
        attached = true;
        await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
            type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65,
            nativeVirtualKeyCode: 65, modifiers: 2
        });
        await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
            type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65,
            nativeVirtualKeyCode: 65, modifiers: 2
        });
        await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
            type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8,
            nativeVirtualKeyCode: 8
        });
        await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
            type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8,
            nativeVirtualKeyCode: 8
        });
        await chrome.debugger.sendCommand(target, 'Input.insertText', { text });
        notifyLog(`⌨ ${platform}: editor limpo e descrição inserida uma única vez`, 'info');
        return true;
    } catch (err) {
        notifyLog(`⚠ ${platform}: digitação confiável indisponível (${err.message})`, 'warning');
        return false;
    } finally {
        if (attached) await chrome.debugger.detach(target).catch(() => {});
    }
}

async function generateImageV2(waitSeconds, attempt = 1) {
    notifyLog('🎨 Enviando prompt editorial ao ChatGPT...', 'step');
    const tabId = await createTabAndWait('https://chatgpt.com');
    state.openTabs.push(tabId);
    if (state.config?.liveStreaming) await chrome.tabs.update(tabId, { active: true });
    await delay(2500);
    const baseline = await executeScript(tabId, () => Array.from(document.querySelectorAll('main img[src], img[src]'))
        .filter(img => img.naturalWidth >= 280 && img.naturalHeight >= 220)
        .map(img => img.currentSrc || img.src));
    const typed = await typeIntoElement(tabId,
        ['#prompt-textarea', 'textarea[data-id="root"]', 'textarea[placeholder*="Mensagem"]', 'textarea[placeholder*="Message"]', '[contenteditable="true"]'],
        `${state.imagePrompt}\n\nTentativa ${attempt}/3. Entregue uma imagem nova e completa.`);
    if (!typed) throw new Error('Campo de mensagem do ChatGPT não encontrado');
    const sent = await waitForCondition(() => clickFirst(tabId,
        ['button[data-testid="send-button"]', 'button[aria-label*="Enviar"]', 'button[aria-label*="Send"]'], ['Enviar', 'Send']), 10000, 1000);
    if (!sent) throw new Error('Botão Enviar do ChatGPT não encontrado');
    const minimumWaitMs = Math.max(30, Number(waitSeconds) || 120) * 1000;
    const notBefore = Date.now() + minimumWaitMs;
    notifyLog(`⏳ ChatGPT está gerando a imagem; espera mínima obrigatória: ${Math.round(minimumWaitMs / 1000)}s`, 'info');
    const found = await waitForCondition(async () => executeScript(tabId, (beforeSources, minimumReadyAt) => {
        if (Date.now() < minimumReadyAt) return null;
        const visible = img => {
            const rect = img.getBoundingClientRect();
            return rect.width >= 280 && rect.height >= 220 && img.offsetParent !== null;
        };
        const candidates = Array.from(document.querySelectorAll('main img[src], img[src]'))
            .filter(img => {
                const src = img.currentSrc || img.src;
                const alt = (img.alt || '').toLowerCase();
                const excluded = /avatar|perfil|profile|logo|ícone|icon/.test(alt) || img.closest('nav,aside,header');
                return !excluded && visible(img) && src && !beforeSources.includes(src) &&
                    img.naturalWidth >= 400 && img.naturalHeight >= 300;
            })
            .sort((a, b) => (a.naturalWidth * a.naturalHeight) - (b.naturalWidth * b.naturalHeight));
        if (!candidates.length) {
            const canvas = Array.from(document.querySelectorAll('main canvas, canvas')).find(el =>
                el.width >= 400 && el.height >= 300 && el.getBoundingClientRect().width >= 280);
            if (!canvas) return null;
            try {
                const canvasKey = `canvas:${canvas.width}x${canvas.height}`;
                if (window.__autoNewsImageKey !== canvasKey) {
                    window.__autoNewsImageKey = canvasKey;
                    window.__autoNewsImageSince = Date.now();
                }
                if (Date.now() - window.__autoNewsImageSince < 60000) return null;
                canvas.scrollIntoView({ block: 'center' });
                canvas.click();
                return { src: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height, alt: 'canvas gerado' };
            } catch (_) { return null; }
        }
        const img = candidates[candidates.length - 1];
        const src = img.currentSrc || img.src;
        if (window.__autoNewsImageKey !== src) {
            window.__autoNewsImageKey = src;
            window.__autoNewsImageSince = Date.now();
        }
        const turn = img.closest('[data-testid^="conversation-turn"], article, [data-message-author-role]');
        const turnText = turn?.innerText || '';
        const stopVisible = Array.from(document.querySelectorAll('button')).some(button => {
            const label = `${button.getAttribute('aria-label') || ''} ${button.innerText || ''}`.toLowerCase();
            return button.offsetParent !== null && /stop|parar|interromper/.test(label);
        });
        const busy = !!(turn?.querySelector('[aria-busy="true"], [role="progressbar"]'));
        const finishedMarker = /thought for\s+\d|pensou por\s+\d|raciocinou por\s+\d/i.test(turnText);
        const stableLongEnough = Date.now() - (window.__autoNewsImageSince || Date.now()) >= 60000;
        if (!img.complete || stopVisible || busy || !(finishedMarker || stableLongEnough)) return null;
        img.scrollIntoView({ block: 'center' });
        img.click();
        return { src, width: img.naturalWidth, height: img.naturalHeight, alt: img.alt || '' };
    }, [baseline || [], notBefore]), Math.max(120000, minimumWaitMs + 90000), 3000);
    if (!found?.src) {
        const diagnostic = await executeScript(tabId, () => Array.from(document.querySelectorAll('img[src]'))
            .map(img => ({
                width: img.naturalWidth,
                height: img.naturalHeight,
                visibleWidth: Math.round(img.getBoundingClientRect().width),
                visibleHeight: Math.round(img.getBoundingClientRect().height),
                alt: (img.alt || '').substring(0, 80),
                src: (img.currentSrc || img.src || '').substring(0, 120),
                inMain: !!img.closest('main')
            }))
            .filter(img => img.width > 200 || img.visibleWidth > 200)
            .slice(-20));
        notifyLog(`🔬 Diagnóstico de imagens ChatGPT: ${JSON.stringify(diagnostic)}`, 'warning');
        throw new Error('ChatGPT não apresentou uma imagem detectável dentro do tempo limite');
    }
    const base64 = found.src.startsWith('data:') ? found.src : await fetchImageAsBase64(tabId, found.src);
    if (!base64) throw new Error('Imagem encontrada, mas não pôde ser baixada');
    state.generatedImageUrl = found.src;
    state.generatedImageBase64 = base64;
    const copied = await copyImageToClipboard(tabId, base64);
    notifyLog(copied ? '✅ Imagem aberta e copiada para o clipboard do Windows' : '⚠ Clipboard bloqueado; será usado upload direto seguro', copied ? 'success' : 'warning');
    return base64;
}

async function verificationAgent(platform, tabId, description, config, baselineLinks = [], expectedHandle = '') {
    const maxAttempts = platform === 'facebook' ? 12 : 8;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        await delay(attempt === 1 ? 2500 : 4000);
        if (platform === 'facebook' && attempt === 5) {
            notifyLog('🔄 Verificador Facebook: atualizando o feed para localizar o permalink publicado', 'info');
            await chrome.tabs.reload(tabId).catch(() => {});
            await waitForCondition(async () => {
                const tab = await chrome.tabs.get(tabId).catch(() => null);
                return tab?.status === 'complete' ? true : null;
            }, 30000, 500);
            await delay(2500);
        }
        const evidence = await executeScript(tabId, (site, before, textStart, handle) => {
            const normalize = v => (v || '').replace(/\s+/g, ' ').trim().toLowerCase();
            const unwrapFacebookUrl = rawUrl => {
                try {
                    const url = new URL(rawUrl, location.origin);
                    if (/facebook\.com$/i.test(url.hostname) && url.pathname === '/l.php' && url.searchParams.get('u')) {
                        return decodeURIComponent(url.searchParams.get('u'));
                    }
                    return url.href;
                } catch (_) {
                    return rawUrl || '';
                }
            };
            const isFacebookPermalink = rawUrl => {
                const href = unwrapFacebookUrl(rawUrl);
                if (!/^https?:\/\/(?:www\.|m\.)?facebook\.com\//i.test(href)) return false;
                try {
                    const url = new URL(href);
                    const path = url.pathname.toLowerCase();
                    return /\/(?:posts|photos|videos|reel)\//.test(path) ||
                        /\/share\/p\//.test(path) ||
                        /\/posts\/pfbid[a-z0-9]+/i.test(path) ||
                        /\/(?:permalink|photo|story)\.php$/i.test(path) &&
                            !!(url.searchParams.get('story_fbid') || url.searchParams.get('fbid')) ||
                        !!url.searchParams.get('story_fbid') ||
                        !!url.searchParams.get('fbid');
                } catch (_) {
                    return false;
                }
            };
            const needle = normalize(textStart).substring(0, 32);
            const articleSelector = site === 'x' ? 'article[data-testid="tweet"]' : 'div[role="article"]';
            const matchingArticle = Array.from(document.querySelectorAll(articleSelector)).find(article => {
                const ownText = normalize(article.innerText);
                const hasText = needle.length > 10 && ownText.includes(needle);
                if (!hasText) return false;
                if (site === 'x' && handle) {
                    return Array.from(article.querySelectorAll('a[href]')).some(a => a.getAttribute('href')?.startsWith(`/${handle}`));
                }
                return true;
            });
            const articleAnchors = matchingArticle ? Array.from(matchingArticle.querySelectorAll('a[href]')) : [];
            const links = articleAnchors.map(a => site === 'facebook' ? unwrapFacebookUrl(a.href) : a.href);
            if (site === 'facebook' && matchingArticle) {
                const html = matchingArticle.outerHTML || '';
                const encodedMatches = html.match(/https?(?:%3A|:)(?:%2F|\/){2}(?:www\.)?facebook\.com[^\s"'<>]+/gi) || [];
                encodedMatches.forEach(value => {
                    try { links.push(unwrapFacebookUrl(decodeURIComponent(value.replace(/&amp;/g, '&')))); } catch (_) {}
                });
            }
            const candidates = site === 'x'
                ? links.filter(h => new RegExp(`x\\.com/${handle || '[^/]+'}/status/\\d+`, 'i').test(h))
                : links.filter(isFacebookPermalink);
            const timestampLink = site === 'facebook' ? articleAnchors.find(a => {
                const label = normalize(`${a.innerText || ''} ${a.getAttribute('aria-label') || ''} ${a.getAttribute('title') || ''}`);
                return isFacebookPermalink(a.href) && (/agora|now|min|h\b|ontem|yesterday|\d{1,2}\s+de\s+\w+|\d{1,2}:\d{2}/i.test(label) || a.querySelector('abbr'));
            }) : null;
            const body = (document.body?.innerText || '').substring(0, 5000);
            const baseline = new Set(before.map(h => site === 'facebook' ? unwrapFacebookUrl(h) : h));
            const uniqueCandidates = [...new Set(candidates)];
            const freshCandidates = uniqueCandidates.filter(h => !baseline.has(h));
            return {
                url: location.href,
                candidates: (freshCandidates.length ? freshCandidates : uniqueCandidates).slice(0, 10),
                timestampUrl: timestampLink ? unwrapFacebookUrl(timestampLink.href) : null,
                body,
                textPresent: !!matchingArticle
            };
        }, [platform, baselineLinks, description.substring(0, 80), expectedHandle]);
        if (evidence?.textPresent && (evidence?.candidates?.[0] || evidence?.timestampUrl)) {
            const rawCandidate = evidence.candidates?.[0] || evidence.timestampUrl;
            let canonical = rawCandidate;
            if (platform === 'facebook') {
                try {
                    const url = new URL(rawCandidate);
                    ['__cft__', '__tn__', 'ref', 'refid', 'mibextid', 'fbclid'].forEach(param => url.searchParams.delete(param));
                    url.hash = '';
                    canonical = url.href;
                } catch (_) {}
            } else {
                canonical = rawCandidate.split('?')[0].replace(/\/(photo|analytics)\/\d+$/, '');
            }
            return { published: true, url: canonical, method: 'matching-article' };
        }
        const reviewPrompt = `Você é o subagente verificador de publicação. Analise a evidência textual da página ${platform} após clicar em publicar. Retorne APENAS JSON: {"published":boolean,"candidateUrl":string|null,"reason":"curto"}. Evidência: ${JSON.stringify(evidence).substring(0, 7000)}`;
        try {
            const reviewRaw = await callAI(config, reviewPrompt, { temperature: 0.1, max_tokens: 400 });
            const review = JSON.parse((reviewRaw.match(/\{[\s\S]*\}/) || [reviewRaw])[0]);
            if (evidence?.textPresent && review.published && review.candidateUrl) return { published: true, url: review.candidateUrl, method: 'agent' };
        } catch (_) {}
        notifyLog(`🔎 Verificador ${platform}: tentativa ${attempt}/${maxAttempts} ainda sem link confirmado`, 'info');
    }
    return { published: false, url: null, method: 'timeout' };
}

async function publishFacebookV2(config) {
    notifyLog('📘 Compondo publicação no Facebook...', 'step');
    const tabId = await createTabAndWait('https://www.facebook.com');
    state.openTabs.push(tabId);
    if (state.config?.liveStreaming) await chrome.tabs.update(tabId, { active: true });
    await delay(3500);
    const baselineLinks = await executeScript(tabId, () => [...new Set(Array.from(document.querySelectorAll('a[href]')).map(a => a.href))]);
    const opened = await clickFirst(tabId,
        ['[role="button"][aria-label*="Criar uma publicação"]', '[role="button"][aria-label*="No que você"]'],
        ['No que você está pensando', 'Criar publicação', 'Criar post']);
    if (!opened) throw new Error('Facebook: área Criar post não encontrada');
    await delay(1800);
    const facebookEditorSelectors = [
        'div[role="dialog"] [contenteditable="true"][role="textbox"]',
        'div[role="dialog"] [contenteditable="true"][data-lexical-editor="true"]',
        'div[role="dialog"] [contenteditable="true"]',
        '[contenteditable="true"][role="textbox"]'
    ];
    const clipboardRestored = await copyImageToClipboard(tabId, state.generatedImageBase64);
    notifyLog(clipboardRestored
        ? '🔄 Facebook: imagem original restaurada no clipboard antes do Ctrl+V'
        : '⚠ Facebook: não foi possível restaurar o clipboard; usando upload direto',
        clipboardRestored ? 'success' : 'warning');
    const pasted = clipboardRestored && await pasteClipboardImage(tabId, facebookEditorSelectors, 'Facebook');
    let mediaReady = pasted && await waitForMediaPreview(tabId, 'facebook', 20000);
    if (!mediaReady) {
        let uploaded = await injectImageFile(tabId, state.generatedImageBase64, 'facebook');
        if (!uploaded) {
            await clickExactDialogButton(tabId, ['Foto/vídeo', 'Photo/video']);
            await delay(1000);
            uploaded = await injectImageFile(tabId, state.generatedImageBase64, 'facebook');
        }
        if (!uploaded) throw new Error('Facebook: clipboard e input de imagem falharam');
        mediaReady = await waitForMediaPreview(tabId, 'facebook', 60000);
    }
    if (!mediaReady) throw new Error('Facebook: upload da imagem não terminou');
    notifyLog('✅ Facebook: imagem real do clipboard e preview final confirmados', 'success');
    const typed = await typeAndVerify(tabId, facebookEditorSelectors, state.facebookDescription, 'Facebook');
    if (!typed) throw new Error('Facebook: descrição não permaneceu no editor após 3 tentativas');
    const firstAction = await waitForCondition(() => clickExactDialogButton(tabId, ['Avançar', 'Publicar']), 20000, 1000);
    if (!firstAction) throw new Error('Facebook: botão Avançar/Publicar habilitado não encontrado');
    if (firstAction.trim().toLowerCase() === 'avançar') {
        await delay(2500);
        const finalAction = await waitForCondition(() => clickExactButton(tabId, ['Postar', 'Publicar']), 30000, 1000);
        if (!finalAction) throw new Error('Facebook: botão final Postar/Publicar não encontrado');
    }
    await waitForCondition(() => executeScript(tabId, () =>
        !Array.from(document.querySelectorAll('[role="dialog"]')).some(d => d.offsetParent !== null && /criar post/i.test(d.innerText || ''))), 30000, 1000);
    const result = await verificationAgent('facebook', tabId, state.facebookDescription, config, baselineLinks || []);
    state.publicationLinks.facebook = result.url;
    notifyPublicationResult('facebook', result.url, result.published);
    if (!result.published) throw new Error('Facebook: publicação não foi confirmada pelo verificador');
    notifyLog(`✅ Facebook publicado e verificado: ${result.url}`, 'success');
    return result;
}

async function publishXV2(config) {
    notifyLog('🐦 Compondo publicação no X...', 'step');
    const tabId = await createTabAndWait('https://x.com/home');
    state.openTabs.push(tabId);
    if (state.config?.liveStreaming) await chrome.tabs.update(tabId, { active: true });
    await delay(3500);
    const baselineLinks = await executeScript(tabId, () => [...new Set(Array.from(document.querySelectorAll('a[href*="/status/"]')).map(a => a.href))]);
    const handle = await executeScript(tabId, () => {
        const path = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]')?.getAttribute('href') || '';
        return path.split('/').filter(Boolean)[0] || '';
    });
    const xEditorSelectors = ['[data-testid="tweetTextarea_0"]', '[contenteditable="true"][role="textbox"]'];
    const clipboardRestored = await copyImageToClipboard(tabId, state.generatedImageBase64);
    notifyLog(clipboardRestored
        ? '🔄 X: imagem original restaurada no clipboard antes do Ctrl+V'
        : '⚠ X: não foi possível restaurar o clipboard; usando upload direto',
        clipboardRestored ? 'success' : 'warning');
    const pasted = clipboardRestored && await pasteClipboardImage(tabId, xEditorSelectors, 'X');
    let mediaReady = pasted && await waitForMediaPreview(tabId, 'x', 20000);
    if (!mediaReady) {
        const uploaded = await injectImageFile(tabId, state.generatedImageBase64, 'x');
        if (!uploaded) throw new Error('X: clipboard e input de imagem falharam');
        mediaReady = await waitForMediaPreview(tabId, 'x', 60000);
    }
    if (!mediaReady) throw new Error('X: upload da imagem não terminou');
    notifyLog('✅ X: imagem real do clipboard e preview final confirmados', 'success');
    const typed = await typeAndVerify(tabId, xEditorSelectors, state.xDescription, 'X');
    if (!typed) throw new Error('X: descrição não permaneceu no editor após 3 tentativas');
    const clicked = await clickFirst(tabId,
        ['[data-testid="tweetButtonInline"]', '[data-testid="tweetButton"]'], ['Postar', 'Post']);
    if (!clicked) throw new Error('X: botão Postar não encontrado');
    const result = await verificationAgent('x', tabId, state.xDescription, config, baselineLinks || [], handle || '');
    state.publicationLinks.x = result.url;
    notifyPublicationResult('x', result.url, result.published);
    if (!result.published) throw new Error('X: publicação não foi confirmada pelo verificador');
    notifyLog(`✅ X publicado e verificado: ${result.url}`, 'success');
    return result;
}

const SCHEDULE_STORAGE_KEY = 'automationSchedule';
const INTERVAL_ALARM_NAME = 'autonews-schedule-interval';
const FIXED_ALARM_PREFIX = 'autonews-schedule-fixed-';

function normalizeSchedule(schedule = {}) {
    const allowedIntervals = [1, 2, 3, 5, 6, 12];
    const requestedInterval = Number(schedule.intervalHours) || 1;
    const intervalHours = allowedIntervals.includes(requestedInterval) ? requestedInterval : 1;
    const times = [...new Set((Array.isArray(schedule.times) ? schedule.times : [])
        .filter(time => /^([01]\d|2[0-3]):[0-5]\d$/.test(time)))].sort();
    return {
        enabled: !!schedule.enabled,
        mode: schedule.mode === 'fixed' ? 'fixed' : 'interval',
        intervalHours,
        times,
        updatedAt: new Date().toISOString()
    };
}

function isAutomationAlarm(name = '') {
    return name === INTERVAL_ALARM_NAME || name.startsWith(FIXED_ALARM_PREFIX);
}

function nextDailyTimestamp(time, now = new Date()) {
    const [hour, minute] = time.split(':').map(Number);
    const next = new Date(now);
    next.setHours(hour, minute, 0, 0);
    if (next.getTime() <= now.getTime() + 1000) next.setDate(next.getDate() + 1);
    return next.getTime();
}

async function clearAutomationAlarms() {
    const alarms = await chrome.alarms.getAll();
    await Promise.all(alarms.filter(alarm => isAutomationAlarm(alarm.name)).map(alarm => chrome.alarms.clear(alarm.name)));
}

async function getScheduleState() {
    const stored = await chrome.storage.local.get(SCHEDULE_STORAGE_KEY);
    const schedule = normalizeSchedule(stored[SCHEDULE_STORAGE_KEY] || { enabled: false });
    const alarms = (await chrome.alarms.getAll()).filter(alarm => isAutomationAlarm(alarm.name));
    let nextRuns = alarms.map(alarm => alarm.scheduledTime).filter(Boolean);
    if (schedule.enabled && schedule.mode === 'interval' && nextRuns[0]) {
        const first = nextRuns[0];
        nextRuns = Array.from({ length: 5 }, (_, index) => first + index * schedule.intervalHours * 60 * 60 * 1000);
    }
    nextRuns.sort((a, b) => a - b);
    const description = !schedule.enabled
        ? 'Agendamento desativado.'
        : schedule.mode === 'interval'
            ? `Execução automática a cada ${schedule.intervalHours} hora${schedule.intervalHours > 1 ? 's' : ''}.`
            : `Execução diária às ${schedule.times.join(', ')}.`;
    return { success: true, ...schedule, nextRuns, description };
}

async function applySchedule(inputSchedule, persist = true) {
    const schedule = normalizeSchedule(inputSchedule);
    if (schedule.enabled && schedule.mode === 'fixed' && !schedule.times.length) {
        throw new Error('Adicione pelo menos um horário para o agendamento diário');
    }
    if (persist) await chrome.storage.local.set({ [SCHEDULE_STORAGE_KEY]: schedule });
    await clearAutomationAlarms();
    if (schedule.enabled && schedule.mode === 'interval') {
        const delayInMinutes = schedule.intervalHours * 60;
        await chrome.alarms.create(INTERVAL_ALARM_NAME, { delayInMinutes, periodInMinutes: delayInMinutes });
    } else if (schedule.enabled) {
        for (const time of schedule.times) {
            const name = `${FIXED_ALARM_PREFIX}${time.replace(':', '-')}`;
            await chrome.alarms.create(name, { when: nextDailyTimestamp(time) });
        }
    }
    return await getScheduleState();
}

async function restoreSchedule() {
    const stored = await chrome.storage.local.get(SCHEDULE_STORAGE_KEY);
    const schedule = normalizeSchedule(stored[SCHEDULE_STORAGE_KEY] || { enabled: false });
    if (!schedule.enabled) return;
    const existing = (await chrome.alarms.getAll()).filter(alarm => isAutomationAlarm(alarm.name));
    const expectedCount = schedule.mode === 'interval' ? 1 : schedule.times.length;
    if (existing.length !== expectedCount) await applySchedule(schedule, false);
}

async function loadStoredAutomationConfig(trigger) {
    const settings = await chrome.storage.local.get([
        'tema', 'topicMode', 'provider', 'ollamaUrl', 'ollamaModel', 'ocgApiKey', 'ocgApiUrl', 'ocgModel',
        'waitTime', 'autoPublish', 'liveStreaming', 'targetFacebook', 'targetX'
    ]);
    return {
        tema: (settings.tema || '').trim(),
        topicMode: settings.topicMode === 'trending' ? 'trending' : 'manual',
        provider: settings.provider || 'ollama',
        ollamaUrl: settings.ollamaUrl || 'http://localhost:11434',
        ollamaModel: settings.ollamaModel || '',
        apiKey: settings.ocgApiKey || '',
        apiUrl: settings.ocgApiUrl || 'https://opencode.ai/zen/go/v1',
        model: settings.ocgModel || 'deepseek-v4-flash',
        waitTime: Number(settings.waitTime) || 240,
        autoPublish: settings.autoPublish === true,
        targetFacebook: settings.targetFacebook !== false,
        targetX: settings.targetX !== false,
        liveStreaming: settings.liveStreaming === true,
        trigger
    };
}

function validateScheduledConfig(config) {
    if (!config.autoPublish) throw new Error('Publicação automática está desativada');
    if (!config.targetFacebook && !config.targetX) throw new Error('Nenhuma rede social foi selecionada');
    if (config.topicMode === 'manual' && !config.tema) throw new Error('Tema manual não configurado');
    if (config.provider === 'opencodego' && (!config.apiKey || !config.model)) {
        throw new Error('OpenCodeGo não está completamente configurado');
    }
    if (config.provider === 'ollama' && !config.ollamaModel) throw new Error('Modelo Ollama não configurado');
}

async function showScheduleFailure(message) {
    await saveLogToStorage(`Agendamento não executado: ${message}`, 'error');
    chrome.runtime.sendMessage({ action: 'log', message: `⏰ Agendamento não executado: ${message}`, type: 'error' }).catch(() => {});
    await chrome.notifications.create({
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icons/icon48.svg'),
        title: 'AutoNews - agendamento não executado',
        message
    }).catch(() => {});
}

async function runScheduledAutomation(alarmName) {
    if (state.running) {
        await saveLogToStorage('Agendamento ignorado porque outra automação ainda está em execução.', 'warning');
        return;
    }
    await ensureOffscreenDocument();
    try {
        const trigger = alarmName === INTERVAL_ALARM_NAME ? 'scheduled-interval' : 'scheduled-fixed-time';
        const config = await loadStoredAutomationConfig(trigger);
        validateScheduledConfig(config);
        await runAutomation(config);
    } catch (err) {
        await showScheduleFailure(err.message || 'Erro desconhecido');
        await closeOffscreenDocument();
    }
}

// ===== Main Automation Flow =====
async function runAutomation(config) {
    state.config = { ...state.config, ...config };
    state.running = true;
    state.abortController = new AbortController();
    state.executionId = crypto.randomUUID();
    state.startedAt = new Date().toISOString();
    state.currentRunLogs = [];
    state.generatedImageUrl = null;
    state.generatedImageBase64 = null;
    state.publicationLinks = { facebook: null, x: null };
    const targetFacebook = config.targetFacebook !== false;
    const targetX = config.targetX !== false;
    await ensureOffscreenDocument();
    chrome.runtime.sendMessage({ action: 'automationStarted', trigger: config.trigger || 'manual' }).catch(() => {});

    try {
        notifyLog(`🧩 AutoNews v${chrome.runtime.getManifest().version} | execução ${state.executionId}`, 'step');
        notifyLog(`⏱ Origem da execução: ${config.trigger || 'manual'}`, 'info');
        notifyLog(`📡 Destino: ${[targetFacebook ? 'Facebook' : null, targetX ? 'X/Twitter' : null].filter(Boolean).join(' + ') || 'nenhuma rede'}`, 'info');
        notifyLog(`👁 Acompanhamento ao vivo: ${config.liveStreaming ? 'ATIVADO' : 'desativado'}`, 'info');
        if (!targetFacebook && !targetX) throw new Error('Nenhuma rede social foi selecionada');
        notifyLog('📰 ETAPA 1/6: Pesquisando e lendo a notícia...', 'step');
        let selectedTopic = (config.tema || '').trim();
        if (config.topicMode === 'trending') selectedTopic = await discoverTrendingTopic();
        if (!selectedTopic) throw new Error('Nenhum tema foi informado para a pesquisa');
        state.config.tema = selectedTopic;
        await searchGoogleV2(selectedTopic);
        checkAborted();
        const article = await extractArticleContent(state.currentTabId, state.newsUrl);

        notifyLog('🧠 ETAPA 2/6: Criando resumo, CTA e hashtags...', 'step');
        await prepareSocialPackage(config, article);

        notifyLog('🎨 ETAPA 3/6: Gerando e copiando a imagem...', 'step');
        let imageData = null;
        let lastImageError = null;
        for (let imageAttempt = 1; imageAttempt <= 3 && !imageData; imageAttempt++) {
            try {
                notifyLog(`🎯 Tentativa de imagem ${imageAttempt}/3`, 'info');
                imageData = await generateImageV2(config.waitTime, imageAttempt);
            } catch (err) {
                if (state.abortController?.signal.aborted || err.message === 'Automation cancelled by user') throw err;
                lastImageError = err;
                notifyLog(`⚠ Tentativa ${imageAttempt}/3 falhou: ${err.message}`, 'warning');
                if (imageAttempt < 3) await delay(2000);
            }
        }
        if (!imageData) throw new Error(`Imagem não gerada após 3 tentativas: ${lastImageError?.message || 'erro desconhecido'}`);
        checkAborted();
        notifyLog('📋 Resumo da automação:', 'step');
        notifyLog(`📰 ${state.newsTitle.substring(0, 100)}`, 'info');
        notifyLog(`🎨 Imagem: ${imageData ? 'gerada e pronta' : 'falhou'}`, 'info');
        notifyLog(`📘 Texto Facebook: ${state.facebookDescription.length} caracteres`, 'info');
        notifyLog(`🐦 Texto X: ${state.xDescription.length}/200 caracteres`, 'info');

        if (!config.autoPublish) throw new Error('Publicação automática está desativada');
        notifyPublicationResult('facebook', null, false, !targetFacebook);
        notifyPublicationResult('x', null, false, !targetX);
        let facebookResult = { published: false, url: null };
        let xResult = { published: false, url: null };
        if (targetFacebook) {
            notifyLog('📘 ETAPA 4/6: Publicando e verificando Facebook...', 'step');
            try { facebookResult = await publishFacebookV2(config); }
            catch (err) { notifyLog(`❌ ${err.message}`, 'error'); }
        } else {
            notifyLog('⏭ ETAPA 4/6: Facebook não selecionado; etapa ignorada.', 'info');
        }
        checkAborted();

        if (targetX) {
            notifyLog('🐦 ETAPA 5/6: Publicando e verificando X...', 'step');
            try { xResult = await publishXV2(config); }
            catch (err) { notifyLog(`❌ ${err.message}`, 'error'); }
        } else {
            notifyLog('⏭ ETAPA 5/6: X/Twitter não selecionado; etapa ignorada.', 'info');
        }
        checkAborted();

        notifyLog('🛡 ETAPA 6/6: Consolidando verificação...', 'step');
        const automaticSuccess = (!targetFacebook || facebookResult.published) && (!targetX || xResult.published);
        notifyProgress(100, automaticSuccess ? 'Automação concluída!' : 'Automação concluída parcialmente');
        if (automaticSuccess) {
            const selectedNetworks = [targetFacebook ? 'Facebook' : null, targetX ? 'X' : null].filter(Boolean).join(' e ');
            notifyComplete(`✅ Publicação verificada em: ${selectedNetworks}!`);
            if (targetFacebook) notifyLog(`🔗 Facebook: ${facebookResult.url}`, 'success');
            if (targetX) notifyLog(`🔗 X: ${xResult.url}`, 'success');
            await exportRunLog('success').catch(() => {});
        } else {
            notifyError('Automação parcial: uma ou mais redes não confirmaram a publicação.');
            notifyLog('⚠ Processo finalizado com pendências de publicação.', 'warning');
            await exportRunLog('partial').catch(() => {});
        }

    } catch (err) {
        if (err.message === 'Automation cancelled by user') {
            notifyLog('⏹ Automação cancelada pelo usuário.', 'warning');
            notifyStatus('idle', 'Cancelado');
            await exportRunLog('cancelled').catch(() => {});
        } else {
            notifyLog(`❌ Erro na automação: ${err.message}`, 'error');
            notifyError(`Erro: ${err.message}`);
            notifyStatus('error', 'Erro');
            await exportRunLog('error').catch(() => {});
        }
    } finally {
        state.running = false;
        await closeOffscreenDocument();
    }
}

// ===== Stop automation =====
function stopAutomation() {
    if (state.abortController) {
        state.abortController.abort();
        notifyLog('⏹ Solicitando parada da automação...', 'warning');
    }
}

// ===== List Ollama models =====
async function listOllamaModels(url) {
    console.log('[listOllamaModels] Iniciando para URL:', url);
    try {
        const fullUrl = `${url}/api/tags`;
        console.log('[listOllamaModels] Fetching:', fullUrl);

        const response = await fetch(fullUrl, {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' }
        });

        console.log('[listOllamaModels] Status da resposta:', response.status, response.statusText);

        if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            console.error('[listOllamaModels] HTTP error:', response.status, errorText.substring(0, 200));
            return { success: false, error: `HTTP ${response.status}: ${response.statusText}. Detalhes: ${errorText.substring(0, 100)}` };
        }

        // Get text first to inspect raw response
        const text = await response.text();
        console.log('[listOllamaModels] Raw response (first 300 chars):', text.substring(0, 300));

        let data;
        try {
            data = JSON.parse(text);
        } catch (parseError) {
            console.error('[listOllamaModels] JSON parse error:', parseError.message);
            return { success: false, error: `Resposta não é JSON válido: "${text.substring(0, 150)}"` };
        }

        const models = (data.models || []).map(m => ({
            name: m.name,
            modified: m.modified_at,
            size: m.size
        }));

        console.log('[listOllamaModels] Modelos encontrados:', models.length);
        return { success: true, models };
    } catch (err) {
        console.error('[listOllamaModels] Exceção:', err.message);
        return { success: false, error: err.message };
    }
}

// ===== Test Ollama =====
async function testOllamaConnection(url, model) {
    try {
        const startTime = Date.now();
        const response = await fetch(`${url}/api/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: model,
                prompt: 'Hello',
                stream: false
            })
        });

        if (!response.ok) {
            return { success: false, error: `HTTP ${response.status}: ${response.statusText}` };
        }

        const data = await response.json();
        const latency = Date.now() - startTime;

        return {
            success: true,
            latency,
            model: data.model || model
        };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

// ===== Test OpenCodeGo Connection =====
async function testOpenCodeGoConnection(apiKey, apiUrl, model = 'deepseek-v4-flash') {
    try {
        const baseUrl = (apiUrl || 'https://opencode.ai/zen/go/v1').replace(/\/$/, '');
        const response = await fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify({
                model,
                messages: [{ role: 'user', content: 'Responda apenas com: OK' }],
                thinking: { type: 'disabled' },
                max_tokens: 128
            })
        });

        if (!response.ok) {
            const errorBody = await response.text().catch(() => '');
            return { success: false, error: `HTTP ${response.status}: ${errorBody.substring(0, 300)}` };
        }

        const data = await response.json();
        if (data.choices && data.choices.length > 0 && data.choices[0].message) {
            return { success: true, reply: data.choices[0].message.content || 'OK' };
        }
        return { success: false, error: 'Resposta vazia da API' };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

// ===== Clean up tabs =====
function cleanupTabs() {
    const tabsToClose = state.openTabs.filter((id, index) => index > 0); // Keep first tab
    tabsToClose.forEach(tabId => {
        try {
            chrome.tabs.remove(tabId);
        } catch (e) {
            // Ignore errors
        }
    });
    state.openTabs = [];
    state.currentTabId = null;
}

// ===== Message Listener =====
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message.action) {
        case 'startAutomation':
            if (state.running) {
                sendResponse({ success: false, error: 'Já existe uma automação em execução' });
                break;
            }
            // Não espera pela resposta - executa em background
            runAutomation(message.config).then(() => {
                if (state.abortController?.signal.aborted) {
                    // Foi cancelado, não faz nada
                }
            });
            sendResponse({ success: true, message: 'Automação iniciada' });
            break;

        case 'updateSchedule':
            applySchedule(message.schedule, true)
                .then(result => sendResponse(result))
                .catch(err => sendResponse({ success: false, error: err.message }));
            return true;

        case 'getScheduleState':
            getScheduleState()
                .then(result => sendResponse(result))
                .catch(err => sendResponse({ success: false, error: err.message }));
            return true;

        case 'keepAlive':
            sendResponse({ success: true, running: state.running });
            break;

        case 'stopAutomation':
            stopAutomation();
            sendResponse({ success: true });
            break;

        case 'getState':
            sendResponse({
                running: state.running,
                version: chrome.runtime.getManifest().version,
                executionId: state.executionId,
                publicationLinks: state.publicationLinks
            });
            break;

        case 'exportLog':
            exportRunLog('manual').then(id => sendResponse({ success: true, downloadId: id }))
                .catch(err => sendResponse({ success: false, error: err.message }));
            return true;

        case 'saveFeedback':
            chrome.storage.local.get('automationFeedback').then(data => {
                const feedback = Array.isArray(data.automationFeedback) ? data.automationFeedback : [];
                feedback.push({
                    executionId: state.executionId,
                    approved: !!message.approved,
                    note: message.note || '',
                    timestamp: new Date().toISOString(),
                    publicationLinks: state.publicationLinks,
                    extensionVersion: chrome.runtime.getManifest().version
                });
                return chrome.storage.local.set({ automationFeedback: feedback.slice(-200) });
            }).then(() => sendResponse({ success: true }))
              .catch(err => sendResponse({ success: false, error: err.message }));
            return true;

        case 'testOllama':
            testOllamaConnection(message.url, message.model).then(result => {
                sendResponse(result);
            });
            return true; // Keep channel open for async response

        case 'testOpenCodeGo':
            testOpenCodeGoConnection(message.apiKey, message.apiUrl, message.model).then(result => {
                sendResponse(result);
            });
            return true; // Keep channel open for async response

        case 'listModels':
            console.log('[Handler listModels] URL recebida:', message.url);
            listOllamaModels(message.url).then(result => {
                console.log('[Handler listModels] Resultado:', JSON.stringify(result).substring(0, 300));
                sendResponse(result);
            }).catch(err => {
                console.error('[Handler listModels] Erro não tratado:', err);
                sendResponse({ success: false, error: err.message });
            });
            return true; // Keep channel open for async response

        case 'cleanup':
            cleanupTabs();
            sendResponse({ success: true });
            break;
    }
});

chrome.alarms.onAlarm.addListener(alarm => {
    if (!isAutomationAlarm(alarm.name)) return;
    if (alarm.name.startsWith(FIXED_ALARM_PREFIX)) {
        const time = alarm.name.substring(FIXED_ALARM_PREFIX.length).replace('-', ':');
        chrome.alarms.create(alarm.name, { when: nextDailyTimestamp(time) }).catch(() => {});
    }
    getScheduleState().then(scheduleState => {
        chrome.runtime.sendMessage({ action: 'scheduleState', scheduleState }).catch(() => {});
    }).catch(() => {});
    runScheduledAutomation(alarm.name).catch(err => showScheduleFailure(err.message || 'Erro no alarme'));
});

// ===== Handle extension install/update =====
chrome.runtime.onInstalled.addListener((details) => {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
    if (details.reason === 'install') {
        chrome.storage.local.set({
            ollamaUrl: 'http://localhost:11434',
            ollamaModel: 'llama3',
            waitTime: 240,
            autoPublish: false,
            liveStreaming: true,
            topicMode: 'manual',
            targetFacebook: true,
            targetX: true,
            automationSchedule: { enabled: false, mode: 'interval', intervalHours: 1, times: [] }
        }).then(() => restoreSchedule()).catch(() => {});
    } else restoreSchedule().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
    restoreSchedule().catch(() => {});
});

// ===== Handle tab removal =====
chrome.tabs.onRemoved.addListener((tabId) => {
    state.openTabs = state.openTabs.filter(id => id !== tabId);
    if (state.currentTabId === tabId) {
        state.currentTabId = null;
    }
});
