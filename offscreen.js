// Mantém o service worker ativo durante execuções longas iniciadas pelo agendador.
setInterval(() => {
    chrome.runtime.sendMessage({ action: 'keepAlive' }).catch(() => {});
}, 20000);
