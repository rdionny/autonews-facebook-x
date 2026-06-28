// popup.js - Interface principal da extensão
import { sendMessage, onMessage, getStorage, setStorage } from './lib/chrome-utils.js';

// ===== DOM References =====
const elements = {
    tema: document.getElementById('tema'),
    topicMode: document.getElementById('topicMode'),
    manualTopicGroup: document.getElementById('manualTopicGroup'),
    automaticTopicInfo: document.getElementById('automaticTopicInfo'),
    ollamaUrl: document.getElementById('ollamaUrl'),
    ollamaModel: document.getElementById('ollamaModel'),
    waitTime: document.getElementById('waitTime'),
    autoPublish: document.getElementById('autoPublish'),
    targetFacebook: document.getElementById('targetFacebook'),
    targetX: document.getElementById('targetX'),
    liveStreaming: document.getElementById('liveStreaming'),
    btnIniciar: document.getElementById('btnIniciar'),
    btnParar: document.getElementById('btnParar'),
    btnLimparLogs: document.getElementById('btnLimparLogs'),
    btnAbrirFacebook: document.getElementById('btnAbrirFacebook'),
    btnAbrirX: document.getElementById('btnAbrirX'),
    btnAbrirChatGPT: document.getElementById('btnAbrirChatGPT'),
    btnTestarOllama: document.getElementById('btnTestarOllama'),
    btnSalvarProvedor: document.getElementById('btnSalvarProvedor'),
    btnRecarregarModelos: document.getElementById('btnRecarregarModelos'),
    modelCount: document.getElementById('modelCount'),
    progressFill: document.getElementById('progressFill'),
    progressText: document.getElementById('progressText'),
    stepText: document.getElementById('stepText'),
    logsContainer: document.getElementById('logsContainer'),
    statusDot: document.getElementById('statusDot'),
    statusText: document.getElementById('statusText'),
    // OpenCodeGo elements
    tabOllama: document.getElementById('tabOllama'),
    tabOpenCodeGo: document.getElementById('tabOpenCodeGo'),
    ollamaSettings: document.getElementById('ollamaSettings'),
    opencodegoSettings: document.getElementById('opencodegoSettings'),
    ocgApiKey: document.getElementById('ocgApiKey'),
    ocgApiUrl: document.getElementById('ocgApiUrl'),
    ocgModel: document.getElementById('ocgModel'),
    ocgModelCredit: document.getElementById('ocgModelCredit'),
    btnToggleApiKey: document.getElementById('btnToggleApiKey'),
    btnTestarOpenCodeGo: document.getElementById('btnTestarOpenCodeGo'),
    facebookResultLink: document.getElementById('facebookResultLink'),
    xResultLink: document.getElementById('xResultLink'),
    extensionVersion: document.getElementById('extensionVersion'),
    btnExportarLog: document.getElementById('btnExportarLog'),
    btnApprove: document.getElementById('btnApprove'),
    btnReject: document.getElementById('btnReject'),
    feedbackNote: document.getElementById('feedbackNote'),
    feedbackStatus: document.getElementById('feedbackStatus'),
    scheduleEnabled: document.getElementById('scheduleEnabled'),
    scheduleSettings: document.getElementById('scheduleSettings'),
    scheduleMode: document.getElementById('scheduleMode'),
    intervalScheduleGroup: document.getElementById('intervalScheduleGroup'),
    fixedScheduleGroup: document.getElementById('fixedScheduleGroup'),
    scheduleInterval: document.getElementById('scheduleInterval'),
    scheduleTimeInput: document.getElementById('scheduleTimeInput'),
    btnAddScheduleTime: document.getElementById('btnAddScheduleTime'),
    scheduleTimes: document.getElementById('scheduleTimes'),
    btnSaveSchedule: document.getElementById('btnSaveSchedule'),
    scheduleStatus: document.getElementById('scheduleStatus'),
};

function updatePublicationLink(platform, url, verified = false, skipped = false) {
    const el = platform === 'facebook' ? elements.facebookResultLink : elements.xResultLink;
    if (!el) return;
    if (skipped) {
        el.removeAttribute('href');
        el.textContent = '⏭ Não selecionado';
        el.removeAttribute('title');
        return;
    }
    if (url) {
        el.href = url;
        el.textContent = verified ? `✅ Abrir publicação` : 'Abrir resultado';
        el.title = url;
    } else {
        el.removeAttribute('href');
        el.textContent = verified ? '⚠ Não verificada' : 'Aguardando publicação';
        el.removeAttribute('title');
    }
}

