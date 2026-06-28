// content_script.js - Script injetado nas páginas para interação com DOM
// Fornece funções utilitárias para o background.js acessar via chrome.scripting.executeScript

// ===== Wait for element =====
window.__waitForElement = function(selector, timeout = 10000) {
    return new Promise((resolve) => {
        const element = document.querySelector(selector);
        if (element) {
            resolve(element);
            return;
        }

        const observer = new MutationObserver(() => {
            const el = document.querySelector(selector);
            if (el) {
                observer.disconnect();
                resolve(el);
            }
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true
        });

        setTimeout(() => {
            observer.disconnect();
            resolve(null);
        }, timeout);
    });
};

// ===== Click element safely =====
window.__clickElement = function(selector) {
    const element = document.querySelector(selector);
    if (element) {
        element.click();
        return true;
    }
    // Tenta por texto
    const allElements = document.querySelectorAll('button, a, div[role="button"]');
    for (const el of allElements) {
        if (el.textContent?.trim().toLowerCase() === selector.toLowerCase()) {
            el.click();
            return true;
        }
    }
    return false;
};

// ===== Type text in input =====
window.__typeText = function(selector, text) {
    const input = document.querySelector(selector);
    if (!input) return false;

    // Foca no elemento
    input.focus();

    // Se for contenteditable
    if (input.getAttribute('contenteditable') === 'true') {
        // Limpa conteúdo existente
        input.innerHTML = '';
        // Usa execCommand para inserir texto
        document.execCommand('insertText', false, text);
        return true;
    }

    // Se for textarea ou input
    if (input.tagName === 'TEXTAREA' || input.tagName === 'INPUT') {
        const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
            window.HTMLTextAreaElement.prototype, 'value'
        )?.set || Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype, 'value'
        )?.set;

        if (nativeInputValueSetter) {
            nativeInputValueSetter.call(input, text);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
        }

        // Fallback
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
    }

    return false;
};

// ===== Get page info =====
window.__getPageInfo = function() {
    return {
        title: document.title,
        url: window.location.href,
        text: document.body?.innerText?.substring(0, 5000) || '',
        html: document.documentElement?.outerHTML?.substring(0, 5000) || ''
    };
};

// ===== Find and extract news data =====
window.__extractNewsData = function() {
    const data = {
        title: '',
        description: '',
        image: '',
        source: window.location.hostname
    };

    // Tenta Open Graph tags
    const ogTitle = document.querySelector('meta[property="og:title"]');
    const ogDesc = document.querySelector('meta[property="og:description"]');
    const ogImage = document.querySelector('meta[property="og:image"]');

    if (ogTitle) data.title = ogTitle.getAttribute('content') || '';
    if (ogDesc) data.description = ogDesc.getAttribute('content') || '';
    if (ogImage) data.image = ogImage.getAttribute('content') || '';

    // Fallback para title
    if (!data.title) {
        data.title = document.title || '';
    }

    // Fallback para primeira imagem grande
    if (!data.image) {
        const images = document.querySelectorAll('article img, main img, .content img');
        for (const img of images) {
            if (img.src && img.width > 200) {
                data.image = img.src;
                break;
            }
        }
    }

    // Fallback para description
    if (!data.description) {
        const metaDesc = document.querySelector('meta[name="description"]');
        if (metaDesc) data.description = metaDesc.getAttribute('content') || '';

        if (!data.description) {
            const firstParagraph = document.querySelector('article p, main p, .content p');
            if (firstParagraph) data.description = firstParagraph.textContent?.trim() || '';
        }
    }

    return data;
};

// ===== Scroll page =====
window.__scrollTo = function(x, y) {
    window.scrollTo(x, y);
    return { x: window.scrollX, y: window.scrollY };
};

// ===== Scroll into view =====
window.__scrollIntoView = function(selector) {
    const element = document.querySelector(selector);
    if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return true;
    }
    return false;
};

// ===== Get all images on page =====
window.__getImages = function() {
    const images = [];
    document.querySelectorAll('img[src]').forEach(img => {
        if (img.src && img.naturalWidth > 50) {
            images.push({
                src: img.src,
                width: img.naturalWidth,
                height: img.naturalHeight,
                alt: img.alt || ''
            });
        }
    });
    return images;
};

