
function getProviderDisplayName(provider) {
    if (provider === 'deepseek') return 'DeepSeek';
    if (provider === 'zhipu') return 'Zhipu AI (GLM)';
    if (provider === 'openai') return 'ChatGPT';
    if (provider === 'anthropic') return 'Claude';
    return 'Gemini';
}
/**
 * app.js — điểm khởi tạo (bootstrap), gắn sự kiện (event listeners) và các hàm điều phối
 * (logic functions) nối UI (components.js), dữ liệu (data.js) và AI (ai.js) lại với nhau.
 * Không chứa logic hiển thị HTML trực tiếp — việc đó thuộc về `UI` trong components.js.
 */

let currentMemberId = null;
let currentRecords = [];
let deferredPrompt;
let cropper = null;

// Cấu hình worker cho pdf.js (dùng để tách từng trang PDF thành ảnh trước khi gửi AI đọc —
// xem trong xử lý #record-image-input bên dưới). Đặt ở đây (file .js ngoài, cùng gốc 'self')
// thay vì <script> nội tuyến trong index.html, vì Content-Security-Policy của trang không cho
// phép chạy script nội tuyến — đặt bằng script nội tuyến sẽ bị trình duyệt âm thầm chặn.
if (typeof pdfjsLib !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'js/vendor/pdf.worker.min.js';
}

/**
 * Hiển thị một thông báo nhỏ, không chặn thao tác (toast), tự biến mất sau vài giây.
 * Dùng cho các phản hồi mang tính thông tin (vd: "Đã lưu cài đặt") thay vì alert() gây gián
 * đoạn trải nghiệm. Các xác nhận hành động phá hủy dữ liệu vẫn dùng confirm()/alert() như cũ
 * để đảm bảo người dùng phải chủ động đọc và xác nhận trước khi tiếp tục.
 * @param {string} message
 * @param {'success'|'error'} [type='success']
 */
function showToast(message, type = 'success', durationMs = 3200) {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        container.setAttribute('aria-live', 'polite');
        document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = `app-toast app-toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);

    // Cho phép animation vào rồi mới thêm class hiển thị (giúp transition CSS chạy mượt)
    requestAnimationFrame(() => toast.classList.add('show'));

    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
    }, durationMs);
}
window.showConfirm = function(message) {
    return new Promise((resolve) => {
        let modal = document.getElementById('modal-custom-confirm');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'modal-custom-confirm';
            modal.className = 'modal-overlay hidden';
            modal.style.zIndex = '100000';
            modal.style.background = 'rgba(0,0,0,0.5)';
            modal.style.display = 'flex';
            modal.innerHTML = `
                <div class="modal-content neumorphic-modal" style="max-width: 350px; width: 90%; text-align: center; border: 1px solid rgba(0,0,0,0.05); border-radius: 16px; margin: auto;">
                    <div style="margin-bottom: 20px;">
                        <span class="material-symbols-rounded" style="font-size: 48px; color: #f59e0b; margin-bottom: 10px; display: block;">warning</span>
                        <h3 style="margin: 0 0 10px 0; color: var(--text-dark); font-size: 18px;">Xác nhận</h3>
                        <p id="custom-confirm-message" style="margin: 0; color: var(--text-muted); font-size: 14px; line-height: 1.5;"></p>
                    </div>
                    <div style="display: flex; gap: 10px;">
                        <button id="btn-custom-confirm-cancel" class="secondary-btn neumorphic-btn" style="flex: 1; padding: 12px; font-weight: 600;">Hủy bỏ</button>
                        <button id="btn-custom-confirm-ok" class="primary-btn neumorphic-btn" style="flex: 1; padding: 12px; font-weight: 600; background: #e11d48; color: white;">Đồng ý</button>
                    </div>
                </div>
            `;
            document.body.appendChild(modal);
        }
        
        document.getElementById('custom-confirm-message').innerText = message;
        modal.classList.remove('hidden');
        
        const btnCancel = document.getElementById('btn-custom-confirm-cancel');
        const btnOk = document.getElementById('btn-custom-confirm-ok');
        
        const newBtnCancel = btnCancel.cloneNode(true);
        const newBtnOk = btnOk.cloneNode(true);
        btnCancel.replaceWith(newBtnCancel);
        btnOk.replaceWith(newBtnOk);
        
        newBtnCancel.addEventListener('click', () => {
            modal.classList.add('hidden');
            resolve(false);
        });
        
        newBtnOk.addEventListener('click', () => {
            modal.classList.add('hidden');
            resolve(true);
        });
    });
};


// ==================== KHÓA MÀN HÌNH BẰNG MÃ PIN ====================
// Đây là một lớp khóa GIAO DIỆN nhằm tránh người khác vô tình xem được hồ sơ khi
// cầm/mượn thiết bị của bạn — KHÔNG mã hóa dữ liệu (xem ghi chú trong js/data.js).

/** Đồng bộ giao diện phần "Khóa PIN" trong Cài đặt + hiện/ẩn nút khóa nhanh trên header. */
function updatePinUIState() {
    const settings = DataManager.getSettings();
    const pinOn = !!(settings.pinEnabled && settings.pinHash);

    const statusOn = document.getElementById('pin-status-on');
    const statusOff = document.getElementById('pin-status-off');
    if (statusOn) statusOn.classList.toggle('hidden', !pinOn);
    if (statusOff) statusOff.classList.toggle('hidden', pinOn);


}



function showLockScreen() {
    const lockScreen = document.getElementById('lock-screen');
    lockScreen.classList.remove('hidden');
    document.getElementById('unlock-error').classList.add('hidden');
    const input = document.getElementById('input-unlock-pin');
    input.value = '';
    
    setTimeout(() => input.focus(), 50);
}

/** Ẩn màn hình khóa và tiếp tục các bước khởi tạo vốn bị trì hoãn khi app đang khóa. */
function unlockApp() {
    document.getElementById('lock-screen').classList.add('hidden');
    checkReminders();
    checkBackupReminder();
}

function showPinSetupForm() {
    const settings = DataManager.getSettings();
    const isChange = !!(settings.pinEnabled && settings.pinHash);
    const groupOldPin = document.getElementById('group-old-pin');
    if (groupOldPin) groupOldPin.classList.toggle('hidden', !isChange);
    
    document.getElementById('pin-setup-form').classList.remove('hidden');
    document.getElementById('input-old-pin').value = '';
    document.getElementById('input-new-pin').value = '';
    document.getElementById('input-confirm-pin').value = '';
    
    if (isChange) {
        setTimeout(() => document.getElementById('input-old-pin').focus(), 50);
    } else {
        setTimeout(() => document.getElementById('input-new-pin').focus(), 50);
    }
}

function hidePinSetupForm() {
    document.getElementById('pin-setup-form').classList.add('hidden');
}

function setupPinLockListeners() {
    document.getElementById('form-unlock').addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = document.getElementById('input-unlock-pin');
        const pin = input.value.trim();
        const errorEl = document.getElementById('unlock-error');
        try {
            if (await DataManager.verifyPin(pin)) {
                unlockApp();
            } else {
                errorEl.classList.remove('hidden');
                input.value = '';
                input.focus();
            }
        } catch (err) {
            alert(err.message);
        }
    });

    document.getElementById('btn-forgot-pin-reset').addEventListener('click', () => {
        if (confirm('CẢNH BÁO NGUY HIỂM: Hành động này sẽ XÓA TOÀN BỘ dữ liệu hồ sơ bệnh án đang lưu trên máy này để khôi phục cài đặt gốc, giúp bạn vào lại ứng dụng. Bạn có chắc chắn muốn xóa mọi thứ không?')) {
            if (confirm('Đây là xác nhận cuối cùng. Mọi dữ liệu sẽ bị xóa VĨNH VIỄN và không thể khôi phục. Bạn vẫn muốn tiếp tục?')) {
                localStorage.clear();
                if (window.indexedDB) {
                    if (ImageStore.db) {
                        try { ImageStore.db.close(); } catch (e) {}
                        ImageStore.db = null;
                    }
                    indexedDB.deleteDatabase(ImageStore.dbName);
                }
                alert('Đã xóa toàn bộ dữ liệu. Ứng dụng sẽ khởi động lại.');
                window.location.reload();
            }
        }
    });

    document.getElementById('btn-enable-pin').addEventListener('click', () => showPinSetupForm());
    document.getElementById('btn-change-pin').addEventListener('click', () => showPinSetupForm());
    document.getElementById('btn-cancel-pin-setup').addEventListener('click', () => hidePinSetupForm());

    document.getElementById('btn-save-pin').addEventListener('click', async () => {
        const settings = DataManager.getSettings();
        const isChange = !!(settings.pinEnabled && settings.pinHash);
        
        if (isChange) {
            const oldPin = document.getElementById('input-old-pin').value.trim();
            let oldOk = false;
            try { oldOk = await DataManager.verifyPin(oldPin); } catch (err) { alert(err.message); return; }
            if (!oldOk) {
                alert('Mã PIN cũ không chính xác!');
                return;
            }
        }
        
        const pin = document.getElementById('input-new-pin').value.trim();
        const confirmPin = document.getElementById('input-confirm-pin').value.trim();

        if (!/^\d{4,6}$/.test(pin)) {
            alert('Mã PIN phải gồm 4-6 chữ số.');
            return;
        }
        if (pin !== confirmPin) {
            alert('Hai mã PIN nhập vào không khớp. Vui lòng thử lại.');
            return;
        }
        try {
            const hash = await DataManager.hashPin(pin);
            DataManager.saveSettings({ pinEnabled: true, pinHash: hash });
            hidePinSetupForm();
            updatePinUIState();
            showToast('Đã lưu mã PIN thành công.');
        } catch (err) {
            alert(err.message);
        }
    });

    document.getElementById('btn-disable-pin').addEventListener('click', async () => {
        if (await window.showConfirm('Tắt khóa PIN? Ứng dụng sẽ mở trực tiếp mà không cần nhập mã PIN nữa. (Mã PIN vẫn sẽ được dùng để xác nhận bảo mật khi xoá dữ liệu).')) {
            DataManager.saveSettings({ pinEnabled: false });
            updatePinUIState();
            showToast('Đã tắt yêu cầu mã PIN khi mở ứng dụng.');
        }
    });

    document.getElementById('form-forced-pin-setup').addEventListener('submit', async (e) => {
        e.preventDefault();
        const pin = document.getElementById('input-forced-pin').value.trim();
        const confirmPin = document.getElementById('input-forced-confirm-pin').value.trim();
        const errorEl = document.getElementById('forced-pin-error');
        
        if (!/^\d{4,6}$/.test(pin)) {
            errorEl.innerText = 'Mã PIN phải gồm từ 4 đến 6 chữ số.';
            errorEl.classList.remove('hidden');
            return;
        }
        if (pin !== confirmPin) {
            errorEl.innerText = 'Hai mã PIN không khớp.';
            errorEl.classList.remove('hidden');
            return;
        }
        
        try {
            const hash = await DataManager.hashPin(pin);
            DataManager.saveSettings({ pinEnabled: true, pinHash: hash });
            updatePinUIState();
            showToast('Đã tạo mã PIN thành công.');
            if (typeof OnboardingWizard !== 'undefined') {
                OnboardingWizard.goToStep(4);
            } else {
                document.getElementById('forced-pin-setup-screen').classList.add('hidden');
                checkReminders();
                checkBackupReminder();
            }
        } catch (err) {
            alert(err.message);
        }
    });


}


/**
 * Hộp thoại chọn nội dung sao lưu/chia sẻ: dữ liệu hồ sơ / cài đặt / API Key & PIN.
 * @returns {Promise<{data:boolean,settings:boolean,apiKeys:boolean}|null>} null nếu người dùng hủy
 */
function askBackupOptions() {
    return new Promise((resolve) => {
        const modal = document.getElementById('modal-backup-options');
        if (!modal) { resolve({ data: true, settings: true, apiKeys: false }); return; }
        const chkData = document.getElementById('chk-backup-data');
        const chkSettings = document.getElementById('chk-backup-settings');
        const chkKeys = document.getElementById('chk-backup-apikeys');
        const warn = document.getElementById('backup-options-warning');
        const err = document.getElementById('backup-options-error');
        const ok = document.getElementById('btn-backup-options-ok');
        const cancel = document.getElementById('btn-backup-options-cancel');

        const saved = DataManager.getSettings().backupOptions || { data: true, settings: true, apiKeys: false };
        chkData.checked = !!saved.data;
        chkSettings.checked = !!saved.settings;
        chkKeys.checked = !!saved.apiKeys;

        const refresh = () => {
            warn.classList.toggle('hidden', !chkKeys.checked);
            err.classList.add('hidden');
        };
        const finish = (value) => {
            modal.classList.add('hidden');
            chkData.onchange = chkSettings.onchange = chkKeys.onchange = null;
            ok.onclick = cancel.onclick = null;
            resolve(value);
        };
        chkData.onchange = chkSettings.onchange = chkKeys.onchange = refresh;
        cancel.onclick = () => finish(null);
        ok.onclick = () => {
            const opts = { data: chkData.checked, settings: chkSettings.checked, apiKeys: chkKeys.checked };
            if (!opts.data && !opts.settings && !opts.apiKeys) {
                err.classList.remove('hidden');
                return;
            }
            DataManager.saveSettings({ backupOptions: opts });
            finish(opts);
        };
        refresh();
        modal.classList.remove('hidden');
        ok.focus();
    });
}

/** Mô tả ngắn nội dung đã sao lưu, dùng trong thông báo. */
function describeBackupOptions(o) {
    const parts = [];
    if (o.data) parts.push('dữ liệu hồ sơ');
    if (o.settings) parts.push('cài đặt');
    if (o.apiKeys) parts.push('API Key & PIN');
    return parts.join(', ');
}

// Giờ uống thuốc mặc định theo buổi; người dùng sửa lại trong Cài đặt > Giờ uống thuốc.
const MED_TIME_FIELDS = [
    { key: 'medTimeMorning', input: 'input-med-time-morning', def: '08:00' },
    { key: 'medTimeNoon', input: 'input-med-time-noon', def: '12:00' },
    { key: 'medTimeAfternoon', input: 'input-med-time-afternoon', def: '16:00' },
    { key: 'medTimeEvening', input: 'input-med-time-evening', def: '20:00' }
];
function fillMedTimeInputs(settings) {
    MED_TIME_FIELDS.forEach(f => {
        const el = document.getElementById(f.input);
        if (el) el.value = (settings && settings[f.key]) || f.def;
    });
}
function collectMedTimes() {
    const out = {};
    MED_TIME_FIELDS.forEach(f => {
        const el = document.getElementById(f.input);
        out[f.key] = (el && /^\d{2}:\d{2}$/.test(el.value)) ? el.value : f.def;
    });
    return out;
}

// Cấu hình nhanh theo quốc gia (dùng ở màn hình hướng dẫn lần đầu): đặt quốc gia và để mọi tác vụ ở chế độ Tự động.
function applyAiRegionPreset(region) {
    DataManager.saveSettings({
        aiRegion: region,
        aiTasks: { ocr: 'auto', assessment: 'auto', search: 'auto', trend: 'auto', chat: 'auto' }
    });
    AISettingsUI.render();
    const wizOcr = document.getElementById('wizard-select-ocr');
    const wizAssessment = document.getElementById('wizard-select-assessment');
    if (wizOcr) wizOcr.value = DataManager.getProviderOcr();
    if (wizAssessment) wizAssessment.value = DataManager.getProviderAssessment();
}
function applyGooglePresetConfig() { applyAiRegionPreset('vn'); }
function applyChinaPresetConfig() { applyAiRegionPreset('cn'); }

const OnboardingWizard = {
    currentStep: 1,
    totalSteps: 5,
    _bound: false,

    init() {
        if (this._bound) return;
        this._bound = true;
        this.bindEvents();
    },

    bindEvents() {
        // Step 1: Language selection cards
        document.querySelectorAll('.wizard-lang-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const lang = btn.getAttribute('data-lang');
                if (typeof I18n !== 'undefined' && I18n.setLanguage) {
                    I18n.setLanguage(lang);
                }
                this.updateLanguageCards(lang);
                // Chọn ngôn ngữ xong tự sang bước 2 (trễ ngắn để người dùng thấy thẻ vừa chọn)
                clearTimeout(this._langAdvanceTimer);
                this._langAdvanceTimer = setTimeout(() => {
                    if (this.currentStep === 1) this.goToStep(2);
                }, 350);
            });
        });

        // Step 2: PWA Install & Navigation
        const pwaBtn = document.getElementById('btn-wizard-pwa-install');
        if (pwaBtn) {
            pwaBtn.addEventListener('click', async () => {
                if (typeof deferredPrompt !== 'undefined' && deferredPrompt) {
                    deferredPrompt.prompt();
                    const choice = await deferredPrompt.userChoice;
                    if (choice && choice.outcome === 'accepted') {
                        showToast('Đang cài đặt ứng dụng vào máy...');
                    }
                    deferredPrompt = null;
                } else {
                    showToast('Vui lòng làm theo hướng dẫn Safari hoặc Chrome bên dưới để thêm vào màn hình chính.');
                }
            });
        }
        const prev2 = document.getElementById('btn-wizard-prev-2');
        if (prev2) prev2.addEventListener('click', () => this.goToStep(1));
        const next2 = document.getElementById('btn-wizard-next-2');
        if (next2) next2.addEventListener('click', () => this.goToStep(3));

        // Step 3: PIN Setup - Back button & skip if existing
        const prev3 = document.getElementById('btn-wizard-prev-3');
        if (prev3) prev3.addEventListener('click', () => this.goToStep(2));

        const skipPinBtn = document.getElementById('btn-wizard-skip-pin');
        if (skipPinBtn) {
            skipPinBtn.addEventListener('click', () => {
                this.goToStep(4);
            });
        }

        // Step 4: AI Setup & Global/China Presets
        const googleBtn = document.getElementById('btn-wizard-enable-google-ai');
        if (googleBtn) {
            googleBtn.addEventListener('click', () => {
                applyGooglePresetConfig();
                const statusEl = document.getElementById('wizard-google-ai-status');
                const chinaStatusEl = document.getElementById('wizard-china-ai-status');
                if (statusEl) statusEl.classList.remove('hidden');
                if (chinaStatusEl) chinaStatusEl.classList.add('hidden');
                showToast('Đã chuyển toàn bộ dịch vụ AI sang Google Gemini (Flash 3.0)!', 'success');
            });
        }

        const chinaBtn = document.getElementById('btn-wizard-enable-china-ai');
        if (chinaBtn) {
            chinaBtn.addEventListener('click', () => {
                applyChinaPresetConfig();
                const statusEl = document.getElementById('wizard-china-ai-status');
                const googleStatusEl = document.getElementById('wizard-google-ai-status');
                if (statusEl) statusEl.classList.remove('hidden');
                if (googleStatusEl) googleStatusEl.classList.add('hidden');
                showToast('Đã kích hoạt Zhipu AI & DeepSeek cho người dùng Trung Quốc!');
            });
        }

        // Step 4: Save individual API keys
        const bindWizardKeySave = (btnId, inputId, provider, slot, label) => {
            const btn = document.getElementById(btnId);
            if (!btn) return;
            btn.addEventListener('click', () => {
                const keyInput = document.getElementById(inputId);
                const key = keyInput ? keyInput.value.trim() : '';
                if (key) {
                    DataManager.saveSettings(AIConfig.keyPatch(provider, slot, key));
                    AISettingsUI.render();
                    showToast(`Đã lưu ${label} API Key!`);
                }
            });
        };
        bindWizardKeySave('btn-wizard-save-gemini-key', 'wizard-input-gemini-key', 'gemini', 'free', 'Google Gemini');
        bindWizardKeySave('btn-wizard-save-openai-key', 'wizard-input-openai-key', 'openai', 'paid', 'OpenAI');
        bindWizardKeySave('btn-wizard-save-zhipu-key', 'wizard-input-zhipu-key', 'zhipu', 'free', 'Zhipu AI');
        bindWizardKeySave('btn-wizard-save-deepseek-key', 'wizard-input-deepseek-key', 'deepseek', 'paid', 'DeepSeek');

        // Step 4: Activity assignment dropdowns
        const wizOcr = document.getElementById('wizard-select-ocr');
        if (wizOcr) {
            wizOcr.addEventListener('change', () => {
                AIConfig.setTaskProvider('ocr', wizOcr.value);
                AISettingsUI.render();
                showToast('Đã cập nhật AI Quét ảnh (OCR)!');
            });
        }

        const wizAssessment = document.getElementById('wizard-select-assessment');
        if (wizAssessment) {
            wizAssessment.addEventListener('change', () => {
                const val = wizAssessment.value;
                ['assessment', 'search', 'trend', 'chat'].forEach(t => AIConfig.setTaskProvider(t, val));
                AISettingsUI.render();
                showToast('Đã cập nhật AI Phân tích bệnh án & Tư vấn!');
            });
        }

        const skipAiBtn = document.getElementById('btn-wizard-skip-ai');
        if (skipAiBtn) skipAiBtn.addEventListener('click', () => this.goToStep(5));

        const prev4 = document.getElementById('btn-wizard-prev-4');
        if (prev4) prev4.addEventListener('click', () => this.goToStep(3));

        const next4 = document.getElementById('btn-wizard-next-4');
        if (next4) next4.addEventListener('click', () => this.goToStep(5));

        // Step 5: Ready & Finish
        const prev5 = document.getElementById('btn-wizard-prev-5');
        if (prev5) prev5.addEventListener('click', () => this.goToStep(4));

        const finishBtn = document.getElementById('btn-wizard-finish');
        if (finishBtn) {
            finishBtn.addEventListener('click', () => {
                localStorage.setItem('onboarding_completed', 'true');
                const screen = document.getElementById('forced-pin-setup-screen');
                if (screen) screen.classList.add('hidden');
                showToast('Chào mừng bạn đến với Health Care!');
                checkReminders();
                checkBackupReminder();
            });
        }

        // Global Skip All buttons
        document.querySelectorAll('.btn-wizard-skip-all').forEach(btn => {
            btn.addEventListener('click', () => this.skipAll());
        });

        // Reopen onboarding button in Settings
        const reopenBtn = document.getElementById('btn-reopen-onboarding');
        if (reopenBtn) {
            reopenBtn.addEventListener('click', () => {
                const modalSettings = document.getElementById('modal-settings');
                if (modalSettings) modalSettings.classList.add('hidden');
                this.open(1);
            });
        }
    },

    updateLanguageCards(selectedLang) {
        document.querySelectorAll('.wizard-lang-btn').forEach(b => {
            const l = b.getAttribute('data-lang');
            if (l === selectedLang) {
                b.style.borderColor = 'var(--primary-blue)';
                b.style.background = 'rgba(37, 99, 235, 0.08)';
            } else {
                b.style.borderColor = 'rgba(0,0,0,0.1)';
                b.style.background = 'var(--bg-card)';
            }
        });
    },

    goToStep(step) {
        this.currentStep = step;
        for (let i = 1; i <= this.totalSteps; i++) {
            const pane = document.getElementById(`wizard-pane-${i}`);
            if (pane) {
                if (i === step) pane.classList.remove('hidden');
                else pane.classList.add('hidden');
            }
        }

        // Update progress dots
        document.querySelectorAll('.wizard-dot').forEach((dot, idx) => {
            if (idx + 1 <= step) {
                dot.style.background = 'var(--primary-blue)';
            } else {
                dot.style.background = 'rgba(0,0,0,0.12)';
            }
        });

        // Update badge and step name
        const badge = document.getElementById('wizard-step-badge');
        const name = document.getElementById('wizard-step-name');
        const titles = {
            1: 'Ngôn ngữ',
            2: 'Cài đặt máy',
            3: 'Bảo mật PIN',
            4: 'Trí tuệ AI',
            5: 'Hoàn tất'
        };
        if (badge) badge.innerText = `BƯỚC ${step}/${this.totalSteps}`;
        if (name) name.innerText = titles[step] || '';

        // If step 3, check existing PIN status
        if (step === 3) {
            const currentSettings = DataManager.getSettings();
            const existingNotice = document.getElementById('wizard-pin-existing-notice');
            const skipBox = document.getElementById('wizard-pin-skip-box');
            const pinInput = document.getElementById('input-forced-pin');
            const confirmInput = document.getElementById('input-forced-confirm-pin');
            if (currentSettings && currentSettings.pinHash) {
                if (existingNotice) existingNotice.classList.remove('hidden');
                if (skipBox) skipBox.classList.remove('hidden');
                if (pinInput) pinInput.removeAttribute('required');
                if (confirmInput) confirmInput.removeAttribute('required');
            } else {
                if (existingNotice) existingNotice.classList.add('hidden');
                if (skipBox) skipBox.classList.add('hidden');
                if (pinInput) pinInput.setAttribute('required', 'required');
                if (confirmInput) confirmInput.setAttribute('required', 'required');
                setTimeout(() => { if (pinInput) pinInput.focus(); }, 50);
            }
        }

        // If step 4, pre-fill keys and selections from current settings
        if (step === 4) {
            const currentSettings = DataManager.getSettings();
            const geminiInput = document.getElementById('wizard-input-gemini-key');
            const openaiInput = document.getElementById('wizard-input-openai-key');
            const zhipuInput = document.getElementById('wizard-input-zhipu-key');
            const deepseekInput = document.getElementById('wizard-input-deepseek-key');
            const ocrSelect = document.getElementById('wizard-select-ocr');
            const assessSelect = document.getElementById('wizard-select-assessment');

            if (geminiInput) geminiInput.value = currentSettings.geminiApiKey || currentSettings.apiKey || '';
            if (openaiInput) openaiInput.value = DataManager.getOpenAIApiKey() || '';
            if (zhipuInput) zhipuInput.value = currentSettings.zhipuApiKey || '';
            if (deepseekInput) deepseekInput.value = DataManager.getDeepSeekApiKey() || '';

            if (ocrSelect) ocrSelect.value = DataManager.getProviderOcr();
            if (assessSelect) assessSelect.value = DataManager.getProviderAssessment();
        }
    },

    skipAll() {
        localStorage.setItem('onboarding_completed', 'true');
        localStorage.setItem('onboarding_skipped', 'true');
        const screen = document.getElementById('forced-pin-setup-screen');
        if (screen) screen.classList.add('hidden');
        const toastMsg = typeof I18n !== 'undefined' 
            ? I18n.t('wizard_skip_toast', 'Đã vào thẳng ứng dụng. Bạn có thể cài đặt thêm trong phần Cài đặt bất cứ lúc nào.')
            : 'Đã vào thẳng ứng dụng. Bạn có thể cài đặt thêm trong phần Cài đặt bất cứ lúc nào.';
        showToast(toastMsg);
        checkReminders();
        checkBackupReminder();
    },

    open(step = 1) {
        this.init();
        const screen = document.getElementById('forced-pin-setup-screen');
        if (screen) {
            screen.classList.remove('hidden');
            const curLang = (typeof I18n !== 'undefined' && I18n.currentLang) ? I18n.currentLang : 'vi';
            this.updateLanguageCards(curLang);
            this.goToStep(step);
        }
    }
};

/** Người dùng từ chối chuyển sang API trả phí: hủy tác vụ AI đang chạy và về màn hình chính. */
window.returnHomeAfterPaidDeclined = () => {
    if (typeof window.cancelActiveAiScan === 'function') window.cancelActiveAiScan(true);
    document.querySelectorAll('.modal-overlay:not(.hidden)').forEach((modal) => {
        if (modal.id && typeof closeModal === 'function') closeModal(modal.id);
        else modal.classList.add('hidden');
    });
    if (typeof switchView === 'function') switchView('view-dashboard');
    if (typeof showToast === 'function') {
        showToast('Bạn chưa đồng ý dùng API trả phí. Đã hủy thao tác và về màn hình chính.', 'error', 5000);
    }
};

const CURRENT_APP_VERSION = 'v2.9.126';
const APP_CHANGELOG = {
    'latest': '• Hiển thị rõ tên mô hình AI cụ thể (ví dụ: Gemini 4 Neon, Gemini 4 Carbon, Gemini 3.0 Flash...) ngay trên tiêu đề «Tra cứu chuyên sâu», «Phân tích AI», «Đánh giá xu hướng» và lưu kèm vào tên tệp & Kho đánh giá AI để dễ phân biệt khi đổi mô hình đánh giá lại.\n• Tự động lưu toàn bộ Phân tích AI, Tra cứu chuyên sâu, Đánh giá xu hướng và Báo cáo quét AI vào «Kho thư mục Đánh giá AI» riêng trên máy (đồng thời tự động đóng gói đầy đủ vào file Sao lưu / Khôi phục): phân theo thư mục từng người -> từng loại đánh giá -> đặt tên và sắp xếp theo thời gian để dễ tìm lại, nghe đọc hoặc cho AI phân tích lại.\n• Tạo Báo cáo đánh giá được chờ lâu hơn: API miễn phí viết báo cáo nhiều trang không còn bị cắt sau khoảng 24 giây. Nếu nhánh miễn phí vẫn quá chậm, app hỏi chuyển sang API trả phí để làm tiếp.\n• Ô «Chi phí (VNĐ)» tự động hiển thị dấu chấm phân cách hàng nghìn (ví dụ: 30.490.000) dễ đọc.\n• Bổ sung nút «Thư mục» và kéo-thả nguyên thư mục ở mục Quét thông minh PDF/ảnh.',
    'v2.9.107': '• Sửa lỗi ứng dụng tự tải lại liên tục khi mở (Service Worker chiếm quyền điều khiển rồi bắt trình duyệt reload).\n• Tải mã nguồn từ mạng trước, chỉ dùng bản nhớ tạm khi mất mạng — tránh kẹt một bản JavaScript cũ làm trang không chạy.\n• Thanh báo có bản cập nhật không còn che nút Lưu ở các hộp thoại.',
    'v2.9.105': '• Phục hồi giao diện chuẩn (v2.9.91): Màn hình nhỏ (điện thoại thông thường) hiển thị 1 cột rộng rãi, dễ nhìn; Màn hình lớn (máy tính bảng, PC, điện thoại màn hình gập mở rộng) tự động hiển thị 2 cột cân đối, đẹp mắt.\n• Phục hồi thanh Header với các nút Chuông, Trợ giúp, Cài đặt và Tắt app trên cùng 1 hàng gọn gàng, không bị tràn hay mất nút.',
    'v2.9.104': '• Khắc phục hoàn toàn sự cố nút "Đã nắm rõ" trong Thông báo hệ thống: Khi bấm "Đã nắm rõ", thông báo sẽ biến mất ngay lập tức và tự động thu gọn vào mục đã đọc, không còn hiển thị lặp lại.\n• Tối ưu hóa huy hiệu (badge) thông báo và đồng bộ trạng thái đọc trên mọi thiết bị.',
    'v2.9.103': '• Bổ sung mục Bạn đang ở các nước khác (Việt Nam / Quốc tế) để chuyển nhanh 1-chạm toàn bộ dịch vụ AI sang Google Gemini.\n• Nâng cấp các model Google Gemini lên chuẩn tối thiểu 3.0 Flash (khuyên dùng) và Flash Latest để không bị báo lỗi do Google ngừng hỗ trợ các bản cũ.\n• Tự động nâng cấp các model Gemini cũ lên 3.0 Flash.',
    'v2.9.102': '• Danh sách thành viên tự động xếp thành 2 ô trên 1 hàng (2 cột) gọn gàng trên cả máy tính, máy tính bảng và điện thoại màn hình gập.\n• Nút Chuông thông báo hiển thị rõ ràng số lượng thông báo mới thay vì chỉ là đốm đỏ.\n• Nút Tắt app hoạt động tin cậy: tự động lưu dữ liệu an toàn, khóa bảo mật và hiển thị màn hình đóng ứng dụng hoàn chỉnh.',
    'v2.9.101': '• Đưa bộ chọn ngôn ngữ lên thanh tiêu đề trên cùng (Header).\n• Đưa nút Chuông thông báo và Tắt chương trình xuống cùng hàng với nút Thêm thành viên.\n• Màn hình nhỏ: Nút Thêm thành viên tự động rút gọn chỉ hiển thị icon (bỏ chữ) giúp giao diện tinh gọn, không tràn dòng.',
    'v2.9.100': '• Thêm nút Bỏ qua (Skip) ngay trên thanh tiêu đề và dưới chân quy trình cài đặt để vào thẳng chương trình.\n• Lưu trạng thái bỏ qua để không lặp lại khi tải lại trang.',
    'v2.9.99': '• Bố trí các icon trên thanh tiêu đề thành 2 hàng đôi (2x2 grid) gọn gàng trên cả màn hình lớn (PC/tablet) và điện thoại.\n• Sửa lỗi icon bị dàn ngang 1 hàng dài trên màn hình rộng.',
    'v2.9.98': '• Khắc phục hoàn toàn lỗi 404 khi mở ứng dụng đã cài đặt trên điện thoại (PWA start_url & root redirect).\n• Bổ sung 404.html tự động chuyển hướng về trang chủ.\n• Hoàn thiện màn hình Cài đặt AI lần đầu với link lấy API Key và phân công hoạt động.',
    'v2.9.97': '• Nâng cấp Bước 4 Cài đặt AI trong Hướng dẫn lần đầu (Onboarding Wizard):\n  - Bổ sung trực tiếp đường link lấy API Key cho từng dịch vụ AI (Google AI Studio, OpenAI Platform, Zhipu BigModel miễn phí 100%, DeepSeek Platform) giúp người dùng mở và lấy key dễ dàng.\n  - Bổ sung ô nhập API Key và nút Lưu cho cả Google Gemini, OpenAI, Zhipu AI và DeepSeek.\n  - Bổ sung bộ phân công hoạt động AI (chọn AI xử lý Đọc ảnh OCR và AI Phân tích bệnh án).\n• Đồng bộ và bổ sung đường link trực tiếp lấy API Key cho tất cả các nhà cung cấp AI trong phần Cài đặt Hệ thống.',
    'v2.9.96': '• Hướng dẫn Cài đặt & Thiết lập Lần đầu (Onboarding Wizard) 5 bước trực quan:\n  1. Lựa chọn ngôn ngữ hiển thị ngay khi mở app với các thẻ quốc kỳ lớn (Việt Nam, Anh, Nhật Bản, Trung Quốc).\n  2. Hướng dẫn cài đặt ứng dụng vào điện thoại ra màn hình chính (hỗ trợ nút cài đặt PWA nhanh cùng hình ảnh/hướng dẫn chi tiết cho iOS Safari và Android Chrome).\n  3. Thiết lập Mã PIN bảo mật hồ sơ sức khỏe 4-6 số.\n  4. Lựa chọn & Kích hoạt AI 1 chạm: Hỗ trợ kích hoạt nhanh AI Trung Quốc (DeepSeek & Zhipu GLM-4-Flash miễn phí 100% không cần VPN) hoặc nhập key Google Gemini.\n  5. Bảng tổng kết sẵn sàng trước khi bắt đầu.\n• Nút "Xem lại Hướng dẫn cài đặt lần đầu" trong Cài đặt hệ thống giúp người dùng có thể mở lại cẩm nang hướng dẫn cài đặt bất cứ khi nào cần.',
    'v2.9.95': '• Cập nhật Cẩm nang Hướng dẫn Sử dụng Toàn diện: Bổ sung đầy đủ 8 chủ đề hướng dẫn chi tiết về các tính năng mới nhất (Đa ngôn ngữ, Quét thông minh OCR, Đánh giá xu hướng PDF/TTS, Lịch uống thuốc & Báo thức, AI Trung Quốc không cần VPN, Bảo mật PIN và Sao lưu dữ liệu).\n• Cẩm nang Đa ngôn ngữ: Tự động hiển thị và cho phép chọn đọc hướng dẫn bằng 4 thứ tiếng (Tiếng Việt, English, 日本語, 简体中文).\n• Nâng cấp Trợ lý AI Hỏi đáp: Tích hợp với nhà cung cấp AI đang cấu hình để giải đáp mọi thắc mắc của người dùng bằng đúng ngôn ngữ đã chọn.',

    'v2.9.94': '• Hỗ trợ Đa ngôn ngữ: Tích hợp đầy đủ 4 ngôn ngữ: Tiếng Việt, Tiếng Anh (English), Tiếng Nhật (日本語) và Tiếng Trung (中文).\n• Chuyển đổi ngôn ngữ tức thì ngay tại Trang chủ: Tích hợp bộ chọn ngôn ngữ trực quan ngay trên Trang chủ và Màn hình thiết lập mã PIN giúp người dùng quốc tế dễ dàng lựa chọn ngay khi vừa mở ứng dụng.\n• Đồng bộ hóa toàn diện: Tự động dịch tiêu đề, nút bấm, hướng dẫn, bộ lọc và các phân tích AI theo ngôn ngữ đã chọn.',

    'v2.9.93': '• Hỗ trợ AI Trung Quốc: Tích hợp dịch vụ DeepSeek (V3/R1) và Zhipu AI (GLM-4-Flash miễn phí 100%), hoạt động mượt mà tại Trung Quốc không cần VPN.\n• Hỗ trợ Quét thông minh (OCR): Cho phép đọc ảnh phiếu khám/xét nghiệm bằng Zhipu AI GLM-4V (Miễn phí 100%) hoặc OpenAI gpt-4o khi không sử dụng được Google Gemini.\n• Phím tắt 1 chạm "Dùng AI TQ": Tự động cấu hình toàn bộ ứng dụng sang AI Trung Quốc chỉ với 1 click trong Cài đặt.\n• Hướng dẫn chi tiết cách tạo API Key miễn phí cho DeepSeek và Zhipu AI.',

    'v2.9.88': '• Khắc phục triệt để lỗi không nhận được chuông thông báo lịch uống thuốc: Kết nối lại toàn bộ luồng kích hoạt chuông báo, sửa lỗi sai lệch ID thành phần giao diện và lỗi lệch múi giờ (UTC so với Giờ Việt Nam).\n• Hệ thống âm thanh đa tầng: Tích hợp âm thanh chuông báo dự phòng (Web Audio API Synthesizer) tự động kích hoạt ngay cả khi thiết bị mất mạng hoặc trình duyệt hạn chế âm thanh ngoài.\n• Thông báo đẩy hệ thống (Web System Notifications): Tự động đẩy thông báo ra màn hình khóa / khay thông báo thiết bị khi đến giờ uống thuốc.\n• Quản lý cữ thuốc thông minh: Cho phép bấm "Đã uống", "Nhắc lại sau 30 phút", "Bỏ qua" hoặc mở xem chi tiết đơn thuốc trực tiếp từ màn hình báo thức.\n• Hỗ trợ kiểm tra quyền thông báo và nút Thử chuông & báo thức mẫu ngay trong Cài đặt Hệ thống.',
    'v2.9.87': '• Nâng cấp tính năng Thêm vào Lịch điện thoại (Báo thức): Chuẩn hóa tệp .ics theo chuẩn quốc tế RFC 5545, tự động kích hoạt báo thức chuẩn xác trên mọi thiết bị.\n• Mở nhanh trên Google Calendar: Cho phép thêm ngay lịch uống thuốc/khám bệnh vào Google Calendar chỉ với 1 chạm, không cần tải tệp thủ công.\n• Bổ sung hộp thoại hướng dẫn 3 bước chi tiết cho iPhone, Samsung và điện thoại Android.\n• Thêm biểu tượng Lịch nhanh trên từng thẻ lịch hẹn ở màn hình chính.',
    'v2.9.47': `• Sửa lỗi bấm nút màu cam ở mục Chia sẻ không có tác dụng. Cấu trúc lại luồng xử lý Web Share API để tương thích hoàn toàn với trình duyệt.\n• Khắc phục triệt để lỗi không mở được bảng chia sẻ Zalo/Messenger trên một số trình duyệt (do trình duyệt yêu cầu thao tác chạm trực tiếp). Quy trình mới: Bấm lần 1 để chuẩn bị dữ liệu -> Bấm lần 2 để mở bảng chia sẻ.\n• Cải tiến tính năng Chia sẻ dữ liệu: Hỗ trợ mở trực tiếp bảng chia sẻ gốc của điện thoại (để chọn gửi qua Zalo, Messenger, Email...) thay vì chỉ tải file về máy. Cho phép import lại file sao lưu dưới định dạng .txt để tương thích tốt hơn với các nền tảng chat.\n• Tối ưu hiển thị Lịch nhắc: Tự động gộp chung các chỉ định (siêu âm, xét nghiệm, tái khám...) của CÙNG MỘT bác sĩ vào chung 1 lịch hẹn cho gọn gàng. Chỉ tách riêng nếu các lịch hẹn đó thuộc về 2 bác sĩ / chuyên khoa khác nhau.\n• Sửa lỗi treo app (không hiện cảnh báo) khi điện thoại bị đầy bộ nhớ không thể lưu thêm ảnh (QuotaExceededError).\n• Nâng cấp AI Đọc hồ sơ: AI giờ đây đã biết tự động cộng trừ ngày tháng (vd: đọc "sau 3 tháng" sẽ tự tính ra ngày tái khám chính xác), đồng thời không còn bỏ sót lịch hẹn khi đọc nhiều đơn thuốc cùng lúc.\n• Tối ưu AI Đọc đơn thuốc: Ép buộc AI phải đọc và ghi chép tỉ mỉ từng loại thuốc, tuyệt đối không được tự ý tóm tắt đơn thuốc dài thành vài loại cơ bản.\n• Làm gọn giao diện: Tinh chỉnh lại bảng chỉ số xét nghiệm (ẩn chữ "Đỏ", thu nhỏ nút xóa thành dấu X) giúp màn hình gọn gàng, bớt rối mắt hơn trên điện thoại.\n• Sửa lỗi AI Nhắc lịch: Bắt buộc AI phải tách riêng từng lịch khám/xét nghiệm thành các mục độc lập, không được tự ý gộp chung lại làm mất chi tiết khi chúng trùng ngày.\n• Cải tiến AI (Smart Reminders): Khắc phục lỗi AI chỉ trích xuất được 1 lịch hẹn duy nhất và bỏ sót các lịch khác. Từ nay AI có thể đọc và đề xuất toàn bộ các lịch hẹn khám, xét nghiệm định kỳ có trong hồ sơ.\n• Dọn dẹp giao diện: Xóa bỏ nút Hướng dẫn (màu cam) khổng lồ choán chỗ ở góc phải bên dưới màn hình, vì nút Trợ giúp đã được chuyển lên thanh menu ở góc trên.\n• Gộp nút Hướng dẫn: Đơn giản hóa giao diện bằng cách gộp nút "Cẩm nang hướng dẫn" và "Trợ lý AI" vào chung 1 nút (dấu chấm hỏi). Khi bấm vào, Trợ lý AI sẽ hiện ra để bạn hỏi đáp trực tiếp, nếu muốn đọc cẩm nang, chỉ cần bấm nút "Cẩm nang" ngay góc trên của cửa sổ chat.\n• Cập nhật Giao diện: Tách đôi nút tạo lịch trên màn hình chính để thao tác nhanh hơn (Khám bệnh/Uống thuốc). Di chuyển nút Trợ lý AI (dấu ?) lên góc phải màn hình theo đúng thiết kế tiêu chuẩn.\n• Sửa lỗi (Bugfix): Khắc phục sự cố khi tạo hồ sơ bằng AI OCR (quét ảnh), hệ thống tự động sinh ra hàng loạt Lịch uống thuốc lẻ tẻ theo thiết kế cũ (bị trùng lặp với Kế hoạch nhắc thuốc thông minh).\n• Tối ưu giao diện Trợ lý AI: Thiết kế lại nút Trợ lý AI Hỏi đáp (trong Chế độ Hướng dẫn) thành biểu tượng dấu chấm hỏi nhỏ gọn, đặt ở góc trên cùng bên phải màn hình để không che khuất tầm nhìn và đồng bộ với giao diện chính.\n• Cải tiến thao tác tạo Lịch: Tách nút "Tạo lịch hẹn mới" thành 2 nút riêng biệt "+ Khám bệnh" và "+ Uống thuốc" đặt ngay bên ngoài màn hình danh sách, giúp thao tác nhanh hơn 1 bước và bố cục cân đối hơn.\n• Nâng cấp giao diện Xác nhận: Thay thế toàn bộ các thông báo xác nhận trắng đen (xóa, ghi đè dữ liệu, khôi phục) của trình duyệt bằng một giao diện Pop-up hiện đại, đẹp mắt và đồng bộ với thiết kế của ứng dụng.\n• Quản lý Tiến độ uống thuốc: Khi báo thức uống thuốc reo lên, bạn có thể chọn "Đã uống (Hoàn thành)", "Nhắc lại sau 30 phút", hoặc "Bỏ qua". Bổ sung thêm tính năng xem Báo cáo tuân thủ uống thuốc (dạng bảng lưới điểm danh) khi mở chi tiết Lịch uống thuốc, giúp bạn theo dõi chính xác mình có hay quên uống thuốc cữ nào không.\n• Tối ưu hoá hiển thị Chi tiết Lịch uống thuốc: Theo góp ý từ người dùng, màn hình chi tiết giờ đây sẽ hiển thị danh sách các buổi uống thuốc ở dạng thu gọn mặc định. Khi cần xem chi tiết buổi nào, bạn chỉ việc nhấn vào mục đó để mở bung ra (thay vì tự động mở buổi gần nhất như trước, giúp app nhẹ hơn và tránh bị rối mắt).\n• Sửa lỗi nghiêm trọng (Critical Bugfix): Khắc phục sự cố Lịch uống thuốc được tạo bằng tay bị lỗi không báo chuông và bị nhận nhầm thành lịch hẹn thông thường dẫn đến không hoạt động.\n• Bổ sung tính năng Sửa Lịch Uống Thuốc: Thêm nút Sửa (hình cây bút chì) trực tiếp trên các Lịch uống thuốc ở màn hình chính, giúp bạn dễ dàng vào điều chỉnh lại loại thuốc hoặc thời gian báo chuông cho từng lịch cũ.\n• Cải tiến Lịch uống thuốc: Bổ sung "Khung giờ uống thuốc của Lịch này". Thay vì phải dùng chung khung giờ cố định từ hệ thống, bạn giờ đây có thể tùy chỉnh giờ Sáng/Trưa/Chiều/Tối riêng biệt cho từng Lịch uống thuốc (phù hợp khi có thuốc uống trước ăn lúc 5h chiều, hoặc sau ăn lúc 8h tối).\n• Cải tiến hiển thị Thông báo: Nội dung cập nhật tính năng mới giờ đây sẽ hiển thị trực tiếp ngay trong bảng thông báo, giúp bạn không cần phải bấm thêm một bước "Xem thay đổi" như trước đây.\n• Cải tiến Lịch hẹn: Bổ sung thêm các tuỳ chọn báo chuông "Trước 1 giờ" và "Trước 3 giờ" để bạn có thời gian chuẩn bị linh hoạt hơn.\n• Tạo Lịch uống thuốc thủ công: Giờ đây bạn có thể tự mình tạo Lịch uống thuốc mà không cần thông qua AI phân tích. Trong màn hình tạo Lịch hẹn, chuyển sang tab "Lịch uống thuốc" để thêm từng loại thuốc, chọn cữ uống, cách dùng theo ý muốn.\n`,
    'v2.9.86': '• Cải tiến tính năng Đọc (TTS): Hỗ trợ chạy nền khi tắt màn hình, chọn đọc từ bất kỳ đâu (Karaoke mode), và cuộn tự động.\n• Đã vá lỗi sự cố nút Tạm dừng / Tiếp tục và Tốc độ đọc trên thanh công cụ.\n• Khắc phục thuật toán Đọc Karaoke (chọn chữ để đọc) bị treo.',
    'v2.9.17': '• Tối ưu Giao diện Lịch uống thuốc: Hiển thị tràn viền (full màn hình) giúp bạn dễ dàng đọc chi tiết hơn.\n• Tự động chọn giờ thông minh: Khi mở Lịch uống thuốc, hệ thống sẽ tự động phân tích thời gian thực và mở sẵn tab lịch uống thuốc tiếp theo trong ngày để bạn không cần tự tìm kiếm.\n• Đổi tên: Chuyển tên gọi từ "Kế hoạch uống thuốc" sang "Lịch uống thuốc" cho gần gũi và dễ hiểu hơn.',
    'v2.9.16': '• Tùy chỉnh Giờ uống thuốc: Bạn giờ đây có thể tự do thay đổi mốc giờ uống thuốc mặc định cho các buổi Sáng, Trưa, Chiều, Tối trong phần Cài đặt Hệ thống. AI sẽ tự động ưu tiên các khung giờ này khi lập kế hoạch.',
    'v2.9.15': '• Cải tiến Giao diện Lịch Uống Thuốc: Hiển thị danh sách các buổi trong ngày (Sáng/Trưa/Chiều/Tối) theo chiều dọc (dạng mở rộng accordion) để dễ đọc hơn.\n• Tra cứu nhanh thuốc: Nhấn vào tên thuốc để tìm kiếm ngay thông tin chi tiết trên Google.',
    'v2.9.14': '• Đại tu Tính năng Nhắc Thuốc: Tự động gom toàn bộ lộ trình uống thuốc thành 1 Kế hoạch duy nhất (Medication Plan) để không làm rối danh sách nhắc hẹn.\n• Hiển thị Hướng dẫn sử dụng thuốc: AI sẽ tự động phân tích và trích xuất chi tiết công dụng, chống chỉ định, cách dùng trước/sau ăn cho từng loại thuốc.\n• Nhắc nhở thông minh: Tự động báo chuông theo từng buổi trong ngày, khi chạm vào thông báo sẽ hiện chi tiết thuốc cần uống ngay lúc đó.',
    'v2.9.13': '• Sửa lỗi thuật toán quét dọn trùng lặp: Nhận diện chính xác và tự động xóa sạch các lịch hẹn rác sinh ra do lỗi từ phiên bản cũ.',
    'v2.9.12': '• Tối giản tối đa: Gộp chung "Chế độ Giải thích Giao diện" và "Cẩm nang Quy trình" vào cùng một nút Trợ giúp (?) duy nhất trên thanh tiêu đề.',
    'v2.9.11': '• Tối giản giao diện: Ẩn nút "Giải thích giao diện" trên thanh tiêu đề. Tính năng này được tích hợp chung vào bên trong Cẩm nang Hướng dẫn sử dụng.',
    'v2.9.10': '• Thêm nút "Xóa bỏ" ngay bên trong giao diện Sửa nhắc hẹn để dễ dàng xóa từng lịch hẹn.\n• Cập nhật thuật toán chống lỗi ngày tháng để đảm bảo sắp xếp lịch hẹn theo đúng trình tự thời gian.\n• Tự động dọn dẹp các lịch hẹn bị lưu trùng lặp từ trước.\n• Bổ sung tính năng "Xóa toàn bộ lịch hẹn" trong trang Hồ sơ cá nhân của từng thành viên.',
    'v2.9.8': '• Tối ưu hiển thị nhắc hẹn: Đưa các lịch hẹn đã hoàn thành vào một nhóm riêng ở cuối trang, chỉ hiển thị khi bạn nhấn vào (chuyển sang trang xem riêng). Các lịch quá hạn vẫn hiển thị nổi bật ở danh sách chính để nhắc nhở xử lý.',
    'v2.9.7': '• Thêm cơ chế chống trùng lặp tự động: Khi phân tích AI nhiều lần, hệ thống sẽ chỉ thêm các lịch hẹn mới và tự động bỏ qua các lịch đã tồn tại.',
    'v2.9.6': '• Tinh chỉnh thuật toán sắp xếp lịch hẹn theo đúng trình tự thời gian thực (Lịch quá hạn xếp trước, rồi đến lịch tương lai).\n• Thay đổi thiết kế Nút Hướng dẫn: thu gọn thành biểu tượng chấm hỏi ở góc phải trên cùng màn hình.',
    'v2.9.4': '• Nhắc hẹn uống thuốc giờ đây được gom gọn theo ngày.\n• Tách biệt thông báo hệ thống và nhắc hẹn.\n• Thêm tùy chọn tắt/bật chuông báo cho từng thành viên (trong Cài đặt Hệ thống).\n• Cải thiện âm lượng nghe thử chuông báo.\n• Thêm mục Cấp Quyền Đầy Đủ trong Cài đặt.',
    'v2.9.3': '• Thêm thông báo Cập nhật tính năng mới ngay trong bảng Chuông thông báo.',
    'v2.9.2': '• Khắc phục lỗi không thể xuất PDF Bảng đánh giá phân tích AI.\n• Sửa lỗi cấp phát sai ID khi lưu báo cáo nhiều lần liên tiếp.',
    'v2.9.1': '• Tự động lưu Báo cáo phân tích xu hướng AI ngay khi tạo để tránh mất dữ liệu nếu lỡ vuốt màn hình.\n• Cho phép nghe đọc Báo cáo (Text-to-Speech) theo từng phần nhỏ thay vì phải nghe từ đầu.\n• Thêm Lịch sử để xem lại các bản Đánh giá cũ.',
    'v2.8.6': '• Hỗ trợ nhập liệu bằng giọng nói (Voice-to-text) khi Chat với AI.\n• Sửa lỗi thao tác vuốt từ cạnh màn hình gây thoát ứng dụng.\n• Tối ưu định dạng ngày tháng trong bảng so sánh.'
};

let newWorker = null;
let latestDetectedVersion = '';

function getRunningAppVersion() {
    const tag = document.querySelector('.version-tag');
    return tag ? tag.innerText.trim() : CURRENT_APP_VERSION;
}

function showUpdateToast(newVersion) {
    const runningVer = getRunningAppVersion();
    if (!newVersion || newVersion === runningVer || newVersion === CURRENT_APP_VERSION) {
        document.getElementById('update-toast')?.classList.add('hidden');
        return;
    }
    
    latestDetectedVersion = newVersion;
    
    // Nếu người dùng đã chọn "Để sau" cho phiên bản này -> Không hiện lại
    if (localStorage.getItem('update_dismissed_' + latestDetectedVersion) === 'true') {
        return;
    }
    
    const updateToast = document.getElementById('update-toast');
    const title = document.getElementById('update-toast-title');
    if (title) {
        title.innerText = `Đã có bản cập nhật mới (${latestDetectedVersion})!`;
    }
    if (updateToast) {
        updateToast.classList.remove('hidden');
    }
}

function checkForRemoteUpdate() {
    const runningVer = getRunningAppVersion();
    // Kiểm tra version.json với no-cache để lấy phiên bản mới nhất từ server
    fetch('./version.json?t=' + Date.now(), { cache: 'no-store' })
        .then(res => {
            if (!res.ok) throw new Error('Cannot fetch version.json');
            return res.json();
        })
        .then(data => {
            if (data && data.version) {
                if (data.version === runningVer || data.version === CURRENT_APP_VERSION) {
                    // Đang ở phiên bản mới nhất -> Đóng thông báo ngay
                    document.getElementById('update-toast')?.classList.add('hidden');
                } else {
                    showUpdateToast(data.version);
                }
            }
        })
        .catch(err => {
            // Ngoại tuyến
        });
}

// Kiểm tra phiên bản ngay lập tức khi mã JS chạy, không cần đợi
checkForRemoteUpdate();
document.addEventListener('DOMContentLoaded', checkForRemoteUpdate);

// PWA Service Worker Registration & Reliable Update Detection
if ('serviceWorker' in navigator) {
    // Lần đầu cài Service Worker, trình duyệt chuyển controller từ "không có" sang worker mới.
    // Không được reload trong trường hợp đó — nếu reload, trang vừa mở đã bị làm mới ngay,
    // và khi worker cũ còn lỗi thì có thể lặp lại tới mức ứng dụng không ở yên để dùng.
    let hadController = !!navigator.serviceWorker.controller;
    let isRefreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController) {
            hadController = true;
            return;
        }
        if (isRefreshing) return;
        isRefreshing = true;
        window.location.reload();
    });

    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').then(reg => {
            console.log('Service Worker registered', reg);

            try { reg.update(); } catch (e) {}

            checkReminders();
            loadSystemNotifications();
            setInterval(() => {
                try { reg.update(); } catch (e) {}
                checkForRemoteUpdate();
            }, 3 * 60 * 1000);

            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    try { reg.update(); } catch (e) {}
                    checkForRemoteUpdate();
                }
            });
        }).catch(err => {
            console.log('Service Worker registration error: ', err);
        });
    });
}

// Handle PWA Install Prompt
window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    const installBtn = document.getElementById('btn-install-app');
    if (installBtn) {
        installBtn.classList.remove('hidden');
        installBtn.addEventListener('click', () => {
            deferredPrompt.prompt();
            deferredPrompt.userChoice.then((choiceResult) => {
                deferredPrompt = null;
                installBtn.classList.add('hidden');
            });
        });
    }
});

// ==================== KHỞI TẠO ỨNG DỤNG ====================
document.addEventListener('DOMContentLoaded', async () => {
    // ==================== BẪY THAO TÁC VUỐT BACK (PWA / MOBILE) ====================
    // Tạo lịch sử giả để bẫy sự kiện quay lại (swipe left to go back / hardware back button)
    // Tránh tình trạng vuốt nhầm làm thoát app hoàn toàn.
    let backPressCount = 0;
    let backPressTimer = null;
    
    history.replaceState({ appState: 'running' }, '');
    history.pushState({ appState: 'running' }, '');
    
    window.addEventListener('popstate', (e) => {
        // Luôn luôn pushState lại để chặn các lần back tiếp theo
        history.pushState({ appState: 'running' }, '');

        // 1. Đóng modal trên cùng (nếu có, và bỏ qua modal khóa PIN)
        const topModal = typeof getTopVisibleModal === 'function' ? getTopVisibleModal() : null;
        let hasOpenModal = false;
        if (topModal && topModal.id && topModal.id !== 'modal-pin-lock') {
            closeModal(topModal.id);
            hasOpenModal = true;
        }
        
        // 2. Nếu không có modal, xử lý chuyển View
        if (!hasOpenModal) {
            const isDetailView = document.getElementById('view-member-detail')?.classList.contains('active');
            if (isDetailView) {
                switchView('view-dashboard');
                initDashboard();
            } else {
                // Đang ở trang chủ, yêu cầu back 2 lần liên tiếp để thoát ứng dụng
                backPressCount++;
                if (backPressCount >= 2) {
                    history.go(-2); // Thoát thật
                } else {
                    showToast('Vuốt/Nhấn Quay lại lần nữa để thoát', 'error');
                    clearTimeout(backPressTimer);
                    backPressTimer = setTimeout(() => { backPressCount = 0; }, 2000);
                }
            }
        }
    });

    // Tự động đồng bộ số phiên bản từ sw.js ở chế độ chạy nền (không chặn luồng khởi tạo giao diện & không ghi đè toàn bộ innerHTML của #modal-settings)
    fetch('sw.js?t=' + Date.now()).then(r => r.text()).then(swText => {
        const match = swText.match(/const SW_VERSION\s*=\s*['"](v[^'"]+)['"]/);
        if (match && match[1]) {
            const version = match[1];
            document.querySelectorAll('.version-tag').forEach(el => { el.textContent = version; });
            document.querySelectorAll('#modal-settings strong').forEach(el => {
                if (/^v\d+\.\d+\.\d+/.test((el.textContent || '').trim())) {
                    el.textContent = version;
                }
            });
            updateSystemNotificationBadge();
        }
    }).catch(e => {
        console.warn("Không thể tự động đồng bộ phiên bản", e);
    });

    initDashboard();
    setupEventListeners();
    setupPinLockListeners();
    
    // Kiểm tra lịch nhắc mỗi 20 giây, và NGAY khi người dùng quay lại ứng dụng / mở lại màn hình
    // (bộ đếm giờ của trình duyệt bị làm chậm hoặc đóng băng khi tab ở nền hoặc điện thoại tắt màn hình).
    setInterval(() => {
        checkReminders();
    }, 20000);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkReminders();
    });
    window.addEventListener('focus', () => checkReminders());
    window.addEventListener('pageshow', () => checkReminders());
    updatePinUIState();
    UI.enhanceA11y(document); // Gán aria-label cho các nút chỉ có icon (tĩnh trong index.html)

    const btnUpdateApp = document.getElementById('btn-update-app');
    if (btnUpdateApp) {
        btnUpdateApp.addEventListener('click', async () => {
            btnUpdateApp.disabled = true;
            btnUpdateApp.innerText = 'Đang nạp...';
            
            // Ghi nhận đã cập nhật phiên bản này để không hiện lại
            if (latestDetectedVersion) {
                localStorage.setItem('update_dismissed_' + latestDetectedVersion, 'true');
                localStorage.setItem('app_installed_version', latestDetectedVersion);
            }
            document.getElementById('update-toast')?.classList.add('hidden');

            // Xóa cache cũ
            if ('caches' in window) {
                try {
                    const cacheKeys = await caches.keys();
                    await Promise.all(cacheKeys.map(k => caches.delete(k)));
                } catch(e){}
            }

            if (newWorker) {
                newWorker.postMessage('SKIP_WAITING');
            } else if ('serviceWorker' in navigator) {
                try {
                    const reg = await navigator.serviceWorker.getRegistration();
                    if (reg && reg.waiting) {
                        reg.waiting.postMessage('SKIP_WAITING');
                        return;
                    }
                } catch(e){}
            }

            // Tải lại trang sạch sẽ
            setTimeout(() => {
                window.location.replace(window.location.origin + window.location.pathname + '?t=' + Date.now());
            }, 250);
        });
    }

    const btnDismissUpdate = document.getElementById('btn-dismiss-update');
    if (btnDismissUpdate) {
        btnDismissUpdate.addEventListener('click', () => {
            if (latestDetectedVersion) {
                localStorage.setItem('update_dismissed_' + latestDetectedVersion, 'true');
            }
            document.getElementById('update-toast')?.classList.add('hidden');
        });
    }

    // Chuyển cấu hình AI kiểu cũ & tự động dọn/nâng cấp model Gemini đã ngừng hỗ trợ — phải chạy TRƯỚC mọi lần lưu cài đặt khác.
    DataManager.migrateAiSettings();
    DataManager.migrateDeprecatedGeminiModel();

    // Load Settings
    const settings = DataManager.getSettings();
    if (settings.alarmSound && document.getElementById('input-alarm-sound')) {
        document.getElementById('input-alarm-sound').value = settings.alarmSound;
    }
    AISettingsUI.init();

    // Nếu khóa PIN đang bật: hiện màn hình khóa NGAY và trì hoãn việc kiểm tra/thông báo lịch hẹn
    // tới khi mở khóa thành công — tránh lộ nội dung nhắc hẹn qua hộp thoại alert() trước khi
    // người dùng xác thực (hộp thoại alert() của trình duyệt luôn hiện trên mọi lớp phủ z-index).
    // Nếu chưa có mã PIN, ép buộc tạo mã PIN (chặn không cho dùng app)
    if (typeof I18n !== 'undefined') {
        I18n.init();
        I18n.bindEvents();
    }
    if (typeof OnboardingWizard !== 'undefined') {
        OnboardingWizard.init();
    }
    ensureFirstRunTimestamp();
    const onboardingDone = localStorage.getItem('onboarding_completed') === 'true' || localStorage.getItem('onboarding_skipped') === 'true';
    if (!settings.pinHash && !onboardingDone) {
        if (typeof OnboardingWizard !== 'undefined') {
            OnboardingWizard.open(1);
        } else {
            document.getElementById('forced-pin-setup-screen').classList.remove('hidden');
            setTimeout(() => document.getElementById('input-forced-pin').focus(), 50);
        }
    } else if (settings.pinEnabled && settings.pinHash) {
        showLockScreen();
    } else {
        checkReminders();
        checkBackupReminder();
    }
});


function getChangelogForVersion(ver) {
    return APP_CHANGELOG[ver] || APP_CHANGELOG.latest || '';
}

function getSystemNotificationCount() {
    let count = 0;
    const runningVer = getRunningAppVersion();
    if (localStorage.getItem('last_seen_changelog') !== runningVer && getChangelogForVersion(runningVer)) {
        count += 1;
    }
    try {
        const reminders = DataManager.getReminders ? DataManager.getReminders() : [];
        const now = new Date();
        const todayStr = now.toISOString().slice(0, 10);
        // Đếm lịch hẹn chưa hoàn thành hôm nay hoặc quá hạn
        const pending = reminders.filter(r => !r.completed && r.date && r.date <= todayStr);
        count += pending.length;
    } catch (e) {}
    return count;
}

function updateSystemNotificationBadge() {
    const notifBadge = document.getElementById('notification-badge');
    if (!notifBadge) return;
    const count = getSystemNotificationCount();
    if (count > 0) {
        notifBadge.textContent = count > 9 ? '9+' : String(count);
        notifBadge.classList.remove('hidden');
    } else {
        notifBadge.textContent = '';
        notifBadge.classList.add('hidden');
    }
}

function loadSystemNotifications() {
    const notifList = document.getElementById('notifications-list');
    if (!notifList) return;
    
    notifList.innerHTML = '';
    const runningVer = getRunningAppVersion();
    const matchedChangelog = getChangelogForVersion(runningVer);
    const isNewChangelog = localStorage.getItem('last_seen_changelog') !== runningVer && !!matchedChangelog;
    const changelogText = matchedChangelog || getChangelogForVersion(CURRENT_APP_VERSION) || 'Cập nhật hệ thống tối ưu hóa giao diện và dịch vụ AI.';
    const listHtml = '<ul style="margin: 0; padding-left: 20px; font-size: 13px; color: var(--text-color); margin-bottom: 12px; line-height: 1.5;">' + changelogText.split('\n').map(line => '<li style="margin-bottom: 6px;">' + UI.escapeHtml(line.replace('• ', '')) + '</li>').join('') + '</ul>';

    // 1. Nếu có thông báo phiên bản MỚI chưa đọc -> Hiển thị thẻ thông báo nổi bật kèm nút "Đã nắm rõ"
    if (isNewChangelog) {
        const updateDiv = document.createElement('div');
        updateDiv.id = 'panel-new-changelog';
        updateDiv.className = 'neumorphic-panel';
        updateDiv.style.padding = '14px';
        updateDiv.style.marginBottom = '12px';
        updateDiv.style.borderLeft = '4px solid #e74c3c';
        updateDiv.style.background = 'rgba(231, 76, 60, 0.05)';
        
        updateDiv.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                <h4 style="color: #e74c3c; margin: 0; font-size: 15px; display: flex; align-items: center; gap: 6px;">
                    <span class="material-symbols-rounded">campaign</span> Thông báo: Phiên bản ${runningVer}
                </h4>
                <span style="font-size: 11px; padding: 2px 8px; border-radius: 12px; background: #e74c3c; color: white; font-weight: 600;">
                    Mới
                </span>
            </div>
            ${listHtml}
            <button id="btn-dismiss-changelog" class="primary-btn neumorphic-btn" style="font-size: 13px; padding: 7px 12px; width: 100%; justify-content: center;">
                Đã nắm rõ
            </button>
        `;
        notifList.appendChild(updateDiv);

        updateDiv.querySelector('#btn-dismiss-changelog').addEventListener('click', () => {
            localStorage.setItem('last_seen_changelog', runningVer);
            updateSystemNotificationBadge();
            showToast('Đã nắm rõ thông báo phiên bản!', 'success');
            // Tải lại ngay danh sách thông báo để thẻ thông báo biến mất lập tức
            loadSystemNotifications();
        });
    }

    // 2. Danh sách lịch hẹn cần chú ý
    try {
        const reminders = DataManager.getReminders ? DataManager.getReminders() : [];
        const members = DataManager.getMembers ? DataManager.getMembers() : [];
        const now = new Date();
        const todayStr = now.toISOString().slice(0, 10);
        const pending = reminders.filter(r => !r.completed);
        
        const remDiv = document.createElement('div');
        remDiv.className = 'neumorphic-panel';
        remDiv.style.padding = '14px';
        remDiv.style.marginBottom = '12px';
        remDiv.style.borderLeft = '4px solid #e67e22';
        remDiv.style.background = 'rgba(230, 126, 34, 0.05)';

        if (pending.length > 0) {
            let remListHtml = pending.slice(0, 5).map(r => {
                const member = members.find(m => m.id === r.memberId);
                const memName = UI.escapeHtml(member ? member.name : 'Thành viên');
                const remTitle = UI.escapeHtml(r.title || 'Lịch nhắc');
                const isOverdue = r.date && r.date < todayStr;
                const isToday = r.date === todayStr;
                return `
                    <div style="display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-bottom: 1px dashed rgba(0,0,0,0.1); font-size: 13px;">
                        <div>
                            <strong style="color: var(--primary-blue);">${memName}</strong>: ${remTitle}
                            <div style="font-size: 11px; color: ${isOverdue ? '#e74c3c' : (isToday ? '#d97706' : '#64748b')}; font-weight: 500;">
                                ${isOverdue ? '⚠️ Quá hạn: ' : (isToday ? '🔔 Hôm nay: ' : '📅 Sắp tới: ')}${UI.escapeHtml(r.date || '')} ${UI.escapeHtml(r.time || '')}
                            </div>
                        </div>
                        <label style="display: flex; align-items: center; gap: 4px; font-size: 12px; cursor: pointer; white-space: nowrap;">
                            <input type="checkbox" class="chk-complete-reminder" data-id="${UI.escapeHtml(r.id)}"> Xong
                        </label>
                    </div>
                `;
            }).join('');

            remDiv.innerHTML = `
                <h4 style="color: #e67e22; margin: 0 0 10px 0; font-size: 15px; display: flex; align-items: center; gap: 6px;">
                    <span class="material-symbols-rounded">event_available</span> Lịch khám & Uống thuốc (${pending.length})
                </h4>
                ${remListHtml}
            `;
        } else {
            remDiv.innerHTML = `
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                    <div style="font-size: 13px; color: var(--text-muted); display: flex; align-items: center; gap: 6px;">
                        <span class="material-symbols-rounded" style="color: #10b981;">task_alt</span> Không có lịch hẹn quá hạn nào.
                    </div>
                    <button type="button" id="btn-notif-new-reminder" class="secondary-btn neumorphic-btn" style="font-size: 12px; padding: 5px 10px;">
                        + Lịch mới
                    </button>
                </div>
            `;
        }
        remDiv.querySelector('#btn-notif-new-reminder')?.addEventListener('click', () => { closeModal('modal-notifications'); openModal('modal-reminder'); });
        notifList.appendChild(remDiv);
    } catch (e) {
        console.error(e);
    }

    // 3. Nếu không có thông báo phiên bản mới -> Hiển thị mục thu gọn để xem lại khi cần (không hiện nút "Đã nắm rõ" nữa)
    if (!isNewChangelog) {
        const historyDiv = document.createElement('details');
        historyDiv.id = 'panel-changelog-history';
        historyDiv.style.marginBottom = '12px';
        historyDiv.style.fontSize = '12.5px';
        historyDiv.style.color = 'var(--text-muted)';
        historyDiv.style.background = 'rgba(0,0,0,0.02)';
        historyDiv.style.borderRadius = '10px';
        historyDiv.style.padding = '8px 12px';
        historyDiv.innerHTML = `
            <summary style="cursor: pointer; font-weight: 500; color: var(--text-dark, #2d3436); display: flex; align-items: center; justify-content: space-between;">
                <span style="display: flex; align-items: center; gap: 6px;">
                    <span class="material-symbols-rounded" style="font-size: 16px; color: #10b981;">check_circle</span>
                    Ghi chú phiên bản ${runningVer} (Đã đọc)
                </span>
                <span style="font-size: 11px; color: var(--text-muted);">Xem lại ▾</span>
            </summary>
            <div style="margin-top: 8px; padding-top: 8px; border-top: 1px dashed rgba(0,0,0,0.08);">
                ${listHtml}
            </div>
        `;
        notifList.appendChild(historyDiv);
    }

    // 4. Nút thử kiểm tra chuông báo và thông báo hệ thống
    const testDiv = document.createElement('div');
    testDiv.style.textAlign = 'center';
    testDiv.style.marginTop = '8px';
    testDiv.innerHTML = `
        <button id="btn-test-notification-bell" type="button" class="secondary-btn neumorphic-btn" style="width: 100%; font-size: 12.5px; padding: 9px 12px; justify-content: center; gap: 6px;">
            <span class="material-symbols-rounded" style="font-size: 18px; color: var(--primary-blue);">notifications_active</span>
            Bấm để kiểm tra chuông & thông báo
        </button>
    `;
    notifList.appendChild(testDiv);

    testDiv.querySelector('#btn-test-notification-bell')?.addEventListener('click', () => {
        showToast('🔔 Chuông và hệ thống thông báo đang hoạt động tốt!', 'success');
        if ('Notification' in window && Notification.permission === 'granted') {
            try {
                new Notification('Health Care - Thông báo kiểm tra', {
                    body: 'Hệ thống thông báo và chuông báo đang hoạt động hoàn hảo!',
                    icon: './icon-192.png'
                });
            } catch(e) {}
        }
    });

    updateSystemNotificationBadge();
}

function updateNotificationPermissionBanner() {
    const banner = document.getElementById('notification-permission-banner');
    if (!banner) return;
    if (!('Notification' in window)) {
        banner.style.display = 'block';
        banner.style.background = '#fef3c7';
        banner.style.color = '#92400e';
        banner.style.border = '1px solid #fcd34d';
        banner.innerHTML = '⚠️ Trình duyệt này không hỗ trợ Web Notification.';
        return;
    }
    if (Notification.permission === 'granted') {
        banner.style.display = 'block';
        banner.style.background = '#dcfce7';
        banner.style.color = '#15803d';
        banner.style.border = '1px solid #86efac';
        banner.innerHTML = '✅ <strong>Thông báo thiết bị:</strong> Đã được cấp quyền hoạt động.';
    } else if (Notification.permission === 'denied') {
        banner.style.display = 'block';
        banner.style.background = '#fee2e2';
        banner.style.color = '#b91c1c';
        banner.style.border = '1px solid #fca5a5';
        banner.innerHTML = '❌ <strong>Thông báo đang bị chặn:</strong> Nhấn vào biểu tượng ổ khóa 🔒 trên thanh địa chỉ, chọn <em>Bật thông báo</em> để nhận được chuông.';
    } else {
        banner.style.display = 'block';
        banner.style.background = '#eff6ff';
        banner.style.color = '#1e40af';
        banner.style.border = '1px solid #bfdbfe';
        banner.innerHTML = '🔔 Chưa bật thông báo: <button type="button" id="btn-banner-request-notif" style="margin-left: 8px; padding: 4px 8px; font-size: 12px; background: #3b82f6; color: white; border: none; border-radius: 4px; cursor: pointer;">Bật thông báo ngay</button>';
        document.getElementById('btn-banner-request-notif')?.addEventListener('click', async () => {
            await Notification.requestPermission();
            updateNotificationPermissionBanner();
        });
    }
}

function initDashboard() {
    const members = DataManager.getMembers();
    UI.renderMembersList(members);
    updateSystemNotificationBadge();
}

// --- EVENT LISTENERS ---
function setupEventListeners() {
    // Nút cuộn lên đầu trang chi tiết thành viên
    document.getElementById('btn-scroll-top-detail')?.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    document.querySelectorAll('.btn-scroll-modal-top').forEach(btn => {
        btn.addEventListener('click', () => {
            const modalContent = btn.closest('.modal-content');
            if (modalContent) modalContent.scrollTo({ top: 0, behavior: 'smooth' });
        });
    });

    // Modals Close
    document.querySelectorAll('.close-modal').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const modal = e.target.closest('.modal-overlay');
            if (modal) closeModal(modal.id);
        });
    });

    // Settings Modal
    document.getElementById('btn-settings').addEventListener('click', () => {
        const settings = DataManager.getSettings();
        const inputLang = document.getElementById('input-language');
        if (inputLang) {
            inputLang.value = settings.language || 'vi';
        }
        
        AISettingsUI.render();
        fillMedTimeInputs(settings);
        updatePinUIState();
        
        // Render danh sách thành viên cho Cài đặt Chuông báo
        const members = DataManager.getMembers();
        const alarmMembersContainer = document.getElementById('alarm-members-settings');
        if (alarmMembersContainer) {
            alarmMembersContainer.innerHTML = '';
            if (members.length === 0) {
                alarmMembersContainer.innerHTML = '<div style="font-size:13px; color:var(--text-muted);">Chưa có thành viên nào.</div>';
            } else {
                members.forEach(m => {
                    const isMuted = (settings.mutedMembers || []).includes(m.id);
                    const div = document.createElement('label');
                    div.style.display = 'flex';
                    div.style.alignItems = 'center';
                    div.style.gap = '8px';
                    div.style.cursor = 'pointer';
                    div.style.fontSize = '14px';
                    div.innerHTML = `
                        <input type="checkbox" class="chk-alarm-member" value="${m.id}" ${!isMuted ? 'checked' : ''} style="width:16px; height:16px;">
                        <span>${UI.escapeHtml(m.name)}</span>
                    `;
                    alarmMembersContainer.appendChild(div);
                });
            }
        }
        
        updateNotificationPermissionBanner();
        openModal('modal-settings');
    });
    
    // Nút thử chuông và giao diện báo thức mẫu
    document.getElementById('btn-test-alarm-modal')?.addEventListener('click', () => {
        const now = new Date();
        const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const testRm = {
            id: 'test-med-alarm',
            title: '💊 Lịch uống thuốc (Mẫu thử)',
            isPlan: true,
            type: 'medication_plan',
            triggerTimeStr: timeStr,
            timeKey: `test_${timeStr}`,
            medications: [
                { name: 'Thuốc mẫu (Ví dụ: Panadol Extra)', dosage: '1 viên', usage: 'Uống sau bữa ăn no' }
            ]
        };
        triggerAlarm(testRm);
    });

    document.getElementById('btn-test-alarm')?.addEventListener('click', (e) => {
        const btn = e.currentTarget;
        if (isAlarmRinging) {
            stopLoudBell();
            btn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 16px;">play_arrow</span> Nghe thử chuông';
        } else {
            const soundUrl = document.getElementById('input-alarm-sound').value;
            playLoudBell(soundUrl);
            btn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 16px;">stop</span> Dừng nghe';
        }
    });

    document.getElementById('btn-request-all-permissions')?.addEventListener('click', async () => {
        let results = [];
        
        // 1. Quyền Thông báo
        if ('Notification' in window) {
            const permission = await Notification.requestPermission();
            results.push(`- Thông báo nhắc hẹn: ${permission === 'granted' ? 'Đã cấp ✅' : 'Từ chối ❌'}`);
        } else {
            results.push(`- Thông báo nhắc hẹn: Không hỗ trợ ⚠️`);
        }
        
        // 2. Quyền Lưu trữ bền vững (Persistent Storage)
        if (navigator.storage && navigator.storage.persist) {
            const isPersisted = await navigator.storage.persist();
            results.push(`- Lưu trữ dữ liệu an toàn: ${isPersisted ? 'Đã cấp ✅' : 'Từ chối ❌'}`);
        } else {
            results.push(`- Lưu trữ dữ liệu an toàn: Không hỗ trợ ⚠️`);
        }
        
        alert("Trạng thái cấp quyền:\n" + results.join("\n"));
    });

    
    document.getElementById('btn-save-settings').addEventListener('click', () => {
        const alarmSound = document.getElementById('input-alarm-sound') ? document.getElementById('input-alarm-sound').value : DEFAULT_ALARM_SOUND_URL;
        const mutedMembers = Array.from(document.querySelectorAll('.chk-alarm-member:not(:checked)')).map(cb => cb.value);

        const inputLang = document.getElementById('input-language');
        const language = inputLang ? inputLang.value : (settings.language || 'vi');
        if (typeof I18n !== 'undefined') {
            I18n.setLanguage(language);
        }

        DataManager.saveSettings({
            language: language,
            ...AISettingsUI.collect(), // quốc gia, API Key (miễn phí/trả phí), mô hình theo tác vụ, hạn mức trần
            ...collectMedTimes(), // giờ uống thuốc mặc định: sáng/trưa/chiều/tối
            alarmSound: alarmSound,
            mutedMembers: mutedMembers
        });

        closeModal('modal-settings');
        showToast("Đã lưu Cài đặt Hệ thống.");
    });

    // Helper tải file backup về máy
    function triggerDownloadBackup(jsonData, fileName) {
        const blob = new Blob([jsonData], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    function generateBackupFileName() {
        const now = new Date();
        const dd = String(now.getDate()).padStart(2, '0');
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const yy = String(now.getFullYear()).slice(-2);
        const hour = String(now.getHours()).padStart(2, '0');
        const minute = String(now.getMinutes()).padStart(2, '0');
        return `medical_backup_${dd}${mm}${yy}_${hour}${minute}.json`;
    }

    // Backup & Restore
    document.getElementById('btn-export-data')?.addEventListener('click', async () => {
        const backupOpts = await askBackupOptions();
        if (!backupOpts) return;
        const btn = document.getElementById('btn-export-data');
        const originalText = btn.innerHTML;
        try {
            btn.innerHTML = '<span class="material-symbols-rounded" style="vertical-align: text-bottom; font-size: 20px;">hourglass_empty</span> Đang tạo...';
            btn.disabled = true;

            const jsonData = await DataManager.exportData(backupOpts);
            const fileName = generateBackupFileName();
            triggerDownloadBackup(jsonData, fileName);

            // Ghi lại mốc backup gần nhất để tắt nhắc nhở định kỳ cho đến lần hạn tiếp theo
            DataManager.saveSettings({ lastBackupAt: Date.now(), backupReminderSnoozeUntil: null });
            hideBackupReminder();
            showToast('Đã tải file sao lưu về máy thành công (' + describeBackupOptions(backupOpts) + ')!');
        } catch (e) {
            alert("Lỗi khi sao lưu dữ liệu: " + e.message);
        } finally {
            btn.innerHTML = originalText;
            btn.disabled = false;
        }
    });

    // Chia sẻ file backup trực tiếp qua Zalo, Email, Messenger, AirDrop...
    let preparedShareFile = null;
    let preparedShareFileName = null;
    let preparedShareJsonData = null;
    let isSharePrepared = false;

    document.getElementById('btn-share-backup')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        
        // Nếu đã chuẩn bị xong, bấm lần 2 sẽ kích hoạt share thực sự
        if (isSharePrepared) {
            if (!preparedShareFile) return;
            try {
                if (navigator.canShare && navigator.canShare({ files: [preparedShareFile] })) {
                    await navigator.share({
                        title: 'Hồ sơ Y tế Gia đình',
                        text: 'File sao lưu hồ sơ y tế gia đình. Mở ứng dụng và bấm "Khôi Phục" để nạp dữ liệu.',
                        files: [preparedShareFile]
                    });
                    showToast('Đã mở bảng chia sẻ thành công!');
                } else {
                    triggerDownloadBackup(preparedShareJsonData, preparedShareFileName);
                    alert('Trình duyệt của bạn không hỗ trợ mở bảng chia sẻ ứng dụng. File đã được tải về máy.');
                }
            } catch (shareErr) {
                if (shareErr.name !== 'AbortError') {
                    triggerDownloadBackup(preparedShareJsonData, preparedShareFileName);
                    alert('Lỗi chia sẻ: ' + shareErr.message + '. Đang chuyển sang tải file xuống.');
                }
            }

            isSharePrepared = false;
            btn.innerHTML = '<span class="material-symbols-rounded">share</span> Chia sẻ';
            btn.style.background = '';
            return;
        }

        const shareOpts = await askBackupOptions();
        if (!shareOpts) return;
        const originalText = btn.innerHTML;
        try {
            btn.innerHTML = '<span class="material-symbols-rounded" style="vertical-align: text-bottom; font-size: 20px;">hourglass_empty</span> Đang tạo file...';
            btn.disabled = true;

            const jsonData = await DataManager.exportData(shareOpts);
            const fileName = generateBackupFileName();
            const shareFileName = fileName.replace('.json', '.txt');
            const file = new File([jsonData], shareFileName, { type: 'text/plain' });

            preparedShareFile = file;
            preparedShareFileName = fileName;
            preparedShareJsonData = jsonData;

            DataManager.saveSettings({ lastBackupAt: Date.now(), backupReminderSnoozeUntil: null });
            hideBackupReminder();

            // Cập nhật trạng thái
            isSharePrepared = true;
            btn.innerHTML = '<span class="material-symbols-rounded" style="vertical-align: text-bottom; font-size: 20px;">done</span> Bấm Lại Lần Nữa Để Gửi';
            btn.disabled = false;
            btn.style.background = 'linear-gradient(135deg, #f39c12, #d35400)'; // Đổi màu cảnh báo
            
            // Hủy trạng thái nếu không bấm sau 10 giây
            setTimeout(() => {
                if (isSharePrepared) {
                    isSharePrepared = false;
                    btn.innerHTML = originalText;
                    btn.style.background = '';
                }
            }, 10000);

        } catch (err) {
            alert("Lỗi khi chuẩn bị file chia sẻ: " + err.message);
            btn.innerHTML = originalText;
            btn.disabled = false;
        }
    });

    document.getElementById('btn-import-data').addEventListener('click', () => {
        document.getElementById('input-import-data').click();
    });

    document.getElementById('input-import-data').addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        if (await window.showConfirm("LƯU Ý: Những mục có trong file sao lưu (dữ liệu hồ sơ / cài đặt / API Key) sẽ GHI ĐÈ lên dữ liệu hiện tại trên máy này. Bạn có chắc chắn muốn tiếp tục?")) {
            const reader = new FileReader();
            reader.onload = async (event) => {
                try {
                    const btn = document.getElementById('btn-import-data');
                    btn.innerHTML = '<span class="material-symbols-rounded" style="vertical-align: text-bottom; font-size: 20px;">hourglass_empty</span> Đang khôi phục...';
                    btn.disabled = true;

                    const restored = await DataManager.importData(event.target.result);
                    alert("Khôi phục thành công (" + describeBackupOptions(restored) + "). Ứng dụng sẽ tự động tải lại.");
                    window.location.reload();
                } catch (err) {
                    alert("Lỗi khôi phục: " + err.message);
                    document.getElementById('btn-import-data').disabled = false;
                    document.getElementById('btn-import-data').innerHTML = '<span class="material-symbols-rounded" style="vertical-align: text-bottom; font-size: 20px;">upload</span> Khôi Phục Dữ Liệu';
                }
            };
            reader.readAsText(file);
        }
        e.target.value = ''; // Reset input
    });

    // Wipe Data Button
    const btnWipeData = document.getElementById('btn-wipe-data');
    if (btnWipeData) {
        btnWipeData.addEventListener('click', () => {
            document.getElementById('input-confirm-action-pin').value = '';
            document.getElementById('confirm-pin-error').classList.add('hidden');
            document.getElementById('modal-confirm-pin').classList.remove('hidden');
            setTimeout(() => document.getElementById('input-confirm-action-pin').focus(), 50);
        });
    }

    const formConfirmPin = document.getElementById('form-confirm-pin');
    if (formConfirmPin) {
        formConfirmPin.addEventListener('submit', async (e) => {
            e.preventDefault();
            const input = document.getElementById('input-confirm-action-pin');
            const pin = input.value.trim();
            const errorEl = document.getElementById('confirm-pin-error');
            
            try {
                if (await DataManager.verifyPin(pin)) {
                    // Valid PIN, execute wipe
                    document.getElementById('modal-confirm-pin').classList.add('hidden');
                    if (await window.showConfirm("CẢNH BÁO CUỐI: Hành động này sẽ xóa VĨNH VIỄN toàn bộ hồ sơ khám bệnh và thành viên. Bạn có chắc chắn?")) {
                        DataManager.wipeAllDataKeepSettings();
                        alert("Đã xóa sạch dữ liệu thành công! Ứng dụng sẽ tải lại.");
                        window.location.reload();
                    }
                } else {
                    errorEl.innerText = 'Mã PIN không đúng, vui lòng thử lại.';
                    errorEl.classList.remove('hidden');
                    input.value = '';
                    input.focus();
                }
            } catch (err) {
                alert(err.message);
            }
        });
    }

    const closeConfirmPinBtn = document.querySelector('#modal-confirm-pin .close-modal');
    if (closeConfirmPinBtn) {
        closeConfirmPinBtn.addEventListener('click', () => {
            document.getElementById('modal-confirm-pin').classList.add('hidden');
        });
    }

    // Exit App Logic
    const btnExitApp = document.getElementById('btn-exit-app');
    if (btnExitApp) {
        btnExitApp.addEventListener('click', (e) => {
            e.preventDefault();
            openModal('modal-exit-app');
        });
    }

    const btnConfirmExit = document.getElementById('btn-confirm-exit');
    if (btnConfirmExit) {
        btnConfirmExit.addEventListener('click', async (e) => {
            e.preventDefault();
            try {
                // 1. Tự động sao lưu dữ liệu trước khi đóng
                if (DataManager.isDataChanged) {
                    try {
                        const exportData = await DataManager.exportData();
                        await AutoBackupStore.saveAutoBackup(exportData);
                    } catch (err) {
                        console.error('Lỗi sao lưu tự động:', err);
                    }
                }

                // 2. Khóa phiên làm việc bảo mật
                sessionStorage.removeItem('pin_unlocked');

                // 3. Đóng modal xác nhận
                closeModal('modal-exit-app');

                // 4. Đóng app ngay lập tức như trước đây (không hiển thị màn hình thông báo trung gian)
                if (window.electron && window.electron.close) {
                    window.electron.close();
                    return;
                }
                if (navigator.app && navigator.app.exitApp) {
                    navigator.app.exitApp();
                    return;
                }

                try {
                    window.open('', '_self', '');
                    window.close();
                } catch(err) {}

                // Nếu trình duyệt chặn window.close(), đóng sạch tab bằng cách chuyển sang about:blank hoặc history.back
                setTimeout(() => {
                    try {
                        window.location.href = 'about:blank';
                    } catch(err) {
                        window.history.back();
                    }
                }, 100);
            } catch (err) {
                console.error('Lỗi khi thoát app:', err);
            }
        });
    }

    // Auto Backup UI Logic
    const btnShowAutoBackups = document.getElementById('btn-show-auto-backups');
    if (btnShowAutoBackups) {
        btnShowAutoBackups.addEventListener('click', async () => {
            try {
                const backups = await AutoBackupStore.getAllAutoBackups();
                const listEl = document.getElementById('auto-backup-list');
                if (backups.length === 0) {
                    listEl.innerHTML = '<div class="empty-state">Chưa có bản sao lưu tự động nào. Hãy thử thêm dữ liệu và đóng ứng dụng để hệ thống tự động tạo bản sao.</div>';
                } else {
                    listEl.innerHTML = backups.map(b => `
                        <div class="member-card neumorphic-card" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; padding: 15px;">
                            <div>
                                <div style="font-weight: 500;">Bản sao lưu tự động</div>
                                <div style="font-size:12px; color:var(--text-muted);">${b.dateString}</div>
                            </div>
                            <button class="primary-btn neumorphic-btn btn-restore-auto" data-id="${b.id}" style="padding: 6px 12px; font-size:13px;">Khôi phục</button>
                        </div>
                    `).join('');
                    
                    listEl.querySelectorAll('.btn-restore-auto').forEach(btn => {
                        btn.addEventListener('click', async (e) => {
                            const id = e.target.dataset.id;
                            if (await window.showConfirm('CẢNH BÁO: Hành động này sẽ GHI ĐÈ toàn bộ dữ liệu hiện tại (bao gồm cài đặt và hồ sơ) bằng bản sao lưu này. Không thể hoàn tác! Bạn có chắc chắn?')) {
                                try {
                                    const backup = await AutoBackupStore.getAutoBackupById(id);
                                    if (backup && backup.data) {
                                        const success = await DataManager.importData(backup.data);
                                        if (success) {
                                            alert('Đã khôi phục dữ liệu thành công!');
                                            location.reload();
                                        }
                                    }
                                } catch (err) {
                                    alert('Lỗi khôi phục: ' + err.message);
                                }
                            }
                        });
                    });
                }
                openModal('modal-auto-backup');
            } catch (err) {
                alert('Không thể tải lịch sử sao lưu: ' + err.message);
            }
        });
    }

    // Backup Reminder Banner
    document.getElementById('btn-backup-reminder-now')?.addEventListener('click', async () => {
        const reminderOpts = await askBackupOptions();
        if (!reminderOpts) return;
        const btn = document.getElementById('btn-backup-reminder-now');
        const origText = btn ? btn.innerHTML : '';
        try {
            if (btn) {
                btn.innerHTML = '<span class="material-symbols-rounded" style="vertical-align: text-bottom; font-size: 16px;">hourglass_empty</span> Đang sao lưu...';
                btn.disabled = true;
            }
            // 1. Xuất dữ liệu và kích hoạt tải file về máy
            const jsonData = await DataManager.exportData(reminderOpts);
            const fileName = generateBackupFileName();
            triggerDownloadBackup(jsonData, fileName);

            // 2. Lưu bản sao lưu tự động vào bộ nhớ dự phòng
            try {
                await AutoBackupStore.saveAutoBackup(await DataManager.exportData()); // bản lưu nội bộ luôn đầy đủ
            } catch (err) {}

            // 3. Ghi nhận thời điểm sao lưu thành công (tắt nhắc nhở định kỳ)
            DataManager.saveSettings({ lastBackupAt: Date.now(), backupReminderSnoozeUntil: null });

            // 4. Đóng banner nhắc nhở ngay lập tức
            hideBackupReminder();
            showToast('Đã tải file sao lưu dữ liệu về máy thành công!', 'success');
        } catch (err) {
            console.error('Lỗi khi sao lưu dữ liệu:', err);
            hideBackupReminder();
            updatePinUIState();
            openModal('modal-settings');
            showToast('Vui lòng kiểm tra lại sao lưu trong Cài đặt.');
        } finally {
            if (btn) {
                btn.innerHTML = origText;
                btn.disabled = false;
            }
        }
    });

    document.getElementById('btn-backup-reminder-later')?.addEventListener('click', () => {
        DataManager.saveSettings({ backupReminderSnoozeUntil: Date.now() + BACKUP_REMINDER_SNOOZE_MS });
        hideBackupReminder();
    });

    // Notifications Modal
    document.getElementById('btn-notifications').addEventListener('click', () => {
        loadSystemNotifications();
        openModal('modal-notifications');
    });



    // DOB Toggle Logic
    document.getElementById('toggle-dob-type').addEventListener('click', (e) => {
        const isYearOnly = document.getElementById('member-dob-full').classList.contains('hidden');
        if (isYearOnly) {
            document.getElementById('member-dob-full').classList.remove('hidden');
            document.getElementById('member-dob-year').classList.add('hidden');
            e.target.innerText = 'Chỉ nhập Năm';
        } else {
            document.getElementById('member-dob-full').classList.add('hidden');
            document.getElementById('member-dob-year').classList.remove('hidden');
            e.target.innerText = 'Nhập chi tiết ngày';
        }
    });

    // Member Modal
    document.getElementById('btn-add-member').addEventListener('click', () => {
        document.getElementById('form-member').reset();
        document.getElementById('member-id').value = '';
        document.getElementById('member-nickname').value = '';
        document.getElementById('member-avatar-preview').src = UI.getAvatarUrl(null);
        document.getElementById('modal-member-title').innerText = 'Thêm thành viên';
        document.getElementById('custom-fields-container').innerHTML = ''; // Clear custom fields
        
        document.getElementById('member-dob-full').classList.remove('hidden');
        document.getElementById('member-dob-year').classList.add('hidden');
        document.getElementById('toggle-dob-type').innerText = 'Chỉ nhập Năm';
        
        document.getElementById('btn-delete-member').classList.add('hidden');
        
        openModal('modal-member');
    });

    // Avatar Upload
    document.getElementById('btn-upload-avatar').addEventListener('click', () => {
        document.getElementById('member-avatar-input').click();
    });
    document.getElementById('member-avatar-input').addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            const url = URL.createObjectURL(file);
            const imageToCrop = document.getElementById('image-to-crop');
            imageToCrop.src = url;
            
            openModal('modal-crop');
            
            if (cropper) {
                cropper.destroy();
            }
            
            setTimeout(() => {
                cropper = new Cropper(imageToCrop, {
                    aspectRatio: 1,
                    viewMode: 1,
                    dragMode: 'move',
                    autoCropArea: 1,
                    restore: false,
                    guides: true,
                    center: true,
                    highlight: false,
                    cropBoxMovable: true,
                    cropBoxResizable: true,
                    toggleDragModeOnDblclick: false,
                });
            }, 100);
            
            e.target.value = '';
        }
    });

    document.getElementById('btn-save-crop').addEventListener('click', () => {
        if (!cropper) return;
        const canvas = cropper.getCroppedCanvas({
            width: 300,
            height: 300
        });
        
        const base64 = canvas.toDataURL('image/jpeg', 0.8);
        document.getElementById('member-avatar-preview').src = base64;
        closeModal('modal-crop');
    });

    // Custom Fields
    document.getElementById('btn-add-custom-field').addEventListener('click', () => {
        const container = document.getElementById('custom-fields-container');
        const fieldRow = document.createElement('div');
        fieldRow.style.display = 'flex';
        fieldRow.style.gap = '10px';
        fieldRow.className = 'custom-field-row';
        fieldRow.innerHTML = `
            <input type="text" class="neumorphic-input custom-field-key" placeholder="Tên mục (VD: Cân nặng)" style="flex: 1;">
            <input type="text" class="neumorphic-input custom-field-value" placeholder="Nội dung (VD: 65kg)" style="flex: 2;">
            <button type="button" class="icon-btn neumorphic-btn danger btn-remove-custom-field" style="padding: 10px;" aria-label="Xóa mục thông tin bổ sung này"><span class="material-symbols-rounded">delete</span></button>
        `;
        container.appendChild(fieldRow);
        
        fieldRow.querySelector('.btn-remove-custom-field').addEventListener('click', () => {
            fieldRow.remove();
        });
    });

    // Save Member
    document.getElementById('form-member').addEventListener('submit', (e) => {
        e.preventDefault();

        const isYearOnly = document.getElementById('member-dob-full').classList.contains('hidden');
        const dobRaw = isYearOnly
            ? document.getElementById('member-dob-year').value.trim()
            : document.getElementById('member-dob-full').value;
        if (!dobRaw) {
            showToast(isYearOnly ? 'Vui lòng nhập năm sinh.' : 'Vui lòng nhập ngày sinh.', 'error');
            return;
        }
        
        const customFields = [];
        document.querySelectorAll('.custom-field-row').forEach(row => {
            const key = row.querySelector('.custom-field-key').value.trim();
            const value = row.querySelector('.custom-field-value').value.trim();
            if (key && value) {
                customFields.push({ key, value });
            }
        });

        const memberData = {
            id: document.getElementById('member-id').value,
            name: document.getElementById('member-name').value,
            nickname: document.getElementById('member-nickname').value,
            dob: isYearOnly ? dobRaw : dobRaw.split('-').reverse().join('/'),
            blood: document.getElementById('member-blood').value,
            height: document.getElementById('member-height').value,
            weight: document.getElementById('member-weight').value,
            conditions: document.getElementById('member-conditions').value,
            avatar: document.getElementById('member-avatar-preview').src,
            customFields: customFields
        };
        DataManager.saveMember(memberData);
        closeModal('modal-member');
        
        if (currentMemberId === memberData.id) {
            loadMemberDetail(currentMemberId); // Đang ở trang detail thì reload detail
        } else {
            initDashboard(); // Reload dashboard
        }
    });

    // Click on Member Card
    document.getElementById('members-grid').addEventListener('click', (e) => {
        const card = e.target.closest('.member-card');
        if (card) {
            const id = card.dataset.id;
            loadMemberDetail(id);
        }
    });

    // Member Actions (Edit / Delete)
    document.getElementById('btn-edit-member').addEventListener('click', () => {
        const member = DataManager.getMemberById(currentMemberId);
        if (member) {
            document.getElementById('member-id').value = member.id;
            document.getElementById('member-name').value = member.name;
            document.getElementById('member-nickname').value = member.nickname || '';
            const dob = member.dob || '';
            if (dob.includes('/')) {
                document.getElementById('member-dob-full').value = dob.split('/').reverse().join('-');
                document.getElementById('member-dob-full').classList.remove('hidden');
                document.getElementById('member-dob-year').classList.add('hidden');
                document.getElementById('toggle-dob-type').innerText = 'Chỉ nhập Năm';
            } else {
                document.getElementById('member-dob-year').value = dob;
                document.getElementById('member-dob-full').classList.add('hidden');
                document.getElementById('member-dob-year').classList.remove('hidden');
                document.getElementById('toggle-dob-type').innerText = 'Nhập chi tiết ngày';
            }
            document.getElementById('member-blood').value = member.blood || '';
            document.getElementById('member-height').value = member.height || '';
            document.getElementById('member-weight').value = member.weight || '';
            document.getElementById('member-conditions').value = member.conditions || '';
            document.getElementById('member-avatar-preview').src = UI.getAvatarUrl(member);
            document.getElementById('modal-member-title').innerText = 'Sửa thông tin thành viên';
            
            const container = document.getElementById('custom-fields-container');
            container.innerHTML = '';
            if (member.customFields && member.customFields.length > 0) {
                member.customFields.forEach(field => {
                    const fieldRow = document.createElement('div');
                    fieldRow.style.display = 'flex';
                    fieldRow.style.gap = '10px';
                    fieldRow.className = 'custom-field-row';
                    fieldRow.innerHTML = `
                        <input type="text" class="neumorphic-input custom-field-key" placeholder="Tên mục" value="${field.key}" style="flex: 1;">
                        <input type="text" class="neumorphic-input custom-field-value" placeholder="Nội dung" value="${field.value}" style="flex: 2;">
                        <button type="button" class="icon-btn neumorphic-btn danger btn-remove-custom-field" style="padding: 10px;" aria-label="Xóa mục thông tin bổ sung này"><span class="material-symbols-rounded">delete</span></button>
                    `;
                    container.appendChild(fieldRow);
                    fieldRow.querySelector('.btn-remove-custom-field').addEventListener('click', () => {
                        fieldRow.remove();
                    });
                });
            }

            document.getElementById('btn-delete-member').classList.remove('hidden');

            openModal('modal-member');
        }
    });

    document.getElementById('btn-delete-member').addEventListener('click', async () => {
        if (await window.showConfirm("Bạn có chắc chắn muốn xóa thành viên này và toàn bộ hồ sơ khám bệnh liên quan?")) {
            const records = DataManager.getRecords(currentMemberId);
            for (let record of records) {
                const images = record.originalImages || (record.originalImage ? [record.originalImage] : []);
                for (let imgId of images) {
                    if (imgId.startsWith('img_')) await ImageStore.deleteImage(imgId);
                }
            }
            DataManager.deleteMember(currentMemberId);
            closeModal('modal-member');
            switchView('view-dashboard');
            initDashboard();
        }
    });

    // Tabs in Detail View
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            // Remove active classes
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('.tab-pane').forEach(p => {
                p.classList.remove('active', 'rotate-in-next', 'rotate-in-prev');
            });

            // Add active class
            btn.classList.add('active');
            document.getElementById(btn.dataset.target).classList.add('active');
            if (btn.dataset.target === 'tab-ai-archive' && typeof window.renderMemberAiArchiveTab === 'function') {
                window.renderMemberAiArchiveTab();
            }

            // Đổi tab hiển thị nội dung khác hẳn (Hồ sơ / Lịch sử khám / Thống kê / Lịch hẹn) —
            // luôn cuộn về đầu trang để người dùng thấy ngay nội dung mới thay vì vẫn đứng ở vị
            // trí cuộn cũ của tab trước (đặc biệt rõ khi tab trước dài, tab sau ngắn hơn nhiều).
            window.scrollTo(0, 0);
        });
    });

    // Xử lý vuốt chuyển tab xoay vòng (3D Carousel effect)
    const tabContents = document.querySelector('.tab-contents');
    if (tabContents) {
        let touchStartX = 0;
        let touchEndX = 0;
        let touchStartY = 0;
        let touchEndY = 0;
        
        tabContents.addEventListener('touchstart', e => {
            touchStartX = e.changedTouches[0].screenX;
            touchStartY = e.changedTouches[0].screenY;
        }, {passive: true});
        
        tabContents.addEventListener('touchend', e => {
            touchEndX = e.changedTouches[0].screenX;
            touchEndY = e.changedTouches[0].screenY;
            handleTabSwipe();
        }, {passive: true});
        
        function handleTabSwipe() {
            const swipeThresholdX = 50; // Quét ít nhất 50px ngang mới tính
            const swipeThresholdY = 50; // Quét quá 50px dọc thì bỏ qua (chắc là cuộn trang)
            const deltaX = touchEndX - touchStartX;
            const deltaY = touchEndY - touchStartY;
            
            if (Math.abs(deltaX) > swipeThresholdX && Math.abs(deltaY) < swipeThresholdY) {
                const tabs = Array.from(document.querySelectorAll('.tab-btn'));
                if (tabs.length === 0) return;
                
                const activeIndex = tabs.findIndex(btn => btn.classList.contains('active'));
                if (activeIndex === -1) return;
                
                let nextIndex = activeIndex;
                let directionClass = '';
                
                if (deltaX < 0) {
                    // Vuốt sang trái -> Trang tiếp theo
                    nextIndex = (activeIndex + 1) % tabs.length;
                    directionClass = 'rotate-in-next';
                } else {
                    // Vuốt sang phải -> Trang trước đó
                    nextIndex = (activeIndex - 1 + tabs.length) % tabs.length;
                    directionClass = 'rotate-in-prev';
                }
                
                // Chuyển tab
                tabs[nextIndex].click();
                
                // Gắn class hiệu ứng 3D
                const targetPane = document.getElementById(tabs[nextIndex].dataset.target);
                if (targetPane) {
                    // Buộc trình duyệt reflow để chạy lại animation
                    void targetPane.offsetWidth;
                    targetPane.classList.add(directionClass);
                }
            }
        }
    }

    // Format helpers for UI
    function formatDateShort(isoString) {
        if (!isoString) return '';
        const d = new Date(isoString);
        return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' + d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    }

    // Evaluate Health Trend Action
    document.getElementById('btn-evaluate-trend').addEventListener('click', () => {
        if (!currentMemberId) return;
        const records = DataManager.getRecords(currentMemberId);
        if (!records || records.length === 0) {
            alert('Thành viên này chưa có hồ sơ khám bệnh nào để đánh giá.');
            return;
        }
        
        renderTrendReportsList();
        openModal('modal-trend-history');
    });

    function renderTrendReportsList() {
        const container = document.getElementById('trend-reports-list');
        const reports = DataManager.getTrendReports(currentMemberId);
        container.innerHTML = '';
        if (!reports || reports.length === 0) {
            container.innerHTML = '<p style="color: var(--text-muted); font-size: 14px; text-align: center;">Chưa có bản đánh giá nào được lưu.</p>';
            return;
        }

        reports.forEach(r => {
            let summaryHTML = r.comparedRecordsSummary || '';
            if (!summaryHTML.includes('<br>') && r.recordIds && r.recordIds.length > 0) {
                const allRecords = DataManager.getRecords(currentMemberId);
                const usedRecords = allRecords.filter(rec => r.recordIds.includes(rec.id));
                if (usedRecords.length > 0) {
                    const sortedRecords = [...usedRecords].sort((a,b) => new Date(a.date) - new Date(b.date));
                    summaryHTML = `Được đánh giá từ ${sortedRecords.length} hồ sơ:<br>` + 
                              sortedRecords.map(rec => { let name = rec.hospital || rec.disease || 'Khám bệnh'; if (name.length > 35) name = name.substring(0, 35) + '...'; return `- Hồ sơ: ${name} (Ngày ${formatDateShort(rec.date)})`; }).join('<br>');
                    r.comparedRecordsSummary = summaryHTML;
                    DataManager.saveTrendReport(currentMemberId, r);
                }
            }
            
            const div = document.createElement('div');
            div.className = 'neumorphic-panel clickable-row';
            div.style.padding = '12px';
            div.style.borderRadius = '12px';
            div.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: flex-start;">
                    <div>
                        <div style="font-weight: 600; color: var(--primary-blue); font-size: 14px;">${UI.escapeHtml(r.title || 'Đánh giá xu hướng')}${(r.modelLabel || r.provider) ? ` (${UI.escapeHtml(r.modelLabel || r.provider)})` : ''}</div>
                        <div style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">${formatDateShort(r.date)}</div>
                        <div style="font-size: 12px; color: var(--text-muted); margin-top: 2px;">${summaryHTML}</div>
                    </div>
                    <button class="icon-btn danger btn-del-trend" data-id="${r.id}" style="padding: 4px;"><span class="material-symbols-rounded" style="font-size: 18px;">delete</span></button>
                </div>
            `;
            
            // Xoá
            div.querySelector('.btn-del-trend').addEventListener('click', async (e) => {
                e.stopPropagation();
                if (await window.showConfirm('Xóa bản đánh giá này?')) {
                    DataManager.deleteTrendReport(currentMemberId, r.id);
                    renderTrendReportsList();
                }
            });

            // Mở xem lại
            div.addEventListener('click', () => {
                window.currentTrendMetadata = r;
                const ts = DataManager.formatArchiveTimestamp(r.date);
                const trModelLabel = r.modelLabel || r.provider || '';
                if (typeof window.openSavedAiArchiveItem === 'function') {
                    window.openSavedAiArchiveItem({
                        id: 'legacy_tr_' + r.id,
                        memberId: currentMemberId,
                        category: 'trend',
                        createdAt: ts.iso,
                        timeLabel: ts.timeLabel,
                        displayTime: ts.displayTime,
                        fileName: DataManager.buildArchiveFileName('trend', ts.iso, '', trModelLabel),
                        title: r.title || 'Đánh giá xu hướng sức khỏe',
                        modelId: r.modelId || '',
                        modelLabel: trModelLabel,
                        provider: trModelLabel,
                        content: r.content
                    });
                } else {
                    document.querySelector('#modal-ai-assessment .modal-header h3').innerHTML = `<span class="material-symbols-rounded ai-sparkle">history</span> Đánh giá xu hướng sức khỏe${trModelLabel ? ` (${UI.escapeHtml(trModelLabel)})` : ''}`;
                    document.getElementById('ai-assessment-loading').classList.add('hidden');
                    const contentEl = document.getElementById('ai-assessment-content');
                    contentEl.innerHTML = UI.renderMarkdown(r.content);
                    attachSectionTtsButtons(contentEl, 'assessment', '#ai-assessment-content');
                    openModal('modal-ai-assessment');
                }
            });
            container.appendChild(div);
        });
    }

    document.getElementById('btn-create-new-trend').addEventListener('click', async () => {
        const records = DataManager.getRecords(currentMemberId);
        const member = DataManager.getMembers().find(m => m.id === currentMemberId);
        const plannedPlan = AIConfig.resolve('trend');
        const plannedModelName = AIConfig.formatModelDisplayName(plannedPlan.provider, plannedPlan.model);
        
        document.getElementById('ai-assessment-archive-bar')?.classList.add('hidden');
        window.currentArchiveItem = null;
        document.querySelector('#modal-ai-assessment .modal-header h3').innerHTML = `<span class="material-symbols-rounded ai-sparkle">auto_awesome</span> Đánh giá xu hướng (${UI.escapeHtml(plannedModelName)})`;
        openModal('modal-ai-assessment');
        const loading = document.getElementById('ai-assessment-loading');
        const content = document.getElementById('ai-assessment-content');
        
        loading.innerHTML = `<span class="loading-spinner"></span> ${UI.escapeHtml(plannedModelName)} đang phân tích toàn bộ lịch sử khám bệnh...`;
        loading.classList.remove('hidden');
        content.innerHTML = '';
        
        try {
            const metaOut = {};
            const mdText = await AIService.evaluateHealthTrend(records, member, { metaOut });
            const actualProvider = metaOut.provider || plannedPlan.provider;
            const actualModelId = metaOut.model || plannedPlan.model;
            const actualModelName = AIConfig.formatModelDisplayName(actualProvider, actualModelId);
            document.querySelector('#modal-ai-assessment .modal-header h3').innerHTML = `<span class="material-symbols-rounded ai-sparkle">trending_up</span> Đánh giá xu hướng (${UI.escapeHtml(actualModelName)})`;
            loading.classList.add('hidden');
            content.innerHTML = UI.renderMarkdown(mdText);
            
            // Nút "Nghe phần này" cho từng tiêu đề (xem attachSectionTtsButtons)
            attachSectionTtsButtons(content, 'assessment', '#ai-assessment-content');
            
            // Tạo metadata chờ người dùng bấm Lưu
            let summary = '';
            if (records.length > 0) {
                const sortedRecords = [...records].sort((a,b) => new Date(a.date) - new Date(b.date));
                summary = `Được đánh giá từ ${sortedRecords.length} hồ sơ:<br>` + 
                          sortedRecords.map(r => { let name = r.hospital || r.disease || 'Khám bệnh'; if (name.length > 35) name = name.substring(0, 35) + '...'; return `- Hồ sơ: ${name} (Ngày ${formatDateShort(r.date)})`; }).join('<br>');
            }
            window.currentTrendMetadata = {
                title: 'Đánh giá xu hướng sức khỏe',
                date: new Date().toISOString(),
                recordIds: records.map(r => r.id),
                comparedRecordsSummary: summary,
                modelId: actualModelId,
                modelLabel: actualModelName,
                provider: actualModelName,
                content: mdText
            };
            
            // TỰ ĐỘNG LƯU ĐỂ TRÁNH MẤT KHI VUỐT ĐÓNG & ĐỒNG BỘ VÀO KHO THƯ MỤC ĐÁNH GIÁ AI
            window.currentTrendMetadata.id = 'tr_' + Date.now();
            DataManager.saveTrendReport(currentMemberId, window.currentTrendMetadata);
            const savedArchive = DataManager.saveAiArchiveItem(currentMemberId, {
                category: 'trend',
                createdAt: window.currentTrendMetadata.date,
                trendReportId: window.currentTrendMetadata.id,
                title: 'Đánh giá xu hướng sức khỏe',
                subtitle: `Tổng hợp từ ${records.length} hồ sơ`,
                modelId: actualModelId,
                modelLabel: actualModelName,
                provider: actualModelName,
                content: mdText
            });
            renderTrendReportsList();
            if (typeof window.renderMemberAiArchiveTab === 'function') window.renderMemberAiArchiveTab();
            if (savedArchive && typeof window.syncAssessmentArchiveBar === 'function') {
                const trendList = DataManager.getAiArchiveByMember(currentMemberId).filter(x => x.category === 'trend');
                window.syncAssessmentArchiveBar(savedArchive, trendList);
            }
        } catch (err) {
            loading.classList.add('hidden');
            content.innerHTML = `<p style="color:var(--danger);">Lỗi khi liên hệ AI: ${err.message}</p>`;
        }
    });

    // Record Modal & Actions
    document.getElementById('btn-add-record').addEventListener('click', () => {
        document.getElementById('form-record').reset();
        document.getElementById('record-id').value = '';
        if(document.getElementById('ocr-preview-container')) {
            document.getElementById('ocr-preview-container').style.display = 'none';
            document.getElementById('ocr-preview-container').innerHTML = '';
        }
        if (document.getElementById('btn-scan-analyze')) {
            document.getElementById('btn-scan-analyze').disabled = true;
        }

        document.getElementById('dynamic-fields-container').innerHTML = '';
        if (document.getElementById('record-comprehensive-report-data')) {
            document.getElementById('record-comprehensive-report-data').value = '';
            document.getElementById('btn-view-ai-report').classList.add('hidden');
        }
        document.getElementById('btn-delete-record-modal').classList.add('hidden');
        if (typeof window.resetRecordAiScanState === 'function') window.resetRecordAiScanState();
        
        openModal('modal-record');
    });

    // Save Record
    document.getElementById('form-record').addEventListener('submit', async (e) => {
        e.preventDefault();

        if (typeof window.isAiScanRunning === 'function' && window.isAiScanRunning()) {
            showToast('AI đang phân tích hồ sơ, vui lòng đợi hoàn tất hoặc bấm "Hủy" trước khi lưu.', 'error');
            return;
        }
        if (typeof window.confirmIncompleteAiBeforeSave === 'function') {
            const okToSave = await window.confirmIncompleteAiBeforeSave();
            if (!okToSave) return;
        }
        
        // Save images to ImageStore
        const imgElements = document.querySelectorAll('#ocr-preview-container img');
        const imageIds = [];
        try {
            for (let img of imgElements) {
                if (img.dataset.imgId) {
                    imageIds.push(img.dataset.imgId); // Already saved
                } else if (img.src && img.src.startsWith('data:image')) {
                    const id = await ImageStore.saveImage(img.src);
                    imageIds.push(id);
                }
            }
        } catch (imgErr) {
            console.error("Lỗi khi lưu ảnh:", imgErr);
            alert("Bộ nhớ thiết bị đã đầy hoặc không thể lưu thêm ảnh (QuotaExceededError). Chỉ có " + imageIds.length + " ảnh được lưu. Hãy thử xóa bớt hồ sơ cũ hoặc dọn rác điện thoại.");
            // Vẫn tiếp tục lưu hồ sơ với số ảnh đã lưu thành công
        }
        
        const recordData = {
            id: document.getElementById('record-id').value,
            date: document.getElementById('record-date').value,
            type: document.getElementById('record-type').value,
            hospital: document.getElementById('record-hospital').value,
            doctor: document.getElementById('record-doctor').value,
            disease: document.getElementById('record-disease').value,
            cost: UI.parseCostNumber(document.getElementById('record-cost').value),
            treatment: document.getElementById('record-treatment').value,
            // New EMR fields
            bp: document.getElementById('record-bp').value,
            hr: document.getElementById('record-hr').value,
            temp: document.getElementById('record-temp').value,
            spo2: document.getElementById('record-spo2').value,
            symptoms: document.getElementById('record-symptoms').value,
            labs: document.getElementById('record-labs').value,
            note: document.getElementById('record-note').value,
            comprehensiveReport: document.getElementById('record-comprehensive-report-data') ? document.getElementById('record-comprehensive-report-data').value : '',
            originalImages: imageIds
        };
        
        const dynamicFieldRows = document.querySelectorAll('.dynamic-field-row');
        const dynamicFields = [];
        dynamicFieldRows.forEach(row => {
            const k = row.querySelector('.dynamic-field-key').value.trim();
            const v = row.querySelector('.dynamic-field-value').value.trim();
            const isAbnormal = row.querySelector('.dynamic-field-abnormal') ? row.querySelector('.dynamic-field-abnormal').checked : false;
            if(k) {
                dynamicFields.push({ key: k, value: v, isAbnormal: isAbnormal });
            }
        });
        recordData.dynamicFields = dynamicFields;
        
        const prevRecord = recordData.id ? DataManager.getRecords(currentMemberId).find(x => x.id === recordData.id) : null;
        const savedRecord = DataManager.saveRecord(currentMemberId, recordData);
        if (savedRecord.comprehensiveReport && (!prevRecord || prevRecord.comprehensiveReport !== savedRecord.comprehensiveReport)) {
            DataManager.saveAiArchiveItem(currentMemberId, {
                category: 'ocr_report',
                recordId: savedRecord.id,
                title: `Báo cáo quét AI — ${savedRecord.hospital || 'Hồ sơ khám'}`,
                subtitle: [savedRecord.date ? `Ngày khám: ${UI.formatDate(savedRecord.date)}` : '', savedRecord.disease || ''].filter(Boolean).join(' · '),
                provider: getProviderDisplayName(DataManager.getProviderOcr()),
                content: savedRecord.comprehensiveReport
            });
        }
        if (typeof window.resetRecordAiScanState === 'function') window.resetRecordAiScanState();
        closeModal('modal-record');
        reloadRecordsAndStats();

        const isVaccine = recordData.type === 'Tiêm chủng' || 
                          (recordData.type && recordData.type.toLowerCase().includes('tiêm')) || 
                          (typeof AIService !== 'undefined' && AIService.findVaccineInfo(recordData.disease + ' ' + recordData.treatment + ' ' + recordData.symptoms));
        const hasReminderContent = typeof AIService !== 'undefined' && AIService.hasExtractableReminderText
            ? AIService.hasExtractableReminderText(recordData)
            : !!(recordData.treatment || (recordData.disease && recordData.note));
        
        if ((isVaccine || hasReminderContent) && typeof AIService !== 'undefined') {
            setTimeout(() => {
                promptSmartRemindersModal(currentMemberId, recordData);
            }, 350);
        }
    });

    // Delete Modal Record logic
    document.getElementById('btn-delete-record-modal').addEventListener('click', async (e) => {
        const id = e.target.dataset.id;
        if (id && await window.showConfirm("Bạn có chắc chắn muốn xóa hồ sơ khám bệnh này? Dữ liệu không thể khôi phục.")) {
            const record = currentRecords.find(r => r.id === id);
            if (record && record.originalImages) {
                for (let imgId of record.originalImages) {
                    if (imgId.startsWith('img_')) await ImageStore.deleteImage(imgId);
                }
            }
            if (record && record.originalImage && record.originalImage.startsWith('img_')) {
                await ImageStore.deleteImage(record.originalImage);
            }
            
            DataManager.deleteRecord(currentMemberId, id);
            closeModal('modal-record');
            reloadRecordsAndStats();
        }
    });

    // Edit / Delete Record / AI / Image View (Event Delegation)
    document.getElementById('records-list').addEventListener('click', async (e) => {
        const btnEdit = e.target.closest('.btn-edit-record');
        if (btnEdit) {
            try {
                const id = btnEdit.dataset.id;
                const record = currentRecords.find(r => r.id === id);
                if (record) {
                    document.getElementById('record-id').value = record.id;
                document.getElementById('record-date').value = record.date;
                document.getElementById('record-type').value = record.type;
                document.getElementById('record-hospital').value = record.hospital;
                document.getElementById('record-doctor').value = record.doctor || '';
                document.getElementById('record-disease').value = record.disease;
                document.getElementById('record-cost').value = record.cost ? UI.formatCostInput(record.cost) : '';
                document.getElementById('record-treatment').value = record.treatment || '';
                
                // New EMR fields
                document.getElementById('record-bp').value = record.bp || '';
                document.getElementById('record-hr').value = record.hr || '';
                document.getElementById('record-temp').value = record.temp || '';
                document.getElementById('record-spo2').value = record.spo2 || '';
                document.getElementById('record-symptoms').value = record.symptoms || '';
                document.getElementById('record-labs').value = record.labs || '';
                document.getElementById('record-note').value = record.note || '';
                if (document.getElementById('record-comprehensive-report-data')) {
                    document.getElementById('record-comprehensive-report-data').value = record.comprehensiveReport || '';
                    if (record.comprehensiveReport) {
                        document.getElementById('btn-view-ai-report').classList.remove('hidden');
                    } else {
                        document.getElementById('btn-view-ai-report').classList.add('hidden');
                    }
                }

                if (document.getElementById('ocr-preview-container')) {
                    const container = document.getElementById('ocr-preview-container');
                    container.innerHTML = '';
                    
                    const images = record.originalImages || (record.originalImage ? [record.originalImage] : []);
                    if (images.length > 0) {
                        for (let imgData of images) {
                            if (imgData.startsWith('img_')) {
                                try {
                                    const base64 = await ImageStore.getImage(imgData);
                                    if(base64) addImageToPreview(base64, imgData);
                                } catch(err) {
                                    console.error("Lỗi khi tải ảnh đính kèm:", err);
                                }
                            } else {
                                addImageToPreview(imgData); // Legacy base64
                            }
                        }
                    } else {
                        container.style.display = 'none';
                        if (document.getElementById('btn-scan-analyze')) {
                            document.getElementById('btn-scan-analyze').disabled = true;
                        }
                    }
                }
                
                document.getElementById('dynamic-fields-container').innerHTML = '';
                if (record.dynamicFields && record.dynamicFields.length > 0) {
                    record.dynamicFields.forEach(f => {
                        addDynamicFieldRow(f.key, f.value, f.isAbnormal);
                    });
                }
                
                    document.getElementById('btn-delete-record-modal').classList.remove('hidden');
                    document.getElementById('btn-delete-record-modal').dataset.id = record.id;
                    if (typeof window.resetRecordAiScanState === 'function') window.resetRecordAiScanState();
                    
                    openModal('modal-record');
                }
            } catch (err) {
                console.error("Lỗi khi mở form sửa:", err);
                alert("Đã xảy ra lỗi khi mở hồ sơ: " + err.message);
            }
            return;
        }
        
        const btnView = e.target.closest('.record-item');
        if (btnView && !e.target.closest('.record-actions')) {
            try {
                const id = btnView.dataset.id;
                const record = currentRecords.find(r => r.id === id);
                if (record) {
                    await UI.renderRecordDetailModal(record);
                    openModal('modal-view-record');
                } else {
                    alert('Không tìm thấy dữ liệu hồ sơ này trong bộ nhớ!');
                }
            } catch (err) {
                alert('Lỗi mở hồ sơ: ' + err.message + '\n' + err.stack);
            }
            return;
        }
        
        const btnViewImg = e.target.closest('.btn-view-img');
        if (btnViewImg) {
            let src = btnViewImg.dataset.img;
            if (src && src.startsWith('img_')) {
                src = await ImageStore.getImage(src);
            }
            const imgEl = document.getElementById('viewer-image');
            if (imgEl && src) {
                imgEl.src = src;
                viewerZoomScale = 1;
                imgEl.style.transform = 'scale(1)';
            }
            openModal('modal-image-viewer');
            return;
        }
        
        const btnAi = e.target.closest('.btn-ai-assessment') || e.target.closest('.btn-ai-eval');
        if (btnAi) {
            const id = btnAi.dataset.id;
            if (id && typeof window.openRecordAiAssessment === 'function') {
                await window.openRecordAiAssessment(currentMemberId, id, false);
            }
            return;
        }

        const btnSearch = e.target.closest('.btn-search-disease');
        if (btnSearch) {
            const disease = btnSearch.dataset.disease;
            const recId = btnSearch.dataset.id || null;
            if (!disease) return;
            if (typeof window.openRecordDiseaseSearch === 'function') {
                await window.openRecordDiseaseSearch(currentMemberId, recId, disease, false);
            }
            return;
        }
    });

    // AI OCR Handling — hỗ trợ chọn 1/nhiều ảnh, nhiều tệp PDF, chọn nguyên cả thư mục hoặc kéo-thả cả thư mục
    function isPdfOcrFile(file) {
        if (!file) return false;
        const name = String(file.name || '').toLowerCase();
        return file.type === 'application/pdf' || name.endsWith('.pdf');
    }

    function isImageOcrFile(file) {
        if (!file) return false;
        const name = String(file.name || '').toLowerCase();
        return (file.type && file.type.startsWith('image/')) || /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(name);
    }

    function isSupportedOcrFile(file) {
        if (!file) return false;
        const baseName = String(file.name || '').trim();
        if (!baseName || baseName.startsWith('.') || baseName.startsWith('~$')) return false;
        if (/^(thumbs\.db|desktop\.ini)$/i.test(baseName)) return false;
        return isPdfOcrFile(file) || isImageOcrFile(file);
    }

    async function collectDroppedFiles(dataTransfer) {
        if (!dataTransfer) return [];
        const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
        const entries = items
            .filter(it => it.kind === 'file' && typeof it.webkitGetAsEntry === 'function')
            .map(it => it.webkitGetAsEntry())
            .filter(Boolean);
        if (!entries.length) {
            return dataTransfer.files ? Array.from(dataTransfer.files) : [];
        }
        const collected = [];
        const readEntry = async (entry, prefix = '') => {
            if (entry.isFile) {
                const file = await new Promise(resolve => entry.file(f => resolve(f), () => resolve(null)));
                if (file) {
                    try {
                        if (!file.webkitRelativePath && prefix) {
                            Object.defineProperty(file, '_relPath', { value: prefix + file.name, configurable: true });
                        }
                    } catch (e) {}
                    collected.push(file);
                }
            } else if (entry.isDirectory) {
                const reader = entry.createReader();
                let batch = [];
                do {
                    batch = await new Promise(resolve => reader.readEntries(res => resolve(res || []), () => resolve([])));
                    for (const child of batch) {
                        await readEntry(child, `${prefix}${entry.name}/`);
                    }
                } while (batch.length > 0);
            }
        };
        for (const entry of entries) {
            await readEntry(entry, '');
        }
        return collected.length ? collected : (dataTransfer.files ? Array.from(dataTransfer.files) : []);
    }

    async function processSelectedFiles(files, opts = {}) {
        if (!files || files.length === 0) return;
        const collator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });
        const validFiles = Array.from(files)
            .filter(isSupportedOcrFile)
            .sort((a, b) => collator.compare(
                a._relPath || a.webkitRelativePath || a.name || '',
                b._relPath || b.webkitRelativePath || b.name || ''
            ));

        if (validFiles.length === 0) {
            if (typeof showToast === 'function') {
                showToast('Không tìm thấy tệp PDF hoặc hình ảnh xét nghiệm nào trong mục đã chọn.', 'error');
            }
            return;
        }

        const btnScan = document.getElementById('btn-scan-analyze');
        const originalScanText = btnScan.innerHTML;
        let addedFilesCount = 0;
        let addedPagesCount = 0;

        btnScan.innerHTML = `<span class="material-symbols-rounded" style="vertical-align: middle;">hourglass_empty</span> Đang tải ${validFiles.length} tệp...`;
        btnScan.disabled = true;

        try {
            for (let i = 0; i < validFiles.length; i++) {
                const file = validFiles[i];
                try {
                    if (isPdfOcrFile(file)) {
                        btnScan.innerHTML = `<span class="material-symbols-rounded" style="vertical-align: middle;">hourglass_empty</span> Đang đọc PDF ${i + 1}/${validFiles.length}...`;
                        await new Promise(r => setTimeout(r, 30));
                        
                        const arrayBuffer = await file.arrayBuffer();
                        const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
                        
                        for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
                            btnScan.innerHTML = `<span class="material-symbols-rounded" style="vertical-align: middle;">hourglass_empty</span> PDF ${i + 1}/${validFiles.length} · trang ${pageNum}/${pdf.numPages}...`;
                            await new Promise(r => setTimeout(r, 30));
                            
                            const page = await pdf.getPage(pageNum);
                            const viewport = page.getViewport({ scale: 1.35 });
                            const canvas = document.createElement('canvas');
                            const context = canvas.getContext('2d');
                            canvas.height = viewport.height;
                            canvas.width = viewport.width;
                            
                            await page.render({ canvasContext: context, viewport: viewport }).promise;
                            
                            const base64 = canvas.toDataURL('image/jpeg', 0.75);
                            addImageToPreview(base64);
                            addedPagesCount += 1;
                        }
                        addedFilesCount += 1;
                    } else {
                        btnScan.innerHTML = `<span class="material-symbols-rounded" style="vertical-align: middle;">hourglass_empty</span> Đang tải ảnh ${i + 1}/${validFiles.length}...`;
                        await new Promise(r => setTimeout(r, 30));
                        const base64 = await DataManager.fileToBase64(file);
                        if (base64) {
                            addImageToPreview(base64);
                            addedFilesCount += 1;
                            addedPagesCount += 1;
                        }
                    }
                } catch (err) {
                    console.error("Lỗi khi tải file:", err);
                    alert("Có lỗi khi xử lý file " + file.name + ": " + err.message);
                }
            }
            if ((opts.fromFolder || validFiles.length > 1) && addedPagesCount > 0 && typeof showToast === 'function') {
                showToast(`Đã nạp ${addedFilesCount} tệp (${addedPagesCount} trang/ảnh) vào danh sách quét!`, 'success');
            }
        } finally {
            const hasAnyPreview = document.querySelectorAll('#ocr-preview-container img').length > 0;
            btnScan.disabled = !hasAnyPreview;
            setTimeout(() => {
                btnScan.innerHTML = originalScanText;
            }, 300);
        }
    }

    // Nút 1: Thư viện ảnh (Thư viện / Album / Cuộn camera)
    document.getElementById('btn-select-gallery')?.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('record-gallery-input')?.click();
    });

    // Nút 2: Chụp ảnh trực tiếp bằng Camera
    document.getElementById('btn-select-camera')?.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('record-camera-input')?.click();
    });

    // Nút 3: Tệp PDF tài liệu (chọn 1 hoặc nhiều tệp PDF)
    document.getElementById('btn-select-pdf')?.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('record-pdf-input')?.click();
    });

    // Nút 4: Chọn nguyên thư mục (tự quét nạp toàn bộ PDF & ảnh xét nghiệm trong thư mục)
    document.getElementById('btn-select-folder')?.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('record-folder-input')?.click();
    });

    // Bắt sự kiện chọn file từ bất kỳ input nào
    ['record-gallery-input', 'record-camera-input', 'record-pdf-input', 'record-folder-input', 'record-image-input'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', async (e) => {
            if (e.target.files && e.target.files.length > 0) {
                const picked = Array.from(e.target.files);
                e.target.value = '';
                await processSelectedFiles(picked, { fromFolder: id === 'record-folder-input' });
            }
        });
    });

    // Hỗ trợ kéo thả ảnh / file PDF / nguyên cả thư mục trực tiếp vào khung Quét AI
    const ocrDropArea = document.querySelector('.ai-ocr-section');
    if (ocrDropArea) {
        ocrDropArea.addEventListener('dragover', (e) => {
            e.preventDefault();
            ocrDropArea.style.borderColor = 'var(--primary-blue)';
            ocrDropArea.style.background = 'rgba(59, 130, 246, 0.05)';
        });
        ['dragleave', 'dragend'].forEach(type => {
            ocrDropArea.addEventListener(type, (e) => {
                e.preventDefault();
                ocrDropArea.style.borderColor = '';
                ocrDropArea.style.background = '';
            });
        });
        ocrDropArea.addEventListener('drop', async (e) => {
            e.preventDefault();
            ocrDropArea.style.borderColor = '';
            ocrDropArea.style.background = '';
            const droppedFiles = await collectDroppedFiles(e.dataTransfer);
            if (droppedFiles.length > 0) {
                await processSelectedFiles(droppedFiles, { fromFolder: droppedFiles.length > 1 });
            }
        });
    }

    // =========================================================================
    // TRẠNG THÁI & ĐIỀU KHIỂN QUÉT AI HỒ SƠ (chia đợt tự động, ghi nhớ tiến độ để tiếp tục,
    // timeout tự động co giãn theo số ảnh, cho phép hủy, cảnh báo thiếu/cắt ngang)
    // =========================================================================
    const OCR_BATCH_SIZE = 4; // Tối đa 4 ảnh mỗi đợt gọi AI để không quá tải và cho phép chạy tiếp nếu lỗi giữa chừng
    const activeAiScan = { id: 0, controller: null, running: false, interval: null, hideTimer: null };
    let ocrBatchCheckpoint = null; // { signature, totalImages, totalBatches, batchesDone: { [idx]: data }, batchesTruncated: { [idx]: bool }, mergedData, reportDone, reportMarkdown, reportTruncated }
    // Bộ nhớ đệm kết quả Bước 1 theo chữ ký từng đợt ảnh trong phiên mở modal hiện tại:
    // khi người dùng quét 4 ảnh trước rồi tải thêm 5 ảnh nữa bấm quét lần 2, 4 ảnh đầu được giữ nguyên không phải gọi AI đọc lại, và Báo cáo Bước 2 sẽ tự viết lại trên đủ 9 ảnh!
    const ocrBatchCacheBySig = new Map();
    let lastCompletedScanSignature = '';
    let recordAiScanStatus = {
        state: 'idle', // 'idle' | 'running' | 'complete' | 'partial' | 'truncated' | 'outdated' | 'error' | 'cancelled'
        autofillOk: false,
        reportOk: false,
        autofillTruncated: false,
        reportTruncated: false,
        autofillError: '',
        reportError: '',
        batchesDoneCount: 0,
        totalBatches: 0,
        imagesDoneCount: 0,
        totalImages: 0
    };

    const getCheckedOcrImages = () => Array.from(document.querySelectorAll('#ocr-preview-container > div')).filter(div => {
        const cb = div.querySelector('.ai-select-checkbox');
        return !cb || cb.checked;
    }).map(div => {
        const img = div.querySelector('img');
        return img ? (img.dataset.pdfData || img.src) : null;
    }).filter(src => src);

    // Khi người dùng thêm/xóa/bỏ chọn ảnh sau khi đã quét xong -> báo rõ rằng cần bấm "Xử lý thông tin" lại để cập nhật Báo cáo đánh giá mới đầy đủ
    window.notifyOcrImagesModified = () => {
        if (activeAiScan.running || !lastCompletedScanSignature) return;
        const currentImgs = getCheckedOcrImages();
        const curSig = computeImagesSignature(currentImgs);
        if (curSig && curSig !== lastCompletedScanSignature) {
            recordAiScanStatus.state = 'outdated';
            recordAiScanStatus.totalImages = currentImgs.length;
            renderOcrStatusBanner();
        } else if (curSig && curSig === lastCompletedScanSignature && ocrBatchCheckpoint && ocrBatchCheckpoint.signature === curSig && ocrBatchCheckpoint.reportDone) {
            const anyTrunc = recordAiScanStatus.autofillTruncated || recordAiScanStatus.reportTruncated;
            recordAiScanStatus.state = anyTrunc ? 'truncated' : 'complete';
            renderOcrStatusBanner();
        }
    };

    const computeImagesSignature = (imgs) => imgs.map(s => {
        const str = String(s || '');
        return `${str.length}:${str.slice(0, 48)}:${str.slice(-32)}`;
    }).join('|');

    const mergeExtractedRecordData = (results) => {
        const merged = {
            date: '', hospital: '', doctor: '', type: '', bp: '', hr: '', temp: '', spo2: '',
            symptoms: '', labs: '', disease: '', treatment: '', note: '', cost: 0, dynamicFields: []
        };
        const validDates = [];
        const joinSets = { symptoms: [], labs: [], disease: [], treatment: [], note: [] };
        const addUnique = (arr, val) => {
            const t = String(val || '').trim();
            if (!t) return;
            if (!arr.some(x => x.toLowerCase() === t.toLowerCase())) arr.push(t);
        };
        const seenFieldKeys = new Set();
        let maxCost = 0;

        results.forEach(d => {
            if (!d || typeof d !== 'object') return;
            if (d.date && /^\d{4}-\d{2}-\d{2}$/.test(String(d.date).trim())) validDates.push(String(d.date).trim());
            if (!merged.hospital && d.hospital) merged.hospital = String(d.hospital).trim();
            if (!merged.doctor && d.doctor) merged.doctor = String(d.doctor).trim();
            if (d.type) {
                const t = String(d.type).trim();
                if (!merged.type || (merged.type === 'Khám sức khỏe tổng quát' && t !== 'Khám sức khỏe tổng quát')) {
                    merged.type = t;
                }
            }
            if (!merged.bp && d.bp) merged.bp = d.bp;
            if (!merged.hr && d.hr) merged.hr = d.hr;
            if (!merged.temp && d.temp) merged.temp = d.temp;
            if (!merged.spo2 && d.spo2) merged.spo2 = d.spo2;
            addUnique(joinSets.symptoms, d.symptoms);
            addUnique(joinSets.labs, d.labs);
            addUnique(joinSets.disease, d.disease);
            addUnique(joinSets.treatment, d.treatment);
            addUnique(joinSets.note, d.note);
            const c = UI.parseCostNumber(d.cost);
            if (Number.isFinite(c) && c > maxCost) maxCost = c;
            if (Array.isArray(d.dynamicFields)) {
                d.dynamicFields.forEach(f => {
                    if (!f || !f.key) return;
                    const kNorm = String(f.key).trim().toLowerCase();
                    const vNorm = String(f.value || '').trim().toLowerCase();
                    const dedupKey = `${kNorm}|${vNorm}`;
                    if (!kNorm || seenFieldKeys.has(dedupKey)) return;
                    seenFieldKeys.add(dedupKey);
                    if (merged.dynamicFields.length < 120) merged.dynamicFields.push(f);
                });
            }
        });

        // Ưu tiên ngày sớm nhất hợp lệ (ví dụ ngày vào viện/chỉ định 16/12 thay vì ngày trả kết quả 25/12)
        if (validDates.length > 0) {
            validDates.sort();
            merged.date = validDates[0];
        }
        merged.symptoms = joinSets.symptoms.join('\n');
        merged.labs = joinSets.labs.join('\n');
        merged.disease = joinSets.disease.join(' / ');
        merged.treatment = joinSets.treatment.join('\n');
        merged.note = joinSets.note.join('\n');
        merged.cost = maxCost;
        return merged;
    };

    const setRecordSaveButtonBusy = (busy) => {
        const saveBtn = document.getElementById('btn-save-record');
        if (!saveBtn) return;
        saveBtn.disabled = !!busy;
        saveBtn.innerText = busy ? 'Đang chờ AI đọc...' : 'Lưu Hồ Sơ';
    };

    const renderOcrStatusBanner = () => {
        const banner = document.getElementById('ocr-status-banner');
        if (!banner) return;
        const st = recordAiScanStatus;
        if (st.state === 'idle' || st.state === 'running') {
            banner.classList.add('hidden');
            banner.innerHTML = '';
            return;
        }
        const esc = (s) => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        banner.classList.remove('hidden');

        const hasPartialBatches = st.totalBatches > 1 && st.batchesDoneCount > 0 && st.batchesDoneCount < st.totalBatches;
        const batchBadge = st.totalBatches > 1 ? ` (${st.batchesDoneCount}/${st.totalBatches} đợt — ${st.imagesDoneCount}/${st.totalImages} ảnh)` : '';

        const fmtErr = (msg) => {
            const clean = String(msg || '').trim().replace(/\.+$/, '');
            return clean ? ' — ' + esc(clean) : '';
        };

        const step1Line = st.autofillOk
            ? (st.autofillTruncated
                ? `⚠️ <b>Bước 1 (Điền thông tin hồ sơ${batchBadge}):</b> Bị AI cắt giữa chừng (MAX_TOKENS) — dữ liệu có thể còn thiếu.`
                : `✅ <b>Bước 1 (Điền thông tin hồ sơ${batchBadge}):</b> Hoàn tất.`)
            : `❌ <b>Bước 1 (Điền thông tin hồ sơ${batchBadge}):</b> Chưa hoàn tất${fmtErr(st.autofillError)}.`;

        const step2Line = st.reportOk
            ? (st.reportTruncated
                ? '⚠️ <b>Bước 2 (Báo cáo đánh giá AI):</b> Bị AI cắt giữa chừng (MAX_TOKENS) — có thể thiếu đoạn cuối.'
                : '✅ <b>Bước 2 (Báo cáo đánh giá AI):</b> Hoàn tất.')
            : `❌ <b>Bước 2 (Báo cáo đánh giá AI):</b> Chưa hoàn tất${fmtErr(st.reportError)}.`;

        const resumeLabel = hasPartialBatches
            ? `↻ Tiếp tục từ đợt ${st.batchesDoneCount + 1}/${st.totalBatches} (giữ ${st.imagesDoneCount} ảnh đã đọc)`
            : (st.autofillOk && !st.reportOk ? '↻ Tiếp tục tạo Báo cáo (giữ form đã điền)' : '↻ Thử lại');

        const restartBtnHtml = (hasPartialBatches || (st.autofillOk && !st.reportOk))
            ? `<button type="button" id="btn-restart-ai-scan" class="secondary-btn neumorphic-btn" style="padding: 5px 10px; font-size: 12px; color: var(--text-muted); border: 1px solid rgba(0,0,0,0.12);">Quét lại từ đầu</button>`
            : '';

        if (st.state === 'complete') {
            banner.style.background = 'rgba(16, 185, 129, 0.1)';
            banner.style.border = '1px solid rgba(16, 185, 129, 0.4)';
            banner.style.color = '#065f46';
            banner.innerHTML = `
                <div style="font-weight: 700; margin-bottom: 4px;">✅ AI đã đọc và hoàn tất đầy đủ (2/2)</div>
                <div style="font-size: 12.5px;">${step1Line}<br>${step2Line}</div>
                <div style="font-size: 12px; opacity: 0.85; margin-top: 4px;">Bạn có thể kiểm tra lại các mục rồi bấm <b>Lưu Hồ Sơ</b>.</div>
            `;
        } else if (st.state === 'partial' || st.state === 'truncated') {
            banner.style.background = 'rgba(245, 158, 11, 0.12)';
            banner.style.border = '1px solid rgba(245, 158, 11, 0.55)';
            banner.style.color = '#92400e';
            banner.innerHTML = `
                <div style="font-weight: 700; margin-bottom: 4px;">⚠️ Kết quả AI CHƯA ĐẦY ĐỦ — cần kiểm tra kỹ trước khi lưu!</div>
                <div style="font-size: 12.5px;">${step1Line}<br>${step2Line}</div>
                <div style="margin-top: 8px; display: flex; gap: 8px; flex-wrap: wrap;">
                    <button type="button" id="btn-retry-ai-scan" class="secondary-btn neumorphic-btn" style="padding: 5px 12px; font-size: 12px; font-weight: 600; color: #b45309; border: 1px solid rgba(180,83,9,0.35);">${resumeLabel}</button>
                    ${restartBtnHtml}
                </div>
            `;
        } else if (st.state === 'error') {
            banner.style.background = 'rgba(239, 68, 68, 0.1)';
            banner.style.border = '1px solid rgba(239, 68, 68, 0.45)';
            banner.style.color = '#991b1b';
            banner.innerHTML = `
                <div style="font-weight: 700; margin-bottom: 4px;">❌ Phân tích AI thất bại (chưa lấy được dữ liệu)</div>
                <div style="font-size: 12.5px;">${step1Line}<br>${step2Line}</div>
                <div style="margin-top: 8px; display: flex; gap: 8px; flex-wrap: wrap;">
                    <button type="button" id="btn-retry-ai-scan" class="secondary-btn neumorphic-btn" style="padding: 5px 12px; font-size: 12px; font-weight: 600; color: #b91c1c; border: 1px solid rgba(185,28,28,0.35);">${resumeLabel}</button>
                    ${restartBtnHtml}
                </div>
            `;
        } else if (st.state === 'outdated') {
            banner.style.background = 'rgba(245, 158, 11, 0.14)';
            banner.style.border = '1px solid rgba(245, 158, 11, 0.55)';
            banner.style.color = '#92400e';
            banner.innerHTML = `
                <div style="font-weight: 700; margin-bottom: 4px;">⚠️ Danh sách ảnh đã thay đổi (hiện chọn ${st.totalImages} ảnh)</div>
                <div style="font-size: 12.5px;">Thông tin form & Báo cáo đánh giá hiện tại mới chỉ dựa trên lần quét trước. Hãy bấm <b>«✨ Xử lý thông tin»</b> (hoặc nút bên dưới) để AI đọc bổ sung ảnh mới và <b>tự động đánh giá lại Báo cáo tổng hợp</b> đầy đủ!</div>
                <div style="margin-top: 8px; display: flex; gap: 8px; flex-wrap: wrap;">
                    <button type="button" id="btn-retry-ai-scan" class="secondary-btn neumorphic-btn" style="padding: 5px 12px; font-size: 12px; font-weight: 600; color: #b45309; border: 1px solid rgba(180,83,9,0.35);">↻ Cập nhật phân tích & Báo cáo theo ${st.totalImages} ảnh</button>
                    <button type="button" id="btn-restart-ai-scan" class="secondary-btn neumorphic-btn" style="padding: 5px 10px; font-size: 12px; color: var(--text-muted); border: 1px solid rgba(0,0,0,0.12);">Quét lại tất cả từ đầu</button>
                </div>
            `;
        } else if (st.state === 'cancelled') {
            banner.style.background = 'rgba(100, 116, 139, 0.1)';
            banner.style.border = '1px solid rgba(100, 116, 139, 0.35)';
            banner.style.color = '#334155';
            banner.innerHTML = `
                <div style="font-weight: 700; margin-bottom: 4px;">⏹ Đã hủy phân tích AI</div>
                <div style="font-size: 12.5px;">${hasPartialBatches ? `Đã lưu tạm ${st.imagesDoneCount}/${st.totalImages} ảnh đọc xong. Bấm Tiếp tục để đọc nốt phần còn lại.` : (st.autofillOk ? 'Bước 1 đã kịp điền thông tin vào form, nhưng Bước 2 (Báo cáo) đã bị hủy.' : 'Chưa có dữ liệu AI nào được áp dụng.')}</div>
                <div style="margin-top: 8px; display: flex; gap: 8px; flex-wrap: wrap;">
                    <button type="button" id="btn-retry-ai-scan" class="secondary-btn neumorphic-btn" style="padding: 5px 12px; font-size: 12px; font-weight: 600; color: var(--primary-blue); border: 1px solid rgba(37,99,235,0.35);">${resumeLabel}</button>
                    ${restartBtnHtml}
                </div>
            `;
        }
        banner.querySelector('#btn-retry-ai-scan')?.addEventListener('click', () => {
            document.getElementById('btn-scan-analyze')?.click();
        });
        banner.querySelector('#btn-restart-ai-scan')?.addEventListener('click', () => {
            ocrBatchCheckpoint = null;
            ocrBatchCacheBySig.clear();
            lastCompletedScanSignature = '';
            document.getElementById('btn-scan-analyze')?.click();
        });
    };

    window.isAiScanRunning = () => !!activeAiScan.running;

    window.cancelActiveAiScan = (silent = false) => {
        const wasRunning = activeAiScan.running;
        activeAiScan.id += 1; // vô hiệu hóa mọi callback/promise cũ đang chạy nền
        if (activeAiScan.interval) { clearInterval(activeAiScan.interval); activeAiScan.interval = null; }
        if (activeAiScan.hideTimer) { clearTimeout(activeAiScan.hideTimer); activeAiScan.hideTimer = null; }
        if (activeAiScan.controller) {
            try { activeAiScan.controller.abort(); } catch (err) {}
            activeAiScan.controller = null;
        }
        activeAiScan.running = false;
        if (typeof AIService !== 'undefined') AIService.onRetry = null;

        const loading = document.getElementById('ocr-loading');
        if (loading) loading.classList.add('hidden');
        const btn = document.getElementById('btn-scan-analyze');
        if (btn) {
            const hasImgs = document.querySelectorAll('#ocr-preview-container img').length > 0;
            btn.disabled = !hasImgs;
        }
        setRecordSaveButtonBusy(false);

        if (wasRunning && !silent) {
            const hasPartial = recordAiScanStatus.autofillOk || recordAiScanStatus.batchesDoneCount > 0;
            recordAiScanStatus.state = hasPartial ? 'partial' : 'cancelled';
            if (recordAiScanStatus.autofillOk && !recordAiScanStatus.reportOk) {
                recordAiScanStatus.reportError = 'Bạn đã hủy trước khi AI tạo xong báo cáo';
            } else if (recordAiScanStatus.batchesDoneCount > 0 && !recordAiScanStatus.autofillOk) {
                recordAiScanStatus.autofillError = 'Bạn đã hủy giữa chừng (các đợt đã đọc vẫn được giữ lại để bấm Tiếp tục)';
            }
            renderOcrStatusBanner();
            showToast('Đã hủy quá trình phân tích AI.');
        }
    };

    window.resetRecordAiScanState = () => {
        window.cancelActiveAiScan(true);
        ocrBatchCheckpoint = null;
        ocrBatchCacheBySig.clear();
        lastCompletedScanSignature = '';
        recordAiScanStatus = {
            state: 'idle',
            autofillOk: false,
            reportOk: false,
            autofillTruncated: false,
            reportTruncated: false,
            autofillError: '',
            reportError: '',
            batchesDoneCount: 0,
            totalBatches: 0,
            imagesDoneCount: 0,
            totalImages: 0
        };
        renderOcrStatusBanner();
    };

    window.confirmIncompleteAiBeforeSave = async () => {
        const st = recordAiScanStatus;
        if (st.state === 'outdated') {
            return await window.showConfirm(
                'Bạn vừa thêm/thay đổi danh sách ảnh nhưng CHƯA bấm "✨ Xử lý thông tin" lại, nên Báo cáo đánh giá AI hiện tại chưa bao gồm các ảnh mới.\n\nBạn vẫn muốn lưu hồ sơ ngay mà không cập nhật lại Báo cáo chứ?'
            );
        }
        if (st.state !== 'partial' && st.state !== 'truncated') return true;
        const missing = [];
        if (!st.autofillOk) {
            if (st.batchesDoneCount > 0 && st.totalBatches > 1) {
                missing.push(`• Mới đọc xong ${st.imagesDoneCount}/${st.totalImages} ảnh (${st.batchesDoneCount}/${st.totalBatches} đợt)`);
            } else {
                missing.push('• Thông tin form chưa được AI điền tự động (bị lỗi)');
            }
        } else if (st.autofillTruncated) {
            missing.push('• Thông tin AI trích xuất bị cắt giữa chừng (MAX_TOKENS)');
        }
        if (!st.reportOk) missing.push('• Chưa tạo được Báo cáo Đánh giá AI');
        else if (st.reportTruncated) missing.push('• Báo cáo Đánh giá AI bị cắt giữa chừng (có thể thiếu phần cuối)');
        const detail = missing.length ? '\n' + missing.join('\n') : '';
        return await window.showConfirm(
            'Kết quả đọc AI lần này CHƯA ĐẦY ĐỦ:' + detail + '\n\nNếu lưu ngay, hồ sơ có thể bị thiếu thông tin. Bạn vẫn muốn lưu hồ sơ này chứ?'
        );
    };

    document.getElementById('btn-cancel-ai-scan')?.addEventListener('click', (e) => {
        e.preventDefault();
        window.cancelActiveAiScan(false);
    });

    // Điền form & Tạo báo cáo đánh giá (1 nút duy nhất):
    //   - Tự động tính thời gian chờ theo số lượng ảnh (90s + 25s × số ảnh).
    //   - Nếu chọn > 4 ảnh, tự động chia thành nhiều đợt (mỗi đợt tối đa 4 ảnh) và ghi nhớ
    //     tiến độ từng đợt (checkpoint): nếu gặp lỗi/timeout ở đợt sau, bấm "Tiếp tục" sẽ giữ
    //     nguyên kết quả các ảnh đã đọc và chỉ đọc nốt các ảnh còn lại!
    //   - Tự động hủy sạch request nếu người dùng bấm Hủy hoặc Quay lại đóng modal.
    document.getElementById('btn-scan-analyze').addEventListener('click', async (e) => {
        e.preventDefault();
        const checkedImgs = getCheckedOcrImages();

        if (checkedImgs.length === 0) {
            alert("Vui lòng chọn ít nhất một ảnh để phân tích!");
            return;
        }

        if (!AIConfig.hasAnyKey('ocr')) {
            alert("Vui lòng vào Cài đặt > Trí tuệ nhân tạo để nhập API Key trước!");
            return;
        }

        // Hủy bất kỳ phiên quét nào còn sót lại trước khi bắt đầu phiên mới
        window.cancelActiveAiScan(true);

        const base64Images = checkedImgs;
        const signature = computeImagesSignature(base64Images);
        const batches = [];
        for (let i = 0; i < base64Images.length; i += OCR_BATCH_SIZE) {
            batches.push(base64Images.slice(i, i + OCR_BATCH_SIZE));
        }

        // Tái sử dụng checkpoint nếu cùng danh sách ảnh đang chọn; nếu người dùng thêm ảnh mới vào sau,
        // tự động khôi phục các đợt 4 ảnh đầu đã đọc xong từ ocrBatchCacheBySig và bắt buộc tạo lại Báo cáo mới cho toàn bộ ảnh!
        if (!ocrBatchCheckpoint || ocrBatchCheckpoint.signature !== signature || ocrBatchCheckpoint.totalBatches !== batches.length) {
            const restoredDone = {};
            const restoredTrunc = {};
            batches.forEach((bImgs, idx) => {
                const bSig = computeImagesSignature(bImgs);
                const cached = ocrBatchCacheBySig.get(bSig);
                if (cached) {
                    restoredDone[idx] = cached.data;
                    restoredTrunc[idx] = !!cached.truncated;
                }
            });
            const orderedRestored = Object.keys(restoredDone).map(Number).sort((a, b) => a - b).map(i => restoredDone[i]);
            ocrBatchCheckpoint = {
                signature,
                totalImages: base64Images.length,
                totalBatches: batches.length,
                batchesDone: restoredDone,
                batchesTruncated: restoredTrunc,
                mergedData: orderedRestored.length ? (batches.length === 1 ? orderedRestored[0] : mergeExtractedRecordData(orderedRestored)) : null,
                preferTextReport: false,
                reportDone: false,
                reportMarkdown: '',
                reportTruncated: false
            };
        }
        const cp = ocrBatchCheckpoint;

        // Nếu bộ ảnh mới chưa có Báo cáo hoàn chỉnh -> xóa ngay Báo cáo cũ (của ít ảnh trước đó) để tránh lưu nhầm báo cáo thiếu!
        if (!cp.reportDone) {
            const repInput = document.getElementById('record-comprehensive-report-data');
            if (repInput) repInput.value = '';
            document.getElementById('btn-view-ai-report')?.classList.add('hidden');
        }

        const btn = document.getElementById('btn-scan-analyze');
        const loading = document.getElementById('ocr-loading');
        const loadingText = document.getElementById('ocr-loading-text');
        const loadingPercent = document.getElementById('ocr-loading-percent');
        const loadingBar = document.getElementById('ocr-loading-bar');
        const loadingSubtext = document.getElementById('ocr-loading-subtext');

        const scanId = ++activeAiScan.id;
        const controller = new AbortController();
        activeAiScan.controller = controller;
        activeAiScan.running = true;
        let retryNoticeText = '';
        let retryNoticeUntil = 0;
        AIService.onRetry = (info) => {
            if (scanId !== activeAiScan.id || controller.signal.aborted || !loadingSubtext) return;
            const sec = Math.max(1, Math.round((info.waitMs || 0) / 1000));
            retryNoticeText = `${info.reason || 'Máy chủ AI đang bận'} — tự thử lại lần ${info.attempt}/${info.max} sau ~${sec}s (${info.label || 'AI'}).`;
            retryNoticeUntil = Date.now() + Math.max(4500, (info.waitMs || 0) + 2500);
            loadingSubtext.innerText = retryNoticeText;
        };

        const countDoneBatches = () => Object.keys(cp.batchesDone).length;
        const countDoneImages = () => Object.keys(cp.batchesDone).reduce((sum, idx) => sum + (batches[Number(idx)] ? batches[Number(idx)].length : 0), 0);

        recordAiScanStatus = {
            state: 'running',
            autofillOk: countDoneBatches() === batches.length,
            reportOk: !!cp.reportDone,
            autofillTruncated: Object.values(cp.batchesTruncated).some(Boolean),
            reportTruncated: !!cp.reportTruncated,
            autofillError: '',
            reportError: '',
            batchesDoneCount: countDoneBatches(),
            totalBatches: batches.length,
            imagesDoneCount: countDoneImages(),
            totalImages: base64Images.length
        };
        renderOcrStatusBanner();

        btn.disabled = true;
        setRecordSaveButtonBusy(true);
        loading.classList.remove('hidden');

        const isStale = () => scanId !== activeAiScan.id || controller.signal.aborted || document.getElementById('modal-record').classList.contains('hidden');

        const startedAt = Date.now();
        let stage = 1;
        let stage2StartedAt = 0;
        let stage2FallbackActive = false;
        let currentBatchIdx = 0;
        let currentBatchTimeoutSec = Math.round(AIService.computeTimeoutMs(batches[0].length) / 1000);
        let progress = Math.max(5, Math.round((countDoneBatches() / batches.length) * 50));

        const updateProgressUI = () => {
            const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
            const hasActiveRetryNotice = retryNoticeText && Date.now() < retryNoticeUntil;
            if (stage === 1) {
                const startImg = currentBatchIdx * OCR_BATCH_SIZE + 1;
                const endImg = Math.min(base64Images.length, startImg + (batches[currentBatchIdx] ? batches[currentBatchIdx].length : 0) - 1);
                const maxPctForBatch = Math.min(48, Math.round(((currentBatchIdx + 0.9) / batches.length) * 50));
                if (progress < maxPctForBatch) progress = Math.min(maxPctForBatch, progress + 1.5);
                if (batches.length > 1) {
                    loadingText.innerText = `Bước 1/2: Đọc đợt ${currentBatchIdx + 1}/${batches.length} (ảnh ${startImg}–${endImg}/${base64Images.length})... (${elapsedSec}s)`;
                    if (loadingSubtext) {
                        loadingSubtext.innerText = hasActiveRetryNotice
                            ? retryNoticeText
                            : `Đã xong ${countDoneImages()}/${base64Images.length} ảnh · Thời gian chờ đợt này tối đa ${currentBatchTimeoutSec}s (nếu gián đoạn sẽ tiếp tục từ đợt này).`;
                    }
                } else {
                    loadingText.innerText = `Bước 1/2: Đang đọc ${base64Images.length} ảnh & trích xuất thông tin... (${elapsedSec}s)`;
                    if (loadingSubtext) {
                        if (hasActiveRetryNotice) {
                            loadingSubtext.innerText = retryNoticeText;
                        } else {
                            loadingSubtext.innerText = elapsedSec >= 35
                                ? `AI đang xử lý kỹ ${base64Images.length} ảnh (chờ tối đa ${currentBatchTimeoutSec}s). Bạn có thể đợi thêm hoặc bấm "Hủy".`
                                : `Đang gửi ${base64Images.length} ảnh/trang tới AI (thời gian chờ tối đa ${currentBatchTimeoutSec}s)...`;
                        }
                    }
                }
            } else {
                const stage2Elapsed = stage2StartedAt ? Math.floor((Date.now() - stage2StartedAt) / 1000) : 0;
                if (progress < 95) progress = Math.min(95, progress + 1.8);
                loadingText.innerText = `Bước 2/2: Đã điền form xong! Đang tạo Báo cáo Đánh giá... (${elapsedSec}s)`;
                if (loadingSubtext) {
                    if (hasActiveRetryNotice) {
                        loadingSubtext.innerText = retryNoticeText;
                    } else if (stage2FallbackActive) {
                        loadingSubtext.innerText = 'Kết nối gửi lại ảnh bị gián đoạn — đang tự chuyển sang tạo báo cáo nhanh từ dữ liệu Bước 1...';
                    } else if (batches.length > 1 || cp.preferTextReport) {
                        loadingSubtext.innerText = `Đang tổng hợp báo cáo từ toàn bộ ${base64Images.length} trang đã đọc...`;
                    } else if (stage2Elapsed >= 30) {
                        loadingSubtext.innerText = 'AI đang viết báo cáo chi tiết (nếu mạng chậm sẽ tự chuyển sang chế độ tổng hợp nhanh)...';
                    } else {
                        loadingSubtext.innerText = 'Thông tin cơ bản đã được điền vào form bên dưới. Đang viết báo cáo chi tiết...';
                    }
                }
            }
            loadingBar.style.width = Math.round(progress) + '%';
            loadingPercent.innerText = Math.round(progress) + '%';
        };

        updateProgressUI();
        activeAiScan.interval = setInterval(() => {
            if (isStale()) return;
            updateProgressUI();
        }, 500);

        const openReportViewer = (reportMarkdown, isTruncated = false) => {
            if (isStale()) return;
            document.getElementById('record-comprehensive-report-data').value = reportMarkdown;
            document.getElementById('btn-view-ai-report').classList.remove('hidden');
            const preview = document.getElementById('report-preview-mode');
            const editor = document.getElementById('report-edit-mode');
            const truncBanner = isTruncated
                ? '<div style="margin-bottom: 14px; padding: 12px 14px; border-radius: 10px; background: #fffbeb; border: 1px solid #f59e0b; color: #92400e; font-size: 13px; line-height: 1.5;"><b>⚠️ Cảnh báo: Báo cáo có thể chưa đầy đủ!</b><br>Phản hồi AI đã chạm giới hạn độ dài (MAX_TOKENS) nên bị cắt giữa chừng. Vui lòng kiểm tra kỹ phần cuối hoặc chia nhỏ số ảnh để quét lại.</div>'
                : '';
            preview.innerHTML = truncBanner + UI.renderMarkdown(reportMarkdown);

            // Nút "Nghe phần này" cho từng tiêu đề (xem attachSectionTtsButtons)
            attachSectionTtsButtons(preview, 'section', preview);
            editor.value = reportMarkdown;
            preview.classList.remove('hidden');
            editor.classList.add('hidden');
            document.getElementById('btn-save-report-editor').classList.add('hidden');
            openModal('modal-ai-report-editor');
        };

        const fillFormFromExtractedData = (data) => {
            if (!data) return;
            if (data.date) document.getElementById('record-date').value = data.date;
            if (data.hospital) document.getElementById('record-hospital').value = data.hospital;
            if (data.doctor) document.getElementById('record-doctor').value = data.doctor;
            // Lưu ý: "disease" (chẩn đoán/kết luận) có thể để trống nếu ảnh chỉ là phiếu kết
            // quả xét nghiệm chưa có kết luận của bác sĩ — trường này không còn bắt buộc.
            if (data.disease) document.getElementById('record-disease').value = data.disease;
            if (data.treatment) document.getElementById('record-treatment').value = data.treatment;
            if (data.cost !== undefined && data.cost !== null && data.cost !== '') {
                document.getElementById('record-cost').value = UI.formatCostInput(data.cost);
            }
            if (data.type) document.getElementById('record-type').value = data.type;
            if (data.bp) document.getElementById('record-bp').value = data.bp;
            if (data.hr) document.getElementById('record-hr').value = data.hr;
            if (data.temp) document.getElementById('record-temp').value = data.temp;
            if (data.spo2) document.getElementById('record-spo2').value = data.spo2;
            if (data.symptoms) document.getElementById('record-symptoms').value = data.symptoms;
            if (data.labs) document.getElementById('record-labs').value = data.labs;
            if (data.note) document.getElementById('record-note').value = data.note;

            document.getElementById('dynamic-fields-container').innerHTML = '';
            if (data.dynamicFields && data.dynamicFields.length > 0) {
                data.dynamicFields.forEach(f => {
                    addDynamicFieldRow(f.key, f.value, f.isAbnormal);
                });
            }
        };

        // --- BƯỚC 1: Đọc từng đợt (tối đa 4 ảnh/đợt), bỏ qua các đợt đã xong trong checkpoint ---
        let autofillOk = false;
        let autofillFatal = false;
        let autofillErrorMsg = '';

        for (let bIdx = 0; bIdx < batches.length; bIdx++) {
            if (isStale()) return;
            if (cp.batchesDone[bIdx]) continue; // Đợt này đã đọc xong ở lần trước -> giữ nguyên, không đọc lại!

            currentBatchIdx = bIdx;
            const batchImgs = batches[bIdx];
            const batchTimeoutMs = AIService.computeTimeoutMs(batchImgs.length);
            currentBatchTimeoutSec = Math.round(batchTimeoutMs / 1000);
            updateProgressUI();

            const batchMeta = {};
            try {
                const batchData = await AIService.extractDataFromImage(batchImgs, {
                    signal: controller.signal,
                    metaOut: batchMeta,
                    timeoutMs: batchTimeoutMs
                });
                if (isStale()) return;
                cp.batchesDone[bIdx] = batchData;
                cp.batchesTruncated[bIdx] = !!batchMeta.truncated;
                ocrBatchCacheBySig.set(computeImagesSignature(batchImgs), { data: batchData, truncated: !!batchMeta.truncated });

                // Gộp ngay các đợt đã hoàn thành và cập nhật form trực tiếp
                const orderedDone = Object.keys(cp.batchesDone).map(Number).sort((a, b) => a - b).map(i => cp.batchesDone[i]);
                cp.mergedData = batches.length === 1 ? orderedDone[0] : mergeExtractedRecordData(orderedDone);
                fillFormFromExtractedData(cp.mergedData);

                recordAiScanStatus.batchesDoneCount = countDoneBatches();
                recordAiScanStatus.imagesDoneCount = countDoneImages();
                recordAiScanStatus.autofillTruncated = Object.values(cp.batchesTruncated).some(Boolean);
                progress = Math.max(progress, Math.round((recordAiScanStatus.batchesDoneCount / batches.length) * 50));
                updateProgressUI();
            } catch (err) {
                if ((err && err.isCancelled) || isStale()) return;
                console.error(`Lỗi khi đọc đợt ${bIdx + 1}/${batches.length}:`, err);
                autofillErrorMsg = (err && err.message) || 'Lỗi không xác định';
                recordAiScanStatus.autofillError = batches.length > 1
                    ? `Đợt ${bIdx + 1}/${batches.length} lỗi: ${autofillErrorMsg}`
                    : autofillErrorMsg;
                autofillFatal = !!(err && (err.isQuota || err.isPaused || err.isCap || err.isKeyOff || err.isDeclined || err.isTimeout || err.isNetwork || err.isOverload));
                break; // Dừng tại đợt lỗi, giữ nguyên toàn bộ đợt đã xong trong checkpoint để người dùng bấm "Tiếp tục"
            }
        }

        if (isStale()) return;

        recordAiScanStatus.batchesDoneCount = countDoneBatches();
        recordAiScanStatus.imagesDoneCount = countDoneImages();
        autofillOk = (recordAiScanStatus.batchesDoneCount === batches.length);
        recordAiScanStatus.autofillOk = autofillOk;
        recordAiScanStatus.autofillTruncated = Object.values(cp.batchesTruncated).some(Boolean);
        if (autofillOk && cp.mergedData) fillFormFromExtractedData(cp.mergedData);

        // Chỉ tạo Báo cáo Bước 2 khi Bước 1 đã đọc xong ĐẦY ĐỦ 100% số ảnh được chọn (không bao giờ viết báo cáo từ dữ liệu thiếu!)
        const shouldRunStep2 = autofillOk;

        // --- BƯỚC 2: Tạo báo cáo đánh giá tổng hợp ---
        const reportMeta = {};
        let reportOk = !!cp.reportDone;
        let reportMarkdown = cp.reportMarkdown || '';
        let reportErrorMsg = '';

        if (shouldRunStep2 && !reportOk) {
            stage = 2;
            stage2StartedAt = Date.now();
            stage2FallbackActive = false;
            progress = Math.max(progress, 52);
            updateProgressUI();

            // Nghỉ ngắn sau các đợt đọc ảnh để giảm khả năng đụng giới hạn tần suất ngay khi vừa gửi xong Bước 1.
            if (batches.length > 1) {
                await AIService._waitRetry(AIService._scaledDelay(800), controller.signal);
                if (isStale()) return;
            }

            try {
                if ((batches.length > 1 || cp.preferTextReport) && cp.mergedData) {
                    // Hồ sơ nhiều trang (>4 ảnh) hoặc sau khi gửi lại ảnh bị rớt mạng:
                    // tổng hợp báo cáo từ toàn bộ dữ liệu đã trích xuất ở Bước 1 (rất nhanh & nhẹ).
                    reportMarkdown = await AIService.generateComprehensiveReportFromData(cp.mergedData, base64Images.length, {
                        signal: controller.signal,
                        metaOut: reportMeta
                    });
                } else {
                    try {
                        reportMarkdown = await AIService.generateComprehensiveReport(base64Images, 'gemini', {
                            signal: controller.signal,
                            metaOut: reportMeta,
                            timeoutMs: AIService.REPORT_TIMEOUT_MS
                        });
                    } catch (imgErr) {
                        if ((imgErr && imgErr.isCancelled) || isStale()) throw imgErr;
                        const blockedFallback = !!(imgErr && (imgErr.isCancelled || imgErr.isQuota || imgErr.isPaused || imgErr.isCap || imgErr.isKeyOff || imgErr.isDeclined));
                        const canFallbackToText = !!(imgErr && !blockedFallback && autofillOk && cp.mergedData);
                        if (!canFallbackToText) throw imgErr;
                        console.warn('Bước 2 gửi lại ảnh bị gián đoạn/timeout — tự động chuyển sang tạo báo cáo từ dữ liệu Bước 1:', imgErr.message);
                        cp.preferTextReport = true;
                        stage2FallbackActive = true;
                        Object.keys(reportMeta).forEach(k => delete reportMeta[k]);
                        updateProgressUI();
                        reportMarkdown = await AIService.generateComprehensiveReportFromData(cp.mergedData, base64Images.length, {
                            signal: controller.signal,
                            metaOut: reportMeta
                        });
                    }
                }
                if (isStale()) return;
                reportOk = true;
                cp.reportDone = true;
                cp.reportMarkdown = reportMarkdown;
                cp.reportTruncated = !!reportMeta.truncated;
                recordAiScanStatus.reportOk = true;
                recordAiScanStatus.reportTruncated = !!reportMeta.truncated;
            } catch (err) {
                if ((err && err.isCancelled) || isStale()) return;
                console.error("Lỗi khi tạo báo cáo đánh giá:", err);
                reportErrorMsg = (err && err.message) || 'Lỗi không xác định';
                recordAiScanStatus.reportError = reportErrorMsg;
            }
        } else if (!shouldRunStep2 && !reportOk) {
            reportErrorMsg = batches.length > 1 && recordAiScanStatus.batchesDoneCount > 0
                ? `Đang chờ đọc nốt ${batches.length - recordAiScanStatus.batchesDoneCount} đợt ảnh còn lại ở Bước 1`
                : 'Đã dừng do Bước 1 gặp lỗi kết nối/hạn mức';
            recordAiScanStatus.reportError = reportErrorMsg;
        }

        if (isStale()) return;

        // --- HOÀN TẤT PHIÊN QUÉT ---
        if (activeAiScan.interval) { clearInterval(activeAiScan.interval); activeAiScan.interval = null; }
        activeAiScan.controller = null;
        activeAiScan.running = false;
        AIService.onRetry = null;
        btn.disabled = false;
        setRecordSaveButtonBusy(false);

        const anyTruncated = recordAiScanStatus.autofillTruncated || recordAiScanStatus.reportTruncated;

        if (autofillOk && reportOk && !anyTruncated) {
            lastCompletedScanSignature = signature;
            recordAiScanStatus.state = 'complete';
            loadingBar.style.width = '100%';
            loadingPercent.innerText = '100%';
            loadingText.innerText = 'Hoàn tất: đã điền form & tạo báo cáo đầy đủ!';
            if (loadingSubtext) loadingSubtext.innerText = '';
            renderOcrStatusBanner();
            showToast("Đã điền form và tạo báo cáo đánh giá đầy đủ thành công!");
            openReportViewer(reportMarkdown, false);
            activeAiScan.hideTimer = setTimeout(() => { loading.classList.add('hidden'); }, 1500);
        } else if (autofillOk && reportOk && anyTruncated) {
            lastCompletedScanSignature = signature;
            recordAiScanStatus.state = 'truncated';
            loading.classList.add('hidden');
            renderOcrStatusBanner();
            showToast("⚠️ AI đã trả kết quả nhưng bị cắt giữa chừng do quá dài. Vui lòng kiểm tra kỹ trước khi lưu!", 'error', 7000);
            openReportViewer(reportMarkdown, recordAiScanStatus.reportTruncated);
        } else if (autofillOk && !reportOk) {
            recordAiScanStatus.state = 'partial';
            loading.classList.add('hidden');
            renderOcrStatusBanner();
            showToast("⚠️ Đã điền form xong, nhưng chưa tạo được Báo cáo. Bấm 'Tiếp tục' để tạo báo cáo mà không cần đọc lại ảnh!", 'error', 7000);
        } else if (recordAiScanStatus.batchesDoneCount > 0) {
            recordAiScanStatus.state = 'partial';
            loading.classList.add('hidden');
            renderOcrStatusBanner();
            showToast(`⚠️ Đã lưu tạm ${recordAiScanStatus.imagesDoneCount}/${base64Images.length} ảnh đã đọc. Bấm 'Tiếp tục' để đọc nốt các ảnh còn lại!`, 'error', 7000);
        } else if (!autofillOk && reportOk) {
            recordAiScanStatus.state = 'partial';
            loading.classList.add('hidden');
            renderOcrStatusBanner();
            showToast("⚠️ Đã tạo báo cáo, nhưng điền thông tin form bị lỗi: " + autofillErrorMsg, 'error', 7000);
            openReportViewer(reportMarkdown, recordAiScanStatus.reportTruncated);
        } else {
            recordAiScanStatus.state = 'error';
            loading.classList.add('hidden');
            renderOcrStatusBanner();
            const errMsg = autofillErrorMsg || reportErrorMsg || 'Lỗi không xác định';
            showToast("❌ Phân tích ảnh thất bại: " + errMsg, 'error', 8000);
        }
    });

    async function getPdfOpt(element, filename) {
        // Tính toán scale an toàn dựa trên chiều cao để tránh lỗi quá giới hạn Canvas của WebGL (thường là 16384px trên mobile)
        const docHeight = element.scrollHeight;
        let safeScale = 2; // Mặc định chất lượng cao nhất
        if (docHeight * safeScale > 14000) safeScale = 1.5;
        if (docHeight * safeScale > 14000) safeScale = 1; // Hạ xuống scale thấp hơn nếu file quá dài

        return {
            margin:       0.5,
            filename:     filename,
            image:        { type: 'jpeg', quality: 0.98 },
            html2canvas:  { 
                scale: safeScale,
                useCORS: true,
                scrollY: 0,
                scrollX: 0
            },
            jsPDF:        { unit: 'in', format: 'a4', orientation: 'portrait' }
        };
    }

    async function withExpandedModal(element, callback) {
        const modalContent = element.closest('.modal-content');
        let originalMaxHeight = '';
        let originalOverflow = '';
        const originalScrollY = window.scrollY;
        const originalScrollX = window.scrollX;
        
        // Mở rộng modal để không bị giới hạn 90vh (nguyên nhân gây cắt chữ)
        if (modalContent) {
            originalMaxHeight = modalContent.style.maxHeight;
            originalOverflow = modalContent.style.overflowY;
            modalContent.style.maxHeight = 'none';
            modalContent.style.overflowY = 'visible';
        }

        // Đưa màn hình về góc trên cùng để html2canvas không bị lệch tọa độ
        window.scrollTo(0, 0);
        
        // Đảm bảo hình ảnh đính kèm đã tải xong hoàn toàn
        const imgs = Array.from(element.querySelectorAll('img'));
        await Promise.all(imgs.map(img => new Promise(resolve => {
            if (img.complete) resolve();
            else { img.onload = resolve; img.onerror = resolve; }
        })));
        
        // Đợi DOM cập nhật layout
        await new Promise(r => setTimeout(r, 500)); 
        
        await callback();
        
        // Khôi phục lại modal như cũ
        if (modalContent) {
            modalContent.style.maxHeight = originalMaxHeight;
            modalContent.style.overflowY = originalOverflow;
        }
        window.scrollTo(originalScrollX, originalScrollY);
    }

    async function downloadPdf(element, filename) {
        await withExpandedModal(element, async () => {
            const opt = await getPdfOpt(element, filename);
            await html2pdf().set(opt).from(element).save();
        });
    }

    async function sharePdf(element, filename) {
        const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        if (!(isMobile && navigator.share && typeof navigator.canShare === 'function')) {
            alert('Trình duyệt hoặc thiết bị của bạn không hỗ trợ tính năng chia sẻ. Đang chuyển sang tải xuống...');
            return downloadPdf(element, filename);
        }

        const loadingOverlay = document.createElement('div');
        loadingOverlay.style.position = 'fixed';
        loadingOverlay.style.top = '0';
        loadingOverlay.style.left = '0';
        loadingOverlay.style.width = '100vw';
        loadingOverlay.style.height = '100vh';
        loadingOverlay.style.backgroundColor = 'rgba(255, 255, 255, 0.9)';
        loadingOverlay.style.zIndex = '999999';
        loadingOverlay.style.display = 'flex';
        loadingOverlay.style.flexDirection = 'column';
        loadingOverlay.style.justifyContent = 'center';
        loadingOverlay.style.alignItems = 'center';
        loadingOverlay.style.color = '#2563eb';
        loadingOverlay.style.fontSize = '18px';
        loadingOverlay.innerHTML = '<div class="loading-spinner" style="width:40px;height:40px;margin-bottom:15px;border:4px solid #2563eb;border-top-color:transparent;"></div> Đang chuẩn bị tệp để chia sẻ...';
        document.body.appendChild(loadingOverlay);

        try {
            await withExpandedModal(element, async () => {
                const opt = await getPdfOpt(element, filename);
                const pdfBlob = await html2pdf().set(opt).from(element).output('blob');
                const file = new File([pdfBlob], filename, { type: 'application/pdf' });
                
                if (navigator.canShare({ files: [file] })) {
                    await navigator.share({
                        title: 'Tài liệu Y khoa',
                        files: [file]
                    });
                }
            });
        } catch (e) {
            if (e.name !== 'AbortError') {
                console.warn('Lỗi khi chia sẻ:', e);
                alert('Có lỗi xảy ra khi chia sẻ.');
            }
        } finally {
            if (document.body.contains(loadingOverlay)) loadingOverlay.remove();
        }
    }

    document.getElementById('btn-download-pdf').addEventListener('click', async () => {
        const element = document.getElementById('report-preview-mode');
        await downloadPdf(element, 'Bao_Cao_Y_Khoa.pdf');
    });

    document.getElementById('btn-download-record-pdf').addEventListener('click', async () => {
        const element = document.getElementById('view-record-content');
        await downloadPdf(element, 'Chi_Tiet_Ho_So.pdf');
    });

    // Thêm nút chia sẻ cho Chi Tiết Hồ Sơ
    document.getElementById('btn-share-record').addEventListener('click', async () => {
        const element = document.getElementById('view-record-content');
        await sharePdf(element, 'Chi_Tiet_Ho_So.pdf');
    });

    document.getElementById('btn-download-assessment-pdf').addEventListener('click', async () => {
        const element = document.getElementById('ai-assessment-content');
        let pdfBaseName = '';
        if (window.currentArchiveItem && window.currentArchiveItem.fileName) {
            const mem = DataManager.getMemberById(window.currentArchiveItem.memberId);
            const memSlug = mem ? DataManager._slugifyHint(mem.nickname || mem.name) : '';
            pdfBaseName = (memSlug ? memSlug + '_' : '') + window.currentArchiveItem.fileName;
        } else {
            let rawTitle = document.querySelector('#modal-ai-assessment .modal-header h3').innerText.trim();
            pdfBaseName = (rawTitle.replace(/psychiatry|travel_explore|auto_awesome|history/g, '').trim() || 'AI_Assessment').replace(/\s+/g, '_');
        }
        
        // Save locally if this is a trend evaluation
        if (window.currentTrendMetadata) {
            const existing = DataManager.getTrendReports(currentMemberId).find(x => x.id === window.currentTrendMetadata.id);
            if (!existing) {
                DataManager.saveTrendReport(currentMemberId, window.currentTrendMetadata);
                showToast('Đã lưu bản đánh giá vào hồ sơ!');
                window.currentTrendMetadata.id = 'saved';
            }
        }
        
        await downloadPdf(element, `${pdfBaseName}.pdf`);
    });

    // Thêm nút chia sẻ cho Đánh Giá AI
    document.getElementById('btn-share-assessment').addEventListener('click', async () => {
        const element = document.getElementById('ai-assessment-content');
        let pdfBaseName = '';
        if (window.currentArchiveItem && window.currentArchiveItem.fileName) {
            const mem = DataManager.getMemberById(window.currentArchiveItem.memberId);
            const memSlug = mem ? DataManager._slugifyHint(mem.nickname || mem.name) : '';
            pdfBaseName = (memSlug ? memSlug + '_' : '') + window.currentArchiveItem.fileName;
        } else {
            let rawTitle = document.querySelector('#modal-ai-assessment .modal-header h3').innerText.trim();
            pdfBaseName = (rawTitle.replace(/psychiatry|travel_explore|auto_awesome|history/g, '').trim() || 'AI_Assessment').replace(/\s+/g, '_');
        }
        await sharePdf(element, `${pdfBaseName}.pdf`);
    });

    // Image Viewer Logic
    document.getElementById('btn-download-viewer-image').addEventListener('click', () => {
        const src = document.getElementById('viewer-image').src;
        if (!src) return;
        const link = document.createElement('a');
        link.href = src;
        link.download = 'hinh_anh_y_khoa.jpg';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    });

    document.getElementById('btn-share-viewer-image').addEventListener('click', async () => {
        const src = document.getElementById('viewer-image').src;
        if (!src) return;
        
        if (navigator.share && navigator.canShare) {
            try {
                const res = await fetch(src);
                const blob = await res.blob();
                const file = new File([blob], 'hinh_anh_y_khoa.jpg', { type: blob.type || 'image/jpeg' });
                
                if (navigator.canShare({ files: [file] })) {
                    await navigator.share({
                        title: 'Hình ảnh Y khoa',
                        files: [file]
                    });
                    return;
                }
            } catch (e) {
                console.warn('Không thể chia sẻ ảnh:', e);
            }
        }
        // Fallback: Tải xuống bình thường
        document.getElementById('btn-download-viewer-image').click();
    });

    // Report Editor Modal Logic
    document.getElementById('btn-view-ai-report').addEventListener('click', () => {
        const reportData = document.getElementById('record-comprehensive-report-data').value;
        const preview = document.getElementById('report-preview-mode');
        const editor = document.getElementById('report-edit-mode');
        
        preview.innerHTML = UI.renderMarkdown(reportData || '*Chưa có báo cáo nào.*');
        editor.value = reportData || '';
        
        preview.classList.remove('hidden');
        editor.classList.add('hidden');
        document.getElementById('btn-save-report-editor').classList.add('hidden');
        
        openModal('modal-ai-report-editor');
    });

    document.getElementById('btn-toggle-report-edit').addEventListener('click', () => {
        const preview = document.getElementById('report-preview-mode');
        const editor = document.getElementById('report-edit-mode');
        const saveBtn = document.getElementById('btn-save-report-editor');
        
        if (editor.classList.contains('hidden')) {
            editor.classList.remove('hidden');
            preview.classList.add('hidden');
            saveBtn.classList.remove('hidden');
        } else {
            editor.classList.add('hidden');
            preview.classList.remove('hidden');
            saveBtn.classList.add('hidden');
            preview.innerHTML = UI.renderMarkdown(editor.value || '*Chưa có báo cáo nào.*');
        }
    });

    document.getElementById('btn-save-report-editor').addEventListener('click', () => {
        const editor = document.getElementById('report-edit-mode');
        document.getElementById('record-comprehensive-report-data').value = editor.value;
        closeModal('modal-ai-report-editor');
    });

    // Search and Filter
    document.getElementById('search-history').addEventListener('input', applyFilters);
    document.getElementById('filter-type').addEventListener('change', applyFilters);
    document.getElementById('filter-month').addEventListener('change', applyFilters);

    window.openMedicationPlanModal = function(plan) {
        const modal = document.getElementById('modal-medication-plan-details');
        if (!modal) return;
        modal.dataset.planId = plan.id;
        
        document.getElementById('medplan-title').innerText = plan.title || 'Lịch Uống Thuốc';
        document.getElementById('medplan-desc').innerText = `Lộ trình ${plan.totalDays} ngày. Hãy tuân thủ đúng giờ để đạt hiệu quả tốt nhất.`;
        document.getElementById('medplan-dates').innerText = `${UI.formatDate(plan.startDate)} - ${UI.formatDate(plan.endDate)}`;
        document.getElementById('medplan-times').innerText = `${plan.times.length} lần/ngày`;

        const container = document.getElementById('medplan-accordion-container');
        container.innerHTML = '';

        // (Đã loại bỏ logic tự động mở accordion theo yêu cầu)

        // Báo cáo tuân thủ
        const reportContainer = document.getElementById('medplan-report-container');
        if (reportContainer) {
            let reportHtml = `<div style="overflow-x: auto;"><table class="report-table" style="width:100%; border-collapse: collapse; margin-bottom: 15px; font-size: 13px; text-align: center;">`;
            
            reportHtml += `<tr><th style="border: 1px solid #cbd5e1; padding: 5px; background: #f8fafc; position: sticky; left: 0; z-index: 1;">Ngày</th>`;
            plan.times.forEach(t => {
                reportHtml += `<th style="border: 1px solid #cbd5e1; padding: 5px; background: #f8fafc;">${t}</th>`;
            });
            reportHtml += `</tr>`;
            
            const startD = new Date(plan.startDate);
            if (!plan.dose_status) plan.dose_status = {};
            
            for (let d_i = 0; d_i < plan.totalDays; d_i++) {
                const d = new Date(startD.getTime() + d_i * 24 * 60 * 60 * 1000);
                const dStr = d.toISOString().split('T')[0];
                const displayDate = `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth()+1).toString().padStart(2, '0')}`;
                
                reportHtml += `<tr><td style="border: 1px solid #cbd5e1; padding: 5px; background: #f8fafc; font-weight: bold; position: sticky; left: 0; z-index: 1;">${displayDate}</td>`;
                
                plan.times.forEach(t => {
                    const timeKey = `${dStr}_${t}`;
                    const status = plan.dose_status[timeKey];
                    let cellContent = '';
                    let bgColor = 'white';
                    let fgColor = 'var(--text-color)';
                    
                    if (status === 'taken') {
                        cellContent = '✅';
                        bgColor = '#dcfce7';
                    } else if (status === 'skipped') {
                        cellContent = ''; 
                        bgColor = 'white';
                    } else {
                        // pending
                        cellContent = '';
                    }
                    
                    reportHtml += `<td class="dose-cell" data-key="${timeKey}" style="border: 1px solid #cbd5e1; padding: 8px; background: ${bgColor}; color: ${fgColor}; cursor: pointer; user-select: none;">${cellContent}</td>`;
                });
                reportHtml += `</tr>`;
            }
            reportHtml += `</table></div>`;
            
            reportContainer.innerHTML = `
                <details class="neumorphic-card" style="padding: 0; overflow: hidden; border-left: 4px solid #10b981;">
                    <summary style="padding: 15px; cursor: pointer; font-weight: 700; color: #047857; display: flex; align-items: center; justify-content: space-between; background: var(--bg-color); outline: none;">
                        <span style="display: flex; align-items: center; gap: 8px;">
                            <span class="material-symbols-rounded">analytics</span> Tiến độ uống thuốc
                        </span>
                        <span class="material-symbols-rounded expand-icon" style="transition: transform 0.2s;">expand_more</span>
                    </summary>
                    <div style="padding: 15px; background: white; border-top: 1px solid rgba(0,0,0,0.05);">
                        <p style="font-size: 12px; margin: 0 0 10px 0; color: #64748b; background: #f1f5f9; padding: 6px 10px; border-radius: 6px;">💡 Nhấn vào các ô vuông bên dưới để điểm danh bù thủ công.</p>
                        ${reportHtml}
                    </div>
                </details>
            `;
            
            reportContainer.querySelectorAll('.dose-cell').forEach(cell => {
                cell.addEventListener('click', function() {
                    const key = this.dataset.key;
                    if (plan.dose_status[key] === 'taken') {
                        plan.dose_status[key] = 'skipped';
                        this.innerHTML = '';
                        this.style.background = 'white';
                    } else {
                        plan.dose_status[key] = 'taken';
                        this.innerHTML = '✅';
                        this.style.background = '#dcfce7';
                    }
                    DataManager.saveReminder(plan);
                    // Bỏ gọi window.openMedicationPlanModal(plan) để tránh reset UI
                });
            });
        }

        // Render các tab accordion chọn giờ (Sáng/Trưa/Chiều/Tối)
        plan.times.forEach((time, index) => {
            // Hàm chuyển đổi giờ thành buổi
            let label = time;
            const hour = parseInt(time.split(':')[0]);
            let icon = 'wb_twilight'; // Sáng sớm
            if (hour >= 5 && hour < 11) { label = 'Buổi sáng (' + time + ')'; icon = 'light_mode'; }
            else if (hour >= 11 && hour < 14) { label = 'Buổi trưa (' + time + ')'; icon = 'sunny'; }
            else if (hour >= 14 && hour < 18) { label = 'Buổi chiều (' + time + ')'; icon = 'wb_twilight'; }
            else { label = 'Buổi tối (' + time + ')'; icon = 'dark_mode'; }

            const meds = plan.medications.filter(m => m.times && m.times.includes(time));
            
            const detailsEl = document.createElement('details');
            detailsEl.className = 'neumorphic-card';
            detailsEl.style.padding = '0';
            detailsEl.style.overflow = 'hidden';
            detailsEl.style.borderLeft = '4px solid #3b82f6';
            // detailsEl.open bị loại bỏ để mặc định tất cả đều đóng

            const summaryEl = document.createElement('summary');
            summaryEl.style.padding = '15px';
            summaryEl.style.cursor = 'pointer';
            summaryEl.style.fontWeight = '700';
            summaryEl.style.color = '#1e40af';
            summaryEl.style.display = 'flex';
            summaryEl.style.alignItems = 'center';
            summaryEl.style.justifyContent = 'space-between';
            summaryEl.style.background = 'var(--bg-color)';
            summaryEl.style.outline = 'none';
            summaryEl.innerHTML = `
                <span style="display: flex; align-items: center; gap: 8px;">
                    <span class="material-symbols-rounded">${icon}</span> ${label}
                </span>
                <span class="material-symbols-rounded expand-icon" style="transition: transform 0.2s;">expand_more</span>
            `;

            const contentEl = document.createElement('div');
            contentEl.style.padding = '15px';
            contentEl.style.borderTop = '1px solid rgba(0,0,0,0.05)';
            contentEl.style.background = '#ffffff';

            if (meds.length === 0) {
                contentEl.innerHTML = `<div style="text-align:center; padding: 10px; color: var(--text-muted);">Không có thuốc nào ở mốc giờ này.</div>`;
            } else {
                const listWrapper = document.createElement('div');
                listWrapper.style.display = 'flex';
                listWrapper.style.flexDirection = 'column';
                listWrapper.style.gap = '15px';

                meds.forEach(med => {
                    const usesHtml = med.purpose ? `<div style="font-size: 13px; color: #475569; margin-top: 5px;"><strong>Công dụng:</strong> ${UI.escapeHtml(med.purpose)}</div>` : '';
                    const usageHtml = med.usage ? `<div style="font-size: 13px; color: #15803d; margin-top: 5px;"><strong>Cách dùng:</strong> ${UI.escapeHtml(med.usage)}</div>` : '';
                    const contraHtml = med.contraindications ? `<div style="font-size: 13px; color: #b91c1c; margin-top: 5px;"><strong>Lưu ý:</strong> ${UI.escapeHtml(med.contraindications)}</div>` : '';
                    
                    const card = document.createElement('div');
                    card.style.background = '#f8fafc';
                    card.style.padding = '12px';
                    card.style.borderRadius = '8px';
                    
                    // Nút bấm tìm kiếm thông tin thuốc
                    const medNameBtn = document.createElement('button');
                    medNameBtn.className = 'neumorphic-btn';
                    medNameBtn.style.padding = '6px 12px';
                    medNameBtn.style.borderRadius = '20px';
                    medNameBtn.style.background = '#eff6ff';
                    medNameBtn.style.color = '#1d4ed8';
                    medNameBtn.style.border = '1px solid #bfdbfe';
                    medNameBtn.style.display = 'inline-flex';
                    medNameBtn.style.alignItems = 'center';
                    medNameBtn.style.gap = '4px';
                    medNameBtn.style.fontSize = '14px';
                    medNameBtn.style.fontWeight = '700';
                    medNameBtn.style.cursor = 'pointer';
                    medNameBtn.style.width = '100%';
                    medNameBtn.style.justifyContent = 'flex-start';
                    medNameBtn.title = 'Tra cứu thông tin thuốc trên Google';
                    medNameBtn.innerHTML = `<span class="material-symbols-rounded" style="font-size: 18px;">search</span> ${UI.escapeHtml(med.name)}`;
                    
                    medNameBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        window.open(`https://www.google.com/search?q=${encodeURIComponent(med.name + ' thuốc')}`, '_blank');
                    });
                    
                    const infoDiv = document.createElement('div');
                    infoDiv.style.marginTop = '10px';
                    infoDiv.innerHTML = `${usageHtml}${usesHtml}${contraHtml}`;

                    card.appendChild(medNameBtn);
                    card.appendChild(infoDiv);
                    listWrapper.appendChild(card);
                });
                contentEl.appendChild(listWrapper);
            }

            detailsEl.appendChild(summaryEl);
            detailsEl.appendChild(contentEl);
            
            // CSS cho mũi tên xoay
            detailsEl.addEventListener('toggle', () => {
                const iconEl = summaryEl.querySelector('.expand-icon');
                if (iconEl) {
                    iconEl.style.transform = detailsEl.open ? 'rotate(180deg)' : 'rotate(0deg)';
                }
            });

            container.appendChild(detailsEl);
        });

        openModal('modal-medication-plan-details');
    };

    // Add Reminder (Member View)
    function initNewReminder(type) {
        document.getElementById('form-reminder').reset();
        document.getElementById('form-medplan').reset();
        document.getElementById('medplan-items-container').innerHTML = '';
        document.getElementById('reminder-id').value = '';
        document.getElementById('medplan-id').value = '';
        
        const settings = DataManager.getSettings();
        document.getElementById('medplan-time-morning').value = settings.medTimeMorning || '08:00';
        document.getElementById('medplan-time-noon').value = settings.medTimeNoon || '12:00';
        if (document.getElementById('medplan-time-afternoon')) {
            document.getElementById('medplan-time-afternoon').value = settings.medTimeAfternoon || '16:00';
        }
        document.getElementById('medplan-time-evening').value = settings.medTimeEvening || '20:00';

        document.querySelectorAll('input[name="reminder_offsets"]').forEach(cb => cb.checked = false);
        const cb0 = document.querySelector('input[name="reminder_offsets"][value="0"]');
        if (cb0) cb0.checked = true;
        document.getElementById('modal-reminder-title').innerText = 'Tạo lịch mới';
        
        const deleteBtn = document.getElementById('btn-delete-reminder');
        if (deleteBtn) deleteBtn.classList.add('hidden');
        const exportBtn = document.getElementById('btn-export-reminder-ics');
        if (exportBtn) exportBtn.classList.add('hidden');
        
        const tabNormal = document.getElementById('tab-reminder-normal');
        const tabMedplan = document.getElementById('tab-reminder-medplan');
        if (type === 'normal' && tabNormal) {
            tabNormal.click();
        } else if (type === 'medplan' && tabMedplan) {
            tabMedplan.click();
            // Tự động thêm 1 ô nhập thuốc để người dùng điền ngay
            const btnAddMed = document.getElementById('btn-add-med-item');
            if (btnAddMed) btnAddMed.click();
        }
        
        openModal('modal-reminder');
    }

    document.getElementById('btn-add-reminder-appointment')?.addEventListener('click', () => initNewReminder('normal'));
    document.getElementById('btn-add-reminder-medication')?.addEventListener('click', () => initNewReminder('medplan'));

    // Hàm xóa lịch thông minh: Xóa trong App và tự động hỏi xóa trên Lịch điện thoại
    window.deleteReminderWithCalendarOption = async function(id) {
        if (!id) return;
        const reminder = DataManager.getReminders().find(r => r.id === id);
        if (!reminder) return;

        const isPlan = reminder.isPlan || reminder.type === 'medication_plan';
        const title = reminder.title || (isPlan ? 'Lịch uống thuốc' : 'Lịch hẹn');

        if (await window.showConfirm(`Bạn có chắc chắn muốn xóa "${title}" không?`)) {
            const reminderBackup = JSON.parse(JSON.stringify(reminder));
            DataManager.deleteReminder(id);
            closeModal('modal-reminder');
            closeModal('modal-medication-plan-details');
            reloadRecordsAndStats();
            checkReminders();
            showToast('Đã xóa lịch khỏi ứng dụng thành công!', 'success');

            // Đề xuất tự động xóa trên Lịch điện thoại (iPhone / Android)
            setTimeout(async () => {
                if (await window.showConfirm(`Bạn có muốn tự động XÓA lịch này khỏi ứng dụng Lịch trên điện thoại (iPhone/Android) không?`)) {
                    if (typeof window.exportCancelICS === 'function') {
                        window.exportCancelICS(reminderBackup);
                    }
                }
            }, 350);
        }
    };

    document.getElementById('btn-delete-reminder')?.addEventListener('click', async () => {
        const id = document.getElementById('reminder-id').value || document.getElementById('medplan-id').value;
        if (!id) return;
        window.deleteReminderWithCalendarOption(id);
    });

    document.getElementById('btn-delete-medplan-modal')?.addEventListener('click', () => {
        const modal = document.getElementById('modal-medication-plan-details');
        const planId = modal ? modal.dataset.planId : null;
        if (planId) {
            window.deleteReminderWithCalendarOption(planId);
        }
    });

    // Bắt sự kiện xóa lịch trực tiếp trên thẻ Lịch hẹn hoặc Lịch uống thuốc
    document.addEventListener('click', (e) => {
        const btnPlan = e.target.closest('.btn-delete-plan');
        if (btnPlan) {
            e.stopPropagation();
            const id = btnPlan.dataset.id;
            if (id) window.deleteReminderWithCalendarOption(id);
            return;
        }
        const btnRm = e.target.closest('.btn-delete-reminder-card');
        if (btnRm) {
            e.stopPropagation();
            const id = btnRm.dataset.id;
            if (id) window.deleteReminderWithCalendarOption(id);
            return;
        }
    });

    // Tự động định dạng dấu phân cách hàng nghìn khi người dùng gõ vào ô Chi phí (VNĐ), giữ nguyên vị trí con trỏ
    const recordCostInput = document.getElementById('record-cost');
    if (recordCostInput) {
        recordCostInput.addEventListener('input', () => {
            const raw = recordCostInput.value;
            const selStart = recordCostInput.selectionStart ?? raw.length;
            const digitsBeforeCursor = raw.slice(0, selStart).replace(/\D+/g, '').length;
            const digitsOnly = raw.replace(/\D+/g, '');
            const formatted = digitsOnly ? UI.formatCostInput(digitsOnly) : '';
            if (formatted === raw) return;
            recordCostInput.value = formatted;
            try {
                let seenDigits = 0;
                let nextPos = formatted.length;
                if (digitsBeforeCursor === 0) {
                    nextPos = 0;
                } else {
                    for (let i = 0; i < formatted.length; i++) {
                        if (/\d/.test(formatted[i])) {
                            seenDigits += 1;
                            if (seenDigits === digitsBeforeCursor) {
                                nextPos = i + 1;
                                break;
                            }
                        }
                    }
                }
                recordCostInput.setSelectionRange(nextPos, nextPos);
            } catch (e) {}
        });
    }

    // Dynamic Fields Logic
    document.getElementById('btn-add-dynamic-field').addEventListener('click', () => {
        addDynamicFieldRow();
    });

    // Bấm phím Escape để tắt chuông nhanh và chuyển tiếp hàng đợi báo thức (nếu có)
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const alarmModal = document.getElementById('modal-alarm');
            if (alarmModal && !alarmModal.classList.contains('hidden')) {
                closeModal('modal-alarm');
            }
        }
    });

    
    let currentReminderTab = 'normal';
    const tabNormal = document.getElementById('tab-reminder-normal');
    const tabMedplan = document.getElementById('tab-reminder-medplan');
    const formReminder = document.getElementById('form-reminder');
    const formMedplan = document.getElementById('form-medplan');

    if (tabNormal && tabMedplan) {
        tabNormal.addEventListener('click', () => {
            currentReminderTab = 'normal';
            tabNormal.style.background = '#3b82f6';
            tabNormal.style.color = 'white';
            tabMedplan.style.background = 'transparent';
            tabMedplan.style.color = 'var(--text-color)';
            formReminder.classList.remove('hidden');
            formMedplan.classList.add('hidden');
        });
        tabMedplan.addEventListener('click', () => {
            currentReminderTab = 'medplan';
            tabMedplan.style.background = '#3b82f6';
            tabMedplan.style.color = 'white';
            tabNormal.style.background = 'transparent';
            tabNormal.style.color = 'var(--text-color)';
            formMedplan.classList.remove('hidden');
            formReminder.classList.add('hidden');
            if (!document.getElementById('medplan-start-date').value) {
                document.getElementById('medplan-start-date').value = new Date().toISOString().split('T')[0];
            }
        });
    }

    document.getElementById('btn-add-med-item')?.addEventListener('click', () => {
        const container = document.getElementById('medplan-items-container');
        const id = Date.now();
        const settings = DataManager.getSettings();
        const html = `
            <div class="neumorphic-card medplan-item" data-id="${id}" style="padding: 15px; border-left: 3px solid #3b82f6; position: relative;">
                <button type="button" class="icon-btn btn-remove-med-item" style="position: absolute; top: 10px; right: 10px; color: #e11d48; width: 30px; height: 30px; font-size: 18px;"><span class="material-symbols-rounded">close</span></button>
                <div class="form-group" style="margin-bottom: 10px;">
                    <label>Tên thuốc *</label>
                    <input type="text" class="neumorphic-input med-name" placeholder="VD: Paracetamol 500mg" required>
                </div>
                <div class="form-group" style="margin-bottom: 10px;">
                    <label>Cách dùng</label>
                    <input type="text" class="neumorphic-input med-usage" placeholder="VD: Uống sau ăn">
                </div>
                <div class="form-group" style="margin-bottom: 10px;">
                    <label>Công dụng / Lưu ý</label>
                    <input type="text" class="neumorphic-input med-purpose" placeholder="VD: Giảm đau, hạ sốt">
                </div>
                <div class="form-group" style="margin-bottom: 0;">
                    <label>Chọn cữ uống *</label>
                    <div style="display: flex; gap: 10px; flex-wrap: wrap; margin-top: 5px;">
                        <label style="display:flex; align-items:center; gap:5px;"><input type="checkbox" class="med-time-chk" value="morning"> Sáng</label>
                        <label style="display:flex; align-items:center; gap:5px;"><input type="checkbox" class="med-time-chk" value="noon"> Trưa</label>
                        <label style="display:flex; align-items:center; gap:5px;"><input type="checkbox" class="med-time-chk" value="afternoon"> Chiều</label>
                        <label style="display:flex; align-items:center; gap:5px;"><input type="checkbox" class="med-time-chk" value="evening"> Tối</label>
                    </div>
                </div>
            </div>
        `;
        container.insertAdjacentHTML('beforeend', html);
        container.lastElementChild.querySelector('.btn-remove-med-item').addEventListener('click', function() {
            this.closest('.medplan-item').remove();
        });
    });

    document.getElementById('btn-save-reminder-action')?.addEventListener('click', () => {
        if ('Notification' in window && Notification.permission === 'default') {
            Notification.requestPermission().catch(() => {});
        }
        if (currentReminderTab === 'normal') {
            if (!document.getElementById('reminder-title').value || !document.getElementById('reminder-date').value || !document.getElementById('reminder-time').value) {
                alert('Vui lòng nhập đầy đủ Tiêu đề, Ngày và Giờ hẹn.');
                return;
            }
            const datetime = `${document.getElementById('reminder-date').value}T${document.getElementById('reminder-time').value}`;
            const rmData = {
                id: document.getElementById('reminder-id').value,
                memberId: currentMemberId,
                title: document.getElementById('reminder-title').value,
                date: document.getElementById('reminder-date').value,
                time: document.getElementById('reminder-time').value,
                note: document.getElementById('reminder-note')?.value || '',
                datetime,
                selected_offsets: Array.from(document.querySelectorAll('input[name="reminder_offsets"]:checked')).map(cb => cb.value),
                notified_offsets: {} 
            };
            if (new Date(datetime) > new Date()) {
                rmData.notified = false;
                rmData.notified_offsets = {};
            }
            DataManager.saveReminder(rmData);
        } else {
            const startDate = document.getElementById('medplan-start-date').value;
            const totalDays = parseInt(document.getElementById('medplan-total-days').value) || 1;
            if (!startDate) { alert('Vui lòng chọn ngày bắt đầu.'); return; }
            const items = document.querySelectorAll('.medplan-item');
            if (items.length === 0) { alert('Vui lòng thêm ít nhất 1 loại thuốc.'); return; }
            let medications = [];
            let allTimes = new Set();
            let isValid = true;
            
            const timeMap = {
                'morning': document.getElementById('medplan-time-morning')?.value || '08:00',
                'noon': document.getElementById('medplan-time-noon')?.value || '12:00',
                'afternoon': document.getElementById('medplan-time-afternoon')?.value || '16:00',
                'evening': document.getElementById('medplan-time-evening')?.value || '20:00'
            };

            items.forEach(item => {
                const name = item.querySelector('.med-name').value.trim();
                const usage = item.querySelector('.med-usage').value.trim();
                const purpose = item.querySelector('.med-purpose').value.trim();
                const timeChks = Array.from(item.querySelectorAll('.med-time-chk:checked')).map(cb => cb.value);
                
                if (!name || timeChks.length === 0) isValid = false;
                
                const realTimes = [];
                timeChks.forEach(sess => {
                    const t = timeMap[sess];
                    if (t) {
                        realTimes.push(t);
                        allTimes.add(t);
                    }
                });
                
                medications.push({ name, usage, purpose, contraindications: '', times: realTimes, days: totalDays });
            });
            if (!isValid) { alert('Vui lòng nhập tên thuốc và chọn ít nhất 1 cữ uống cho mỗi loại thuốc.'); return; }
            const startD = new Date(startDate);
            const endD = new Date(startD);
            endD.setDate(startD.getDate() + totalDays - 1);
            const medplanId = document.getElementById('medplan-id').value || DataManager.generateId();
            const existingPlan = DataManager.getReminders().find(r => r.id === medplanId);
            const sortedTimes = Array.from(allTimes).sort();
            const firstTime = sortedTimes[0] || '08:00';

            DataManager.saveReminder({
                id: medplanId,
                memberId: currentMemberId,
                title: '💊 Lịch uống thuốc',
                isPlan: true,
                type: 'medication_plan',
                startDate: startDate,
                endDate: endD.toISOString().split('T')[0],
                totalDays: totalDays,
                times: sortedTimes,
                datetime: `${startDate}T${firstTime}:00`,
                medications: medications,
                notified_times: (existingPlan && existingPlan.notified_times) ? existingPlan.notified_times : {}
            });
        }
        closeModal('modal-reminder');
        reloadRecordsAndStats();
        checkReminders();
        showToast('Đã lưu lịch thành công!');
    });
}

// --- LOGIC FUNCTIONS ---
function getTopVisibleModal() {
    const visibleModals = Array.from(document.querySelectorAll('.modal-overlay:not(.hidden)'));
    if (visibleModals.length === 0) return null;
    let best = visibleModals[0];
    let bestZ = parseInt(window.getComputedStyle(best).zIndex, 10) || 0;
    for (let i = 1; i < visibleModals.length; i++) {
        const el = visibleModals[i];
        const z = parseInt(window.getComputedStyle(el).zIndex, 10) || 0;
        if (z >= bestZ) {
            best = el;
            bestZ = z;
        }
    }
    return best;
}

function updateFloatingBackButtonState() {
    const floatingBackBtn = document.getElementById('btn-floating-back');
    if (!floatingBackBtn) return;

    // Kiểm tra xem có modal nào đang mở không hoặc đang ở màn hình Chi tiết Thành viên
    const visibleModals = document.querySelectorAll('.modal-overlay:not(.hidden)');
    const isDetailView = document.getElementById('view-member-detail')?.classList.contains('active');

    if (visibleModals.length > 0 || isDetailView) {
        floatingBackBtn.classList.remove('hidden');
    } else {
        floatingBackBtn.classList.add('hidden');
    }
}

function switchView(viewId) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById(viewId).classList.add('active');
    // Mỗi khi chuyển sang 1 "trang" mới (Trang chủ <-> Chi tiết thành viên), luôn đưa vị trí
    // xem về đầu trang — tránh trường hợp trang mới hiển thị ngay tại vị trí cuộn dở dang của
    // trang trước đó (vì đây là ứng dụng 1 trang - SPA - nên trình duyệt không tự cuộn lại).
    window.scrollTo(0, 0);
    updateFloatingBackButtonState();
}

function addImageToPreview(src, id = null) {
    const container = document.getElementById('ocr-preview-container');
    const wrapper = document.createElement('div');
    wrapper.style.position = 'relative';
    wrapper.style.display = 'inline-block';
    
    const img = document.createElement('img');
    const isPDF = src && src.startsWith('data:application/pdf');
    if (isPDF) {
        img.src = 'https://upload.wikimedia.org/wikipedia/commons/8/87/PDF_file_icon.svg';
        img.dataset.pdfData = src;
        img.style.padding = '10px';
        img.style.background = 'white';
        img.title = 'Tài liệu PDF';
    } else {
        img.src = src || '';
        img.style.cursor = 'zoom-in';
        img.title = 'Nhấn để phóng to';
        img.addEventListener('click', () => {
            document.getElementById('lightbox-img').src = src;
            openModal('modal-lightbox');
        });
    }
    
    if (id) img.dataset.imgId = id;
    img.style.maxHeight = '100px';
    img.style.borderRadius = '8px';
    
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'ai-select-checkbox';
    checkbox.checked = true;
    checkbox.title = 'Chọn gửi ảnh này cho AI đọc';
    checkbox.style.position = 'absolute';
    checkbox.style.top = '5px';
    checkbox.style.left = '5px';
    checkbox.style.zIndex = '2';
    checkbox.style.width = '18px';
    checkbox.style.height = '18px';
    checkbox.style.cursor = 'pointer';
    checkbox.style.zIndex = '10';
    checkbox.style.accentColor = 'var(--primary-blue)';
    checkbox.title = 'Chọn ảnh này để AI phân tích';
    checkbox.addEventListener('change', () => {
        if (typeof window.notifyOcrImagesModified === 'function') window.notifyOcrImagesModified();
    });
    
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 14px;">close</span>';
    delBtn.className = 'icon-btn';
    delBtn.style.position = 'absolute';
    delBtn.style.top = '-5px';
    delBtn.style.right = '-5px';
    delBtn.style.background = 'var(--danger)';
    delBtn.style.color = 'white';
    delBtn.style.width = '20px';
    delBtn.style.height = '20px';
    delBtn.style.padding = '0';
    delBtn.style.display = 'flex';
    delBtn.style.alignItems = 'center';
    delBtn.style.justifyContent = 'center';
    delBtn.style.border = '2px solid white';
    delBtn.style.opacity = '0.9'; // Hiển thị rõ cả trên màn hình cảm ứng điện thoại
    delBtn.style.transition = 'opacity 0.2s';
    
    delBtn.onclick = (e) => {
        e.preventDefault();
        wrapper.remove();
        if (container.querySelectorAll('img').length === 0) {
            if (document.getElementById('btn-scan-analyze')) {
                document.getElementById('btn-scan-analyze').disabled = true;
            }
            container.style.display = 'none';
        }
        if (typeof window.notifyOcrImagesModified === 'function') window.notifyOcrImagesModified();
    };
    
    wrapper.appendChild(img);
    wrapper.appendChild(checkbox);
    wrapper.appendChild(delBtn);
    container.appendChild(wrapper);
    container.style.display = 'flex';
    if (typeof window.notifyOcrImagesModified === 'function') window.notifyOcrImagesModified();
    if (document.getElementById('btn-scan-analyze')) {
        document.getElementById('btn-scan-analyze').disabled = false;
    }
}

function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    modal.classList.remove('hidden');
    // Mỗi lần mở hộp thoại (kể cả mở lại hộp thoại vừa đóng lúc đang cuộn dở, ví dụ sửa hồ sơ
    // dài rồi mở hồ sơ khác), luôn hiển thị từ đầu nội dung thay vì giữ nguyên vị trí cuộn cũ.
    const modalContent = modal.querySelector('.modal-content');
    if (modalContent) modalContent.scrollTop = 0;
    updateFloatingBackButtonState();
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.add('hidden');
    if (modalId === 'modal-record' && typeof window.cancelActiveAiScan === 'function') {
        window.cancelActiveAiScan(true);
    }
    if (modalId === 'modal-alarm') {
        stopLoudBell();
        setTimeout(processAlarmQueue, 400); // còn báo thức khác đang chờ thì hiện tiếp
    }
    if (typeof TTSService !== 'undefined' && TTSService.isPlaying) {
        TTSService.stop();
    }
    updateFloatingBackButtonState();
}

function loadMemberDetail(id) {
    currentMemberId = id;
    const member = DataManager.getMemberById(id);
    if (!member) return;

    // Reset tabs
    document.querySelectorAll('.tab-btn')[0].click();

    // Set Header
    const nameDesktop = document.querySelector('#current-member-name .name-desktop');
    const nameMobile = document.querySelector('#current-member-name .name-mobile');
    if (nameDesktop && nameMobile) {
        nameDesktop.innerText = member.name;
        nameMobile.innerText = member.nickname || member.name;
    } else {
        document.getElementById('current-member-name').innerText = member.name;
    }
    document.getElementById('detail-member-avatar').src = UI.getAvatarUrl(member);

    // Render Profile
    UI.renderMemberProfile(member);
    
    // Load & Render Records/Stats
    reloadRecordsAndStats();

    switchView('view-member-detail');
}

function addDynamicFieldRow(key = '', value = '', isAbnormal = false) {
    const container = document.getElementById('dynamic-fields-container');
    const row = document.createElement('div');
    row.className = 'form-group-row dynamic-field-row';
    row.style.alignItems = 'center';
    row.innerHTML = `
        <div class="form-group" style="flex: 1; margin-bottom: 0;">
            <input type="text" class="neumorphic-input dynamic-field-key" placeholder="Tên chỉ số (vd: Glucose)" value="${key}">
        </div>
        <div class="form-group" style="flex: 1; margin-bottom: 0;">
            <input type="text" class="neumorphic-input dynamic-field-value" placeholder="Kết quả (vd: 5.5 mmol/L)" value="${value}" style="${isAbnormal ? 'color: #e74c3c; font-weight: bold;' : ''}">
        </div>
        <label style="display:flex; align-items:center; justify-content: center; margin:0 5px; cursor:pointer;" title="Đánh dấu kết quả bất thường">
              <input type="checkbox" class="dynamic-field-abnormal" ${isAbnormal ? 'checked' : ''} style="margin: 0; width: 18px; height: 18px; accent-color: #e74c3c;">
          </label>
          <button type="button" class="btn-remove-dynamic-field" style="background: none; border: none; color: #e74c3c; cursor: pointer; padding: 4px; display: flex; align-items: center; justify-content: center; opacity: 0.7; transition: opacity 0.2s;" title="Xóa dòng này">
              <span class="material-symbols-rounded" style="font-size: 20px;">close</span>
          </button>
    `;
    
    row.querySelector('.btn-remove-dynamic-field').addEventListener('click', () => {
        row.remove();
    });
    
    container.appendChild(row);
}

// Danh mục "Loại khám" mặc định gợi ý cho ô nhập tự do (khớp với danh mục mà AI được yêu cầu
// dùng khi trích xuất dữ liệu, xem js/ai.js -> extractDataFromImage).
const DEFAULT_RECORD_TYPES = [
    'Khám sức khỏe tổng quát',
    'Bệnh lý cấp tính (Nhẹ)',
    'Bệnh lý cấp tính (Nặng)',
    'Bệnh lý mạn tính',
    'Khám thai',
    'Tiêm chủng',
    'Nha khoa'
];

/**
 * Cập nhật gợi ý tự động (datalist) cho ô "Loại khám" trong form hồ sơ, và danh sách lựa chọn
 * của bộ lọc "Loại khám" trong tab Lịch sử khám, dựa trên các hồ sơ hiện có của thành viên.
 *
 * BUG ĐÃ SỬA: trước đây thẻ <datalist id="record-type-list"> không bao giờ được điền option nào,
 * và <select id="filter-type"> chỉ có mỗi lựa chọn "Tất cả" — khiến bộ lọc theo loại khám không
 * thể sử dụng được trên giao diện.
 */
function updateTypeAutocomplete(records) {
    const usedTypes = [...new Set(
        records.map(r => UI.getTypeInfo(r.type).text).filter(t => t && t !== 'Chưa phân loại')
    )].sort((a, b) => a.localeCompare(b, 'vi'));

    const allTypes = [...new Set([...DEFAULT_RECORD_TYPES, ...usedTypes])];
    UI.populateDatalist('record-type-list', allTypes);

    const filterSelect = document.getElementById('filter-type');
    if (!filterSelect) return;
    const previousValue = filterSelect.value;
    filterSelect.innerHTML = '<option value="all">Tất cả</option>';
    usedTypes.forEach(t => {
        const opt = document.createElement('option');
        opt.value = t;
        opt.textContent = t;
        filterSelect.appendChild(opt);
    });
    // Giữ lại lựa chọn hiện tại nếu vẫn còn hợp lệ sau khi danh sách được làm mới
    if (Array.from(filterSelect.options).some(o => o.value === previousValue)) {
        filterSelect.value = previousValue;
    }
}

function reloadRecordsAndStats() {
    currentRecords = DataManager.getRecords(currentMemberId);
    updateTypeAutocomplete(currentRecords);
    applyFilters(); // Render with current filters
    UI.renderStatistics(currentRecords);
    if (typeof window.renderMemberAiArchiveTab === 'function') window.renderMemberAiArchiveTab();

    // Xóa trùng lặp tự động mỗi khi load hồ sơ
    if (DataManager.deduplicateReminders()) {
        console.log("Đã tự động dọn dẹp các lịch hẹn bị trùng lặp.");
    }
    
    // Tải lại sau khi dọn dẹp
    const memberReminders = DataManager.getReminders().filter(r => r.memberId === currentMemberId);
    
    const now = new Date();
    const group1 = [], group2 = [], group3 = [];
    
    const parseTime = (dateStr) => {
        let t = new Date(dateStr).getTime();
        if (isNaN(t)) {
            // Thử parse định dạng DD/MM/YYYYT... nếu bị lỗi
            const parts = String(dateStr).split('T');
            if (parts.length === 2 && parts[0].includes('/')) {
                const [d, m, y] = parts[0].split('/');
                t = new Date(`${y}-${m}-${d}T${parts[1]}`).getTime();
            }
        }
        return isNaN(t) ? 0 : t;
    };

    memberReminders.forEach(rm => {
        if (rm.completed) {
            group3.push(rm);
        } else if (parseTime(rm.datetime) < now.getTime()) {
            group2.push(rm);
        } else {
            group1.push(rm);
        }
    });
    
    group1.sort((a, b) => parseTime(a.datetime) - parseTime(b.datetime)); // Sắp tới: tăng dần thời gian
    group2.sort((a, b) => parseTime(a.datetime) - parseTime(b.datetime)); // Quá hạn: tăng dần thời gian
    group3.sort((a, b) => parseTime(b.datetime) - parseTime(a.datetime)); // Đã xong: mới hoàn thành xếp trước
    
    // Gộp theo thứ tự: Quá hạn -> Sắp tới -> Đã hoàn thành
    const sortedReminders = [...group2, ...group1, ...group3];
    
    UI.renderRemindersList(sortedReminders, 'member-reminders-list', false);
}

function applyFilters() {
    const q = document.getElementById('search-history').value.toLowerCase();
    const type = document.getElementById('filter-type').value;
    const month = document.getElementById('filter-month').value; // YYYY-MM

    let filtered = currentRecords;

    if (q) {
        filtered = filtered.filter(r =>
            r.disease.toLowerCase().includes(q) ||
            r.hospital.toLowerCase().includes(q) ||
            (r.doctor && r.doctor.toLowerCase().includes(q)) ||
            (r.treatment && r.treatment.toLowerCase().includes(q)) ||
            (r.symptoms && r.symptoms.toLowerCase().includes(q)) ||
            (r.labs && r.labs.toLowerCase().includes(q)) ||
            (r.note && r.note.toLowerCase().includes(q))
        );
    }
    if (type !== 'all') {
        // BUG ĐÃ SỬA: trước đây gọi "Components.getTypeInfo" nhưng không tồn tại object nào tên
        // "Components" trong ứng dụng (object thực tế tên là "UI"), khiến việc lọc theo loại khám
        // luôn ném lỗi ReferenceError và làm hỏng luồng lọc/tìm kiếm hồ sơ.
        filtered = filtered.filter(r => UI.getTypeInfo(r.type).text === type);
    }
    if (month) {
        filtered = filtered.filter(r => r.date.startsWith(month));
    }

    UI.renderRecordsList(filtered);
}

// --- REMINDERS LOGIC ---
const DEFAULT_ALARM_SOUND_URL = 'synth:digital_loud';

function getOffsetMs(val, unit) {
    if (!val || !unit) return 0;
    const v = parseInt(val);
    if (isNaN(v) || v <= 0) return 0;
    if (unit === 'minutes') return v * 60 * 1000;
    if (unit === 'hours') return v * 60 * 60 * 1000;
    if (unit === 'days') return v * 24 * 60 * 60 * 1000;
    if (unit === 'weeks') return v * 7 * 24 * 60 * 60 * 1000;
    return 0;
}

// --- ALARM LOGIC ---
let isAlarmRinging = false;
window.isAlarmRinging = false;
let currentAlarmAudio = null;
let vibrationInterval = null;
let syntheticBeepInterval = null;
let activeOscillators = [];
let isAudioUnlocked = false;

// Mở khóa AudioContext ngay khi người dùng tương tác lần đầu
function unlockAudio() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!window._alarmAudioCtx || window._alarmAudioCtx.state === 'closed') window._alarmAudioCtx = new AudioCtx();
        const ctx = window._alarmAudioCtx;
        // Chạm màn hình là dịp duy nhất trình duyệt cho phép bật âm thanh: nếu chưa chạy (suspended/interrupted) thì bật lại.
        // Nếu lúc này đang có chuông reo mà trước đó bị trình duyệt chặn tiếng, nhịp chuông kế tiếp sẽ có tiếng.
        if (ctx.state !== 'running') ctx.resume().then(() => { isAudioUnlocked = true; }).catch(() => {});
        else isAudioUnlocked = true;
    } catch(e) {}
}
document.addEventListener('click', unlockAudio, { passive: true });
document.addEventListener('touchstart', unlockAudio, { passive: true });

/**
 * Bộ tạo âm thanh cảnh báo âm lượng lớn trực tiếp qua Web Audio API (Loud Alarm Synthesizer Engine).
 * Tần số 2.5kHz - 3.5kHz tối ưu thính giác con người và loa ngoài điện thoại.
 * Tích hợp DynamicsCompressorNode đẩy âm lượng cực đại, không vỡ tiếng, hoạt động 100% offline.
 */
function playSynthesizedAlarmBurst(soundKey = 'synth:digital_loud') {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!window._alarmAudioCtx || window._alarmAudioCtx.state === 'closed') {
            window._alarmAudioCtx = new AudioCtx();
        }
        const ctx = window._alarmAudioCtx;
        if (ctx.state === 'running') {
            scheduleAlarmBurst(ctx, soundKey);
            return;
        }
        // 'suspended' (đã bị tắt sau lần reo trước) hoặc 'interrupted' (iOS): phải CHỜ resume() xong mới phát được tiếng.
        if (window._alarmResumePending) return;
        window._alarmResumePending = true;
        ctx.resume().then(() => {
            window._alarmResumePending = false;
            if (isAlarmRinging && ctx.state === 'running') scheduleAlarmBurst(ctx, soundKey);
        }).catch((e) => {
            window._alarmResumePending = false;
            // Trình duyệt chặn tiếng vì từ lúc mở trang chưa có thao tác chạm nào — chạm vào màn hình để bật lại (xem unlockAudio).
            console.warn('Trình duyệt đang chặn âm thanh chuông, cần chạm vào màn hình:', e);
        });
    } catch (e) {
        console.warn('Synthesized alarm burst error:', e);
    }
}

function scheduleAlarmBurst(ctx, soundKey) {
    try {
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-14, ctx.currentTime);
        compressor.knee.setValueAtTime(25, ctx.currentTime);
        compressor.ratio.setValueAtTime(12, ctx.currentTime);
        compressor.attack.setValueAtTime(0.003, ctx.currentTime);
        compressor.release.setValueAtTime(0.2, ctx.currentTime);
        compressor.connect(ctx.destination);

        const now = ctx.currentTime;

        if (soundKey === 'synth:siren_urgent') {
            // Còi cấp cứu / Khẩn cấp: quét dải tần nhanh 1400Hz - 2200Hz
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(1400, now);
            osc.frequency.linearRampToValueAtTime(2200, now + 0.25);
            osc.frequency.linearRampToValueAtTime(1400, now + 0.5);
            gain.gain.setValueAtTime(0.95, now);
            gain.gain.setValueAtTime(0.95, now + 0.48);
            gain.gain.linearRampToValueAtTime(0.01, now + 0.5);

            osc.connect(gain);
            gain.connect(compressor);
            osc.start(now);
            osc.stop(now + 0.5);
            activeOscillators.push(osc);
            osc.onended = () => { activeOscillators = activeOscillators.filter(o => o !== osc); };
        } else if (soundKey === 'synth:chime_bell') {
            // Chuông ngân vang: hòa âm kép 1560Hz + 2080Hz
            [1560, 2080].forEach(freq => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(freq, now);
                gain.gain.setValueAtTime(0.9, now);
                gain.gain.exponentialRampToValueAtTime(0.01, now + 0.6);
                osc.connect(gain);
                gain.connect(compressor);
                osc.start(now);
                osc.stop(now + 0.6);
                activeOscillators.push(osc);
                osc.onended = () => { activeOscillators = activeOscillators.filter(o => o !== osc); };
            });
        } else {
            // Mặc định: 'synth:digital_loud' - 4 tiếng bíp dồn dập chuẩn thiết bị y tế / đồng hồ báo thức điện tử
            // Nhịp: 4 tiếng tít ngắn (0.08s tít + 0.04s nghỉ) cực kỳ đanh, to, xuyên thấu tạp âm
            const beeps = [0, 0.12, 0.24, 0.36];
            beeps.forEach(offset => {
                const startT = now + offset;
                const endT = startT + 0.08;

                // Sóng vuông 2800 Hz (độ nhạy thính giác cao nhất)
                const osc1 = ctx.createOscillator();
                osc1.type = 'square';
                osc1.frequency.setValueAtTime(2800, startT);

                // Sóng răng cưa 3500 Hz (tạo độ dày âm và hài âm chói tai báo thức)
                const osc2 = ctx.createOscillator();
                osc2.type = 'sawtooth';
                osc2.frequency.setValueAtTime(3500, startT);

                const gain = ctx.createGain();
                gain.gain.setValueAtTime(0.95, startT);
                gain.gain.setValueAtTime(0.95, endT - 0.01);
                gain.gain.linearRampToValueAtTime(0.01, endT);

                osc1.connect(gain);
                osc2.connect(gain);
                gain.connect(compressor);

                osc1.start(startT);
                osc1.stop(endT);
                osc2.start(startT);
                osc2.stop(endT);

                activeOscillators.push(osc1, osc2);
                osc1.onended = () => { activeOscillators = activeOscillators.filter(o => o !== osc1 && o !== osc2); };
            });
        }
    } catch (e) {
        console.warn('Synthesized alarm burst error:', e);
    }
}

function startSynthesizedAlarm(soundKey = 'synth:digital_loud') {
    if (syntheticBeepInterval) clearInterval(syntheticBeepInterval);
    playSynthesizedAlarmBurst(soundKey);
    const intervalMs = soundKey === 'synth:siren_urgent' ? 600 : (soundKey === 'synth:chime_bell' ? 900 : 1000);
    syntheticBeepInterval = setInterval(() => {
        if (!isAlarmRinging) return;
        playSynthesizedAlarmBurst(soundKey);
    }, intervalMs);
}

function playLoudBell(soundUrl = null) {
    try {
        stopLoudBell();
        isAlarmRinging = true;
        window.isAlarmRinging = true;

        unlockAudio();
        
        const settings = DataManager.getSettings();
        const url = soundUrl || settings.alarmSound || DEFAULT_ALARM_SOUND_URL;
        
        if (typeof url === 'string' && url.startsWith('synth:')) {
            startSynthesizedAlarm(url);
        } else {
            // Tải file âm thanh online (Google Actions hoặc URL riêng)
            currentAlarmAudio = new Audio(url);
            currentAlarmAudio.volume = 1.0;
            currentAlarmAudio.loop = true;
            const playPromise = currentAlarmAudio.play();
            if (playPromise !== undefined) {
                playPromise.catch(e => {
                    // Nếu người dùng đã bấm tắt chuông thì dừng ngay, KHÔNG nhảy sang chuông dự phòng!
                    if (!isAlarmRinging) return;
                    console.warn("Trình duyệt chặn file âm thanh ngoài hoặc lỗi mạng, chuyển sang chuông dự phòng Web Audio:", e);
                    startSynthesizedAlarm('synth:digital_loud');
                });
            }
        }

        // Rung mạnh theo nhịp báo thức
        if (navigator.vibrate) {
            navigator.vibrate([800, 300, 800, 300, 800, 500]);
            vibrationInterval = setInterval(() => {
                if (!isAlarmRinging) return;
                navigator.vibrate([800, 300, 800, 300, 800, 500]);
            }, 2700);
        }
    } catch (err) {
        console.error("Alarm error:", err);
        if (isAlarmRinging) {
            startSynthesizedAlarm('synth:digital_loud');
        }
    }
}

function stopLoudBell() {
    isAlarmRinging = false;
    window.isAlarmRinging = false;
    try {
        // 1. Dừng triệt để HTMLAudioElement (tránh lỗi ngắt ngang play promise)
        if (currentAlarmAudio) {
            currentAlarmAudio.pause();
            currentAlarmAudio.currentTime = 0;
            currentAlarmAudio.removeAttribute('src');
            currentAlarmAudio.load();
            currentAlarmAudio = null;
        }
        // 2. Dừng lặp chuông điện tử
        if (syntheticBeepInterval) {
            clearInterval(syntheticBeepInterval);
            syntheticBeepInterval = null;
        }
        // 3. Cắt ngay toàn bộ các sóng âm thanh Web Audio đang vang
        if (activeOscillators && activeOscillators.length > 0) {
            activeOscillators.forEach(osc => {
                try { osc.stop(); osc.disconnect(); } catch (e) {}
            });
            activeOscillators = [];
        }
        // 4. Tạm ngưng AudioContext để bảo đảm im bặt 100% trong 0ms
        if (window._alarmAudioCtx && window._alarmAudioCtx.state === 'running') {
            try { window._alarmAudioCtx.suspend(); } catch (e) {}
        }
        // 5. Tắt rung
        if (vibrationInterval) {
            clearInterval(vibrationInterval);
            vibrationInterval = null;
        }
        if (navigator.vibrate) {
            try { navigator.vibrate(0); } catch (e) {}
        }
        // 6. Đổi nhãn nút nghe thử
        const btnTest = document.getElementById('btn-test-alarm');
        if (btnTest) {
            btnTest.innerHTML = '<span class="material-symbols-rounded" style="font-size: 16px;">play_arrow</span> Nghe thử chuông';
        }
    } catch (err) {
        console.warn('Lỗi khi tắt chuông:', err);
    }
}

function sendSystemNotification(title, options = {}) {
    try {
        if (!('Notification' in window)) return;
        if (Notification.permission !== 'granted') return;
        
        const notifOptions = {
            icon: './favicon.png',
            badge: './favicon.png',
            vibrate: [500, 200, 500, 200, 500],
            requireInteraction: true,
            ...options
        };
        
        const fallbackNotify = () => { try { new Notification(title, notifOptions); } catch (e) { console.warn('Không tạo được thông báo:', e); } };
        if ('serviceWorker' in navigator) {
            // showNotification qua Service Worker là cách duy nhất chạy được trên Android/PWA
            navigator.serviceWorker.getRegistration().then(reg => {
                if (reg) return reg.showNotification(title, notifOptions);
                fallbackNotify();
            }).catch(fallbackNotify);
        } else {
            fallbackNotify();
        }
    } catch (e) {
        console.warn('System notification error:', e);
    }
}

function showAlarmModal(title, timeStr, noteStr, isMedication = false, reminderId = null, medTimeKey = null, rm = null) {
    const modal = document.getElementById('modal-alarm');
    if (!modal) return;
    
    const elTitle = document.getElementById('alarm-title');
    const elTime = document.getElementById('alarm-time');
    const elNoteContainer = document.getElementById('alarm-note-container');
    const elNote = document.getElementById('alarm-note');
    const normalActions = document.getElementById('alarm-normal-actions');
    const medActions = document.getElementById('alarm-medplan-actions');
    
    if (elTitle) elTitle.innerText = title;
    if (elTime) elTime.innerText = timeStr || '';
    
    if (noteStr && elNoteContainer && elNote) {
        elNoteContainer.style.display = 'block';
        elNote.innerText = noteStr;
    } else if (elNoteContainer) {
        elNoteContainer.style.display = 'none';
    }

    // Nút đóng góc trên modal
    const btnCloseTop = document.getElementById('btn-alarm-close-top');
    if (btnCloseTop) {
        btnCloseTop.onclick = () => {
            stopLoudBell();
            closeModal('modal-alarm');
        };
    }

    // Click ra ngoài overlay nền tối để tắt chuông
    modal.onclick = (e) => {
        if (e.target === modal) {
            stopLoudBell();
            closeModal('modal-alarm');
        }
    };
    
    if (isMedication && reminderId && medTimeKey) {
        if (normalActions) normalActions.classList.add('hidden');
        if (medActions) medActions.classList.remove('hidden');

        // Nút tắt chuông ngay (dành riêng cho đơn thuốc)
        const btnSilence = document.getElementById('btn-med-silence');
        if (btnSilence) {
            btnSilence.onclick = () => {
                stopLoudBell();
                closeModal('modal-alarm');
                if (typeof showToast === 'function') showToast('Đã tắt chuông nhắc thuốc.');
            };
        }
        
        const btnTaken = document.getElementById('btn-med-taken');
        if (btnTaken) {
            btnTaken.onclick = () => {
                const reminders = DataManager.getReminders();
                const target = reminders.find(r => r.id === reminderId);
                if (target) {
                    if (!target.dose_status) target.dose_status = {};
                    target.dose_status[medTimeKey] = 'taken';
                    DataManager.saveReminder(target);
                    reloadRecordsAndStats();
                }
                stopLoudBell();
                closeModal('modal-alarm');
                if (typeof showToast === 'function') showToast('Đã ghi nhận uống thuốc thành công!');
            };
        }
        
        const btnSnooze = document.getElementById('btn-med-snooze');
        if (btnSnooze) {
            btnSnooze.onclick = () => {
                const reminders = DataManager.getReminders();
                const target = reminders.find(r => r.id === reminderId);
                if (target) {
                    if (!target.snoozed_doses) target.snoozed_doses = {};
                    // Nhắc lại sau 15 phút
                    target.snoozed_doses[medTimeKey] = Date.now() + 15 * 60 * 1000;
                    DataManager.saveReminder(target);
                }
                stopLoudBell();
                closeModal('modal-alarm');
                if (typeof showToast === 'function') showToast('Sẽ nhắc lại cữ thuốc này sau 15 phút.');
            };
        }
        
        const btnSkip = document.getElementById('btn-med-skip');
        if (btnSkip) {
            btnSkip.onclick = () => {
                // TẮT CHUÔNG NGAY trước khi hiện dialog xác nhận để người dùng không bị ồn
                stopLoudBell();
                if (!confirm('Bạn có chắc chắn muốn bỏ qua cữ thuốc này? Sẽ không nhắc lại nữa.')) {
                    closeModal('modal-alarm');
                    return;
                }
                const reminders = DataManager.getReminders();
                const target = reminders.find(r => r.id === reminderId);
                if (target) {
                    if (!target.dose_status) target.dose_status = {};
                    target.dose_status[medTimeKey] = 'skipped';
                    DataManager.saveReminder(target);
                    reloadRecordsAndStats();
                }
                closeModal('modal-alarm');
                if (typeof showToast === 'function') showToast('Đã bỏ qua cữ thuốc.');
            };
        }

        // Nút mở xem chi tiết đơn thuốc
        let btnViewPlan = document.getElementById('btn-alarm-view-plan');
        if (!btnViewPlan) {
            btnViewPlan = document.createElement('button');
            btnViewPlan.id = 'btn-alarm-view-plan';
            btnViewPlan.className = 'secondary-btn neumorphic-btn';
            btnViewPlan.style.width = '100%';
            btnViewPlan.style.marginTop = '6px';
            btnViewPlan.style.padding = '10px';
            btnViewPlan.style.fontSize = '14px';
            btnViewPlan.innerHTML = '<span class="material-symbols-rounded" style="font-size:18px; vertical-align: middle; margin-right: 4px;">medication</span> Xem chi tiết đơn thuốc';
            if (medActions) medActions.appendChild(btnViewPlan);
        }
        if (btnViewPlan) {
            btnViewPlan.style.display = 'block';
            btnViewPlan.onclick = () => {
                stopLoudBell();
                closeModal('modal-alarm');
                const reminders = DataManager.getReminders();
                const plan = rm || reminders.find(r => r.id === reminderId);
                if (plan && typeof window.openMedicationPlanModal === 'function') {
                    window.openMedicationPlanModal(plan);
                }
            };
        }
    } else {
        if (normalActions) normalActions.classList.remove('hidden');
        if (medActions) medActions.classList.add('hidden');
        const btnViewPlan = document.getElementById('btn-alarm-view-plan');
        if (btnViewPlan) btnViewPlan.style.display = 'none';

        const btnStopNormal = document.getElementById('btn-stop-alarm');
        if (btnStopNormal) {
            btnStopNormal.onclick = () => {
                stopLoudBell();
                closeModal('modal-alarm');
            };
        }
    }
    
    modal.classList.remove('hidden');
}

function triggerAlarm(rm) {
    if (!rm) return;
    
    // Kích hoạt chuông báo lớn và rung
    playLoudBell();
    
    const isMedication = (rm.type === 'medication_plan' || rm.isPlan);
    let title = '';
    let timeStr = '';
    let noteStr = '';
    
    const member = (DataManager.getMemberById && rm.memberId) ? DataManager.getMemberById(rm.memberId) : null;
    const memberName = member ? ` - ${member.name}` : '';
    
    if (isMedication) {
        title = `💊 Đến Giờ Uống Thuốc${memberName}!`;
        timeStr = rm.triggerTimeStr ? `Cữ uống lúc: ${rm.triggerTimeStr}` : '';
        
        let medsAtTime = [];
        if (rm.medications && Array.isArray(rm.medications)) {
            if (rm.triggerTimeStr) {
                medsAtTime = rm.medications.filter(m => m.times && m.times.includes(rm.triggerTimeStr));
            }
            if (medsAtTime.length === 0) medsAtTime = rm.medications;
        }
        
        if (medsAtTime.length > 0) {
            noteStr = medsAtTime.map(m => {
                let txt = `• ${m.name}`;
                if (m.dosage) txt += ` (${m.dosage})`;
                if (m.usage) txt += ` - ${m.usage}`;
                return txt;
            }).join('\n');
        } else {
            noteStr = 'Vui lòng kiểm tra và uống thuốc đúng chỉ dẫn của bác sĩ.';
        }
    } else {
        title = `🔔 Nhắc Nhở Lịch Hẹn${memberName}!`;
        timeStr = rm.datetime ? new Date(rm.datetime).toLocaleString('vi-VN') : '';
        noteStr = rm.title || rm.note || 'Đã đến thời gian nhắc hẹn của bạn.';
    }
    
    showAlarmModal(title, timeStr, noteStr, isMedication, rm.id, rm.timeKey, rm);
    
    sendSystemNotification(title, {
        body: `${timeStr}\n${noteStr}`.trim(),
        tag: isMedication ? `med-${rm.id}-${rm.timeKey || 'now'}` : `alarm-${rm.id}`,
        renotify: true
    });
}

// --- END ALARM LOGIC ---


// Hàng đợi báo thức: nhiều lịch cùng đến giờ (nhiều người/nhiều loại thuốc) hoặc đến giờ khi hộp thoại báo thức đang mở
// KHÔNG bị mất nữa — lần lượt hiện từng cái sau khi người dùng xử lý cái trước.
const pendingAlarmQueue = [];

function processAlarmQueue() {
    if (pendingAlarmQueue.length === 0) return;
    const alarmModal = document.getElementById('modal-alarm');
    if (alarmModal && !alarmModal.classList.contains('hidden')) return; // đang có báo thức khác hiển thị
    triggerAlarm(pendingAlarmQueue.shift());
}

/** Đọc giờ dạng "8:00" / "08:00" / "8h30" thành Date hôm nay; trả về Invalid Date nếu không đọc được. */
function parseTimeToday(dateStr, t) {
    const m = /^(\d{1,2})[:h.](\d{2})/.exec(String(t || '').trim());
    if (!m) return new Date(NaN);
    return new Date(`${dateStr}T${m[1].padStart(2, '0')}:${m[2]}:00`);
}

function checkReminders() {
    // Trì hoãn thông báo/chuông nhắc khi màn hình khóa PIN hoặc hướng dẫn thiết lập lần đầu đang chặn giao diện
    const pinLockEl = document.getElementById('modal-pin-lock');
    const onboardingEl = document.getElementById('forced-pin-setup-screen');
    if ((pinLockEl && !pinLockEl.classList.contains('hidden')) || (onboardingEl && !onboardingEl.classList.contains('hidden'))) {
        return;
    }

    let allReminders = DataManager.getReminders();
    const now = new Date();
    
    // Tự động dọn lịch cũ > 3 tháng (90 ngày) đã hoàn thành hoặc đã qua hạn trong 1 lần ghi duy nhất
    const THREE_MONTHS_MS = 90 * 24 * 60 * 60 * 1000;
    const keptReminders = allReminders.filter(rm => {
        const rmDate = new Date(rm.datetime);
        return !((rm.completed || rmDate < now) && (now - rmDate > THREE_MONTHS_MS));
    });
    if (keptReminders.length !== allReminders.length) {
        allReminders = keptReminders;
        localStorage.setItem('family_reminders', JSON.stringify(allReminders));
    }

    const settings = DataManager.getSettings();
    const mutedMembers = settings.mutedMembers || [];
    const alarmsToTrigger = [];
    const missedAlarms = []; // lịch đã quá giờ > 15 phút khi app chưa kịp reo (tắt máy, tab ngủ...) — báo lại 1 lần
    let modified = false;

    // Giới hạn thời gian trễ tối đa (Grace Period) để phát chuông: 15 phút.
    // Nếu mở ứng dụng khi đã quá thời gian nhắc hẹn > 15 phút:
    // Sẽ chỉ đánh dấu là đã qua để không reo chuông giật mình và không hiện thông báo phiền phức.
    const MAX_ALARM_GRACE_MS = 15 * 60 * 1000;

    // Lấy ngày địa phương (Local Date) theo giờ máy người dùng (YYYY-MM-DD)
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const todayStr = `${y}-${m}-${d}`;

    allReminders.forEach(rm => {
        if (rm.completed) return; // Bỏ qua lịch đã hoàn thành

        if (rm.type === 'medication_plan') {
            const start = rm.startDate;
            const end = rm.endDate;

            if (todayStr >= start && todayStr <= end) {
                if (!rm.notified_times) rm.notified_times = {};
                if (!rm.dose_status) rm.dose_status = {};
                if (!rm.snoozed_doses) rm.snoozed_doses = {};

                (rm.times || []).forEach(t => {
                    const timeKey = `${todayStr}_${t}`;
                    const triggerTime = parseTimeToday(todayStr, t);
                    if (isNaN(triggerTime.getTime())) return; // giờ không đọc được -> bỏ qua thay vì không bao giờ reo
                    
                    if (rm.dose_status[timeKey]) return; // Đã uống hoặc bỏ qua

                    let shouldRing = false;

                    if (!rm.notified_times[timeKey] && now >= triggerTime) {
                        const elapsedMs = now.getTime() - triggerTime.getTime();
                        if (elapsedMs <= MAX_ALARM_GRACE_MS) {
                            // Đúng giờ hẹn (hoặc trễ dưới 15 phút) -> Kích hoạt chuông
                            shouldRing = true;
                        } else {
                            // Đã quá thời gian nhắc hẹn trên 15 phút -> Đánh dấu đã qua, không reo chuông giật mình
                            rm.notified_times[timeKey] = true;
                            modified = true;
                            if (!mutedMembers.includes(rm.memberId)) missedAlarms.push(`${rm.title || 'Lịch uống thuốc'} (${t})`);
                        }
                    } else if (rm.snoozed_doses[timeKey] && now.getTime() >= rm.snoozed_doses[timeKey]) {
                        const elapsedSnoozeMs = now.getTime() - rm.snoozed_doses[timeKey];
                        if (elapsedSnoozeMs <= MAX_ALARM_GRACE_MS) {
                            shouldRing = true;
                        } else {
                            // Quá thời gian báo lại > 15 phút -> Hủy mốc snooze, không reo
                            delete rm.snoozed_doses[timeKey];
                            modified = true;
                        }
                    }

                    if (shouldRing) {
                        rm.notified_times[timeKey] = true;
                        delete rm.snoozed_doses[timeKey];
                        if (!mutedMembers.includes(rm.memberId)) {
                            alarmsToTrigger.push({
                                ...rm,
                                isPlan: true,
                                triggerTimeStr: t,
                                timeKey: timeKey
                            });
                        }
                        modified = true;
                    }
                });
            }
        } else {
            const rmDate = new Date(rm.datetime);
            let offsets = [];
            if (rm.selected_offsets && Array.isArray(rm.selected_offsets)) {
                offsets = rm.selected_offsets.map(ms => ({ id: 'ms_' + ms, ms: parseInt(ms) }));
            } else {
                offsets = [
                    { id: 'offset1', ms: getOffsetMs(rm.offset1_val, rm.offset1_unit) },
                    { id: 'offset2', ms: getOffsetMs(rm.offset2_val, rm.offset2_unit) },
                    { id: '0', ms: 0 }
                ];
            }

            if (!rm.notified_offsets) rm.notified_offsets = {};
            
            offsets.forEach(offset => {
                if (offset.ms > 0 || offset.id === '0') {
                    const triggerTime = new Date(rmDate.getTime() - offset.ms);
                    if (now >= triggerTime && !rm.notified_offsets[offset.id]) {
                        const elapsedMs = now.getTime() - triggerTime.getTime();
                        rm.notified_offsets[offset.id] = true;
                        modified = true;

                        // Chỉ phát chuông nếu thời gian nhắc hẹn còn trong vòng 15 phút
                        if (elapsedMs <= MAX_ALARM_GRACE_MS) {
                            if (!mutedMembers.includes(rm.memberId)) {
                                alarmsToTrigger.push(rm);
                            }
                        } else if (offset.id === '0' && !mutedMembers.includes(rm.memberId)) {
                            missedAlarms.push(rm.title || rm.note || 'Lịch hẹn');
                        }
                    }
                }
            });
        }
    });

    if (modified) {
        localStorage.setItem('family_reminders', JSON.stringify(allReminders));
    }

    const notifBadge = document.getElementById('notification-badge');
    if (notifBadge) {
        updateSystemNotificationBadge();
    }

    alarmsToTrigger.forEach(al => pendingAlarmQueue.push(al));
    processAlarmQueue();

    if (missedAlarms.length > 0) {
        const msg = `Bạn đã lỡ ${missedAlarms.length} lịch nhắc khi ứng dụng chưa mở: ${missedAlarms.slice(0, 3).join('; ')}${missedAlarms.length > 3 ? '...' : ''}`;
        if (typeof showToast === 'function') showToast(msg, 'error');
        sendSystemNotification('⏰ Lịch nhắc đã lỡ', { body: msg, tag: 'missed-alarms', renotify: true });
    }
}

// --- BACKUP REMINDER LOGIC ---
const BACKUP_REMINDER_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000; // 30 ngày
const BACKUP_REMINDER_SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;    // "Để sau" 3 ngày

/** Ghi lại mốc "lần đầu dùng ứng dụng" một lần duy nhất, làm điểm tham chiếu khi chưa từng backup. */
function ensureFirstRunTimestamp() {
    const settings = DataManager.getSettings();
    if (!settings.firstRunAt) {
        DataManager.saveSettings({ firstRunAt: Date.now() });
    }
}

/**
 * Nhắc người dùng sao lưu dữ liệu nếu đã quá lâu (mặc định 30 ngày) kể từ lần backup gần nhất
 * (hoặc từ lần đầu dùng ứng dụng nếu chưa từng backup lần nào), và không đang trong thời gian
 * "tạm ẩn" do người dùng bấm "Để sau". Chỉ nhắc khi đã có ít nhất 1 thành viên (có gì để backup).
 */
function checkBackupReminder() {
    const members = DataManager.getMembers();
    if (members.length === 0) return;

    const settings = DataManager.getSettings();
    const now = Date.now();

    if (settings.backupReminderSnoozeUntil && now < settings.backupReminderSnoozeUntil) return;

    const reference = settings.lastBackupAt || settings.firstRunAt || now;
    if (now - reference >= BACKUP_REMINDER_INTERVAL_MS) {
        document.getElementById('backup-reminder-toast').classList.remove('hidden');
    }
}

function hideBackupReminder() {
    document.getElementById('backup-reminder-toast').classList.add('hidden');
}

// Event Delegation for Delete/Go to Member
document.addEventListener('change', (e) => {
    if (e.target.classList.contains('chk-complete-reminder')) {
        const id = e.target.dataset.id;
        const isCompleted = e.target.checked;
        const reminders = DataManager.getReminders();
        const rm = reminders.find(r => r.id === id);
        if (rm) {
            rm.completed = isCompleted;
            DataManager.saveReminder(rm);
        }
        
        if (!document.getElementById('modal-notifications').classList.contains('hidden')) {
            loadSystemNotifications();
openModal('modal-notifications');
        }
        if (currentMemberId) {
            reloadRecordsAndStats();
        }
        checkReminders();
    }
});

document.addEventListener('click', (e) => {
    const btnGo = e.target.closest('.btn-go-member');
    if (btnGo) {
        closeModal('modal-notifications');
        const id = btnGo.dataset.id;
        loadMemberDetail(id);
    }
});

// Sửa lịch hẹn: điền lại form với dữ liệu của lịch hẹn đã chọn rồi mở modal ở chế độ chỉnh sửa.
document.addEventListener('click', (e) => {
    const btnEditReminder = e.target.closest('.btn-edit-reminder');
    if (btnEditReminder) {
        const id = btnEditReminder.dataset.id;
        const reminder = DataManager.getReminders().find(r => r.id === id);
        if (!reminder) return;

        const tabNormal = document.getElementById('tab-reminder-normal');
        const tabMedplan = document.getElementById('tab-reminder-medplan');
        const deleteBtn = document.getElementById('btn-delete-reminder');
        if (deleteBtn) deleteBtn.classList.remove('hidden');
        const exportBtn = document.getElementById('btn-export-reminder-ics');
        if (exportBtn) exportBtn.classList.remove('hidden');

        document.getElementById('modal-reminder-title').innerText = 'Sửa lịch hẹn';

        if (reminder.isPlan) {
            if (tabMedplan) tabMedplan.click();
            document.getElementById('medplan-id').value = reminder.id;
            document.getElementById('medplan-start-date').value = reminder.startDate || '';
            document.getElementById('medplan-total-days').value = reminder.totalDays || 7;
            
            const settings = DataManager.getSettings();
            let morningTime = '08:00';
            let noonTime = '12:00';
            let afternoonTime = settings.medTimeAfternoon || '16:00';
            let eveningTime = '20:00';

            // Phân loại các mốc thời gian có trong reminder.times vào các buổi
            if (reminder.times && Array.isArray(reminder.times)) {
                reminder.times.forEach(t => {
                    const hr = parseInt(t.split(':')[0]);
                    if (hr < 11) morningTime = t;
                    else if (hr < 14) noonTime = t;
                    else if (hr < 18) afternoonTime = t;
                    else eveningTime = t;
                });
            }

            document.getElementById('medplan-time-morning').value = morningTime;
            document.getElementById('medplan-time-noon').value = noonTime;
            const afternoonInput = document.getElementById('medplan-time-afternoon');
            if (afternoonInput) afternoonInput.value = afternoonTime;
            document.getElementById('medplan-time-evening').value = eveningTime;
            
            const container = document.getElementById('medplan-items-container');
            container.innerHTML = '';
            
            if (reminder.medications && Array.isArray(reminder.medications)) {
                reminder.medications.forEach(med => {
                    // Map back specific times to sessions
                    let sessMorning = false, sessNoon = false, sessEvening = false;
                    med.times.forEach(t => {
                        const hr = parseInt(t.split(':')[0]);
                        if (hr < 11) sessMorning = true;
                        else if (hr < 14) sessNoon = true;
                        else sessEvening = true;
                    });

                    const html = `
                        <div class="neumorphic-card medplan-item" data-id="${Date.now() + Math.random()}" style="padding: 15px; border-left: 3px solid #3b82f6; position: relative;">
                            <button type="button" class="icon-btn btn-remove-med-item" style="position: absolute; top: 10px; right: 10px; color: #e11d48; width: 30px; height: 30px; font-size: 18px;"><span class="material-symbols-rounded">close</span></button>
                            <div class="form-group" style="margin-bottom: 10px;">
                                <label>Tên thuốc *</label>
                                <input type="text" class="neumorphic-input med-name" value="${med.name || ''}" placeholder="VD: Paracetamol 500mg" required>
                            </div>
                            <div class="form-group" style="margin-bottom: 10px;">
                                <label>Cách dùng</label>
                                <input type="text" class="neumorphic-input med-usage" value="${med.usage || ''}" placeholder="VD: Uống sau ăn">
                            </div>
                            <div class="form-group" style="margin-bottom: 10px;">
                                <label>Công dụng / Lưu ý</label>
                                <input type="text" class="neumorphic-input med-purpose" value="${med.purpose || ''}" placeholder="VD: Giảm đau, hạ sốt">
                            </div>
                            <div class="form-group" style="margin-bottom: 0;">
                                <label>Chọn cữ uống *</label>
                                <div style="display: flex; gap: 10px; flex-wrap: wrap; margin-top: 5px;">
                                    <label style="display:flex; align-items:center; gap:5px;"><input type="checkbox" class="med-time-chk" value="morning" ${sessMorning ? 'checked' : ''}> Sáng</label>
                                    <label style="display:flex; align-items:center; gap:5px;"><input type="checkbox" class="med-time-chk" value="noon" ${sessNoon ? 'checked' : ''}> Trưa</label>
                                    
                                    <label style="display:flex; align-items:center; gap:5px;"><input type="checkbox" class="med-time-chk" value="evening" ${sessEvening ? 'checked' : ''}> Tối</label>
                                </div>
                            </div>
                        </div>
                    `;
                    container.insertAdjacentHTML('beforeend', html);
                });
                
                container.querySelectorAll('.btn-remove-med-item').forEach(btn => {
                    btn.addEventListener('click', function() {
                        this.closest('.medplan-item').remove();
                    });
                });
            }
        } else {
            if (tabNormal) tabNormal.click();
            document.getElementById('reminder-id').value = reminder.id;
            document.getElementById('reminder-title').value = reminder.title || '';
            document.getElementById('reminder-date').value = reminder.date || '';
            document.getElementById('reminder-time').value = reminder.time || '';
            document.getElementById('reminder-note').value = reminder.note || '';
            // Clear all checkboxes first
            document.querySelectorAll('input[name="reminder_offsets"]').forEach(cb => cb.checked = false);
            
            if (reminder.selected_offsets && Array.isArray(reminder.selected_offsets)) {
                reminder.selected_offsets.forEach(val => {
                    const cb = document.querySelector(`input[name="reminder_offsets"][value="${val}"]`);
                    if (cb) cb.checked = true;
                });
            } else {
                // Fallback for old reminders or default
                const cb0 = document.querySelector('input[name="reminder_offsets"][value="0"]');
                if (cb0) cb0.checked = true;
            }
        }

        openModal('modal-reminder');
        return;
    }
});

// (Đã dọn dẹp listener trùng lặp & lỗi thời)

// Handle Enter key for Deep Chat Input
document.addEventListener('keypress', (e) => {
    if (e.target.id === 'deep-chat-input' && e.key === 'Enter') {
        handleDeepChatSend();
    }
});

async function handleDeepChatSend(initialMessage = null) {
    const input = document.getElementById('deep-chat-input');
    const msg = initialMessage || input.value.trim();
    if (!msg) return;

    const modal = document.getElementById('modal-view-record');
    const recordId = modal.dataset.id;
    const record = currentRecords.find(r => r.id === recordId);
    if (!record) return;

    const chatMessages = document.getElementById('deep-chat-messages');
    
    // Nếu là tin nhắn đầu tiên (tự động hỏi)
    if (initialMessage) {
        chatMessages.innerHTML = `
            <div class="chat-message assistant">
                <p>Chào bạn, tôi đang phân tích chuyên sâu hồ sơ này...</p>
            </div>
        `;
    }

    // Hiển thị tin nhắn user
    chatMessages.innerHTML += `
        <div class="chat-message user">
            <p>${UI.escapeHtml(msg)}</p>
        </div>
    `;
    input.value = '';
    chatMessages.scrollTop = chatMessages.scrollHeight;

    // Hiển thị typing indicator
    const typingId = 'typing-' + Date.now();
    chatMessages.innerHTML += `
        <div id="${typingId}" class="chat-message assistant chat-typing">
            <p>AI đang suy nghĩ...</p>
        </div>
    `;
    chatMessages.scrollTop = chatMessages.scrollHeight;

    const btnSend = document.getElementById('btn-deep-chat-send');
    btnSend.disabled = true;
    input.disabled = true;

    try {
        if (!window.currentDeepChatHistory) window.currentDeepChatHistory = [];
        const reply = await AIService.chatWithRecord(record, window.currentDeepChatHistory, msg);
        
        // Xóa typing
        const typingEl = document.getElementById(typingId);
        if (typingEl) typingEl.remove();

        // Hiển thị reply
        chatMessages.innerHTML += `
            <div class="chat-message assistant">
                <div class="markdown-body" style="background: none; padding: 0;">${UI.renderMarkdown(reply)}</div>
                <div style="font-size: 11px; color: var(--danger); margin-top: 10px; font-style: italic; border-top: 1px solid rgba(0,0,0,0.05); padding-top: 5px;">* Lưu ý: Thông tin chỉ mang tính tham khảo. Hãy tham khảo ý kiến Bác sĩ.</div>
            </div>
        `;
        
        // Lưu lịch sử
        window.currentDeepChatHistory.push({ role: 'user', content: msg });
        window.currentDeepChatHistory.push({ role: 'assistant', content: reply });
        
    } catch (err) {
        const typingEl = document.getElementById(typingId);
        if (typingEl) typingEl.remove();
        chatMessages.innerHTML += `
            <div class="chat-message assistant" style="color: var(--danger);">
                <p>Lỗi: ${err.message}</p>
            </div>
        `;
    } finally {
        btnSend.disabled = false;
        input.disabled = false;
        if (!initialMessage) input.focus();
        chatMessages.scrollTop = chatMessages.scrollHeight;
    }
}

// --- UX Tương tác AI Nâng cao ---
let currentSelectedText = "";
const floatingBtn = document.getElementById('floating-ai-btn');

document.addEventListener('selectionchange', () => {
    const modal = document.getElementById('modal-view-record');
    if (!modal || modal.classList.contains('hidden')) return;

    const selection = window.getSelection();
    const text = selection.toString().trim();

    if (text.length > 0 && text.length < 150) {
        currentSelectedText = text;
        try {
            const range = selection.getRangeAt(0);
            const rect = range.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) return;
            
            let top = rect.top - 40;
            if (top < 10) top = rect.bottom + 10;
            
            floatingBtn.style.top = `${top}px`;
            floatingBtn.style.left = `${rect.left + (rect.width / 2) - 40}px`;
            floatingBtn.classList.remove('hidden');
            floatingBtn.classList.add('visible');
        } catch (e) {}
    } else {
        setTimeout(() => {
            const currentText = window.getSelection().toString().trim();
            if (currentText.length === 0) {
                floatingBtn.classList.remove('visible');
                setTimeout(() => {
                    if (!floatingBtn.classList.contains('visible')) {
                        floatingBtn.classList.add('hidden');
                    }
                }, 200);
            }
        }, 100);
    }
});

function openDeepChatModal(keyword = null) {
    document.getElementById('modal-deep-chat').classList.remove('hidden');
    
    // Khởi tạo lịch sử chat mới
    window.currentDeepChatHistory = [];
    document.getElementById('deep-chat-messages').innerHTML = '';
    
    if (keyword) {
        handleDeepChatSend(`Hãy phân tích chuyên sâu cho tôi về: "${keyword}"`);
    } else {
        document.getElementById('deep-chat-messages').innerHTML = `
            <div class="chat-message assistant">
                <p>Chào bạn, tôi là Trợ lý Y tế AI. Bạn muốn trao đổi chuyên sâu về vấn đề gì trong hồ sơ này?</p>
            </div>
        `;
    }
}

document.addEventListener('click', async (e) => {
    // 1. Phân tích thuốc chuyên sâu
    const btnAnalyzeMeds = e.target.closest('.btn-analyze-meds');
    if (btnAnalyzeMeds) {
        const id = btnAnalyzeMeds.dataset.id;
        const record = currentRecords.find(r => r.id === id);
        if (record && record.treatment) {
            btnAnalyzeMeds.innerHTML = `<span class="loading-spinner" style="width: 14px; height: 14px; border-width: 2px; margin-right: 5px;"></span> Đang phân tích...`;
            btnAnalyzeMeds.disabled = true;
            try {
                const medMetaOut = {};
                const analysis = await AIService.analyzeMedications(record.treatment, { metaOut: medMetaOut });
                const medPlan = AIConfig.resolve('chat');
                const medProv = medMetaOut.provider || medPlan.provider;
                const medModelId = medMetaOut.model || medPlan.model;
                const medModelName = AIConfig.formatModelDisplayName(medProv, medModelId);
                record.medicationAnalysis = analysis;
                DataManager.saveRecord(currentMemberId, record);
                DataManager.saveAiArchiveItem(currentMemberId, {
                    category: 'ocr_report',
                    isMedAnalysis: true,
                    recordId: record.id,
                    title: `Phân tích đơn thuốc — ${record.hospital || 'Hồ sơ khám'}`,
                    subtitle: [record.date ? `Ngày khám: ${UI.formatDate(record.date)}` : '', record.disease || ''].filter(Boolean).join(' · '),
                    modelId: medModelId,
                    modelLabel: medModelName,
                    provider: medModelName,
                    content: analysis
                });
                if (typeof window.renderMemberAiArchiveTab === 'function') window.renderMemberAiArchiveTab();
                await UI.renderRecordDetailModal(record);
            } catch (err) {
                alert("Lỗi khi phân tích thuốc: " + err.message);
                btnAnalyzeMeds.innerHTML = `<span class="material-symbols-rounded ai-sparkle" style="font-size: 16px;">medication</span> Phân tích đơn thuốc chuyên sâu (AI)`;
                btnAnalyzeMeds.disabled = false;
            }
        }
        return;
    }

    // 2. Toggle Chat (Hỏi AI chung) -> Mở Deep Chat
    const btnToggleChat = e.target.closest('#btn-toggle-chat');
    if (btnToggleChat) {
        openDeepChatModal();
        return;
    }

    // 3. Send Deep Chat
    const btnDeepChatSend = e.target.closest('#btn-deep-chat-send');
    if (btnDeepChatSend) {
        handleDeepChatSend();
        return;
    }

    // 4. Bôi đen văn bản (Floating Button) -> Mở Deep Chat
    if (e.target.closest('#floating-ai-btn')) {
        if (currentSelectedText) {
            openDeepChatModal(currentSelectedText);
            
            window.getSelection().removeAllRanges();
            floatingBtn.classList.remove('visible');
            setTimeout(() => floatingBtn.classList.add('hidden'), 200);
        }
    }

    // 5. Clickable Row (Mở Inline Info)
    const clickableRow = e.target.closest('.clickable-row');
    if (clickableRow) {
        const nextRow = clickableRow.nextElementSibling;
        if (nextRow && nextRow.classList.contains('inline-info-row')) {
            // Toggle
            if (nextRow.classList.contains('hidden')) {
                nextRow.classList.remove('hidden');
                
                const contentDiv = nextRow.querySelector('.inline-info-content');
                if (contentDiv.innerHTML.includes('Loaded by JS') || contentDiv.innerHTML.trim() === '') {
                    // Lấy record hiện tại
                    const modal = document.getElementById('modal-view-record');
                    const record = currentRecords.find(r => r.id === modal.dataset.id);
                    const keyword = clickableRow.dataset.keyword;
                    const fieldIndex = record.dynamicFields.findIndex(f => f.key === keyword);
                    const field = record.dynamicFields[fieldIndex];

                    const renderExplanation = (text) => `
                        <div style="margin-bottom: 12px; line-height: 1.5;">${UI.renderMarkdown(text)}</div>
                        <button class="secondary-btn btn-open-deep-chat" data-keyword="${UI.escapeHtml(keyword)}" style="font-size: 12px; padding: 5px 10px; color: #8e44ad; border-color: #8e44ad;">
                            <span class="material-symbols-rounded" style="font-size: 14px; vertical-align: middle; margin-right: 4px;">forum</span> Trao đổi chuyên sâu
                        </button>
                    `;

                    if (field && field.explanation) {
                        contentDiv.innerHTML = renderExplanation(field.explanation);
                    } else {
                        contentDiv.innerHTML = `<div style="display: flex; align-items: center; gap: 8px; color: #8e44ad;"><span class="loading-spinner" style="width: 14px; height: 14px; border-width: 2px; border-color: #8e44ad; border-right-color: transparent;"></span> Đang lấy thông tin tóm tắt...</div>`;
                        
                        try {
                            const explanation = await AIService.getShortExplanation(keyword, record?.disease, record?.treatment);
                            
                            // Lưu lại offline để lần sau mở nhanh hơn (nếu tìm thấy field)
                            if (field) {
                                field.explanation = explanation;
                                DataManager.saveRecord(currentMemberId, record);
                            }

                            contentDiv.innerHTML = renderExplanation(explanation);
                        } catch (err) {
                            contentDiv.innerHTML = `<span style="color: var(--danger);">Không thể lấy thông tin: ${err.message}</span>`;
                        }
                    }
                }
            } else {
                nextRow.classList.add('hidden');
            }
        }
        return;
    }
    
    // 6. Nút "Trao đổi chuyên sâu" bên trong Inline Info
    const btnOpenDeepChat = e.target.closest('.btn-open-deep-chat');
    if (btnOpenDeepChat) {
        const keyword = btnOpenDeepChat.dataset.keyword;
        openDeepChatModal(keyword);
    }
    // 7. Nút "Cách tạo Key"
    const btnCreateKey = e.target.closest('.btn-create-key');
    if (btnCreateKey) {
        e.preventDefault();
        const provider = btnCreateKey.dataset.provider;
        const modal = document.getElementById('modal-api-key-guide');
        const titleEl = document.getElementById('api-key-guide-title');
        const contentEl = document.getElementById('api-key-guide-content');
        
        if (provider === 'gemini') {
            titleEl.innerHTML = '<span style="color: #27ae60;">Hướng dẫn tạo API Key Google Gemini (Miễn phí)</span>';
            contentEl.innerHTML = `
                <p>Google Gemini là AI mặc định và bắt buộc phải có để đọc ảnh bệnh án. Hiện tại Google cho phép dùng hoàn toàn miễn phí.</p>
                <ol style="margin-left: 20px;">
                    <li style="margin-bottom: 10px;">Mở trang <a href="https://aistudio.google.com/app/apikey" target="_blank" style="color: #2980b9; font-weight: bold;">Google AI Studio</a> và đăng nhập bằng tài khoản Gmail của bạn.</li>
                    <li style="margin-bottom: 10px;">Bấm nút <strong>"Create API Key"</strong> màu xanh.</li>
                    <li style="margin-bottom: 10px;">Chọn <strong>"Create API key in new project"</strong>. Quá trình tạo mất vài giây.</li>
                    <li style="margin-bottom: 10px;">Bạn sẽ thấy một chuỗi ký tự dài (thường bắt đầu bằng <code>AIzaSy...</code>). Bấm nút Copy (Sao chép).</li>
                    <li>Quay lại màn hình Cài đặt của phần mềm này, dán chuỗi đó vào ô <strong>Google Gemini API Key</strong> rồi lưu lại.</li>
                </ol>
            `;
        } else if (provider === 'openai') {
            titleEl.innerHTML = '<span style="color: #10a37f;">Hướng dẫn tạo API Key OpenAI (ChatGPT)</span>';
            contentEl.innerHTML = `
                <p>OpenAI (nhà phát triển của ChatGPT) cung cấp API rất thông minh nhưng yêu cầu nạp tiền trả trước (Pay-as-you-go).</p>
                <ol style="margin-left: 20px;">
                    <li style="margin-bottom: 10px;">Mở trang <a href="https://platform.openai.com/api-keys" target="_blank" style="color: #2980b9; font-weight: bold;">OpenAI Platform</a> và đăng nhập.</li>
                    <li style="margin-bottom: 10px;">(Nếu đây là lần đầu dùng API, bạn cần vào mục <strong>Settings > Billing</strong> để thêm thẻ thanh toán và nạp tối thiểu 5$).</li>
                    <li style="margin-bottom: 10px;">Tại mục <strong>API Keys</strong>, bấm nút <strong>"Create new secret key"</strong>.</li>
                    <li style="margin-bottom: 10px;">Nhập tên tùy ý (ví dụ "App So Kham") rồi bấm Create.</li>
                    <li style="margin-bottom: 10px;">Copy chuỗi ký tự hiển thị ra (bắt đầu bằng <code>sk-proj-...</code>). <em>Lưu ý: Mã này chỉ hiện ra 1 lần duy nhất.</em></li>
                    <li>Dán mã đó vào ô <strong>OpenAI API Key</strong> của phần mềm và lưu lại.</li>
                </ol>
            `;
        
        } else if (provider === 'deepseek') {
            titleEl.innerHTML = '<span style="color: #1e40af;">Hướng dẫn tạo API Key DeepSeek (Hoạt động tốt tại Trung Quốc)</span>';
            contentEl.innerHTML = `
                <p>DeepSeek là hệ sinh thái AI hàng đầu của Trung Quốc, có trụ sở tại Hàng Châu. Dịch vụ này hoạt động mượt mà tại Trung Quốc mà không cần VPN, chi phí cực kỳ rẻ (chỉ khoảng vài hào/triệu token) và có tặng credit dùng thử khi đăng ký.</p>
                <ol style="margin-left: 20px;">
                    <li style="margin-bottom: 10px;">Mở trang <a href="https://platform.deepseek.com" target="_blank" style="color: #1e40af; font-weight: bold;">DeepSeek Open Platform (platform.deepseek.com)</a>.</li>
                    <li style="margin-bottom: 10px;">Đăng ký hoặc đăng nhập (hỗ trợ số điện thoại Trung Quốc, số quốc tế hoặc Email).</li>
                    <li style="margin-bottom: 10px;">Ở thanh menu bên trái, chọn mục <strong>API Keys</strong>.</li>
                    <li style="margin-bottom: 10px;">Bấm nút <strong>Create API Key</strong>, đặt tên tùy ý rồi bấm Create.</li>
                    <li style="margin-bottom: 10px;">Sao chép mã API Key vừa tạo (bắt đầu bằng <code>sk-...</code>).</li>
                    <li>Dán mã đó vào ô <strong>DeepSeek API Key</strong> trong phần Cài đặt của ứng dụng rồi bấm "Lưu cài đặt".</li>
                </ol>
            `;
        } else if (provider === 'zhipu') {
            titleEl.innerHTML = '<span style="color: #0284c7;">Hướng dẫn tạo API Key Zhipu AI / GLM (Miễn phí 100% tại TQ)</span>';
            contentEl.innerHTML = `
                <p>Zhipu AI (Trí Phổ AI - open.bigmodel.cn) là công ty AI chính thức của Đại học Thanh Hoa (Bắc Kinh), được cấp phép hoạt động tại Trung Quốc. Đặc biệt, Zhipu cung cấp model <strong>GLM-4-Flash</strong> (văn bản) và <strong>GLM-4V-Flash</strong> (đọc ảnh OCR) <strong>HOÀN TOÀN MIỄN PHÍ VĨNH VIỄN 100%</strong>, không cần nạp tiền hay thẻ tín dụng.</p>
                <ol style="margin-left: 20px;">
                    <li style="margin-bottom: 10px;">Mở trang <a href="https://open.bigmodel.cn" target="_blank" style="color: #0284c7; font-weight: bold;">Zhipu BigModel (open.bigmodel.cn)</a>.</li>
                    <li style="margin-bottom: 10px;">Đăng ký / Đăng nhập tài khoản bằng số điện thoại.</li>
                    <li style="margin-bottom: 10px;">Vào trung tâm người dùng, chọn mục <strong>API Keys</strong> (hoặc truy cập trực tiếp <code>open.bigmodel.cn/usercenter/proj-mgmt/apikeys</code>).</li>
                    <li style="margin-bottom: 10px;">Bấm <strong>Tạo API Key mới</strong> và sao chép đoạn mã.</li>
                    <li>Dán mã đó vào ô <strong>Zhipu AI (GLM) API Key</strong> của ứng dụng rồi bấm "Lưu cài đặt".</li>
                </ol>
            `;
        } else if (provider === 'anthropic') {
            titleEl.innerHTML = '<span style="color: #d35400;">Hướng dẫn tạo API Key Anthropic (Claude)</span>';
            contentEl.innerHTML = `
                <p>Claude của Anthropic nổi tiếng với khả năng đọc hiểu lập luận dài và ngôn ngữ mượt mà. Giống như OpenAI, bạn cần nạp tiền trả trước.</p>
                <ol style="margin-left: 20px;">
                    <li style="margin-bottom: 10px;">Mở trang <a href="https://console.anthropic.com/settings/keys" target="_blank" style="color: #2980b9; font-weight: bold;">Anthropic Console</a> và đăng nhập.</li>
                    <li style="margin-bottom: 10px;">Vào mục <strong>Billing</strong> để nạp tiền vào tài khoản (thường tối thiểu 5$).</li>
                    <li style="margin-bottom: 10px;">Quay lại mục <strong>API Keys</strong>, bấm nút <strong>"Create Key"</strong>.</li>
                    <li style="margin-bottom: 10px;">Đặt tên cho key và copy đoạn mã (thường bắt đầu bằng <code>sk-ant-...</code>).</li>
                    <li>Dán mã đó vào ô <strong>Anthropic API Key</strong> của phần mềm và lưu lại.</li>
                </ol>
            `;
        }
        modal.classList.remove('hidden');
    }
});

// ==================== VACCINE REMINDERS & CONSULTATION CONTROLLER ====================

let currentSmartRemindersToSave = [];

async function promptSmartRemindersModal(memberId, recordData) {
    const modal = document.getElementById('modal-smart-reminders-prompt');
    if (!modal) return;
    
    modal.dataset.memberId = memberId;
    document.getElementById('smart-reminders-loading').classList.remove('hidden');
    document.getElementById('smart-reminders-content').classList.add('hidden');
    document.getElementById('smart-reminders-empty').classList.add('hidden');
    document.getElementById('btn-save-smart-reminders').classList.add('hidden');
    document.getElementById('smart-reminders-list').innerHTML = '';
    
    openModal('modal-smart-reminders-prompt');

    currentSmartRemindersToSave = [];
    const parsedReminders = [];

    const now = new Date();
    const baseDateStr = recordData.date || new Date().toISOString().split('T')[0];
    const baseDate = new Date(baseDateStr);

    try {
        const aiResult = await AIService.extractSmartReminders(recordData);
        
        if (aiResult) {
            if (aiResult.medications && Array.isArray(aiResult.medications) && aiResult.medications.length > 0) {
                // Nhóm tất cả các loại thuốc vào chung một Kế hoạch (Medication Plan)
                let maxDays = 0;
                let allTimes = new Set();
                let validDosesCount = 0;

                aiResult.medications.forEach(med => {
                    const days = med.days || 5;
                    if (days > maxDays) maxDays = days;
                    if (med.times) {
                        med.times.forEach(t => allTimes.add(t));
                    }
                });
                
                // Tính toán endDate dựa vào maxDays
                const endDate = new Date(baseDate.getTime() + (maxDays - 1) * 24 * 60 * 60 * 1000);
                const sortedTimes = Array.from(allTimes).sort();

                // Kiểm tra xem plan này có hiệu lực trong tương lai không
                if (endDate >= new Date(now.setHours(0,0,0,0))) {
                    parsedReminders.push({
                        type: 'medication_plan',
                        title: '💊 Lịch Uống thuốc',
                        desc: `Gồm ${aiResult.medications.length} loại thuốc. Lộ trình ${maxDays} ngày, mỗi ngày ${sortedTimes.length} lần (${sortedTimes.join(', ')}).`,
                        planData: {
                            medications: aiResult.medications,
                            startDate: baseDateStr,
                            endDate: endDate.toISOString().split('T')[0],
                            times: sortedTimes,
                            totalDays: maxDays
                        }
                    });
                }
            }
            
            if (aiResult.followups && Array.isArray(aiResult.followups)) {
                aiResult.followups.forEach(fu => {
                    if (fu.date) {
                        if (new Date(fu.date + 'T08:00:00') > now) {
                            parsedReminders.push({
                                type: 'followup',
                                title: fu.title || 'Tái khám',
                                desc: `Ngày hẹn: ${UI.formatDate(fu.date)} - Ghi chú: ${fu.note || 'Không có'}`,
                                date: fu.date,
                                note: fu.note
                            });
                        }
                    }
                });
            } else if (aiResult.followup && aiResult.followup.date) {
                // Backward compatibility just in case
                if (new Date(aiResult.followup.date + 'T08:00:00') > now) {
                    parsedReminders.push({
                        type: 'followup',
                        title: 'Tái khám',
                        desc: `Ngày hẹn: ${UI.formatDate(aiResult.followup.date)} - Ghi chú: ${aiResult.followup.note || 'Không có'}`,
                        date: aiResult.followup.date,
                        note: aiResult.followup.note
                    });
                }
            }
        }
    } catch (e) {
        console.error("Lỗi khi trích xuất thông minh:", e);
    }

    const isVaccine = recordData.type === 'Tiêm chủng' || 
                      (recordData.type && recordData.type.toLowerCase().includes('tiêm')) || 
                      (typeof AIService !== 'undefined' && AIService.findVaccineInfo(recordData.disease + ' ' + recordData.treatment + ' ' + recordData.symptoms));
    
    if (isVaccine && typeof AIService !== 'undefined') {
        const vInfo = AIService.calculateNextVaccineDose(recordData.disease || recordData.treatment || recordData.symptoms || '', recordData.date);
        if (vInfo && vInfo.nextDoseDate) {
            if (new Date(`${vInfo.nextDoseDate}T08:00:00`) > now) {
                parsedReminders.push({
                    type: 'vaccine',
                    title: vInfo.nextDoseTitle || `Tiêm mũi tiếp theo (${vInfo.vaccineName || 'Vắc xin'})`,
                    desc: `Ngày hẹn: ${UI.formatDate(vInfo.nextDoseDate)} - Bệnh phòng ngừa: ${vInfo.diseaseTarget}`,
                    date: vInfo.nextDoseDate,
                    note: vInfo.defaultNote
                });
            }
        }
    }

    document.getElementById('smart-reminders-loading').classList.add('hidden');
    
    if (parsedReminders.length === 0) {
        document.getElementById('smart-reminders-empty').classList.remove('hidden');
    } else {
        currentSmartRemindersToSave = parsedReminders;
        const listContainer = document.getElementById('smart-reminders-list');
        parsedReminders.forEach((rm, index) => {
            const id = 'chk_sr_' + index;
            const div = document.createElement('div');
            div.style.cssText = "background: rgba(41, 128, 185, 0.05); padding: 12px; border-radius: 8px; display: flex; align-items: flex-start; gap: 10px;";
            div.innerHTML = `
                <input type="checkbox" id="${id}" value="${index}" checked class="chk-smart-reminder-item" style="margin-top: 3px; width: 18px; height: 18px; cursor: pointer;">
                <label for="${id}" style="cursor: pointer; flex: 1;">
                    <div style="font-weight: 600; color: var(--primary-blue); font-size: 14px; margin-bottom: 3px;">${UI.escapeHtml(rm.title)}</div>
                    <div style="font-size: 13px; color: var(--text-color);">${UI.escapeHtml(rm.desc)}</div>
                </label>
            `;
            listContainer.appendChild(div);
        });
        
        document.getElementById('smart-reminders-content').classList.remove('hidden');
        document.getElementById('btn-save-smart-reminders').classList.remove('hidden');
    }
}

document.getElementById('btn-save-smart-reminders')?.addEventListener('click', () => {
    const modal = document.getElementById('modal-smart-reminders-prompt');
    const memberId = modal.dataset.memberId || currentMemberId;

    const checkboxes = document.querySelectorAll('.chk-smart-reminder-item:checked');
    if (checkboxes.length === 0) {
        alert("Vui lòng chọn ít nhất một mục để tạo lịch nhắc!");
        return;
    }

    const now = new Date();
    const baseDateStr = document.getElementById('record-date')?.value || new Date().toISOString().split('T')[0];
    const baseDate = new Date(baseDateStr);
    
    // Lấy danh sách nhắc nhở hiện có để lọc trùng lặp
    const existingReminders = DataManager.getReminders().filter(r => r.memberId === memberId);
    let addedCount = 0;
    let duplicateCount = 0;

    checkboxes.forEach(chk => {
        const index = parseInt(chk.value);
        const rmData = currentSmartRemindersToSave[index];
        if (!rmData) return;

        if (rmData.type === 'medication_plan') {
            const plan = rmData.planData;
            // Kiểm tra trùng lặp: Nếu đã có plan nào cùng startDate, endDate và times
            const isDup = existingReminders.some(r => r.type === 'medication_plan' && r.startDate === plan.startDate && r.endDate === plan.endDate);
            if (!isDup) {
                DataManager.saveReminder({
                    memberId: memberId,
                    type: 'medication_plan',
                    title: rmData.title,
                    startDate: plan.startDate,
                    endDate: plan.endDate,
                    times: plan.times,
                    medications: plan.medications,
                    totalDays: plan.totalDays,
                    completed: false
                });
                addedCount++;
            } else {
                duplicateCount++;
            }
        } else if (rmData.type === 'vaccine' || rmData.type === 'followup') {
            const dt = new Date(`${rmData.date}T08:00:00`);
            if (dt > now) {
                // Kiểm tra trùng lặp
                const isDup = existingReminders.some(r => r.title === rmData.title && r.date === rmData.date && r.note === rmData.note);
                if (!isDup) {
                    DataManager.saveReminder({
                        memberId: memberId,
                        title: rmData.title,
                        date: rmData.date,
                        time: '08:00',
                        datetime: `${rmData.date}T08:00:00`,
                        note: rmData.note,
                        selected_offsets: ["0", "86400000", "259200000"], // Nhắc trước 3 ngày, 1 ngày, và đúng lúc
                        completed: false
                    });
                    addedCount++;
                } else {
                    duplicateCount++;
                }
            }
        }
    });

    closeModal('modal-smart-reminders-prompt');
    
    if (addedCount > 0) {
        showToast(`Đã thêm ${addedCount} lịch nhắc mới! ${duplicateCount > 0 ? `(Bỏ qua ${duplicateCount} lịch đã có sẵn)` : ''}`, 'success');
    } else if (duplicateCount > 0) {
        showToast(`Tất cả ${duplicateCount} lịch nhắc này đã tồn tại từ trước!`, 'error');
    }
    
    checkReminders();
    reloadRecordsAndStats();
    
    // Tự động chuyển sang Tab Lịch hẹn để người dùng thấy ngay kết quả
    const tabReminders = document.querySelector('.tab-btn[data-target="tab-reminders"]');
    if (tabReminders) tabReminders.click();
});

/**
 * Mở modal Cẩm nang Tiêm chủng & gọi AI tư vấn thông tin chi tiết
 */
async function openVaccineConsultation(vaccineText, date) {
    const modal = document.getElementById('modal-vaccine-consultation');
    if (!modal) return;
    modal.dataset.vaccineText = vaccineText || 'Tiêm chủng';
    modal.dataset.date = date || '';

    openModal('modal-vaccine-consultation');

    const loadingEl = document.getElementById('vaccine-consultation-loading');
    const contentEl = document.getElementById('vaccine-consultation-content');

    if (loadingEl) loadingEl.classList.remove('hidden');
    if (contentEl) contentEl.innerHTML = '';

    try {
        const result = await AIService.getVaccineConsultation(vaccineText, date);
        if (loadingEl) loadingEl.classList.add('hidden');
        if (contentEl) {
            contentEl.innerHTML = UI.renderMarkdown(result);
        }
    } catch (err) {
        if (loadingEl) loadingEl.classList.add('hidden');
        if (contentEl) {
            contentEl.innerHTML = `<div style="color: var(--danger); padding: 15px; text-align: center;">Lỗi khi tra cứu cẩm nang vắc xin: ${UI.escapeHtml(err.message)}</div>`;
        }
    }
}

// Xử lý nút "Cẩm nang Vắc xin" trong Chi tiết Hồ sơ
document.getElementById('btn-view-vaccine-guide')?.addEventListener('click', (e) => {
    const vaccineText = e.currentTarget.dataset.vaccineText || 'Tiêm chủng';
    const date = e.currentTarget.dataset.date || '';
    openVaccineConsultation(vaccineText, date);
});
function openReminderModalForVaccine(memberId, vInfo) {
    document.getElementById('reminder-id').value = '';
    document.getElementById('reminder-title').value = vInfo.nextDoseTitle || `Tiêm mũi tiếp theo (${vInfo.vaccineName || 'Vắc xin'})`;
    document.getElementById('reminder-date').value = vInfo.nextDoseDate || '';
    document.getElementById('reminder-time').value = '08:00';
    document.getElementById('reminder-note').value = vInfo.defaultNote || `Lịch hẹn tiêm vắc xin ${vInfo.vaccineName || ''}. Mang theo sổ tiêm chủng.`;
    
    // Check offsets mặc định (0, 1 ngày, 3 ngày)
    document.querySelectorAll('.reminder-offset-cb').forEach(cb => cb.checked = false);
    const cb0 = document.querySelector('.reminder-offset-cb[value="0"]');
    const cb1 = document.querySelector('.reminder-offset-cb[value="86400000"]');
    const cb3 = document.querySelector('.reminder-offset-cb[value="259200000"]');
    if (cb0) cb0.checked = true;
    if (cb1) cb1.checked = true;
    if (cb3) cb3.checked = true;

    openModal('modal-reminder');
}

// Xử lý nút "Tra cứu Vắc xin" trên thanh banner nhanh trong form nhập hồ sơ
document.getElementById('btn-quick-vaccine-guide')?.addEventListener('click', () => {
    const disease = document.getElementById('record-disease')?.value.trim() || '';
    const treatment = document.getElementById('record-treatment')?.value.trim() || '';
    const date = document.getElementById('record-date')?.value || '';
    const vaccineText = disease || treatment || 'Vắc xin tiêm phòng';
    openVaccineConsultation(vaccineText, date);
});

// Xử lý nút "Tạo Lịch nhắc tiêm" từ trong Modal Cẩm nang
document.getElementById('btn-create-reminder-from-guide')?.addEventListener('click', () => {
    const modal = document.getElementById('modal-vaccine-consultation');
    const vaccineText = modal?.dataset.vaccineText || 'Tiêm chủng';
    const date = modal?.dataset.date || '';
    closeModal('modal-vaccine-consultation');

    const vInfo = AIService.calculateNextVaccineDose(vaccineText, date) || {
        isVaccine: true,
        vaccineName: vaccineText,
        currentDose: 1,
        nextDoseTitle: `Tiêm mũi tiếp theo (${vaccineText})`,
        nextDoseDate: '',
        defaultNote: `Lịch nhắc tiêm vắc xin ${vaccineText}. Mang theo sổ tiêm chủng.`
    };
    openReminderModalForVaccine(currentMemberId, vInfo);
});

// Xử lý nút đặt lịch nhắc nhanh từ khối thông tin vắc xin trong Chi tiết hồ sơ (event delegation)
document.addEventListener('click', (e) => {
    const btnInline = e.target.closest('.btn-create-vaccine-reminder-inline');
    if (btnInline) {
        const title = btnInline.dataset.title || 'Tiêm mũi tiếp theo';
        const date = btnInline.dataset.date || '';
        const note = btnInline.dataset.note || '';
        const vInfo = {
            nextDoseTitle: title,
            nextDoseDate: date,
            defaultNote: note,
            vaccineName: title,
            currentDose: 1,
            diseaseTarget: 'Phòng ngừa bệnh truyền nhiễm',
            schedule: 'Theo phác đồ chuẩn'
        };
        openReminderModalForVaccine(currentMemberId, vInfo);
    }
});

// Tự động bật/tắt banner gợi ý vắc xin trong form nhập hồ sơ
function updateVaccineBannerState() {
    const typeVal = document.getElementById('record-type')?.value || '';
    const diseaseVal = document.getElementById('record-disease')?.value || '';
    const treatmentVal = document.getElementById('record-treatment')?.value || '';
    const banner = document.getElementById('vaccine-quick-banner');
    if (!banner) return;

    const isVac = typeVal === 'Tiêm chủng' || 
                  typeVal.toLowerCase().includes('tiêm') || 
                  (typeof AIService !== 'undefined' && AIService.findVaccineInfo(diseaseVal + ' ' + treatmentVal));
    
    if (isVac) {
        banner.classList.remove('hidden');
    } else {
        banner.classList.add('hidden');
    }
}

document.getElementById('record-type')?.addEventListener('input', updateVaccineBannerState);
document.getElementById('record-type')?.addEventListener('change', updateVaccineBannerState);
document.getElementById('record-disease')?.addEventListener('input', updateVaccineBannerState);
document.getElementById('record-treatment')?.addEventListener('input', updateVaccineBannerState);

// ==================== IMAGE VIEWER ZOOM & PRINT CONTROLS ====================
let viewerZoomScale = 1;

function updateViewerZoom() {
    const imgEl = document.getElementById('viewer-image');
    if (imgEl) {
        imgEl.style.transform = `scale(${viewerZoomScale})`;
    }
}

document.getElementById('btn-viewer-zoom-in')?.addEventListener('click', () => {
    viewerZoomScale = Math.min(viewerZoomScale + 0.25, 3.5);
    updateViewerZoom();
});

document.getElementById('btn-viewer-zoom-out')?.addEventListener('click', () => {
    viewerZoomScale = Math.max(viewerZoomScale - 0.25, 0.5);
    updateViewerZoom();
});

document.getElementById('btn-viewer-zoom-reset')?.addEventListener('click', () => {
    viewerZoomScale = 1;
    updateViewerZoom();
});

// In ảnh đang hiển thị trong modal viewer
document.getElementById('btn-print-viewer-image')?.addEventListener('click', () => {
    const imgEl = document.getElementById('viewer-image');
    if (imgEl && imgEl.src) {
        printMedicalImages([imgEl.src], 'Tài liệu y tế gốc');
    }
});

// Tải ảnh về máy từ modal viewer
document.getElementById('btn-download-viewer-image')?.addEventListener('click', () => {
    const imgEl = document.getElementById('viewer-image');
    if (imgEl && imgEl.src) {
        const a = document.createElement('a');
        a.href = imgEl.src;
        a.download = `Tai_lieu_y_te_${Date.now()}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        showToast('Đang tải hình ảnh về thiết bị...', 'success');
    }
});

// Chia sẻ ảnh từ modal viewer
document.getElementById('btn-share-viewer-image')?.addEventListener('click', async () => {
    const imgEl = document.getElementById('viewer-image');
    if (!imgEl || !imgEl.src) return;

    if (navigator.share) {
        try {
            // Chuyển base64 sang Blob nếu cần chia sẻ file
            const res = await fetch(imgEl.src);
            const blob = await res.blob();
            const file = new File([blob], `Ho_so_y_te_${Date.now()}.png`, { type: blob.type });
            await navigator.share({
                title: 'Hồ sơ y tế',
                text: 'Hình ảnh tài liệu hồ sơ y tế gia đình',
                files: [file]
            });
        } catch (err) {
            if (err.name !== 'AbortError') {
                showToast('Không thể chia sẻ: ' + err.message, 'error');
            }
        }
    } else {
        showToast('Trình duyệt không hỗ trợ Web Share API.', 'error');
    }
});

/**
 * Hàm in ấn một hoặc nhiều hình ảnh tài liệu y tế chuẩn
 */
function printMedicalImages(imageSrcs, title = 'Tài liệu hồ sơ y tế') {
    if (!imageSrcs || imageSrcs.length === 0) {
        showToast('Không tìm thấy hình ảnh nào để in.', 'error');
        return;
    }

    const printFrame = document.createElement('iframe');
    printFrame.style.position = 'fixed';
    printFrame.style.right = '0';
    printFrame.style.bottom = '0';
    printFrame.style.width = '0';
    printFrame.style.height = '0';
    printFrame.style.border = '0';
    document.body.appendChild(printFrame);

    const doc = printFrame.contentWindow.document;
    doc.open();
    doc.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="utf-8">
            <title>${title}</title>
            <style>
                @page { margin: 10mm; size: auto; }
                body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; text-align: center; }
                .print-page { page-break-after: always; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 96vh; }
                .print-page:last-child { page-break-after: avoid; }
                img { max-width: 100%; max-height: 90vh; object-fit: contain; box-shadow: none; }
                .print-caption { margin-top: 10px; font-size: 13px; color: #555; }
            </style>
        </head>
        <body>
            ${imageSrcs.map((src, idx) => `
                <div class="print-page">
                    <img src="${src}" alt="${title}">
                    <div class="print-caption">${title} (Trang ${idx + 1}/${imageSrcs.length})</div>
                </div>
            `).join('')}
        </body>
        </html>
    `);
    doc.close();

    printFrame.contentWindow.focus();
    setTimeout(() => {
        printFrame.contentWindow.print();
        setTimeout(() => {
            if (document.body.contains(printFrame)) {
                document.body.removeChild(printFrame);
            }
        }, 1500);
    }, 600);
}

// Xử lý sự kiện bấm In một ảnh riêng lẻ từ Gallery / Thu gọn tài liệu
document.addEventListener('click', async (e) => {
    // 0. Đóng/mở mục Tài liệu đính kèm ở cuối trang
    const toggleDocsBtn = e.target.closest('#btn-toggle-attached-docs');
    if (toggleDocsBtn) {
        const body = document.getElementById('attached-docs-body');
        const icon = document.getElementById('attached-docs-toggle-icon');
        const text = document.getElementById('attached-docs-toggle-text');
        if (body) {
            const isHidden = body.classList.contains('hidden');
            if (isHidden) {
                body.classList.remove('hidden');
                if (icon) icon.style.transform = 'rotate(180deg)';
                if (text) text.innerText = 'Thu gọn';
            } else {
                body.classList.add('hidden');
                if (icon) icon.style.transform = 'rotate(0deg)';
                if (text) text.innerText = 'Xem tài liệu';
            }
        }
        return;
    }

    // 1. Mở xem ảnh phóng to từ bất kỳ phần tử nào có class .btn-view-img
    const btnView = e.target.closest('.btn-view-img');
    if (btnView && !btnView.closest('#records-list')) {
        let src = btnView.dataset.img;
        if (src && src.startsWith('img_')) {
            src = await ImageStore.getImage(src);
        }
        const imgEl = document.getElementById('viewer-image');
        if (imgEl && src) {
            imgEl.src = src;
            viewerZoomScale = 1;
            imgEl.style.transform = 'scale(1)';
            openModal('modal-image-viewer');
        }
        return;
    }

    // 2. In 1 tài liệu đơn lẻ
    const btnPrintSingle = e.target.closest('.btn-print-single-doc');
    if (btnPrintSingle) {
        let src = btnPrintSingle.dataset.img;
        if (src && src.startsWith('img_')) {
            src = await ImageStore.getImage(src);
        }
        if (src) {
            printMedicalImages([src], 'Tài liệu y tế gốc');
        }
        return;
    }

    // 3. In toàn bộ tài liệu đính kèm của hồ sơ
    const btnPrintAll = e.target.closest('.btn-print-all-docs');
    if (btnPrintAll) {
        const recordId = btnPrintAll.dataset.recordId;
        const record = currentRecords.find(r => r.id === recordId);
        if (record) {
            const images = record.originalImages || (record.originalImage ? [record.originalImage] : []);
            if (images.length === 0) {
                showToast('Hồ sơ này không có tài liệu hình ảnh nào đính kèm.', 'error');
                return;
            }
            const resolvedSrcs = [];
            for (let img of images) {
                let s = img;
                if (img.startsWith('img_')) {
                    s = await ImageStore.getImage(img);
                }
                if (s) resolvedSrcs.push(s);
            }
            printMedicalImages(resolvedSrcs, `Hồ sơ ${record.hospital || 'Khám bệnh'} (${record.date || ''})`);
        }
    }
});

// ==================== NÚT NỔI "QUAY VỀ" (FLOATING LEFT BACK BUTTON) ====================
document.getElementById('btn-floating-back')?.addEventListener('click', () => {
    // 1. Nếu có modal đang mở -> Đóng modal trên cùng
    const topModal = getTopVisibleModal();
    if (topModal && topModal.id) {
        closeModal(topModal.id);
        return;
    }

    // 2. Nếu đang ở màn hình Chi tiết Thành viên -> Quay về Dashboard (Danh sách thành viên)
    const isDetailView = document.getElementById('view-member-detail')?.classList.contains('active');
    if (isDetailView) {
        switchView('view-dashboard');
        initDashboard();
    }
});

// ==================== HỆ THỐNG ĐỌC GIỌNG NÓI CHO NGƯỜI LỚN TUỔI (TEXT-TO-SPEECH) ====================
/**
 * Gắn nút "Nghe phần này" vào từng tiêu đề h2/h3 của một vùng nội dung Markdown.
 * Phần được đọc = từ tiêu đề đến tiêu đề cùng cấp/cao hơn kế tiếp. Nếu tiêu đề h2 không có nội dung riêng
 * (chỉ chứa các mục h3 bên dưới) thì đọc luôn các mục con — trước đây trường hợp này chỉ đọc đúng tên tiêu đề rồi dừng.
 */
function attachSectionTtsButtons(container, type, containerTarget) {
    const levelOf = (el) => parseInt(el.tagName.substring(1), 10);
    const bodyText = (el) => (el.innerText || '').replace(/volume_up|Nghe phần này|Dừng/g, '').trim();
    container.querySelectorAll('h2, h3').forEach(heading => {
        if (heading.querySelector('.tts-speak-btn')) return; // tránh gắn trùng
        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'icon-btn tts-speak-btn';
        playBtn.style.cssText = 'font-size: 12px; padding: 2px 8px; margin-left: 8px; vertical-align: middle; color: #8e44ad; background: rgba(142,68,173,0.1); border-radius: 12px;';
        playBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 14px; vertical-align: middle;">volume_up</span> Nghe phần này';
        playBtn.title = 'Nghe phần này';

        playBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (TTSService.isPlaying && TTSService.activeBtnElement === playBtn) {
                TTSService.stop();
                return;
            }
            const title = bodyText(heading);
            const collect = (includeSubsections) => {
                const lvl = levelOf(heading);
                let text = '';
                for (let el = heading.nextElementSibling; el; el = el.nextElementSibling) {
                    if (/^H[1-6]$/.test(el.tagName)) {
                        if (!includeSubsections || levelOf(el) <= lvl) break;
                        text += bodyText(el) + '.\n';
                        continue;
                    }
                    text += bodyText(el) + '\n';
                }
                return text.trim();
            };
            let body = collect(false);
            if (!body) body = collect(true);
            TTSService.speak((title + '.\n' + body).trim(), title, playBtn, type, containerTarget);
        });
        heading.appendChild(playBtn);
    });
}

const TTSService = {
    chunks: [],
    currentChunkIndex: 0,
    isPlaying: false,
    currentPlaybackId: 0,
    isPaused: false,
    currentType: null,
    activeBtnElement: null,
    activeContainerElement: null,
    speed: 0.9,
    pitch: 1.0,
    failCount: 0,
    currentUtterance: null,
    silentAudio: null,
    highlightNodes: [],
    originalHTML: null,

    getVietnameseFemaleVoice() {
        if (!('speechSynthesis' in window)) return null;
        const voices = Array.from(window.speechSynthesis.getVoices() || []);
        
        // 1. Nếu người dùng đã chọn giọng yêu thích
        const preferred = localStorage.getItem('tts_preferred_voice');
        if (preferred) {
            const preferredVoice = voices.find(v => v.name === preferred);
            if (preferredVoice) return preferredVoice;
        }

        const viVoices = voices.filter(v => 
            v.lang === 'vi-VN' || v.lang === 'vi_VN' || (v.lang && v.lang.toLowerCase().startsWith('vi'))
        );
        if (viVoices.length === 0) return null;
        
        // Ưu tiên giọng Premium/Enhanced/Siri (iOS/Android chất lượng cao)
        const premiumVoice = viVoices.find(v => {
            const name = (v.name || '').toLowerCase();
            return name.includes('premium') || name.includes('enhanced') || name.includes('cao cấp') || name.includes('siri');
        });
        if (premiumVoice) return premiumVoice;

        const femaleKeywords = ['hoaimy', 'linh', 'mai', 'female', 'tiếng việt', 'vietnam', 'vi-vn'];
        for (let kw of femaleKeywords) {
            const found = viVoices.find(v => (v.name || '').toLowerCase().includes(kw));
            if (found) return found;
        }
        return viVoices[0];
    },

    cleanTextForSpeech(rawText) {
        if (!rawText) return '';
        let t = rawText
            .replace(/<[^>]*>/g, ' ')
            .replace(/^[ \t]*[-•*+]\s+/gm, '')                // ký hiệu gạch đầu dòng
            .replace(/[ \t]*\r?\n+[ \t]*/g, '. ')               // xuống dòng = hết câu (trước đây bị gộp thành 1 dòng dài)
            .replace(/([.?!;:,])\s*\.(\s|$)/g, '$1$2')
            .replace(/[*#_~`]/g, ' ')
            .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
            .replace(/\bvolume_up\b/gi, '') // FIX: ignore icon text
            .replace(/Nghe phần này/gi, '')   // FIX: ignore button text
            .replace(/Đọc tất cả/gi, '')
            .replace(/\b(\d{1,2}):(\d{2})\b/g, '$1 giờ $2 phút') // FIX: time format
            .replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, 'ngày $1 tháng $2 năm $3') // FIX: date format
            .replace(/\b(\d{1,2})\/(\d{1,2})\b/g, 'ngày $1 tháng $2') // FIX: date format short
            .replace(/\bmg\b/gi, ' miligam ')
            .replace(/\bml\b/gi, ' mililit ')
            .replace(/\bkg\b/gi, ' kilogam ')
            .replace(/\bcm\b/gi, ' xentimét ')
            .replace(/\bmmhg\b/gi, ' milimét thủy ngân ')
            .replace(/\bmmol\/l\b/gi, ' milimol trên lít ')
            .replace(/\bui\/l\b/gi, ' đơn vị trên lít ')
            .replace(/\bbpm\b/gi, ' nhịp một phút ')
            .replace(/\bHA\b/g, ' Huyết áp ')
            .replace(/\bSpO2\b/gi, ' Độ bão hòa oxy ')
            .replace(/\blần\/ngày\b/gi, ' lần một ngày ')
            .replace(/\bviên\/ngày\b/gi, ' viên một ngày ')
            .replace(/\bĐ\/C\b/gi, ' Địa chỉ ')
            .replace(/\bBS\b/g, ' Bác sĩ ')
            .replace(/\bBV\b/g, ' Bệnh viện ')
            .replace(/\s+/g, ' ')
            .trim();
        return t;
    },

    splitIntoChunks(text, maxChunkLength = 180) {
        // Tách theo câu để không bị ngắt giữa từ ghép
        const sentences = text.match(/[^.?!;\n]+(?:[.?!;\n]+|$)/g) || [text];
        const chunks = [];
        let cur = '';

        for (let s of sentences) {
            const piece = s.trim();
            if (!piece) continue;
            if ((cur + ' ' + piece).length <= maxChunkLength) {
                cur += (cur ? ' ' : '') + piece;
            } else {
                if (cur) chunks.push(cur);
                cur = piece;
            }
        }
        if (cur) chunks.push(cur);
        
        // Cứu cánh nếu có 1 câu quá dài không có dấu chấm
        const finalChunks = [];
        for (let c of chunks) {
            if (c.length > maxChunkLength) {
                const words = c.split(' ');
                let temp = '';
                for (let w of words) {
                    if ((temp + ' ' + w).length <= maxChunkLength) {
                        temp += (temp ? ' ' : '') + w;
                    } else {
                        if (temp) finalChunks.push(temp);
                        temp = w;
                    }
                }
                if (temp) finalChunks.push(temp);
            } else {
                finalChunks.push(c);
            }
        }
        return finalChunks.filter(c => c.length > 1);
    },

    buildRecordSpokenText(record) {
        if (!record) return '';
        let parts = [];
        parts.push(`Hồ sơ khám bệnh tại ${record.hospital || 'bệnh viện'}.`);
        if (record.date) {
            const [y, m, d] = record.date.split('-');
            parts.push(`Ngày khám: ngày ${parseInt(d)} tháng ${parseInt(m)} năm ${y}.`);
        }
        if (record.doctor) parts.push(`Bác sĩ phụ trách: ${record.doctor}.`);
        if (record.type) parts.push(`Phân loại: ${record.type}.`);
        if (record.disease) parts.push(`Chẩn đoán kết luận: ${record.disease}.`);
        if (record.treatment) parts.push(`Chỉ định điều trị và đơn thuốc: ${record.treatment}.`);
        if (record.medicationAnalysis) parts.push(`Phân tích đơn thuốc chuyên sâu: ${record.medicationAnalysis}.`);
        if (record.note) parts.push(`Lời khuyên dặn dò của bác sĩ: ${record.note}.`);
        if (record.cost) parts.push(`Chi phí khám chữa bệnh: ${UI.formatCurrency ? UI.formatCurrency(record.cost) : record.cost + ' đồng'}.`);

        const vitals = [];
        if (record.bp) vitals.push(`Huyết áp: ${record.bp} milimét thủy ngân`);
        if (record.hr) vitals.push(`Nhịp tim: ${record.hr} nhịp một phút`);
        if (record.temp) vitals.push(`Thân nhiệt: ${record.temp} độ C`);
        if (record.spo2) vitals.push(`Độ bão hòa oxy máu: ${record.spo2} phần trăm`);
        if (vitals.length > 0) parts.push(`Chỉ số sinh hiệu cơ thể: ${vitals.join(', ')}.`);

        if (record.symptoms) parts.push(`Triệu chứng ghi nhận: ${record.symptoms}.`);
        if (record.labs) parts.push(`Kết quả cận lâm sàng: ${record.labs}.`);

        if (record.dynamicFields && record.dynamicFields.length > 0) {
            const abnormalFields = record.dynamicFields.filter(f => f.isAbnormal);
            const normalFields = record.dynamicFields.filter(f => !f.isAbnormal);
            if (abnormalFields.length > 0) {
                parts.push(`Cảnh báo các chỉ số xét nghiệm bất thường: ${abnormalFields.map(f => f.key + ' là ' + f.value).join(', ')}.`);
            }
            if (normalFields.length > 0) {
                parts.push(`Các chỉ số xét nghiệm bình thường: ${normalFields.map(f => f.key + ' là ' + f.value).join(', ')}.`);
            }
        }
        if (record.comprehensiveReport) {
            parts.push(`Báo cáo nhận xét chuyên sâu từ trí tuệ nhân tạo: ${record.comprehensiveReport}.`);
        }
        return parts.join(' ');
    },

    playSilentAudio() {
        if (!this.silentAudio) {
            // A short silent wav file
            this.silentAudio = new Audio('data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA');
            this.silentAudio.loop = true;
        }
        this.silentAudio.play().catch(e => console.log('Silent audio block', e));
    },

    stopSilentAudio() {
        if (this.silentAudio) {
            this.silentAudio.pause();
            this.silentAudio.currentTime = 0;
        }
    },

    restoreOriginalHTML() {
        if (this.activeContainerElement && this.originalHTML) {
            // Khôi phục lại HTML ban đầu sau khi tô sáng
            this.activeContainerElement.innerHTML = this.originalHTML;
        }
        this.originalHTML = null;
    },

    speak(text, title = 'Đang đọc nội dung...', btnTarget = null, type = null, containerTarget = null, startChunkText = null) {
        if (!this.cleanTextForSpeech(text)) {
            if (typeof showToast !== 'undefined') showToast('Mục này không có nội dung văn bản để đọc.', 'error');
            return;
        }
        if (typeof showToast !== 'undefined') {
            showToast("Bắt đầu đọc: " + (title || "").substring(0, 30) + "...");
        }
        if (this.isPlaying && this.activeBtnElement === (typeof btnTarget === 'string' ? document.querySelector(btnTarget) : btnTarget)) {
            // Pause logic if clicking the same button
            if (!this.isPaused) {
                this.pause();
            } else {
                this.resume();
            }
            return;
        }
        
        this.stop();

        // Mở khóa âm thanh
        if ('speechSynthesis' in window) {
            try { window.speechSynthesis.resume(); } catch(e){}
        }
        
        this.playSilentAudio(); // Giữ cho hệ thống chạy ngầm khi tắt màn hình
        // Tự động yêu cầu giữ màn hình sáng khi bắt đầu đọc
        if (typeof requestWakeLock === 'function') requestWakeLock();

        const clean = this.cleanTextForSpeech(text);
        if (!clean) {
            return;
        }

        this.chunks = this.splitIntoChunks(clean);
        if (this.chunks.length === 0) return;

        this.currentChunkIndex = 0;
        this.failCount = 0;
        this.isPlaying = true;
        this.currentPlaybackId = Date.now() + Math.random();
        const expectedPlaybackId = this.currentPlaybackId;
        this.isPaused = false;
        this.currentType = type;
        
        this.activeBtnElement = typeof btnTarget === 'string' ? document.querySelector(btnTarget) : btnTarget;
        this.activeContainerElement = typeof containerTarget === 'string' ? document.querySelector(containerTarget) : containerTarget;
        
        // Chuẩn bị DOM cho hiệu ứng chữ phát sáng
        if (this.activeContainerElement) {
            this.originalHTML = this.activeContainerElement.innerHTML;
            this.prepareHighlightNodes(clean);
        }

        this.showPlayerUI(title);
        this.setButtonState(true);
        this.setContainerHighlight(true);

        if (startChunkText) {
            const chunkLower = startChunkText.toLowerCase();
            const chunkIndex = this.chunks.findIndex(c => chunkLower.includes(c.toLowerCase()) || c.toLowerCase().includes(chunkLower.substring(0, 20)));
            if (chunkIndex !== -1) {
                this.currentChunkIndex = chunkIndex;
            }
        }

        if ('speechSynthesis' in window) {
            const dummy = new SpeechSynthesisUtterance('');
            dummy.volume = 0;
            window.speechSynthesis.speak(dummy);
        }
        setTimeout(() => {
            if (this.isPlaying && this.currentPlaybackId === expectedPlaybackId) this.playNextChunk();
        }, 150);
    },
    
    pause() {
        if (!this.isPlaying) return;
        this.isPaused = true;
        if ('speechSynthesis' in window) {
            window.speechSynthesis.cancel(); // Use cancel instead of pause for Android reliability
        }
        const pauseIcon = document.getElementById('tts-pause-icon');
        if (pauseIcon) pauseIcon.innerText = 'play_arrow';
        this.setButtonState(false);
    },
    
    resume() {
        if (!this.isPlaying) return;
        this.isPaused = false;

        // Vì pause() dùng cancel() nên phải đọc lại đoạn hiện tại
        this.playNextChunk();
        
        const pauseIcon = document.getElementById('tts-pause-icon');
        if (pauseIcon) pauseIcon.innerText = 'pause';
        this.setButtonState(true);
    },

    pauseResume() {
        if (this.isPaused) this.resume();
        else this.pause();
    },

    prepareHighlightNodes(fullCleanText) {
        // Karaoke highlight implementation
        // Wrap words in container with spans
        if (!this.activeContainerElement) return;
        
        // We will do a simple block highlight since word-by-word modifies DOM too much and breaks layout
        // Highlight the current chunk
    },

    highlightChunk(chunkText) {
        if (!this.activeContainerElement || !chunkText) return;
        
        const els = Array.from(this.activeContainerElement.querySelectorAll('p, li, h1, h2, h3, h4, span, div, td, th'));
        let matched = null;
        let minLen = Infinity;
        
        const chunkLower = chunkText.toLowerCase().trim();
        if (chunkLower.length < 3) return;
        
        // Remove old highlights
        els.forEach(el => {
            if (el.dataset.ttsHighlighted) {
                el.style.backgroundColor = '';
                el.style.color = '';
                el.style.borderRadius = '';
                el.style.transition = '';
                delete el.dataset.ttsHighlighted;
            }
        });

        // Use the first 15 chars to find the container
        const searchStr = chunkLower.length > 15 ? chunkLower.substring(0, 15) : chunkLower;
        
        els.forEach(el => {
            const elText = (el.innerText || '').toLowerCase();
            // Don't match the whole modal body or very large containers if possible
            if (elText.includes(searchStr)) {
                if (elText.length < minLen && el.children.length <= 2) {
                    minLen = elText.length;
                    matched = el;
                }
            }
        });
        
        // Fallback if no leaf node matched
        if (!matched) {
            els.forEach(el => {
                const elText = (el.innerText || '').toLowerCase();
                if (elText.includes(searchStr)) {
                    if (elText.length < minLen) {
                        minLen = elText.length;
                        matched = el;
                    }
                }
            });
        }
        
        if (matched) {
            matched.style.backgroundColor = 'rgba(255, 235, 59, 0.4)';
            matched.style.color = '#d35400';
            matched.style.borderRadius = '4px';
            matched.style.transition = 'all 0.3s';
            matched.dataset.ttsHighlighted = 'true';
            
            try {
                matched.scrollIntoView({ behavior: 'smooth', block: 'center' });
            } catch(e) {}
        }
    },

    playNextChunk() {
        const expectedPlaybackId = this.currentPlaybackId;
        if (!this.isPlaying || this.isPaused) return;

        if (this.currentChunkIndex >= this.chunks.length) {
            this.stop();
            return;
        }

        const chunkText = this.chunks[this.currentChunkIndex];

        if (!('speechSynthesis' in window)) {
            if (typeof showToast !== 'undefined') showToast('Thiết bị/trình duyệt này không hỗ trợ giọng đọc.', 'error');
            this.stop();
            return;
        }

        // Chỉ dùng giọng đọc có sẵn trên máy (không dùng dịch vụ bên ngoài)
        const voice = this.getVietnameseFemaleVoice();
        const utterance = new SpeechSynthesisUtterance(chunkText);
        utterance.lang = 'vi-VN';
        utterance.rate = this.speed;
        utterance.pitch = this.pitch;
        if (voice) utterance.voice = voice;

        utterance.onstart = () => {
            clearTimeout(this.startWatchdog);
            this.failCount = 0;
            if (this.isPlaying && !this.isPaused && this.currentPlaybackId === expectedPlaybackId) {
                this.updatePlayerSubtitle(chunkText);
                this.highlightChunk(chunkText);
            }
        };

        utterance.onend = () => {
            if (this.isPlaying && !this.isPaused && this.currentPlaybackId === expectedPlaybackId) {
                this.currentChunkIndex++;
                setTimeout(() => {
                    if (this.currentPlaybackId === expectedPlaybackId) this.playNextChunk();
                }, 50);
            }
        };

        utterance.onerror = (e) => {
            // Mỗi lần chuyển mục/tạm dừng app gọi cancel() và trình duyệt báo 'canceled'/'interrupted' cho đoạn CŨ — đó không phải lỗi.
            if (this.currentUtterance !== utterance || this.currentPlaybackId !== expectedPlaybackId) return;
            if (e && (e.error === 'canceled' || e.error === 'interrupted')) return;
            if (!this.isPlaying || this.isPaused) return;
            clearTimeout(this.startWatchdog);
            console.warn('SpeechSynthesis error:', e);
            this.handleChunkFailure(expectedPlaybackId);
        };

        this.currentUtterance = utterance;
        window.speechSynthesis.speak(utterance);

        // Đồng hồ canh: 4 giây chưa bắt đầu đọc (giọng bị treo) thì xử lý như lỗi
        clearTimeout(this.startWatchdog);
        this.startWatchdog = setTimeout(() => {
            if (!this.isPlaying || this.isPaused || this.currentPlaybackId !== expectedPlaybackId || this.currentUtterance !== utterance) return;
            console.warn('SpeechSynthesis không bắt đầu đọc sau 4 giây.');
            try { window.speechSynthesis.cancel(); } catch (err) {}
            this.handleChunkFailure(expectedPlaybackId);
        }, 4000);
    },

    /** Giọng của máy không đọc được: thử lại đúng 1 lần, vẫn lỗi thì dừng và báo rõ nguyên nhân để người dùng xử lý. */
    handleChunkFailure(expectedPlaybackId) {
        if (!this.isPlaying || this.currentPlaybackId !== expectedPlaybackId) return;
        this.failCount = (this.failCount || 0) + 1;
        if (this.failCount === 1) {
            try { window.speechSynthesis.cancel(); } catch (e) {}
            setTimeout(() => {
                if (this.isPlaying && !this.isPaused && this.currentPlaybackId === expectedPlaybackId) this.playNextChunk();
            }, 300);
            return;
        }
        this.stop();
        if (typeof showToast !== 'undefined') {
            showToast('Giọng đọc của máy không phát được. Hãy kiểm tra máy đã cài giọng tiếng Việt (Cài đặt máy > Chuyển văn bản thành giọng nói), âm lượng, rồi thử lại.', 'error');
        }
    },

    stop() {
        clearTimeout(this.startWatchdog);
        this.currentUtterance = null;
        this.currentPlaybackId = Date.now() + Math.random(); // luôn khác mọi id cũ kể cả khi gọi liên tiếp trong cùng 1 mili-giây
        if ('speechSynthesis' in window) {
            window.speechSynthesis.cancel();
        }
        this.stopSilentAudio();
        
        this.isPlaying = false;
        this.isPaused = false;
        this.currentType = null;
        this.chunks = [];
        this.currentChunkIndex = 0;
        this.hidePlayerUI();
        this.setButtonState(false);
        this.setContainerHighlight(false);
        
        if (this.activeContainerElement) {
            const els = this.activeContainerElement.querySelectorAll('*');
            els.forEach(el => {
                el.style.backgroundColor = '';
                el.style.color = '';
            });
        }
        
        this.activeBtnElement = null;
        this.activeContainerElement = null;
    },

    toggleSpeed() {
        const speeds = [0.8, 0.9, 1.1];
        const labels = ['0.8x', '0.9x', '1.1x'];
        const desc = ['Rất chậm', 'Êm dịu chuẩn', 'Nhanh hơn'];
        let idx = speeds.indexOf(this.speed);
        if (idx === -1) idx = 1;
        idx = (idx + 1) % speeds.length;
        this.speed = speeds[idx];
        const btn = document.getElementById('btn-tts-speed');
        if (btn) btn.innerText = labels[idx];
        if (typeof showToast !== 'undefined') showToast('Tốc độ đọc: ' + desc[idx]);
        
        // Cập nhật ngay nếu đang đọc
        if (this.isPlaying && !this.isPaused) {
            const tempChunks = [...this.chunks];
            const tempIdx = this.currentChunkIndex;
            const tempBtn = this.activeBtnElement;
            const tempType = this.currentType;
            const tempContainer = this.activeContainerElement;
            const titleEl = document.getElementById('tts-player-title');
            const tempTitle = titleEl ? titleEl.title : 'Đang đọc';
            
            this.stop();
            setTimeout(() => {
                this.chunks = tempChunks;
                this.currentChunkIndex = tempIdx;
                this.isPlaying = true;
        this.currentPlaybackId = Date.now();
        const expectedPlaybackId = this.currentPlaybackId;
                this.activeBtnElement = tempBtn;
                this.currentType = tempType;
                this.activeContainerElement = tempContainer;
                this.showPlayerUI(tempTitle);
                this.setButtonState(true);
                this.setContainerHighlight(true);
                this.playNextChunk();
            }, 50);
        }
    },

    showPlayerUI(title) {
        const bar = document.getElementById('tts-player-bar');
        const titleEl = document.getElementById('tts-player-title');
        const pauseIcon = document.getElementById('tts-pause-icon');
        if (titleEl) {
            titleEl.innerText = title;
            titleEl.title = title;
        }
        if (pauseIcon) pauseIcon.innerText = 'pause';
        if (bar) bar.classList.remove('hidden');
    },

    updatePlayerSubtitle(text) {
        const titleEl = document.getElementById('tts-player-title');
        if (titleEl) {
            titleEl.innerText = `Đang đọc: "${text}"`;
            titleEl.title = text;
        }
    },

    hidePlayerUI() {
        const bar = document.getElementById('tts-player-bar');
        if (bar) bar.classList.add('hidden');
    },

    setContainerHighlight(isHighlight) {
        // Tắt hiệu ứng viền xanh theo yêu cầu người dùng
    },

    setButtonState(isSpeaking) {
        document.querySelectorAll('.tts-speak-btn').forEach(btn => {
            btn.classList.remove('speaking');
            const isAllBtn = btn.id === 'btn-speak-record';
            
            // Fix for dynamic smaller buttons not getting wiped completely
            if (btn.classList.contains('icon-btn') || !isAllBtn && !btn.classList.contains('btn-speak-section')) {
                btn.innerHTML = `<span class="material-symbols-rounded" style="font-size: 14px; vertical-align: middle;">volume_up</span> Nghe phần này`;
            } else {
                btn.innerHTML = `<span class="material-symbols-rounded" style="font-size: ${isAllBtn ? 16 : 14}px;">volume_up</span> <span>${isAllBtn ? 'Đọc tất cả' : 'Đọc'}</span>`;
            }
        });

        if (isSpeaking && this.activeBtnElement) {
            this.activeBtnElement.classList.add('speaking');
            this.activeBtnElement.innerHTML = `
                <div class="sound-wave-bars" style="display:inline-flex; align-items:center;">
                    <span class="bar b1" style="height:10px; margin:0 1px; width:3px; background:currentColor; animation:soundWaveAnim 1s infinite;"></span>
                    <span class="bar b2" style="height:14px; margin:0 1px; width:3px; background:currentColor; animation:soundWaveAnim 1.2s infinite;"></span>
                    <span class="bar b3" style="height:10px; margin:0 1px; width:3px; background:currentColor; animation:soundWaveAnim 0.8s infinite;"></span>
                </div>
                <span style="margin-left: 4px;">Dừng</span>
            `;
        }
    }
};

// Đảm bảo tải trước danh sách giọng nói tiếng Việt khi trình duyệt sẵn sàng
if ('speechSynthesis' in window) {
    if (speechSynthesis.onvoiceschanged !== undefined) {
        speechSynthesis.onvoiceschanged = () => TTSService.getVietnameseFemaleVoice();
    }
}

// 1. Đọc Chi tiết Toàn bộ Hồ sơ
document.getElementById('btn-speak-record')?.addEventListener('click', (e) => {
    const btn = document.getElementById('btn-speak-record');
    if (TTSService.isPlaying && TTSService.activeBtnElement === btn) {
        TTSService.stop();
        return;
    }
    const modal = document.getElementById('modal-view-record');
    const recordId = modal.dataset.id;
    const record = currentRecords.find(r => r.id === recordId);
    if (!record) return showToast('Không tìm thấy thông tin hồ sơ.', 'error');

    let spokenText = TTSService.buildRecordSpokenText(record);
    TTSService.speak(spokenText, `Hồ sơ: ${record.disease || record.hospital || 'Khám bệnh'}`, btn, 'record-all', '#view-record-content');
});

// 2. Đọc Từng Khung Nội dung Riêng biệt (.btn-speak-section)
document.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-speak-section');
    if (!btn) return;

    if (TTSService.isPlaying && TTSService.activeBtnElement === btn) {
        TTSService.stop();
        return;
    }

    const targetSelector = btn.dataset.target;
    const sectionName = btn.dataset.sectionName || 'Nội dung mục';
    const container = targetSelector ? document.querySelector(targetSelector) : btn.closest('.detail-section-card');

    if (!container) return;

    // Clone container và xóa các nút điều khiển để chỉ đọc văn bản nội dung sạch
    const clone = container.cloneNode(true);
    clone.querySelectorAll('button, .attached-doc-actions, script, style, .material-symbols-rounded').forEach(el => el.remove());
    const text = clone.innerText || '';

    if (!text.trim()) {
        showToast('Mục này chưa có nội dung văn bản để đọc.', 'info');
        return;
    }

    TTSService.speak(text, sectionName, btn, 'section', container);
});

// 3. Đọc AI Nhận xét
document.getElementById('btn-speak-assessment')?.addEventListener('click', () => {
    const btn = document.getElementById('btn-speak-assessment');
    if (TTSService.isPlaying && TTSService.activeBtnElement === btn) {
        TTSService.stop();
        return;
    }
    const content = document.getElementById('ai-assessment-content')?.innerText;
    if (!content || !content.trim()) return showToast('Chưa có nội dung nhận xét để đọc.', 'error');

    TTSService.speak(content, 'AI Nhận xét sức khỏe', btn, 'assessment', '#ai-assessment-content');
});

// 4. Đọc Cẩm nang Vắc xin
document.getElementById('btn-speak-vaccine-guide')?.addEventListener('click', () => {
    const btn = document.getElementById('btn-speak-vaccine-guide');
    if (TTSService.isPlaying && TTSService.activeBtnElement === btn) {
        TTSService.stop();
        return;
    }
    const content = document.getElementById('vaccine-consultation-content')?.innerText;
    if (!content || !content.trim()) return showToast('Chưa có nội dung cẩm nang để đọc.', 'error');

    TTSService.speak(content, 'Cẩm nang Tiêm chủng', btn, 'vaccine', '#vaccine-consultation-content');
});

// 5. Các nút điều khiển trên Mini Player
document.getElementById('btn-tts-pause-resume')?.addEventListener('click', () => TTSService.pauseResume());
document.getElementById('btn-tts-stop')?.addEventListener('click', () => TTSService.stop());
document.getElementById('btn-tts-speed')?.addEventListener('click', () => TTSService.toggleSpeed());

// Wake Lock để giữ màn hình sáng trong khi đọc
let ttsWakeLock = null;
async function requestWakeLock() {
    try {
        if ('wakeLock' in navigator) {
            ttsWakeLock = await navigator.wakeLock.request('screen');
            ttsWakeLock.addEventListener('release', () => { ttsWakeLock = null; });
        }
    } catch(e) { console.log('WakeLock không được cấp phép:', e); }
}
function releaseWakeLock() {
    if (ttsWakeLock) { ttsWakeLock.release(); ttsWakeLock = null; }
}

document.getElementById('btn-tts-mode')?.addEventListener('click', async () => {
    if (!TTSService) return;
    const btn = document.getElementById('btn-tts-mode');
    const icon = document.getElementById('tts-mode-icon');
    const text = document.getElementById('tts-mode-text');
    
    const isKeepScreenOn = !ttsWakeLock; // Nếu chưa có wake lock → đang tắt → BẬT lên
    
    if (isKeepScreenOn) {
        // BẬT giữ màn hình sáng
        await requestWakeLock();
        if (icon) icon.innerText = 'brightness_high';
        if (text) text.innerText = 'Đang giữ sáng';
        btn.style.background = 'rgba(251, 191, 36, 0.25)';
        btn.style.color = '#fcd34d';
        if (typeof showToast !== 'undefined') showToast('Màn hình sẽ không tắt trong khi đọc ☀️');
    } else {
        // TẮT giữ màn hình — màn hình có thể tự tắt theo cài đặt máy
        releaseWakeLock();
        if (icon) icon.innerText = 'screen_lock_landscape';
        if (text) text.innerText = 'Giữ màn hình';
        btn.style.background = 'rgba(255,255,255,0.2)';
        btn.style.color = '#fff';
        if (typeof showToast !== 'undefined') showToast('Màn hình có thể tự tắt theo cài đặt máy');
    }
});

// 6. Cài đặt Giọng đọc
document.getElementById('btn-tts-settings')?.addEventListener('click', () => {
    populateVoiceSelector();
    openModal('modal-tts-settings');
});

function populateVoiceSelector() {
    const select = document.getElementById('tts-system-voice-select');
    if (!select || !window.speechSynthesis) return;
    const voices = Array.from(window.speechSynthesis.getVoices() || []);
    const viVoices = voices.filter(v => v.lang === 'vi-VN' || v.lang === 'vi_VN' || (v.lang && v.lang.toLowerCase().startsWith('vi')));
    
    select.innerHTML = '<option value="">-- Để máy tự động chọn giọng tốt nhất --</option>';
    viVoices.forEach(v => {
        const opt = document.createElement('option');
        opt.value = v.name;
        opt.textContent = v.name + (v.localService ? ' (Ngoại tuyến)' : '');
        select.appendChild(opt);
    });
    
    const preferred = localStorage.getItem('tts_preferred_voice');
    if (preferred) select.value = preferred;
}

if ('speechSynthesis' in window) {
    window.speechSynthesis.addEventListener('voiceschanged', populateVoiceSelector);
}

document.getElementById('tts-system-voice-select')?.addEventListener('change', (e) => {
    localStorage.setItem('tts_preferred_voice', e.target.value);
    showToast('Đã lưu giọng đọc ưu tiên.');
});

// Nghe thử giọng Hệ thống Máy
document.getElementById('btn-test-system-voice')?.addEventListener('click', () => {
    const sampleText = 'Xin chào, đây là giọng đọc hệ thống của thiết bị.';
    if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(sampleText);
        utterance.lang = 'vi-VN';
        utterance.rate = TTSService.speed || 0.9;
        utterance.pitch = TTSService.pitch || 1.0;
        const voice = TTSService.getVietnameseFemaleVoice();
        if (voice) utterance.voice = voice;
        window.speechSynthesis.speak(utterance);
    } else {
        showToast('Thiết bị không hỗ trợ giọng đọc hệ thống.', 'error');
    }
});


// ==================== AUTO SCROLL SERVICE ====================
const AutoScrollService = {
    intervalId: null,
    isScrolling: false,
    speed: 1, 
    
    toggle() {
        if (this.isScrolling) this.stop();
        else this.start();
    },
    
    start() {
        this.isScrolling = true;
        const icon = document.getElementById('auto-scroll-icon');
        const text = document.getElementById('auto-scroll-text');
        if(icon) icon.innerText = 'pause';
        if(text) text.innerText = 'Dừng cuộn';
        
        const modalBody = document.querySelector('#modal-view-record .modal-content');
        if (!modalBody) return;
        
        this.intervalId = setInterval(() => {
            modalBody.scrollTop += this.speed;
            if (modalBody.scrollTop + modalBody.clientHeight >= modalBody.scrollHeight - 1) {
                this.stop();
            }
        }, 30);
    },
    
    stop() {
        this.isScrolling = false;
        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }
        const icon = document.getElementById('auto-scroll-icon');
        const text = document.getElementById('auto-scroll-text');
        if(icon) icon.innerText = 'arrow_downward';
        if(text) text.innerText = 'Cuộn tự động';
    }
};

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('btn-auto-scroll')?.addEventListener('click', () => {
        AutoScrollService.toggle();
    });
    
    const modalBody = document.querySelector('#modal-view-record .modal-content');
    if (modalBody) {
        modalBody.addEventListener('wheel', () => AutoScrollService.stop());
        modalBody.addEventListener('touchstart', () => AutoScrollService.stop());
    }

    // ==================== KARAOKE CLICK TO READ ====================
    const viewRecordContent = document.getElementById('view-record-content');
    if (viewRecordContent) {
        viewRecordContent.addEventListener('click', (e) => {
            if (e.target.closest('button') || e.target.closest('a')) return;
            
            const block = e.target.closest('p, li, h1, h2, h3, h4, th, td, div.markdown-body > div');
            if (!block || !block.innerText.trim()) return;
            
            const clickedText = block.innerText.trim();
            if (clickedText.length < 5) return; // ignore tiny clicks

            // If TTS is currently playing, jump to chunk
            if (TTSService && TTSService.isPlaying && TTSService.chunks.length > 0) {
                const chunkLower = clickedText.toLowerCase();
                const chunkIndex = TTSService.chunks.findIndex(c => chunkLower.includes(c.toLowerCase()) || c.toLowerCase().includes(chunkLower.substring(0, 20)));
                
                if (chunkIndex !== -1) {
                    TTSService.currentChunkIndex = chunkIndex;
                    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
                    TTSService.currentPlaybackId = Date.now();
                    const expectedPlaybackId = TTSService.currentPlaybackId;
                    setTimeout(() => { 
                        if (TTSService.currentPlaybackId === expectedPlaybackId) TTSService.playNextChunk(); 
                    }, 150);
                    if(typeof showToast !== 'undefined') showToast("Đã chuyển vị trí đọc tới: " + clickedText.substring(0, 20) + "...");
                    return;
                }
            }
            
            // If not playing, or chunk not found, read from this specific block down to the end of its section
            const container = block.closest('.detail-section-card') || viewRecordContent;
            const fullText = container.innerText || '';
            
            if (fullText && TTSService) {

                TTSService.speak(fullText, 'Đọc nội dung', null, 'karaoke', container, clickedText);
            }
        });
    }
});

// --- ICS EXPORT & CALENDAR SYNC LOGIC ---

function escapeICSText(str) {
    if (!str) return '';
    return String(str)
        .replace(/\\/g, '\\\\')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,')
        .replace(/\r?\n/g, '\\n');
}

function formatDateICSLocal(dateStr, timeStr) {
    const cleanDate = (dateStr || '').replace(/-/g, '');
    const cleanTime = (timeStr || '08:00').replace(/:/g, '') + '00';
    return cleanDate + 'T' + cleanTime;
}

function formatEndDateICSLocal(dateStr, timeStr, durationMinutes = 15) {
    const d = new Date(`${dateStr}T${timeStr}:00`);
    const dEnd = new Date(d.getTime() + durationMinutes * 60000);
    const y = dEnd.getFullYear();
    const m = String(dEnd.getMonth() + 1).padStart(2, '0');
    const day = String(dEnd.getDate()).padStart(2, '0');
    const h = String(dEnd.getHours()).padStart(2, '0');
    const min = String(dEnd.getMinutes()).padStart(2, '0');
    const s = String(dEnd.getSeconds()).padStart(2, '0');
    return '' + y + m + day + 'T' + h + min + s;
}

function buildRFC5545ICS(item) {
    const nowUTCStamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    let ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//FamilyMedicalRecord//VI\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\nX-WR-CALNAME:Lịch Y Tế Gia Đình\r\nX-WR-TIMEZONE:Asia/Ho_Chi_Minh\r\n';
    const googleLinks = [];
    const rawTitle = item.title || (item.type === 'medication_plan' ? 'Lịch Uống Thuốc' : 'Lịch Hẹn Y Tế');
    const cleanTitle = rawTitle.replace(/[\\/:*?"<>|]/g, '_');
    const fileName = cleanTitle + '.ics';

    if (item.type === 'medication_plan') {
        const times = (item.times && item.times.length > 0) ? item.times : ['08:00', '12:00', '20:00'];
        const totalDays = parseInt(item.totalDays) || 5;

        times.forEach((t, idx) => {
            const dtStart = formatDateICSLocal(item.startDate, t);
            const dtEnd = formatEndDateICSLocal(item.startDate, t, 15);
            const medsForTime = (item.medications || []).filter(m => m.times && m.times.includes(t));
            
            let plainLines = [`Cần uống thuốc (${t}):`];
            if (medsForTime.length > 0) {
                medsForTime.forEach(m => {
                    plainLines.push('• ' + m.name + (m.usage ? ' - ' + m.usage : ''));
                });
            } else {
                plainLines.push('• Uống thuốc theo chỉ định bác sĩ');
            }
            const plainDesc = plainLines.join('\n');
            const summary = rawTitle + ' (' + t + ')';
            const uid = `medplan_${item.id}_${idx}@familyhealth.app`;

            ics += 'BEGIN:VEVENT\r\n';
            ics += 'UID:' + uid + '\r\n';
            ics += 'DTSTAMP:' + nowUTCStamp + '\r\n';
            ics += 'DTSTART:' + dtStart + '\r\n';
            ics += 'DTEND:' + dtEnd + '\r\n';
            ics += 'RRULE:FREQ=DAILY;COUNT=' + totalDays + '\r\n';
            ics += 'SUMMARY:' + escapeICSText(summary) + '\r\n';
            ics += 'DESCRIPTION:' + escapeICSText(plainDesc) + '\r\n';
            ics += 'STATUS:CONFIRMED\r\n';
            ics += 'TRANSP:OPAQUE\r\n';
            ics += 'BEGIN:VALARM\r\n';
            ics += 'ACTION:DISPLAY\r\n';
            ics += 'DESCRIPTION:' + escapeICSText(summary) + '\r\n';
            ics += 'TRIGGER:-PT0M\r\n';
            ics += 'END:VALARM\r\n';
            ics += 'END:VEVENT\r\n';

            const gUrl = 'https://calendar.google.com/calendar/render?action=TEMPLATE'
                + '&text=' + encodeURIComponent(summary)
                + '&dates=' + dtStart + '/' + dtEnd
                + '&details=' + encodeURIComponent(plainDesc)
                + '&recur=' + encodeURIComponent('RRULE:FREQ=DAILY;COUNT=' + totalDays);
            
            let label = t;
            const hour = parseInt(t.split(':')[0]);
            if (hour >= 5 && hour < 11) label = 'Cữ Sáng (' + t + ')';
            else if (hour >= 11 && hour < 14) label = 'Cữ Trưa (' + t + ')';
            else if (hour >= 14 && hour < 18) label = 'Cữ Chiều (' + t + ')';
            else label = 'Cữ Tối (' + t + ')';

            googleLinks.push({ label: label, url: gUrl, time: t });
        });
    } else {
        const time = item.time || '08:00';
        const date = item.date || new Date().toISOString().split('T')[0];
        const dtStart = formatDateICSLocal(date, time);
        const dtEnd = formatEndDateICSLocal(date, time, 60);
        const summary = rawTitle;
        const plainDesc = item.note || 'Lịch hẹn từ Hồ sơ Y tế Gia đình';
        const uid = `reminder_${item.id}@familyhealth.app`;

        ics += 'BEGIN:VEVENT\r\n';
        ics += 'UID:' + uid + '\r\n';
        ics += 'DTSTAMP:' + nowUTCStamp + '\r\n';
        ics += 'DTSTART:' + dtStart + '\r\n';
        ics += 'DTEND:' + dtEnd + '\r\n';
        ics += 'SUMMARY:' + escapeICSText(summary) + '\r\n';
        ics += 'DESCRIPTION:' + escapeICSText(plainDesc) + '\r\n';
        ics += 'STATUS:CONFIRMED\r\n';
        ics += 'TRANSP:OPAQUE\r\n';
        ics += 'BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:' + escapeICSText(summary) + '\r\nTRIGGER:-PT0M\r\nEND:VALARM\r\n';
        ics += 'BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:' + escapeICSText(summary) + '\r\nTRIGGER:-PT2H\r\nEND:VALARM\r\n';
        ics += 'BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:' + escapeICSText(summary) + '\r\nTRIGGER:-P1D\r\nEND:VALARM\r\n';
        ics += 'END:VEVENT\r\n';

        const gUrl = 'https://calendar.google.com/calendar/render?action=TEMPLATE'
            + '&text=' + encodeURIComponent(summary)
            + '&dates=' + dtStart + '/' + dtEnd
            + '&details=' + encodeURIComponent(plainDesc);

        googleLinks.push({ label: summary + ' (' + time + ' ngày ' + UI.formatDate(date) + ')', url: gUrl, time: time });
    }

    ics += 'END:VCALENDAR\r\n';
    return { icsContent: ics, fileName: fileName, googleLinks: googleLinks };
}

function buildCancelRFC5545ICS(item) {
    const nowUTCStamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    let ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//FamilyMedicalRecord//VI\r\nCALSCALE:GREGORIAN\r\nMETHOD:CANCEL\r\nX-WR-CALNAME:Lịch Y Tế Gia Đình\r\nX-WR-TIMEZONE:Asia/Ho_Chi_Minh\r\n';
    const rawTitle = item.title || (item.type === 'medication_plan' ? 'Lịch Uống Thuốc' : 'Lịch Hẹn Y Tế');
    const cleanTitle = ('Huy_' + rawTitle).replace(/[\\/:*?"<>|]/g, '_');
    const fileName = cleanTitle + '.ics';

    if (item.type === 'medication_plan') {
        const times = (item.times && item.times.length > 0) ? item.times : ['08:00', '12:00', '20:00'];
        const totalDays = parseInt(item.totalDays) || 5;

        times.forEach((t, idx) => {
            const dtStart = formatDateICSLocal(item.startDate, t);
            const dtEnd = formatEndDateICSLocal(item.startDate, t, 15);
            const summary = rawTitle + ' (' + t + ')';
            const uid = `medplan_${item.id}_${idx}@familyhealth.app`;

            ics += 'BEGIN:VEVENT\r\n';
            ics += 'UID:' + uid + '\r\n';
            ics += 'DTSTAMP:' + nowUTCStamp + '\r\n';
            ics += 'DTSTART:' + dtStart + '\r\n';
            ics += 'DTEND:' + dtEnd + '\r\n';
            ics += 'RRULE:FREQ=DAILY;COUNT=' + totalDays + '\r\n';
            ics += 'SUMMARY:Đã hủy - ' + escapeICSText(summary) + '\r\n';
            ics += 'DESCRIPTION:Lịch đã được xóa khỏi ứng dụng Hồ sơ Sức khỏe.\r\n';
            ics += 'STATUS:CANCELLED\r\n';
            ics += 'SEQUENCE:1\r\n';
            ics += 'TRANSP:TRANSPARENT\r\n';
            ics += 'END:VEVENT\r\n';
        });
    } else {
        const time = item.time || '08:00';
        const date = item.date || new Date().toISOString().split('T')[0];
        const dtStart = formatDateICSLocal(date, time);
        const dtEnd = formatEndDateICSLocal(date, time, 60);
        const summary = rawTitle;
        const uid = `reminder_${item.id}@familyhealth.app`;

        ics += 'BEGIN:VEVENT\r\n';
        ics += 'UID:' + uid + '\r\n';
        ics += 'DTSTAMP:' + nowUTCStamp + '\r\n';
        ics += 'DTSTART:' + dtStart + '\r\n';
        ics += 'DTEND:' + dtEnd + '\r\n';
        ics += 'SUMMARY:Đã hủy - ' + escapeICSText(summary) + '\r\n';
        ics += 'DESCRIPTION:Lịch đã được xóa khỏi ứng dụng Hồ sơ Sức khỏe.\r\n';
        ics += 'STATUS:CANCELLED\r\n';
        ics += 'SEQUENCE:1\r\n';
        ics += 'TRANSP:TRANSPARENT\r\n';
        ics += 'END:VEVENT\r\n';
    }

    ics += 'END:VCALENDAR\r\n';
    return { icsContent: ics, fileName: fileName };
}

function showCalendarSyncGuideModal(planOrReminder, fileName, googleLinks) {
    const filenameEl = document.getElementById('sync-guide-filename');
    if (filenameEl) filenameEl.innerText = fileName;

    const linksContainer = document.getElementById('sync-guide-google-links');
    if (linksContainer) {
        linksContainer.innerHTML = '';
        if (googleLinks && googleLinks.length > 0) {
            googleLinks.forEach(item => {
                const btn = document.createElement('a');
                btn.href = item.url;
                btn.target = '_blank';
                btn.rel = 'noopener noreferrer';
                btn.className = 'primary-btn neumorphic-btn';
                btn.style.cssText = 'text-decoration: none; display: flex; align-items: center; justify-content: space-between; padding: 11px 14px; background: linear-gradient(135deg, #2563eb, #1d4ed8); color: white; border-radius: 10px; font-weight: 600; font-size: 13.5px; box-shadow: 0 2px 6px rgba(37,99,235,0.25);';
                btn.innerHTML = `
                    <span style="display: flex; align-items: center; gap: 8px;">
                        <span class="material-symbols-rounded" style="font-size: 20px;">event</span>
                        <span>${UI.escapeHtml(item.label)}</span>
                    </span>
                    <span style="display: flex; align-items: center; gap: 4px; font-size: 12px; background: rgba(255,255,255,0.25); padding: 3px 8px; border-radius: 6px;">
                        Mở Google Lịch <span class="material-symbols-rounded" style="font-size: 14px;">arrow_forward</span>
                    </span>
                `;
                linksContainer.appendChild(btn);
            });
            document.getElementById('sync-guide-google-section')?.classList.remove('hidden');
        } else {
            document.getElementById('sync-guide-google-section')?.classList.add('hidden');
        }
    }

    openModal('modal-calendar-sync-guide');
}

window.exportToICS = async function(planOrReminder) {
    if (!planOrReminder) return;

    const res = buildRFC5545ICS(planOrReminder);
    window._lastGeneratedICS = {
        content: res.icsContent,
        fileName: res.fileName
    };

    const blob = new Blob([res.icsContent], { type: 'text/calendar;charset=utf-8' });

    // 1. Thử gọi Web Share API trên mobile để mở thẳng bảng chọn Lịch của hệ điều hành
    let shared = false;
    try {
        if (navigator.canShare) {
            const file = new File([blob], res.fileName, { type: 'text/calendar' });
            if (navigator.canShare({ files: [file] })) {
                await navigator.share({
                    files: [file],
                    title: planOrReminder.title || 'Lịch nhắc hẹn',
                    text: 'Thêm vào ứng dụng Lịch trên điện thoại'
                });
                shared = true;
            }
        }
    } catch (e) {
        // Người dùng hủy bảng chia sẻ hoặc trình duyệt không hỗ trợ chia sẻ tệp
    }

    // 2. Luôn kích hoạt tải tệp .ics về máy để dự phòng
    try {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = res.fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    } catch (err) {
        console.error('Download ICS error:', err);
    }

    // 3. Mở ngay hộp thoại hướng dẫn trực quan để người dùng biết cách lưu hoặc mở trực tiếp Google Calendar
    showCalendarSyncGuideModal(planOrReminder, res.fileName, res.googleLinks);
};

// Bind button clicks
document.getElementById('btn-export-medplan-ics')?.addEventListener('click', () => {
    const modal = document.getElementById('modal-medication-plan-details');
    const planId = modal.dataset.planId;
    if (planId) {
        const plan = DataManager.getReminders().find(r => r.id === planId);
        if (plan) {
            window.exportToICS(plan);
        }
    }
});

document.getElementById('btn-export-reminder-ics')?.addEventListener('click', () => {
    const id = document.getElementById('reminder-id').value;
    if (id) {
        const rm = DataManager.getReminders().find(r => r.id === id);
        if (rm) {
            window.exportToICS(rm);
        }
    }
});

// Nút đồng bộ lịch nhanh ngay trên thẻ Lịch hẹn ở màn hình chính
document.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-card-export-ics');
    if (btn) {
        e.stopPropagation();
        const id = btn.dataset.id;
        const reminder = DataManager.getReminders().find(r => r.id === id);
        if (reminder) {
            window.exportToICS(reminder);
        }
    }
});

// Nút tải lại tệp .ics trong modal hướng dẫn
document.getElementById('btn-redownload-ics')?.addEventListener('click', () => {
    if (window._lastGeneratedICS) {
        const blob = new Blob([window._lastGeneratedICS.content], { type: 'text/calendar;charset=utf-8' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = window._lastGeneratedICS.fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(link.href), 10000);
        showToast('Đang tải lại tệp ' + window._lastGeneratedICS.fileName);
    }
});

window.exportCancelICS = async function(planOrReminder) {
    if (!planOrReminder) return;

    const res = buildCancelRFC5545ICS(planOrReminder);
    const blob = new Blob([res.icsContent], { type: 'text/calendar;charset=utf-8' });

    let shared = false;
    try {
        if (navigator.canShare) {
            const file = new File([blob], res.fileName, { type: 'text/calendar' });
            if (navigator.canShare({ files: [file] })) {
                await navigator.share({
                    files: [file],
                    title: 'Hủy lịch ' + (planOrReminder.title || ''),
                    text: 'Mở tệp để xóa sự kiện này khỏi ứng dụng Lịch điện thoại'
                });
                shared = true;
            }
        }
    } catch (e) {
        // Share rejected or cancelled
    }

    if (!shared) {
        try {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = res.fileName;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(link.href), 10000);
            showToast('Đã tải tệp hủy lịch ' + res.fileName + '. Mở tệp để hoàn tất xóa trên Lịch điện thoại.', 'info');
        } catch (err) {
            console.error('Download Cancel ICS error:', err);
        }
    }
};

// ==================== KHO THƯ MỤC LƯU TRỮ ĐÁNH GIÁ AI (THEO TỪNG NGƯỜI -> TỪNG LOẠI -> THỨ TỰ THỜI GIAN) ====================
(function initAiArchiveFolderSystem() {
    const CATEGORY_ORDER = ['assessment', 'search', 'trend', 'ocr_report'];

    function getMemberFolderName(member) {
        if (!member) return 'Thành viên';
        return (member.nickname ? `${member.nickname} (${member.name})` : member.name) || 'Thành viên';
    }

    function resolveModelDisplay(task, meta = null) {
        const plan = AIConfig.resolve(task);
        const providerId = (meta && meta.provider) || plan.provider;
        const modelId = (meta && meta.model) || plan.model;
        return {
            providerId,
            modelId,
            modelName: AIConfig.formatModelDisplayName(providerId, modelId)
        };
    }

    function hideAssessmentArchiveBar() {
        document.getElementById('ai-assessment-archive-bar')?.classList.add('hidden');
        window.currentArchiveItem = null;
    }

    window.syncAssessmentArchiveBar = function(item, siblingVersions = []) {
        const bar = document.getElementById('ai-assessment-archive-bar');
        const pathEl = document.getElementById('ai-assessment-archive-path');
        const rerunBtn = document.getElementById('btn-rerun-ai-assessment');
        const rerunLabel = document.getElementById('btn-rerun-ai-label');
        const jumpBtn = document.getElementById('btn-jump-ai-archive');
        const verRow = document.getElementById('ai-assessment-version-row');
        const verSel = document.getElementById('ai-assessment-version-select');
        if (!bar || !item) return;

        window.currentArchiveItem = item;
        const member = DataManager.getMemberById(item.memberId);
        const cat = DataManager.AI_ARCHIVE_CATEGORIES[item.category] || DataManager.AI_ARCHIVE_CATEGORIES.assessment;
        const memFolder = member ? (member.nickname || member.name) : 'Thành viên';
        if (pathEl) {
            pathEl.textContent = `${memFolder} / ${cat.shortLabel} / ${item.fileName}`;
        }

        // Cấu hình nút "Cho AI đọc / phân tích lại"
        const hasRecord = item.recordId && DataManager.getRecords(item.memberId).some(r => r.id === item.recordId);
        if (rerunBtn && rerunLabel) {
            if (item.category === 'assessment' && hasRecord) {
                rerunLabel.textContent = 'Cho AI phân tích lại';
                rerunBtn.classList.remove('hidden');
                rerunBtn.onclick = () => window.openRecordAiAssessment(item.memberId, item.recordId, true);
            } else if (item.category === 'search' && (item.searchQuery || item.title)) {
                rerunLabel.textContent = 'Cho AI tra cứu lại';
                rerunBtn.classList.remove('hidden');
                rerunBtn.onclick = () => window.openRecordDiseaseSearch(item.memberId, item.recordId, item.searchQuery || item.title, true);
            } else if (item.category === 'trend' && DataManager.getRecords(item.memberId).length > 0) {
                rerunLabel.textContent = 'Đánh giá xu hướng lại';
                rerunBtn.classList.remove('hidden');
                rerunBtn.onclick = () => {
                    currentMemberId = item.memberId;
                    document.getElementById('btn-create-new-trend')?.click();
                };
            } else {
                rerunBtn.classList.add('hidden');
                rerunBtn.onclick = null;
            }
        }

        if (jumpBtn) {
            jumpBtn.onclick = () => {
                closeModal('modal-ai-assessment');
                window.openAiArchiveModal(item.memberId, item.category);
            };
        }

        const versions = Array.isArray(siblingVersions) && siblingVersions.length > 0 ? siblingVersions : [item];
        if (verRow && verSel) {
            if (versions.length > 1) {
                verSel.innerHTML = '';
                versions.forEach((v, idx) => {
                    const opt = document.createElement('option');
                    opt.value = v.id;
                    const vModel = v.modelLabel || v.provider || '';
                    opt.textContent = `${v.displayTime}${vModel ? ' · ' + vModel : ''} — ${v.fileName}${idx === 0 ? ' (Mới nhất)' : ''}`;
                    verSel.appendChild(opt);
                });
                verSel.value = item.id;
                verSel.onchange = () => {
                    const chosen = versions.find(x => x.id === verSel.value);
                    if (chosen) window.openSavedAiArchiveItem(chosen, versions, false);
                };
                verRow.classList.remove('hidden');
            } else {
                verRow.classList.add('hidden');
            }
        }

        bar.classList.remove('hidden');
    };

    window.openSavedAiArchiveItem = function(item, siblingVersions = null, autoSpeak = false) {
        if (!item) return;
        if (item.category !== 'trend') window.currentTrendMetadata = null;
        const cat = DataManager.AI_ARCHIVE_CATEGORIES[item.category] || DataManager.AI_ARCHIVE_CATEGORIES.assessment;
        const headerH3 = document.querySelector('#modal-ai-assessment .modal-header h3');
        const modelTag = item.modelLabel || item.provider || '';
        if (headerH3) {
            headerH3.innerHTML = `<span class="material-symbols-rounded ai-sparkle">${UI.escapeHtml(cat.icon)}</span> ${UI.escapeHtml(cat.shortLabel)}${modelTag ? ` (${UI.escapeHtml(modelTag)})` : ''}`;
        }

        const loading = document.getElementById('ai-assessment-loading');
        const content = document.getElementById('ai-assessment-content');
        if (loading) loading.classList.add('hidden');
        if (content) {
            content.innerHTML = UI.renderMarkdown(item.content || '');
            if (typeof attachSectionTtsButtons === 'function') {
                attachSectionTtsButtons(content, 'assessment', '#ai-assessment-content');
            }
        }

        let versions = siblingVersions;
        if (!versions) {
            if (item.category === 'assessment' && item.recordId) {
                versions = DataManager.getAiArchivesForRecord(item.memberId, item.recordId, 'assessment');
            } else if (item.category === 'search') {
                versions = DataManager.getAiArchivesForRecord(item.memberId, item.recordId, 'search', item.searchQuery || item.title);
            } else if (item.category === 'trend') {
                versions = DataManager.getAiArchiveByMember(item.memberId).filter(x => x.category === 'trend');
            } else {
                versions = [item];
            }
        }
        window.syncAssessmentArchiveBar(item, versions);
        openModal('modal-ai-assessment');

        if (autoSpeak) {
            setTimeout(() => {
                if (typeof TTSService !== 'undefined' && TTSService.isPlaying) TTSService.stop();
                document.getElementById('btn-speak-assessment')?.click();
            }, 150);
        }
    };

    window.openRecordAiAssessment = async function(memberId, recordId, forceRefresh = false) {
        const member = DataManager.getMemberById(memberId);
        const records = DataManager.getRecords(memberId);
        const record = records.find(r => r.id === recordId);
        if (!member || !record) return;

        const existing = DataManager.getAiArchivesForRecord(memberId, recordId, 'assessment');
        if (existing.length > 0 && !forceRefresh) {
            window.openSavedAiArchiveItem(existing[0], existing, false);
            return;
        }

        window.currentTrendMetadata = null;
        hideAssessmentArchiveBar();
        const planned = resolveModelDisplay('assessment');

        document.querySelector('#modal-ai-assessment .modal-header h3').innerHTML = `<span class="material-symbols-rounded ai-sparkle">psychiatry</span> Phân tích AI (${UI.escapeHtml(planned.modelName)})`;
        openModal('modal-ai-assessment');
        const loading = document.getElementById('ai-assessment-loading');
        const content = document.getElementById('ai-assessment-content');
        loading.innerHTML = `<span class="loading-spinner"></span> ${UI.escapeHtml(planned.modelName)} đang tổng hợp và phân tích hồ sơ...`;
        loading.classList.remove('hidden');
        content.innerHTML = '';

        try {
            const metaOut = {};
            const mdText = await AIService.generateHealthAssessment(record, member, { metaOut });
            const actual = resolveModelDisplay('assessment', metaOut);
            loading.classList.add('hidden');
            const savedItem = DataManager.saveAiArchiveItem(memberId, {
                category: 'assessment',
                recordId: record.id,
                title: [record.hospital || 'Hồ sơ khám', record.disease || ''].filter(Boolean).join(' — '),
                subtitle: [record.date ? `Ngày khám: ${UI.formatDate(record.date)}` : '', record.doctor ? `BS: ${record.doctor}` : ''].filter(Boolean).join(' · '),
                modelId: actual.modelId,
                modelLabel: actual.modelName,
                provider: actual.modelName,
                content: mdText
            });
            const allVersions = DataManager.getAiArchivesForRecord(memberId, recordId, 'assessment');
            if (memberId === currentMemberId) reloadRecordsAndStats();
            renderAiArchiveModalIfOpen();
            if (savedItem) {
                window.openSavedAiArchiveItem(savedItem, allVersions, false);
                showToast(`Đã tự động lưu Phân tích AI (${actual.modelName})`, 'success');
            } else {
                content.innerHTML = UI.renderMarkdown(mdText);
                if (typeof attachSectionTtsButtons === 'function') attachSectionTtsButtons(content, 'assessment', '#ai-assessment-content');
            }
        } catch (err) {
            loading.classList.add('hidden');
            content.innerHTML = `<p style="color:var(--danger);">Lỗi khi liên hệ AI: ${UI.escapeHtml(err.message)}</p>`;
        }
    };

    window.openRecordDiseaseSearch = async function(memberId, recordId, searchQuery, forceRefresh = false) {
        if (!memberId || !searchQuery) return;
        const records = DataManager.getRecords(memberId);
        const record = recordId ? records.find(r => r.id === recordId) : null;

        const existing = DataManager.getAiArchivesForRecord(memberId, recordId, 'search', searchQuery);
        if (existing.length > 0 && !forceRefresh) {
            window.openSavedAiArchiveItem(existing[0], existing, false);
            return;
        }

        window.currentTrendMetadata = null;
        hideAssessmentArchiveBar();
        const planned = resolveModelDisplay('search');

        document.querySelector('#modal-ai-assessment .modal-header h3').innerHTML = `<span class="material-symbols-rounded ai-sparkle">travel_explore</span> Tra cứu chuyên sâu (${UI.escapeHtml(planned.modelName)})`;
        openModal('modal-ai-assessment');
        const loading = document.getElementById('ai-assessment-loading');
        const content = document.getElementById('ai-assessment-content');
        loading.innerHTML = `<span class="loading-spinner"></span> ${UI.escapeHtml(planned.modelName)} đang tra cứu chuyên sâu về "${UI.escapeHtml(searchQuery)}"... Xin vui lòng chờ.`;
        loading.classList.remove('hidden');
        content.innerHTML = '';

        try {
            const metaOut = {};
            const aiResult = await AIService.searchDiseaseInfo(searchQuery, { skipCache: !!forceRefresh, metaOut });
            const actual = resolveModelDisplay('search', metaOut);
            loading.classList.add('hidden');
            const savedItem = DataManager.saveAiArchiveItem(memberId, {
                category: 'search',
                recordId: record ? record.id : (recordId || null),
                searchQuery,
                title: searchQuery,
                subtitle: record ? `Từ hồ sơ: ${record.hospital || ''} (${UI.formatDate(record.date)})` : 'Tra cứu y khoa chuyên sâu',
                modelId: actual.modelId,
                modelLabel: actual.modelName,
                provider: actual.modelName,
                content: aiResult
            });
            const allVersions = DataManager.getAiArchivesForRecord(memberId, recordId, 'search', searchQuery);
            if (memberId === currentMemberId) reloadRecordsAndStats();
            renderAiArchiveModalIfOpen();
            if (savedItem) {
                window.openSavedAiArchiveItem(savedItem, allVersions, false);
                showToast(`Đã tự động lưu Tra cứu chuyên sâu (${actual.modelName})`, 'success');
            } else {
                content.innerHTML = UI.renderMarkdown(aiResult);
                if (typeof attachSectionTtsButtons === 'function') attachSectionTtsButtons(content, 'assessment', '#ai-assessment-content');
            }
        } catch (err) {
            loading.classList.add('hidden');
            content.innerHTML = `<p style="color:var(--danger);">Lỗi khi liên hệ AI: ${UI.escapeHtml(err.message)}</p>`;
        }
    };

    /**
     * Vẽ cây thư mục đánh giá AI: Thư mục từng người -> Thư mục con từng loại -> Danh sách bản lưu đặt tên theo thời gian.
     */
    function renderArchiveFolderTree(container, { memberIds, searchText = '', categoryFilter = 'all', sortOrder = 'desc', showMemberFolderWrapper = true }) {
        if (!container) return;
        container.innerHTML = '';
        const members = DataManager.getMembers().filter(m => !memberIds || memberIds.includes(m.id));
        if (members.length === 0) {
            container.innerHTML = '<div class="neumorphic-panel" style="padding: 24px; text-align: center; color: var(--text-muted);">Chưa có thành viên nào trong ứng dụng.</div>';
            return;
        }

        const q = String(searchText || '').trim().toLowerCase();
        let totalRenderedItems = 0;

        members.forEach(member => {
            const allItems = DataManager.getAiArchiveByMember(member.id, sortOrder);
            const filtered = allItems.filter(item => {
                if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
                if (!q) return true;
                const haystack = [
                    getMemberFolderName(member),
                    item.fileName,
                    item.displayTime,
                    item.title,
                    item.subtitle,
                    item.searchQuery,
                    item.modelId,
                    item.modelLabel,
                    item.provider,
                    (DataManager.AI_ARCHIVE_CATEGORIES[item.category]?.label || ''),
                    (item.content || '').slice(0, 2000)
                ].join(' ').toLowerCase();
                return haystack.includes(q);
            });

            if (filtered.length === 0 && (q || categoryFilter !== 'all') && members.length > 1) {
                return;
            }
            totalRenderedItems += filtered.length;

            // Thư mục cấp 1: Theo từng người
            const personWrapper = document.createElement(showMemberFolderWrapper ? 'details' : 'div');
            if (showMemberFolderWrapper) personWrapper.open = true;
            personWrapper.className = 'neumorphic-panel ai-archive-person-folder';
            personWrapper.dataset.memberId = member.id;
            personWrapper.style.cssText = 'padding: 12px 14px; border-radius: 14px; border-left: 4px solid var(--primary-blue);';

            let categoriesContainer = personWrapper;
            if (showMemberFolderWrapper) {
                const summary = document.createElement('summary');
                summary.style.cssText = 'cursor: pointer; display: flex; justify-content: space-between; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; color: var(--primary-blue); list-style: none;';
                summary.innerHTML = `
                    <span style="display: inline-flex; align-items: center; gap: 8px;">
                        <span class="material-symbols-rounded" style="color: #d97706; font-size: 22px;">folder</span>
                        <span>Thư mục: ${UI.escapeHtml(getMemberFolderName(member))}</span>
                    </span>
                    <span style="font-size: 12px; padding: 2px 10px; border-radius: 12px; background: rgba(37,99,235,0.1); color: var(--primary-blue); font-weight: 600;">
                        ${filtered.length} bản lưu
                    </span>
                `;
                personWrapper.appendChild(summary);
                categoriesContainer = document.createElement('div');
                categoriesContainer.style.cssText = 'margin-top: 12px; display: flex; flex-direction: column; gap: 10px; padding-left: 6px;';
                personWrapper.appendChild(categoriesContainer);
            } else {
                personWrapper.style.display = 'flex';
                personWrapper.style.flexDirection = 'column';
                personWrapper.style.gap = '10px';
            }

            if (filtered.length === 0) {
                const emptyMsg = document.createElement('div');
                emptyMsg.style.cssText = 'padding: 14px; text-align: center; color: var(--text-muted); font-size: 13px;';
                emptyMsg.textContent = (q || categoryFilter !== 'all')
                    ? 'Không có bản đánh giá nào khớp bộ lọc tìm kiếm.'
                    : 'Thư mục này chưa có bản đánh giá AI nào. Khi bạn bấm «Phân tích AI», «Tra cứu» hoặc «Đánh giá xu hướng» trên hồ sơ, kết quả sẽ tự động lưu vào đây.';
                categoriesContainer.appendChild(emptyMsg);
                container.appendChild(personWrapper);
                return;
            }

            // Thư mục cấp 2: Chia theo từng loại đánh giá
            CATEGORY_ORDER.forEach(catId => {
                const catItems = filtered.filter(x => x.category === catId);
                if (catItems.length === 0) return;
                const catDef = DataManager.AI_ARCHIVE_CATEGORIES[catId];

                const catDetails = document.createElement('details');
                catDetails.open = true;
                catDetails.className = 'ai-archive-category-folder';
                catDetails.dataset.category = catId;
                catDetails.style.cssText = `background: rgba(0,0,0,0.02); border: 1px solid rgba(0,0,0,0.07); border-left: 3px solid ${catDef.color}; border-radius: 10px; padding: 8px 10px;`;

                const catSum = document.createElement('summary');
                catSum.style.cssText = `cursor: pointer; display: flex; justify-content: space-between; align-items: center; gap: 8px; font-weight: 700; font-size: 13.5px; color: ${catDef.color};`;
                catSum.innerHTML = `
                    <span style="display: inline-flex; align-items: center; gap: 6px;">
                        <span class="material-symbols-rounded" style="font-size: 19px;">folder_open</span>
                        <span>${UI.escapeHtml(catDef.label)}</span>
                    </span>
                    <span style="font-size: 11.5px; padding: 1px 8px; border-radius: 10px; background: rgba(0,0,0,0.06); color: var(--text-color);">
                        ${catItems.length}
                    </span>
                `;
                catDetails.appendChild(catSum);

                // Cấp 3: Các tệp đánh giá đặt tên theo thời gian & xếp theo thứ tự thời gian
                const itemsBox = document.createElement('div');
                itemsBox.style.cssText = 'margin-top: 8px; display: flex; flex-direction: column; gap: 8px;';

                catItems.forEach(item => {
                    const card = document.createElement('div');
                    card.className = 'ai-archive-item';
                    card.dataset.itemId = item.id;
                    card.style.cssText = 'background: var(--bg-color); border-radius: 9px; padding: 10px 12px; box-shadow: var(--shadow-sm, 0 1px 4px rgba(0,0,0,0.06)); display: flex; flex-direction: column; gap: 6px;';

                    const canRerun = (item.category === 'assessment' && item.recordId && DataManager.getRecords(member.id).some(r => r.id === item.recordId))
                        || (item.category === 'search' && (item.searchQuery || item.title))
                        || (item.category === 'trend' && DataManager.getRecords(member.id).length > 0);

                    card.innerHTML = `
                        <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; flex-wrap: wrap;">
                            <div style="flex: 1; min-width: 180px;">
                                <div style="font-family: monospace; font-size: 12px; font-weight: 700; color: ${catDef.color}; word-break: break-all; display: flex; align-items: center; gap: 4px;">
                                    <span class="material-symbols-rounded" style="font-size: 15px;">description</span>
                                    <span>${UI.escapeHtml(item.fileName)}</span>
                                </div>
                                <div style="font-weight: 600; font-size: 13.5px; color: var(--text-color); margin-top: 3px;">
                                    ${UI.escapeHtml(item.title)}
                                </div>
                                <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 2px;">
                                    🕒 ${UI.escapeHtml(item.displayTime)}${(item.modelLabel || item.provider) ? ' · 🤖 ' + UI.escapeHtml(item.modelLabel || item.provider) : ''}${item.subtitle ? ' · ' + UI.escapeHtml(item.subtitle) : ''}
                                </div>
                            </div>
                            <div style="display: flex; gap: 6px; flex-wrap: wrap; align-items: center;">
                                <button type="button" class="secondary-btn neumorphic-btn btn-archive-view" style="padding: 4px 9px; font-size: 12px; font-weight: 600; color: var(--primary-blue);">
                                    <span class="material-symbols-rounded" style="font-size: 15px; vertical-align: middle;">visibility</span> Xem
                                </button>
                                <button type="button" class="secondary-btn neumorphic-btn btn-archive-speak" style="padding: 4px 9px; font-size: 12px; font-weight: 600; color: #8e44ad;">
                                    <span class="material-symbols-rounded" style="font-size: 15px; vertical-align: middle;">volume_up</span> Đọc
                                </button>
                                ${canRerun ? `<button type="button" class="secondary-btn neumorphic-btn btn-archive-rerun" title="Cho AI phân tích / tra cứu lại bản mới" style="padding: 4px 9px; font-size: 12px; color: #059669;">
                                    <span class="material-symbols-rounded" style="font-size: 15px; vertical-align: middle;">refresh</span> Đánh giá lại
                                </button>` : ''}
                                ${!item.readOnlyRecordField ? `<button type="button" class="icon-btn danger btn-archive-del" title="Xóa bản lưu này" style="padding: 4px;">
                                    <span class="material-symbols-rounded" style="font-size: 17px;">delete</span>
                                </button>` : ''}
                            </div>
                        </div>
                    `;

                    card.querySelector('.btn-archive-view')?.addEventListener('click', () => {
                        window.openSavedAiArchiveItem(item, null, false);
                    });
                    card.querySelector('.btn-archive-speak')?.addEventListener('click', () => {
                        window.openSavedAiArchiveItem(item, null, true);
                    });
                    card.querySelector('.btn-archive-rerun')?.addEventListener('click', async () => {
                        if (item.category === 'assessment') {
                            await window.openRecordAiAssessment(member.id, item.recordId, true);
                        } else if (item.category === 'search') {
                            await window.openRecordDiseaseSearch(member.id, item.recordId, item.searchQuery || item.title, true);
                        } else if (item.category === 'trend') {
                            currentMemberId = member.id;
                            closeModal('modal-ai-archive');
                            document.getElementById('btn-create-new-trend')?.click();
                        }
                    });
                    card.querySelector('.btn-archive-del')?.addEventListener('click', async (e) => {
                        e.stopPropagation();
                        if (await window.showConfirm(`Xóa bản đánh giá "${item.fileName}" khỏi thư mục của ${member.nickname || member.name}?`)) {
                            DataManager.deleteAiArchiveItem(member.id, item.id);
                            if (member.id === currentMemberId) reloadRecordsAndStats();
                            renderAiArchiveModalIfOpen();
                            window.renderMemberAiArchiveTab();
                        }
                    });

                    itemsBox.appendChild(card);
                });

                catDetails.appendChild(itemsBox);
                categoriesContainer.appendChild(catDetails);
            });

            container.appendChild(personWrapper);
        });

        if (totalRenderedItems === 0 && (q || categoryFilter !== 'all') && members.length > 1) {
            container.innerHTML = '<div class="neumorphic-panel" style="padding: 22px; text-align: center; color: var(--text-muted); font-size: 13.5px;">Không tìm thấy bản đánh giá AI nào khớp điều kiện tìm kiếm.</div>';
        }
    }

    window.renderMemberAiArchiveTab = function() {
        if (!currentMemberId) return;
        const member = DataManager.getMemberById(currentMemberId);
        const titleEl = document.getElementById('member-ai-archive-folder-title');
        if (titleEl && member) {
            const total = DataManager.getAiArchiveByMember(currentMemberId).length;
            titleEl.textContent = `Thư mục: ${getMemberFolderName(member)} (${total} bản lưu)`;
        }
        const treeEl = document.getElementById('member-ai-archive-tree');
        if (!treeEl) return;
        renderArchiveFolderTree(treeEl, {
            memberIds: [currentMemberId],
            searchText: document.getElementById('member-ai-archive-search')?.value || '',
            categoryFilter: document.getElementById('member-ai-archive-category')?.value || 'all',
            sortOrder: document.getElementById('member-ai-archive-sort')?.value || 'desc',
            showMemberFolderWrapper: false
        });
    };

    function populateArchiveMemberDropdown(selectedMemberId = 'all') {
        const sel = document.getElementById('ai-archive-modal-member');
        if (!sel) return;
        const members = DataManager.getMembers();
        sel.innerHTML = '<option value="all">📁 Tất cả thành viên</option>';
        members.forEach(m => {
            const count = DataManager.getAiArchiveByMember(m.id).length;
            const opt = document.createElement('option');
            opt.value = m.id;
            opt.textContent = `📁 ${getMemberFolderName(m)} (${count})`;
            sel.appendChild(opt);
        });
        sel.value = (selectedMemberId && members.some(m => m.id === selectedMemberId)) ? selectedMemberId : 'all';
    }

    function renderAiArchiveModalTree() {
        const treeEl = document.getElementById('ai-archive-modal-tree');
        if (!treeEl) return;
        const memVal = document.getElementById('ai-archive-modal-member')?.value || 'all';
        renderArchiveFolderTree(treeEl, {
            memberIds: memVal === 'all' ? null : [memVal],
            searchText: document.getElementById('ai-archive-modal-search')?.value || '',
            categoryFilter: document.getElementById('ai-archive-modal-category')?.value || 'all',
            sortOrder: document.getElementById('ai-archive-modal-sort')?.value || 'desc',
            showMemberFolderWrapper: true
        });
    }

    function renderAiArchiveModalIfOpen() {
        const modal = document.getElementById('modal-ai-archive');
        if (modal && !modal.classList.contains('hidden')) {
            const curSel = document.getElementById('ai-archive-modal-member')?.value || 'all';
            populateArchiveMemberDropdown(curSel);
            renderAiArchiveModalTree();
        }
    }

    window.openAiArchiveModal = function(preselectMemberId = 'all', preselectCategory = 'all') {
        populateArchiveMemberDropdown(preselectMemberId || 'all');
        const catSel = document.getElementById('ai-archive-modal-category');
        if (catSel) catSel.value = preselectCategory || 'all';
        const searchInp = document.getElementById('ai-archive-modal-search');
        if (searchInp) searchInp.value = '';
        renderAiArchiveModalTree();
        openModal('modal-ai-archive');
    };

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('btn-open-ai-archive-home')?.addEventListener('click', () => {
            window.openAiArchiveModal('all', 'all');
        });
        document.getElementById('btn-open-all-ai-archive-from-tab')?.addEventListener('click', () => {
            window.openAiArchiveModal('all', 'all');
        });
        ['ai-archive-modal-search', 'ai-archive-modal-member', 'ai-archive-modal-category', 'ai-archive-modal-sort'].forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', renderAiArchiveModalTree);
        });
        ['member-ai-archive-search', 'member-ai-archive-category', 'member-ai-archive-sort'].forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', () => window.renderMemberAiArchiveTab());
        });
    });
})();