// ===== OpenCodeGo Models (fixed list) =====
const OPENCODEGO_MODELS = [
    { name: 'DeepSeek V4 Flash',  id: 'deepseek-v4-flash',  credits: 31650 },
    { name: 'MiMo-V2.5',          id: 'mimo-v2.5',          credits: 30100 },
    { name: 'MiMo-V2.5-Pro',      id: 'mimo-v2.5-pro',      credits: 3250  },
    { name: 'MiniMax M3',         id: 'minimax-m3',         credits: 9600  },
    { name: 'Qwen3.7 Plus',       id: 'qwen3.7-plus',       credits: 4300  },
    { name: 'Qwen3.7 Max',        id: 'qwen3.7-max',        credits: 950   },
    { name: 'Kimi K2.7 Code',     id: 'kimi-k2.7-code',     credits: 1150  },
    { name: 'DeepSeek V4 Pro',    id: 'deepseek-v4-pro',    credits: 3450  },
    { name: 'GLM-5.2',            id: 'glm-5.2',            credits: 880   },
    { name: 'Big Pickle',         id: 'big-pickle',         credits: 200   },
];

// ===== State =====
let isRunning = false;
let lastSavedUrl = '';
let currentProvider = 'ollama'; // 'ollama' or 'opencodego'
let scheduledTimes = [];

// ===== Load saved settings =====
async function loadSettings() {
    try {
        const settings = await getStorage([
            'tema', 'ollamaUrl', 'ollamaModel', 'waitTime', 'autoPublish', 'liveStreaming', 'savedModels',
            'provider', 'ocgApiKey', 'ocgApiUrl', 'ocgModel', 'topicMode', 'automationSchedule',
            'targetFacebook', 'targetX'
        ]);
        
        if (settings.tema) elements.tema.value = settings.tema;
        if (settings.ollamaUrl) {
            elements.ollamaUrl.value = settings.ollamaUrl;
            lastSavedUrl = settings.ollamaUrl;
        }
        if (settings.ollamaModel) elements.ollamaModel.value = settings.ollamaModel;
        if (settings.waitTime) elements.waitTime.value = settings.waitTime;
        if (settings.autoPublish !== undefined) elements.autoPublish.checked = settings.autoPublish;
        elements.targetFacebook.checked = settings.targetFacebook !== false;
        elements.targetX.checked = settings.targetX !== false;
        if (settings.liveStreaming !== undefined) elements.liveStreaming.checked = settings.liveStreaming;
        if (settings.topicMode) elements.topicMode.value = settings.topicMode;

        const schedule = settings.automationSchedule || {};
        elements.scheduleEnabled.checked = !!schedule.enabled;
        elements.scheduleMode.value = schedule.mode || 'interval';
        elements.scheduleInterval.value = String(schedule.intervalHours || 1);
        scheduledTimes = Array.isArray(schedule.times) ? schedule.times : [];
        updateTopicModeUI();
        updateScheduleUI();
        renderScheduleTimes();

        // OpenCodeGo settings
        if (settings.provider) currentProvider = settings.provider;
        if (settings.ocgApiKey) elements.ocgApiKey.value = settings.ocgApiKey;
        if (settings.ocgApiUrl) elements.ocgApiUrl.value = settings.ocgApiUrl;

        // Populate OpenCodeGo models always
        populateOpenCodeGoModels(settings.ocgModel || '');
        if (settings.ocgModel) elements.ocgModel.value = settings.ocgModel;

        // Restore saved models into select
        if (settings.savedModels && Array.isArray(settings.savedModels)) {
            populateModelSelect(settings.savedModels, settings.ollamaModel || '');
        } else if (lastSavedUrl) {
            // Auto-load models if we have a URL
            await loadAndPopulateModels(lastSavedUrl);
        }

        // Restore provider tab
        switchProvider(currentProvider);
        await refreshScheduleState();
    } catch (err) {
        console.warn('Erro ao carregar config:', err);
    }
}

// ===== Populate OpenCodeGo model select =====
function populateOpenCodeGoModels(selectedModel = '') {
    const select = elements.ocgModel;
    if (!select) return;
    
    select.innerHTML = '<option value="">Selecione um modelo...</option>';
    
    OPENCODEGO_MODELS.forEach(model => {
        const opt = document.createElement('option');
        opt.value = model.id;
        opt.textContent = `${model.name} (${model.credits.toLocaleString()} créditos)`;
        if (selectedModel && model.id === selectedModel) {
            opt.selected = true;
        }
        select.appendChild(opt);
    });

    // Update credit info for selected model
    updateOpenCodeGoCredit();
}

