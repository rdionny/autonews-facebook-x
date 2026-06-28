// chrome-utils.js - Utilitários para comunicação com a API do Chrome
// Fornece wrappers para chrome.runtime.sendMessage, storage e tabs

/**
 * Envia uma mensagem para o background script (service worker)
 * @param {object} message - Objeto com a mensagem para enviar
 * @returns {Promise<object>} Resposta do background script
 */
export function sendMessage(message) {
    return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(message, (response) => {
            if (chrome.runtime.lastError) {
                // Se o background não está escutando, tenta novamente após breve pausa
                const errorMsg = chrome.runtime.lastError.message || 'Erro de comunicação';
                if (errorMsg.includes('receiving end') || errorMsg.includes('context')) {
                    // Tentar novamente uma vez
                    setTimeout(() => {
                        chrome.runtime.sendMessage(message, (retryResponse) => {
                            if (chrome.runtime.lastError) {
                                reject(new Error(chrome.runtime.lastError.message));
                            } else {
                                resolve(retryResponse || {});
                            }
                        });
                    }, 500);
                } else {
                    reject(new Error(errorMsg));
                }
            } else {
                resolve(response || {});
            }
        });
    });
}

/**
 * Registra um listener para mensagens do background script
 * @param {function} callback - Função chamada com (message, sender, sendResponse)
 * @returns {function} Função para remover o listener
 */
export function onMessage(callback) {
    const wrapper = (message, sender, sendResponse) => {
        const result = callback(message, sender, sendResponse);
        // Se callback retornar true, mantém a conexão aberta para resposta assíncrona
        if (result === true) return true;
    };
    chrome.runtime.onMessage.addListener(wrapper);
    return () => chrome.runtime.onMessage.removeListener(wrapper);
}

/**
 * Obtém valores do storage local
 * @param {string|string[]} keys - Chave ou array de chaves para obter
 * @returns {Promise<object>} Objeto com os valores
 */
export function getStorage(keys) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.get(keys, (result) => {
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
            } else {
                resolve(result);
            }
        });
    });
}

/**
 * Salva valores no storage local
 * @param {object} items - Objeto com chaves e valores para salvar
 * @returns {Promise<void>}
 */
export function setStorage(items) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.set(items, () => {
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
            } else {
                resolve();
            }
        });
    });
}

/**
 * Remove chaves do storage local
 * @param {string|string[]} keys - Chave ou array de chaves para remover
 * @returns {Promise<void>}
 */
export function removeStorage(keys) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.remove(keys, () => {
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
            } else {
                resolve();
            }
        });
    });
}

/**
 * Abre ou ativa uma aba no Chrome
 * @param {string} url - URL para abrir
 * @param {boolean} active - Se a aba deve ficar ativa
 * @returns {Promise<chrome.tabs.Tab>}
 */
export function openTab(url, active = true) {
    return new Promise((resolve, reject) => {
        // Primeiro tenta ativar se já existe
        chrome.tabs.query({ url: url.replace(/\/$/, '') + '*' }, (tabs) => {
            if (tabs && tabs.length > 0) {
                chrome.tabs.update(tabs[0].id, { active }, (tab) => {
                    if (chrome.runtime.lastError) {
                        reject(new Error(chrome.runtime.lastError.message));
                    } else {
                        resolve(tab);
                    }
                });
            } else {
                chrome.tabs.create({ url, active }, (tab) => {
                    if (chrome.runtime.lastError) {
                        reject(new Error(chrome.runtime.lastError.message));
                    } else {
                        resolve(tab);
                    }
                });
            }
        });
    });
}

/**
 * Injeta script em uma aba específica
 * @param {number} tabId - ID da aba
 * @param {object} details - Detalhes do script a injetar
 * @returns {Promise<Array>} Resultados da execução
 */
export function injectScript(tabId, details) {
    return new Promise((resolve, reject) => {
        chrome.scripting.executeScript(
            {
                target: { tabId },
                ...details
            },
            (results) => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                } else {
                    resolve(results);
                }
            }
        );
    });
}

/**
 * Aguarda um elemento aparecer no DOM de uma aba
 * @param {number} tabId - ID da aba
 * @param {string} selector - Seletor CSS do elemento
 * @param {number} timeout - Tempo máximo de espera em ms
 * @returns {Promise<boolean>}
 */
export async function waitForElement(tabId, selector, timeout = 10000) {
    const startTime = Date.now();
    while (Date.now() - startTime < timeout) {
        const results = await injectScript(tabId, {
            func: (sel) => {
                const el = document.querySelector(sel);
                return el ? { exists: true, text: el.textContent?.substring(0, 200) } : { exists: false };
            },
            args: [selector]
        });

        if (results && results[0] && results[0].result && results[0].result.exists) {
            return true;
        }

        await new Promise(resolve => setTimeout(resolve, 1000));
    }
    return false;
}

/**
 * Cria uma aba e espera ela carregar completamente
 * @param {string} url - URL para abrir
 * @returns {Promise<number>} ID da aba criada
 */
export function createTabAndWait(url) {
    return new Promise((resolve, reject) => {
        chrome.tabs.create({ url, active: false }, (tab) => {
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
                return;
            }

            const listener = (tabId, changeInfo) => {
                if (tabId === tab.id && changeInfo.status === 'complete') {
                    chrome.tabs.onUpdated.removeListener(listener);
                    // Pequena pausa extra para scripts dinâmicos carregarem
                    setTimeout(() => resolve(tab.id), 1000);
                }
            };

            chrome.tabs.onUpdated.addListener(listener);

            // Timeout de segurança
            setTimeout(() => {
                chrome.tabs.onUpdated.removeListener(listener);
                resolve(tab.id); // Resolve mesmo sem complete para não travar
            }, 30000);
        });
    });
}