// ===== Monitor network requests (simplified) =====
window.__captureImageUrls = function() {
    const urls = [];

    // Performance entries
    if (window.performance) {
        const entries = performance.getEntriesByType('resource');
        entries.forEach(entry => {
            if (entry.initiatorType === 'img' || entry.name.includes('image')) {
                urls.push(entry.name);
            }
        });
    }

    // Also check all images currently loaded
    document.querySelectorAll('img[src]').forEach(img => {
        if (img.src && !urls.includes(img.src)) {
            urls.push(img.src);
        }
    });

    return urls;
};

// ===== Simple DOM query with retry =====
window.__querySelector = function(selector) {
    const element = document.querySelector(selector);
    if (!element) return null;

    return {
        tagName: element.tagName,
        text: element.textContent?.substring(0, 500),
        html: element.innerHTML?.substring(0, 500),
        href: element.href,
        src: element.src,
        alt: element.alt,
        rect: element.getBoundingClientRect() ? {
            top: element.getBoundingClientRect().top,
            left: element.getBoundingClientRect().left,
            width: element.getBoundingClientRect().width,
            height: element.getBoundingClientRect().height
        } : null
    };
};

// ===== Find element by text content =====
window.__findByText = function(tag, text) {
    const elements = document.querySelectorAll(tag || '*');
    for (const el of elements) {
        if (el.textContent?.trim().toLowerCase().includes(text.toLowerCase())) {
            return {
                tagName: el.tagName,
                text: el.textContent?.substring(0, 200),
                selector: getSelector(el)
            };
        }
    }
    return null;
};

// ===== Helper to generate CSS selector =====
function getSelector(element) {
    if (element.id) return '#' + element.id;

    const path = [];
    let current = element;

    while (current && current !== document.body) {
        let selector = current.tagName.toLowerCase();
        if (current.id) {
            path.unshift('#' + current.id);
            break;
        }
        if (current.className && typeof current.className === 'string') {
            selector += '.' + current.className.trim().split(/\s+/).join('.');
        }
        // Add nth-child if needed for uniqueness
        const parent = current.parentElement;
        if (parent) {
            const siblings = Array.from(parent.children).filter(
                s => s.tagName === current.tagName
            );
            if (siblings.length > 1) {
                const index = siblings.indexOf(current) + 1;
                selector += `:nth-child(${index})`;
            }
        }
        path.unshift(selector);
        current = current.parentElement;
    }

    return path.join(' > ');
}

// ===== Monitor DOM changes =====
window.__startDomMonitor = function() {
    const changes = [];
    const observer = new MutationObserver((mutations) => {
        mutations.forEach(mutation => {
            if (mutation.type === 'childList' && mutation.addedNodes.length > 0) {
                mutation.addedNodes.forEach(node => {
                    if (node.nodeType === 1) { // Element
                        changes.push({
                            type: 'added',
                            tag: node.tagName,
                            id: node.id || null,
                            classes: node.className?.toString() || null,
                            text: node.textContent?.substring(0, 100) || null
                        });
                    }
                });
            }
        });
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true
    });

    return { started: true };
};

// Listen for messages from popup/background (injected context)
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message.action) {
        case 'getPageInfo':
            sendResponse(window.__getPageInfo());
            break;
        case 'extractNews':
            sendResponse(window.__extractNewsData());
            break;
        case 'clickElement':
            sendResponse({ clicked: window.__clickElement(message.selector) });
            break;
        case 'typeText':
            sendResponse({ typed: window.__typeText(message.selector, message.text) });
            break;
        case 'scrollTo':
            sendResponse(window.__scrollTo(message.x, message.y));
            break;
        case 'scrollIntoView':
            sendResponse({ scrolled: window.__scrollIntoView(message.selector) });
            break;
        case 'getImages':
            sendResponse(window.__getImages());
            break;
        case 'captureImages':
            sendResponse({ urls: window.__captureImageUrls() });
            break;
        case 'querySelector':
            sendResponse(window.__querySelector(message.selector));
            break;
        case 'findByText':
            sendResponse(window.__findByText(message.tag, message.text));
            break;
    }
});

console.log('[AutoNews] Content script loaded and ready.');