// ===== Update credit display for selected OpenCodeGo model =====
function updateOpenCodeGoCredit() {
    if (!elements.ocgModel || !elements.ocgModelCredit) return;
    const selectedId = elements.ocgModel.value;
    const model = OPENCODEGO_MODELS.find(m => m.id === selectedId);
    if (model) {
        elements.ocgModelCredit.textContent = `${model.credits.toLocaleString()} créditos disponíveis`;
    } else {
        elements.ocgModelCredit.textContent = '';
    }
}

// ===== Switch provider =====
function switchProvider(provider) {
    currentProvider = provider;
    
    // Update tabs
    if (elements.tabOllama) {
        elements.tabOllama.classList.toggle('active', provider === 'ollama');
    }
    if (elements.tabOpenCodeGo) {
        elements.tabOpenCodeGo.classList.toggle('active', provider === 'opencodego');
    }
    
    // Update settings panels
    if (elements.ollamaSettings) {
        elements.ollamaSettings.classList.toggle('active', provider === 'ollama');
    }
    if (elements.opencodegoSettings) {
        elements.opencodegoSettings.classList.toggle('active', provider === 'opencodego');
    }
    
    // Update test button visibility
    if (elements.btnTestarOllama) {
        elements.btnTestarOllama.style.display = provider === 'ollama' ? '' : 'none';
    }
    if (elements.btnTestarOpenCodeGo) {
        elements.btnTestarOpenCodeGo.style.display = provider === 'opencodego' ? '' : 'none';
    }
    
    saveProviderSetting();
}

// ===== Save provider setting =====
async function saveProviderSetting() {
    await setStorage({ provider: currentProvider });
}

// ===== Populate model select =====
function populateModelSelect(models, selectedModel = '') {
    const select = elements.ollamaModel;
    select.innerHTML = '';

    if (!models || models.length === 0) {
        select.innerHTML = '<option value="">Nenhum modelo encontrado</option>';
        if (elements.modelCount) elements.modelCount.textContent = '';
        return;
    }

    // Add default option
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = 'Selecione um modelo...';
    select.appendChild(defaultOpt);

    // Add models
    models.forEach(model => {
        const opt = document.createElement('option');
        opt.value = model.name;
        opt.textContent = model.name;
        if (selectedModel && model.name === selectedModel) {
            opt.selected = true;
        }
        select.appendChild(opt);
    });

    // Update count
    if (elements.modelCount) {
        elements.modelCount.textContent = `${models.length} modelo(s) carregado(s)`;
    }

    // If selected model wasn't found, try to set it
    if (selectedModel && !models.find(m => m.name === selectedModel)) {
        // Try to find by prefix (without tag)
        const match = models.find(m => m.name.startsWith(selectedModel.split(':')[0]));
        if (match) {
            select.value = match.name;
        }
    }
}

// ===== Load and populate models from Ollama =====
async function loadAndPopulateModels(url) {
    if (!url) {
        addLog('Informe a URL do servidor Ollama primeiro.', 'warning');
        return false;
    }

    addLog(`📡 Conectando a ${url} para listar modelos...`, 'info');
    elements.btnSalvarProvedor.disabled = true;
    if (elements.btnRecarregarModelos) elements.btnRecarregarModelos.disabled = true;

    try {
        const response = await sendMessage({ action: 'listModels', url });
        
        if (response && response.success && response.models) {
            const models = response.models;
            
            // Save models to storage
            await setStorage({ 
                ollamaUrl: url, 
                savedModels: models,
                ollamaModel: elements.ollamaModel.value
            });
            lastSavedUrl = url;

            populateModelSelect(models, elements.ollamaModel.value);
            addLog(`✅ Conectado! ${models.length} modelo(s) disponível(is).`, 'success');
            
            // If there's only one model, auto-select it
            if (models.length === 1) {
                elements.ollamaModel.value = models[0].name;
                addLog(`✅ Modelo "${models[0].name}" selecionado automaticamente.`, 'info');
            } else if (models.length > 0) {
                addLog('💡 Selecione um modelo no campo abaixo para continuar.', 'info');
            }

            return true;
        } else {
            addLog(`❌ Erro ao conectar: ${response?.error || 'Resposta inválida'}`, 'error');
            // Keep existing options if any
            return false;
        }
    } catch (err) {
        addLog(`❌ Erro ao comunicar com background: ${err.message}`, 'error');
        return false;
    } finally {
        elements.btnSalvarProvedor.disabled = false;
        if (elements.btnRecarregarModelos) elements.btnRecarregarModelos.disabled = false;
    }
}

// ===== Save provider (new function) =====
async function salvarProvedor() {
    const url = elements.ollamaUrl.value.trim();
    if (!url) {
        addLog('Por favor, informe a URL do servidor Ollama.', 'error');
        return;
    }

    // Validate URL format
    try {
        new URL(url);
    } catch {
        addLog('URL do Ollama inválida. Use o formato: http://localhost:11434', 'error');
        return;
    }

    addLog(`💾 Salvando provedor: ${url}...`, 'info');
    
    // Save URL and load models
    await saveSettings();
    await loadAndPopulateModels(url);
    
    addLog('✅ Provedor salvo com sucesso!', 'success');
}

// ===== Save settings =====
async function saveSettings() {
    try {
        const data = {
            tema: elements.tema.value,
            topicMode: elements.topicMode.value,
            ollamaUrl: elements.ollamaUrl.value,
            ollamaModel: elements.ollamaModel.value,
            waitTime: elements.waitTime.value,
            autoPublish: elements.autoPublish.checked,
            targetFacebook: elements.targetFacebook.checked,
            targetX: elements.targetX.checked,
            liveStreaming: elements.liveStreaming.checked,
            provider: currentProvider,
        };

        // OpenCodeGo settings
        if (elements.ocgApiKey) data.ocgApiKey = elements.ocgApiKey.value;
        if (elements.ocgApiUrl) data.ocgApiUrl = elements.ocgApiUrl.value;
        if (elements.ocgModel) data.ocgModel = elements.ocgModel.value;

        // Also save models if we have them stored
        const stored = await getStorage('savedModels');
        if (stored && stored.savedModels) {
            data.savedModels = stored.savedModels;
        }

        await setStorage(data);
    } catch (err) {
        console.warn('Erro ao salvar config:', err);
    }
}

function updateTopicModeUI() {
    const automatic = elements.topicMode?.value === 'trending';
    if (elements.manualTopicGroup) elements.manualTopicGroup.hidden = automatic;
    if (elements.automaticTopicInfo) elements.automaticTopicInfo.hidden = !automatic;
    if (elements.tema) elements.tema.disabled = automatic;
}

function updateScheduleUI() {
    const enabled = !!elements.scheduleEnabled?.checked;
    const fixed = elements.scheduleMode?.value === 'fixed';
    if (elements.scheduleSettings) elements.scheduleSettings.hidden = !enabled;
    if (elements.intervalScheduleGroup) elements.intervalScheduleGroup.hidden = fixed;
    if (elements.fixedScheduleGroup) elements.fixedScheduleGroup.hidden = !fixed;
}

function renderScheduleTimes() {
    if (!elements.scheduleTimes) return;
    elements.scheduleTimes.innerHTML = '';
    if (!scheduledTimes.length) {
        const empty = document.createElement('span');
        empty.className = 'model-count';
        empty.textContent = 'Nenhum horário adicionado.';
        elements.scheduleTimes.appendChild(empty);
        return;
    }
    scheduledTimes.forEach(time => {
        const chip = document.createElement('span');
        chip.className = 'schedule-time-chip';
        chip.textContent = time;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.dataset.time = time;
        remove.setAttribute('aria-label', `Remover horário ${time}`);
        remove.textContent = '×';
        chip.appendChild(remove);
        elements.scheduleTimes.appendChild(chip);
    });
}

function addScheduleTime() {
    const value = elements.scheduleTimeInput?.value;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value || '')) {
        setScheduleStatus('Informe um horário válido.', 'error');
        return;
    }
    scheduledTimes = [...new Set([...scheduledTimes, value])].sort();
    renderScheduleTimes();
}

function setScheduleStatus(message, type = '') {
    if (!elements.scheduleStatus) return;
    elements.scheduleStatus.textContent = message;
    elements.scheduleStatus.className = `schedule-status ${type}`.trim();
}

function formatNextRuns(nextRuns = []) {
    return nextRuns.slice(0, 5).map(timestamp => new Date(timestamp).toLocaleString('pt-BR', {
        weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
    })).join(' • ');
}

function showScheduleState(scheduleState) {
    if (!scheduleState?.enabled) {
        setScheduleStatus('Agendamento desativado.');
        return;
    }
    const next = formatNextRuns(scheduleState.nextRuns || []);
    setScheduleStatus(`${scheduleState.description || 'Agendamento ativo.'}${next ? ` Próximas execuções: ${next}` : ''}`, 'active');
}

async function refreshScheduleState() {
    try {
        const response = await sendMessage({ action: 'getScheduleState' });
        if (response?.success) showScheduleState(response);
    } catch (err) {
        setScheduleStatus(`Não foi possível consultar o agendamento: ${err.message}`, 'error');
    }
}

async function saveSchedule() {
    const enabled = !!elements.scheduleEnabled.checked;
    const mode = elements.scheduleMode.value;
    const intervalHours = parseInt(elements.scheduleInterval.value, 10) || 1;
    if (enabled && !elements.autoPublish.checked) {
        setScheduleStatus('Ative “Publicar automaticamente” para usar o agendamento.', 'error');
        return;
    }
    if (enabled && !elements.targetFacebook.checked && !elements.targetX.checked) {
        setScheduleStatus('Selecione Facebook, X/Twitter ou as duas redes.', 'error');
        return;
    }
    if (enabled && elements.topicMode.value === 'manual' && !elements.tema.value.trim()) {
        setScheduleStatus('Digite um tema ou escolha a busca automática de notícia em alta.', 'error');
        return;
    }
    if (enabled && mode === 'fixed' && !scheduledTimes.length) {
        setScheduleStatus('Adicione pelo menos um horário diário.', 'error');
        return;
    }

    await saveSettings();
    const schedule = { enabled, mode, intervalHours, times: [...scheduledTimes] };
    try {
        const response = await sendMessage({ action: 'updateSchedule', schedule });
        if (!response?.success) throw new Error(response?.error || 'Falha ao salvar agendamento');
        showScheduleState(response);
        addLog(enabled ? '✅ Agendamento automático salvo.' : '⏸ Agendamento automático desativado.', enabled ? 'success' : 'info');
    } catch (err) {
        setScheduleStatus(`Erro ao salvar agendamento: ${err.message}`, 'error');
    }
}

// ===== Test OpenCodeGo connection =====
async function testOpenCodeGo() {
    const apiKey = elements.ocgApiKey.value.trim();
    const apiUrl = elements.ocgApiUrl.value.trim() || 'https://opencode.ai/zen/go/v1';
    
    if (!apiKey) {
        addLog('Por favor, informe a API Key do OpenCodeGo.', 'error');
        return;
    }

    addLog(`🔍 Testando conexão com OpenCodeGo (${apiUrl})...`, 'info');
    setStatus('busy', 'Testando OpenCodeGo...');

    try {
        const response = await sendMessage({
            action: 'testOpenCodeGo',
            apiKey: apiKey,
            apiUrl: apiUrl,
            model: elements.ocgModel.value || 'deepseek-v4-flash',
        });

        if (response && response.success) {
            await saveSettings();
            addLog(`✅ Conexão bem-sucedida com OpenCodeGo!`, 'success');
            if (response.models && response.models.length > 0) {
                addLog(`📋 ${response.models.length} modelo(s) disponível(is):`, 'info');
                response.models.forEach(m => {
                    addLog(`   ● ${m.id || m.name}`, 'info');
                });
            }
            setStatus('idle', 'Conectado ✓');
            addLog('💡 OpenCodeGo configurado e funcionando.', 'info');
        } else {
            addLog(`❌ Falha na conexão: ${response?.error || 'Resposta inválida'}`, 'error');
            setStatus('error', 'Falha na conexão');
        }
    } catch (err) {
        addLog(`❌ Erro ao testar OpenCodeGo: ${err.message}`, 'error');
        setStatus('error', 'Erro no teste');
    }
}

// ===== Toggle API Key visibility =====
function toggleApiKey() {
    if (!elements.ocgApiKey || !elements.btnToggleApiKey) return;
    const input = elements.ocgApiKey;
    const btn = elements.btnToggleApiKey;
    if (input.type === 'password') {
        input.type = 'text';
        btn.textContent = '🙈';
    } else {
        input.type = 'password';
        btn.textContent = '👁';
    }
}

// ===== Add log entry =====
function addLog(message, type = 'info') {
    const logEntry = document.createElement('div');
    logEntry.className = 'log-entry';

    const time = new Date().toLocaleTimeString('pt-BR', { hour12: false });
    logEntry.innerHTML = `<span class="log-time">[${time}]</span> <span class="log-${type}">${escapeHtml(message)}</span>`;

    elements.logsContainer.appendChild(logEntry);
    elements.logsContainer.scrollTop = elements.logsContainer.scrollHeight;

    // Remove empty state if present
    const empty = elements.logsContainer.querySelector('.log-empty');
    if (empty) empty.remove();
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// ===== Update progress =====
function updateProgress(percent, step) {
    elements.progressFill.style.width = `${Math.min(100, Math.max(0, percent))}%`;
    elements.progressText.textContent = `${Math.round(percent)}%`;
    if (step) elements.stepText.textContent = step;
}

// ===== Update status =====
function setStatus(state, text) {
    elements.statusDot.className = 'status-dot ' + state;
    elements.statusText.textContent = text;
}

// ===== Toggle UI for running state =====
function setRunning(running) {
    isRunning = running;
    elements.btnIniciar.disabled = running;
    elements.btnParar.disabled = !running;
    elements.tema.disabled = running;
    elements.ollamaUrl.disabled = running;
    elements.ollamaModel.disabled = running;
    elements.waitTime.disabled = running;
    elements.autoPublish.disabled = running;
    if (elements.targetFacebook) elements.targetFacebook.disabled = running;
    if (elements.targetX) elements.targetX.disabled = running;
    if (elements.liveStreaming) elements.liveStreaming.disabled = running;
    elements.btnSalvarProvedor.disabled = running;
    if (elements.btnRecarregarModelos) elements.btnRecarregarModelos.disabled = running;

    if (running) {
        setStatus('busy', 'Executando...');
    } else {
        setStatus('idle', 'Pronto');
        updateTopicModeUI();
    }
}

// ===== Start automation =====
async function startAutomation() {
    const tema = elements.tema.value.trim();
    const topicMode = elements.topicMode.value || 'manual';
    if (topicMode === 'manual' && !tema) {
        addLog('Por favor, digite um tema para a notícia.', 'error');
        return;
    }
    if (!elements.targetFacebook.checked && !elements.targetX.checked) {
        addLog('Selecione pelo menos uma rede social para publicar.', 'error');
        return;
    }

    // Validate based on provider
    let model;
    let configOverrides = {};

    if (currentProvider === 'opencodego') {
        const apiKey = elements.ocgApiKey.value.trim();
        if (!apiKey) {
            addLog('Por favor, informe a API Key do OpenCodeGo.', 'error');
            return;
        }
        model = elements.ocgModel.value;
        if (!model) {
            addLog('Por favor, selecione um modelo OpenCodeGo.', 'error');
            return;
        }
        configOverrides = {
            provider: 'opencodego',
            apiKey: apiKey,
            apiUrl: elements.ocgApiUrl.value.trim() || 'https://opencode.ai/zen/go/v1',
            model: model,
        };
    } else {
        model = elements.ollamaModel.value;
        if (!model) {
            addLog('Por favor, selecione um modelo Ollama.', 'error');
            return;
        }
        configOverrides = {
            provider: 'ollama',
            ollamaUrl: elements.ollamaUrl.value,
            ollamaModel: model,
        };
    }

    await saveSettings();
    setRunning(true);
    addLog('🚀 Iniciando automação...', 'step');

    // Clean logs when starting new automation
    const empty = elements.logsContainer.querySelector('.log-empty');
    if (empty) elements.logsContainer.innerHTML = '';

    try {
        const response = await sendMessage({
            action: 'startAutomation',
            config: {
                tema,
                topicMode,
                trigger: 'manual',
                ...configOverrides,
                waitTime: parseInt(elements.waitTime.value) || 240,
                autoPublish: elements.autoPublish.checked,
                targetFacebook: elements.targetFacebook.checked,
                targetX: elements.targetX.checked,
                liveStreaming: elements.liveStreaming.checked,
            }
        });

        if (response && response.success) {
            addLog('✅ Automação iniciada. Acompanhe as etapas abaixo.', 'success');
            setStatus('busy', 'Executando...');
        } else {
            addLog(`❌ Erro: ${response?.error || 'Falha na automação'}`, 'error');
            setStatus('error', 'Erro');
        }
    } catch (err) {
        addLog(`❌ Erro ao comunicar com background: ${err.message}`, 'error');
        setStatus('error', 'Erro de comunicação');
    }
}

// ===== Stop automation =====
async function stopAutomation() {
    try {
        await sendMessage({ action: 'stopAutomation' });
        addLog('⏹ Automação interrompida pelo usuário.', 'warning');
        setRunning(false);
        setStatus('idle', 'Interrompido');
    } catch (err) {
        console.warn('Erro ao parar:', err);
    }
}

async function exportRealLog() {
    try {
        const response = await sendMessage({ action: 'exportLog' });
        if (!response?.success) throw new Error(response?.error || 'Falha ao exportar');
        addLog('💾 Log real exportado para Downloads/AutoNews-Logs', 'success');
    } catch (err) {
        addLog(`❌ Erro ao exportar log: ${err.message}`, 'error');
    }
}

async function saveHumanFeedback(approved) {
    try {
        const response = await sendMessage({
            action: 'saveFeedback',
            approved,
            note: elements.feedbackNote?.value?.trim() || ''
        });
        if (!response?.success) throw new Error(response?.error || 'Falha ao salvar feedback');
        elements.feedbackStatus.textContent = approved
            ? '✅ Processo aprovado e salvo para treinamento.'
            : '❌ Processo reprovado e salvo para correção.';
        elements.feedbackStatus.className = approved ? 'feedback-approved' : 'feedback-rejected';
    } catch (err) {
        elements.feedbackStatus.textContent = `Erro: ${err.message}`;
    }
}

// ===== Clear logs =====
function clearLogs() {
    elements.logsContainer.innerHTML = '<div class="log-empty">Nenhum log ainda. Inicie a automação para ver as etapas.</div>';
    updateProgress(0, 'Aguardando início...');
}

// ===== Quick actions =====
function openUrl(url) {
    chrome.tabs.create({ url });
}

// ===== Test Ollama connection =====
async function testOllama() {
    const url = elements.ollamaUrl.value.trim() || 'http://localhost:11434';

    addLog(`🔍 Testando conexão com Ollama em ${url}...`, 'info');
    setStatus('busy', 'Testando Ollama...');

    // Step 1: list models (GET /api/tags) to check connectivity
    try {
        const response = await sendMessage({ action: 'listModels', url });

        if (response && response.success && response.models) {
            addLog(`✅ Conexão bem-sucedida com ${url}`, 'success');
            addLog(`📋 ${response.models.length} modelo(s) disponível(is):`, 'info');
            
            // Show each model in log
            response.models.forEach(m => {
                const sizeMB = m.size ? ` (${(m.size / 1024 / 1024).toFixed(0)} MB)` : '';
                addLog(`   ● ${m.name}${sizeMB}`, 'info');
            });

            // Update select with models
            populateModelSelect(response.models, elements.ollamaModel.value);
            
            // Save models to storage
            await setStorage({ 
                ollamaUrl: url, 
                savedModels: response.models
            });
            
            setStatus('idle', 'Conectado ✓');
            addLog('💡 Use "Recarregar" para atualizar ou escolha outro modelo.', 'info');
        } else {
            addLog(`❌ Falha na conexão: ${response?.error || 'Nenhuma resposta'}`, 'error');
            setStatus('error', 'Falha na conexão');
        }
    } catch (err) {
        addLog(`❌ Erro ao testar Ollama: ${err.message}`, 'error');
        setStatus('error', 'Erro no teste');
    }
}

// ===== Listener for log events from background =====
function setupBackgroundListeners() {
    onMessage((message) => {
        switch (message.action) {
            case 'automationStarted':
                setRunning(true);
                setStatus('busy', message.trigger?.startsWith('scheduled') ? 'Executando agendamento...' : 'Executando...');
                break;
            case 'log':
                if (message.message) addLog(message.message, message.type || 'info');
                break;
            case 'progress':
                if (message.percent !== undefined) updateProgress(message.percent, message.step);
                break;
            case 'status':
                if (message.state && message.text) setStatus(message.state, message.text);
                break;
            case 'error':
                if (message.message) addLog(message.message, 'error');
                setRunning(false);
                setStatus('error', 'Erro');
                break;
            case 'complete':
                addLog(message.message || '✅ Automação concluída!', 'success');
                setRunning(false);
                setStatus('idle', 'Concluído');
                break;
            case 'publicationResult':
                updatePublicationLink(message.platform, message.url, message.verified, message.skipped);
                break;
            case 'scheduleState':
                showScheduleState(message.scheduleState);
                break;
        }
    });
}

// ===== Event Listeners =====
elements.btnIniciar.addEventListener('click', startAutomation);
elements.btnParar.addEventListener('click', stopAutomation);
elements.btnLimparLogs.addEventListener('click', clearLogs);
elements.btnAbrirFacebook.addEventListener('click', () => openUrl('https://www.facebook.com'));
elements.btnAbrirX.addEventListener('click', () => openUrl('https://x.com'));
elements.btnAbrirChatGPT.addEventListener('click', () => openUrl('https://chatgpt.com'));
elements.btnTestarOllama.addEventListener('click', testOllama);
if (elements.btnExportarLog) elements.btnExportarLog.addEventListener('click', exportRealLog);
if (elements.btnApprove) elements.btnApprove.addEventListener('click', () => saveHumanFeedback(true));
if (elements.btnReject) elements.btnReject.addEventListener('click', () => saveHumanFeedback(false));
if (elements.topicMode) elements.topicMode.addEventListener('change', () => {
    updateTopicModeUI();
    saveSettings();
});
if (elements.scheduleEnabled) elements.scheduleEnabled.addEventListener('change', updateScheduleUI);
if (elements.scheduleMode) elements.scheduleMode.addEventListener('change', updateScheduleUI);
if (elements.btnAddScheduleTime) elements.btnAddScheduleTime.addEventListener('click', addScheduleTime);
if (elements.scheduleTimes) elements.scheduleTimes.addEventListener('click', event => {
    const button = event.target.closest('button[data-time]');
    if (!button) return;
    scheduledTimes = scheduledTimes.filter(time => time !== button.dataset.time);
    renderScheduleTimes();
});
if (elements.btnSaveSchedule) elements.btnSaveSchedule.addEventListener('click', saveSchedule);

// Provider tabs
if (elements.tabOllama) {
    elements.tabOllama.addEventListener('click', () => switchProvider('ollama'));
}
if (elements.tabOpenCodeGo) {
    elements.tabOpenCodeGo.addEventListener('click', () => switchProvider('opencodego'));
}

// OpenCodeGo buttons
if (elements.btnToggleApiKey) {
    elements.btnToggleApiKey.addEventListener('click', toggleApiKey);
}
if (elements.btnTestarOpenCodeGo) {
    elements.btnTestarOpenCodeGo.addEventListener('click', testOpenCodeGo);
}
if (elements.ocgModel) {
    elements.ocgModel.addEventListener('change', () => {
        updateOpenCodeGoCredit();
        saveSettings();
    });
}

// Ollama buttons
if (elements.btnSalvarProvedor) {
    elements.btnSalvarProvedor.addEventListener('click', salvarProvedor);
}
if (elements.btnRecarregarModelos) {
    elements.btnRecarregarModelos.addEventListener('click', () => {
        const url = elements.ollamaUrl.value.trim();
        if (url) {
            loadAndPopulateModels(url);
        } else {
            addLog('Informe a URL do servidor Ollama primeiro.', 'warning');
        }
    });
}

// Auto-save settings on change
['tema', 'waitTime', 'autoPublish', 'targetFacebook', 'targetX', 'liveStreaming'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', saveSettings);
});

if (elements.ollamaModel) {
    elements.ollamaModel.addEventListener('change', saveSettings);
}
if (elements.ocgApiKey) {
    elements.ocgApiKey.addEventListener('change', saveSettings);
}
if (elements.ocgApiUrl) {
    elements.ocgApiUrl.addEventListener('change', saveSettings);
}

// ===== Init =====
document.addEventListener('DOMContentLoaded', async () => {
    // Populate OpenCodeGo models immediately
    populateOpenCodeGoModels('deepseek-v4-flash');
    elements.ocgModel.value = 'deepseek-v4-flash';
    updateOpenCodeGoCredit();

    await loadSettings();
    setupBackgroundListeners();
    const savedResults = await getStorage('publicationResults');
    if (savedResults?.publicationResults) {
        updatePublicationLink('facebook', savedResults.publicationResults.facebook, !!savedResults.publicationResults.facebook);
        updatePublicationLink('x', savedResults.publicationResults.x, !!savedResults.publicationResults.x);
    }

    // Ensure OpenCodeGo models are populated (may have been overwritten)
    populateOpenCodeGoModels(elements.ocgModel.value || 'deepseek-v4-flash');
    updateOpenCodeGoCredit();

    // Set provider tab
    switchProvider(currentProvider);

    // Check if already running
    try {
        const state = await sendMessage({ action: 'getState' });
        if (elements.extensionVersion) elements.extensionVersion.textContent = `v${state?.version || chrome.runtime.getManifest().version}`;
        if (state?.publicationLinks) {
            updatePublicationLink('facebook', state.publicationLinks.facebook, !!state.publicationLinks.facebook);
            updatePublicationLink('x', state.publicationLinks.x, !!state.publicationLinks.x);
        }
        if (state && state.running) {
            setRunning(true);
            addLog('⚠ Automação já estava em execução. Recuperando logs...', 'warning');
        }
    } catch (err) {
        console.warn('Erro ao verificar estado:', err);
    }
});
