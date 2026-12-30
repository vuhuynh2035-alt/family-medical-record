/**
 * AIConfig — cấu hình & chính sách sử dụng AI:
 *  - Quốc gia  -> nhóm nhà cung cấp AI được hiển thị (Trung Quốc: DeepSeek/Zhipu; nơi khác: Gemini/OpenAI/Claude).
 *  - Mỗi nhà cung cấp có tối đa 2 API Key: MIỄN PHÍ (ưu tiên dùng trước) và TRẢ PHÍ.
 *  - Tác vụ AI để "Tự động" (app tự chọn mô hình phù hợp) hoặc người dùng chọn tay.
 *  - Khi cần dùng API trả phí (hết hạn mức miễn phí / mô hình chỉ có bản trả phí) -> hỏi xác nhận
 *    1 lần cho mỗi phiên mở app, và chặn khi chi phí ước tính tháng này chạm hạn mức trần.
 *
 * Lưu ý: chi phí chỉ là ƯỚC TÍNH dựa trên số token do nhà cung cấp trả về và bảng giá bên dưới
 * (làm tròn hơi cao để an toàn). Không thay thế hóa đơn thật của nhà cung cấp.
 */
const AIConfig = {
    TASKS: [
        { id: 'ocr', label: 'AI Quét thông minh & đọc ảnh hồ sơ', vision: true, deep: false },
        { id: 'assessment', label: 'AI Phân tích tình trạng bệnh án', vision: false, deep: true },
        { id: 'search', label: 'AI Tra cứu chuyên sâu & hỏi đáp', vision: false, deep: false },
        { id: 'trend', label: 'AI Đánh giá xu hướng sức khỏe', vision: false, deep: true },
        { id: 'chat', label: 'AI Trò chuyện & giải thích chuyên sâu', vision: false, deep: false }
    ],

    REGIONS: [
        { id: 'vn', name: 'Việt Nam', flag: '🇻🇳', group: 'global' },
        { id: 'jp', name: 'Nhật Bản', flag: '🇯🇵', group: 'global' },
        { id: 'us', name: 'Mỹ', flag: '🇺🇸', group: 'global' },
        { id: 'cn', name: 'Trung Quốc', flag: '🇨🇳', group: 'cn' },
        { id: 'other', name: 'Quốc gia khác', flag: '🌐', group: 'global' }
    ],

    // freeSlot: có ô API Key miễn phí riêng. Nhà cung cấp không có gói miễn phí chỉ có 1 ô key (trả phí).
    PROVIDERS: {
        gemini: {
            name: 'Google Gemini', short: 'Gemini', group: 'global', color: '#2563eb', freeSlot: true, vision: true,
            keyUrl: 'https://aistudio.google.com/app/apikey', placeholder: 'AIzaSy...',
            models: [
                { id: 'gemini-3.0-flash', label: 'Gemini 3.0 Flash', paid: false, tier: 'fast' },
                { id: 'gemini-flash-latest', label: 'Gemini Flash (mới nhất)', paid: false, tier: 'fast' },
                { id: 'gemini-3.1-pro', label: 'Gemini 3.1 Pro', paid: true, tier: 'pro' }
            ]
        },
        openai: {
            name: 'OpenAI ChatGPT', short: 'ChatGPT', group: 'global', color: '#10a37f', freeSlot: false, vision: true,
            keyUrl: 'https://platform.openai.com/api-keys', placeholder: 'sk-...',
            models: [
                { id: 'gpt-4o-mini', label: 'GPT-4o mini', paid: true, tier: 'fast' },
                { id: 'gpt-4o', label: 'GPT-4o', paid: true, tier: 'pro' }
            ]
        },
        anthropic: {
            name: 'Anthropic Claude', short: 'Claude', group: 'global', color: '#d35400', freeSlot: false, vision: false,
            keyUrl: 'https://console.anthropic.com/settings/keys', placeholder: 'sk-ant-...',
            models: [
                { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', paid: true, tier: 'fast' },
                { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', paid: true, tier: 'pro' }
            ]
        },
        deepseek: {
            name: 'DeepSeek', short: 'DeepSeek', group: 'cn', color: '#1e40af', freeSlot: false, vision: false,
            keyUrl: 'https://platform.deepseek.com/api_keys', placeholder: 'sk-...',
            models: [
                { id: 'deepseek-chat', label: 'DeepSeek V3 (chat)', paid: true, tier: 'fast' },
                { id: 'deepseek-reasoner', label: 'DeepSeek R1 (suy luận sâu)', paid: true, tier: 'pro' }
            ]
        },
        zhipu: {
            name: 'Zhipu AI (GLM)', short: 'Zhipu GLM', group: 'cn', color: '#0284c7', freeSlot: true, vision: true,
            keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys', placeholder: 'Mã API Key Zhipu...',
            visionModel: { id: 'glm-4v-flash', label: 'GLM-4V Flash (đọc ảnh)', paid: false, tier: 'fast' },
            models: [
                { id: 'glm-4-flash', label: 'GLM-4 Flash', paid: false, tier: 'fast' },
                { id: 'glm-4-air', label: 'GLM-4 Air', paid: true, tier: 'fast' },
                { id: 'glm-4-plus', label: 'GLM-4 Plus', paid: true, tier: 'pro' }
            ]
        }
    },

    // Bảng giá ƯỚC TÍNH (USD / 1 triệu token: [vào, ra]) — làm tròn hơi cao để an toàn.
    PRICE_RULES: [
        [/gemini.*pro/i, [2.0, 12.0]],
        [/gemini/i, [0.3, 2.5]],
        [/gpt-4o-mini/i, [0.15, 0.6]],
        [/gpt-4o/i, [2.5, 10.0]],
        [/^(o1|o3|gpt-5)/i, [5.0, 20.0]],
        [/gpt/i, [5.0, 15.0]],
        [/opus/i, [15.0, 75.0]],
        [/sonnet/i, [3.0, 15.0]],
        [/haiku/i, [1.0, 5.0]],
        [/claude/i, [3.0, 15.0]],
        [/reasoner/i, [0.6, 2.5]],
        [/deepseek/i, [0.3, 1.1]],
        [/glm-4-plus/i, [0.8, 0.8]],
        [/glm.*(flash)/i, [0, 0]],
        [/glm/i, [0.2, 0.2]]
    ],
    DEFAULT_PRICE: [5.0, 15.0],
    DEFAULT_CAP_USD: 5,

    // Người dùng đã đồng ý dùng API trả phí trong phiên này (chỉ lưu trong bộ nhớ -> mở app lần sau hỏi lại)
    sessionApproved: false,
    _pendingApproval: null,

    // ---------------------------------------------------------------- Quốc gia / nhà cung cấp
    getRegion() {
        const s = DataManager.getSettings();
        if (s.aiRegion && this.REGIONS.some(r => r.id === s.aiRegion)) return s.aiRegion;
        // Chưa chọn: suy ra từ cấu hình cũ (đang dùng AI Trung Quốc) hoặc ngôn ngữ giao diện.
        if (s.providerAssessment === 'deepseek' || s.providerAssessment === 'zhipu') return 'cn';
        if (s.language === 'zh') return 'cn';
        if (s.language === 'ja') return 'jp';
        return 'vn';
    },
    getGroup(regionId) {
        const r = this.REGIONS.find(x => x.id === (regionId || this.getRegion()));
        return r ? r.group : 'global';
    },
    visibleProviders(regionId) {
        const g = this.getGroup(regionId);
        return Object.keys(this.PROVIDERS).filter(p => this.PROVIDERS[p].group === g);
    },

    // ---------------------------------------------------------------- Khóa API
    // Mỗi AI có DANH SÁCH key: { id, key, paid, off }. paid=true: key TRẢ PHÍ (chỉ dùng cho yêu cầu trả phí, sau khi người dùng đồng ý);
    // paid=false: key MIỄN PHÍ (được ưu tiên cho mô hình miễn phí). Có thể có nhiều key mỗi loại để tận dụng nhiều hạn mức miễn phí.
    // Dữ liệu cũ (<p>ApiKey = miễn phí, <p>ApiKeyPaid = trả phí, aiKeyOff) được đọc thành 2 key có id 'free' / 'paid'.
    keyList(provider) {
        const s = DataManager.getSettings();
        const prov = this.PROVIDERS[provider];
        const saved = (s.aiKeyList || {})[provider];
        let list;
        if (Array.isArray(saved)) {
            list = saved.filter(k => k && typeof k.key === 'string' && k.key.trim()).map(k => ({ id: String(k.id), key: k.key.trim(), paid: !!k.paid, off: !!k.off }));
        } else {
            const off = s.aiKeyOff || {};
            const free = (s[provider + 'ApiKey'] || '').trim();
            const paid = (s[provider + 'ApiKeyPaid'] || '').trim();
            list = [];
            if (prov && prov.freeSlot) {
                if (free) list.push({ id: 'free', key: free, paid: false, off: !!off[provider + ':free'] });
                if (paid) list.push({ id: 'paid', key: paid, paid: true, off: !!off[provider + ':paid'] });
            } else if (paid || free) {
                list.push({ id: 'paid', key: paid || free, paid: true, off: !!off[provider + ':paid'] });
            }
        }
        // AI không có gói miễn phí: mọi key đều là key trả phí
        if (prov && !prov.freeSlot) list.forEach(k => { k.paid = true; });
        return list;
    },
    /** Các key đang BẬT của một AI theo loại (paid=true: trả phí, false: miễn phí). */
    activeKeys(provider, paid) {
        return this.keyList(provider).filter(k => !k.off && k.paid === !!paid);
    },
    /** Key theo id (kể cả key đang tắt). */
    keyById(provider, id) {
        return this.keyList(provider).find(k => k.id === id) || null;
    },
    /** Tên gọi dễ đọc của một key: "Key miễn phí 2" / "Key trả phí 1" (đánh số theo thứ tự trong cùng loại). */
    keyLabel(provider, id) {
        const k = this.keyById(provider, id);
        if (!k) return 'API Key';
        const same = this.keyList(provider).filter(x => x.paid === k.paid);
        const n = same.findIndex(x => x.id === k.id) + 1;
        return `Key ${k.paid ? 'trả phí' : 'miễn phí'}${same.length > 1 ? ' ' + n : ''}`;
    },
    /** Chuỗi 6 ký tự cuối của key để nhận diện (không lộ key). */
    keyHint(key) {
        return key && key.length > 8 ? '…' + key.slice(-4) : '';
    },
    newKeyId() {
        return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    },
    /**
     * Các key đang dùng được của một AI (key đầu tiên mỗi loại; key đang TẮT coi như không có).
     * raw=true: trả cả key đang tắt (dùng cho giao diện, để không làm mất key đã nhập).
     */
    getKeys(provider, raw = false) {
        const list = this.keyList(provider).filter(k => raw || !k.off);
        const f = list.find(k => !k.paid);
        const d = list.find(k => k.paid);
        return { free: f ? f.key : '', paid: d ? d.key : '' };
    },
    isKeyOff(provider, slot) {
        const list = this.keyList(provider).filter(k => k.paid === (slot === 'paid'));
        return list.length > 0 && list.every(k => k.off);
    },
    setKeyOff(provider, slot, off) {
        const list = this.keyList(provider).map(k => (k.paid === (slot === 'paid') ? Object.assign({}, k, { off: !!off }) : k));
        DataManager.saveSettings(this.keyListPatch(provider, list));
    },
    /** Đặt trạng thái bật/tắt cho đúng 1 key. */
    setKeyOffById(provider, id, off) {
        const list = this.keyList(provider).map(k => (k.id === id ? Object.assign({}, k, { off: !!off }) : k));
        DataManager.saveSettings(this.keyListPatch(provider, list));
    },
    /** Patch lưu danh sách key của 1 AI, đồng thời ghi lại các trường cũ (key đầu tiên mỗi loại) để sao lưu/tương thích. */
    keyListPatch(provider, list, base) {
        const s = base || DataManager.getSettings();
        const seen = new Set();
        const clean = list.filter(k => k && k.key && k.key.trim()).map(k => ({ id: k.id, key: k.key.trim(), paid: !!k.paid, off: !!k.off }))
            .filter(k => (seen.has(k.key) ? false : (seen.add(k.key), true))); // bỏ key trùng
        const all = Object.assign({}, s.aiKeyList, { [provider]: clean });
        const f = clean.find(k => !k.paid);
        const d = clean.find(k => k.paid);
        const prov = this.PROVIDERS[provider];
        const patch = { aiKeyList: all, aiKeyOff: Object.assign({}, s.aiKeyOff) };
        patch[provider + 'ApiKey'] = prov.freeSlot ? (f ? f.key : '') : '';
        patch[provider + 'ApiKeyPaid'] = d ? d.key : '';
        delete patch.aiKeyOff[provider + ':free'];
        delete patch.aiKeyOff[provider + ':paid'];
        return patch;
    },
    hasKey(provider) {
        const k = this.getKeys(provider);
        return !!(k.free || k.paid);
    },
    hasAnyKey(task) {
        const def = this.TASKS.find(t => t.id === task);
        return this.visibleProviders().some(p => this.hasKey(p) && (!def || !def.vision || this.PROVIDERS[p].vision));
    },
    /** Trả về object cài đặt để lưu 1 key vào đúng ô (free|paid) — dùng cho trình hướng dẫn: thay key đầu tiên của loại đó. */
    keyPatch(provider, slot, value) {
        const wantPaid = !this.PROVIDERS[provider].freeSlot || slot === 'paid';
        const list = this.keyList(provider);
        const idx = list.findIndex(k => k.paid === wantPaid);
        if (idx >= 0) list[idx] = Object.assign({}, list[idx], { key: value });
        else list.push({ id: wantPaid ? 'paid' : 'free', key: value, paid: wantPaid, off: false });
        return this.keyListPatch(provider, list);
    },

    // ---------------------------------------------------------------- Mô hình
    guessPaid(provider, id) {
        if (provider === 'gemini') return !/flash|lite/i.test(id);
        if (provider === 'zhipu') return !/flash/i.test(id);
        return true;
    },
    getModelsOf(provider, forVision) {
        const p = this.PROVIDERS[provider];
        if (forVision && p.visionModel) return [p.visionModel];
        const list = p.models.slice();
        const custom = (DataManager.getSettings().customModels || {})[provider] || [];
        const deprecated = (provider === 'gemini' && typeof DataManager !== 'undefined' && Array.isArray(DataManager.DEPRECATED_GEMINI_MODELS))
            ? new Set(DataManager.DEPRECATED_GEMINI_MODELS)
            : null;
        custom.forEach(id => {
            if (!id || list.some(m => m.id === id)) return;
            if (provider === 'gemini' && ((deprecated && deprecated.has(id)) || /^gemini-[12]\./i.test(id))) return;
            const paid = this.guessPaid(provider, id);
            const tier = (provider === 'gemini' && paid) || /pro|reason|opus|sonnet|4o$|plus|^o[134]/i.test(id) ? 'pro' : 'fast';
            list.push({ id, label: id, paid, tier });
        });
        return list;
    },
    /** Mô hình phát hành chính thức ổn định (không phải bản preview/exp/codename nội bộ hay snapshot ngày). */
    isStableRelease(id) {
        const s = String(id || '');
        if (/(^|[-_])(exp|experimental|preview|thinking|test|beta|alpha|hydrogen|helium|neon|carbon|learnlm|tuning)(\b|[-_])/i.test(s)) return false;
        if (/-\d{2}-\d{2}\b|-\d{6,}/.test(s)) return false;
        return true;
    },
    /** Số phiên bản trong tên mô hình ("gemini-3.1-pro" -> 3.1, "claude-sonnet-5-5" -> 5.5). Không có số (vd. "-latest") -> 0. */
    versionRank(id) {
        const m = String(id || '').match(/(\d+)(?:[.-](\d{1,2})(?!\d))?/);
        if (!m || /latest/i.test(id)) return 0;
        return parseFloat(`${m[1]}.${m[2] || 0}`);
    },
    /** Sắp mô hình mới nhất lên đầu (theo số phiên bản, rồi theo tên). */
    sortNewest(ids) {
        return ids.slice().sort((a, b) => (this.versionRank(b) - this.versionRank(a)) || (a < b ? -1 : a > b ? 1 : 0));
    },
    /** Mô hình có phiên bản cao nhất trong danh sách (ưu tiên bản chính thức ổn định; hòa thì giữ cái đứng trước). */
    newest(list) {
        const stable = list.filter(m => this.isStableRelease(m.id));
        const pool = stable.length ? stable : list;
        return pool.reduce((best, m) => (!best || this.versionRank(m.id) > this.versionRank(best.id) ? m : best), null);
    },
    findModel(provider, id, forVision) {
        return this.getModelsOf(provider, forVision).find(m => m.id === id) || null;
    },
    modelLabel(provider, id) {
        const m = this.findModel(provider, id) || this.findModel(provider, id, true);
        return m ? m.label : id;
    },
    /** Tên hiển thị thân thiện, đầy đủ của mô hình AI (vd: 'gemini-4-neon' -> 'Gemini 4 Neon', 'gemini-3.0-flash' -> 'Gemini 3.0 Flash'). */
    formatModelDisplayName(provider, modelId) {
        const provShort = (this.PROVIDERS[provider] && this.PROVIDERS[provider].short) || provider || 'AI';
        const raw = String(modelId || '').trim();
        if (!raw) return provShort;
        const m = this.findModel(provider, raw) || this.findModel(provider, raw, true);
        if (m && m.label && m.label !== raw) return m.label;
        const tokenMap = {
            gemini: 'Gemini', gpt: 'GPT', glm: 'GLM', claude: 'Claude', deepseek: 'DeepSeek',
            pro: 'Pro', flash: 'Flash', lite: 'Lite', mini: 'Mini',
            neon: 'Neon', carbon: 'Carbon', helium: 'Helium', hydrogen: 'Hydrogen',
            sonnet: 'Sonnet', haiku: 'Haiku', opus: 'Opus',
            latest: 'Latest', preview: 'Preview'
        };
        return raw.split('-').filter(Boolean).map(tok => {
            const lower = tok.toLowerCase();
            if (tokenMap[lower]) return tokenMap[lower];
            if (/^\d+(?:\.\d+)*$/.test(tok)) return tok;
            return tok.charAt(0).toUpperCase() + tok.slice(1);
        }).join(' ');
    },

    // ---------------------------------------------------------------- Chọn mô hình cho từng tác vụ
    autoPick(task, regionId) {
        const def = this.TASKS.find(t => t.id === task) || { vision: false, deep: false };
        const group = this.getGroup(regionId);
        let order = group === 'cn'
            ? (def.deep ? ['deepseek', 'zhipu'] : ['zhipu', 'deepseek'])
            : ['gemini', 'openai', 'anthropic'];
        order = order.filter(p => !def.vision || this.PROVIDERS[p].vision);
        const provider = order.find(p => this.hasKey(p)) || order[0];
        const keys = this.getKeys(provider);
        const models = this.getModelsOf(provider, def.vision);
        // Trong nhóm phù hợp, lấy mô hình ổn định có số phiên bản CAO NHẤT.
        // Riêng tác vụ sâu (deep): chỉ tự chọn mô hình Pro trả phí khi API trả phí đang dùng được (chưa khóa/chạm trần), hoặc không có key miễn phí.
        let pick;
        const canUsePaidPro = this.paidUsable(provider) || (!keys.free && !!keys.paid);
        if (def.deep && canUsePaidPro) pick = this.newest(models.filter(m => m.tier === 'pro')) || models[0];
        else if (keys.free || !keys.paid) pick = this.newest(models.filter(m => !m.paid)) || this.newest(models.filter(m => m.tier === 'fast')) || models[0];
        else pick = this.newest(models.filter(m => m.tier === 'fast')) || models[0];
        return { provider, model: pick.id, paidOnly: !!pick.paid, auto: true, vision: !!def.vision };
    },
    resolve(task) {
        const def = this.TASKS.find(t => t.id === task) || { vision: false };
        const s = DataManager.getSettings();
        const choice = (s.aiTasks && s.aiTasks[task]) || 'auto';
        if (choice !== 'auto') {
            const [p, m] = choice.split('|');
            const prov = this.PROVIDERS[p];
            if (prov && prov.group === this.getGroup() && (!def.vision || prov.vision)) {
                const mi = this.findModel(p, m, def.vision);
                if (mi) return { provider: p, model: m, paidOnly: !!mi.paid, auto: false, vision: !!def.vision };
            }
        }
        return this.autoPick(task);
    },
    /** Kế hoạch (AI + mô hình) ứng với một giá trị đang chọn trong ô của tác vụ ('auto' hoặc 'AI|mô hình'). */
    planFor(task, value, regionId) {
        const def = this.TASKS.find(t => t.id === task) || { vision: false };
        if (value && value !== 'auto') {
            const [p, m] = value.split('|');
            const mi = this.PROVIDERS[p] && this.findModel(p, m, def.vision);
            if (mi) return { provider: p, model: m, paidOnly: !!mi.paid, auto: false };
        }
        return this.autoPick(task, regionId);
    },
    /** Danh sách lựa chọn cho <select> của 1 tác vụ. */
    choicesFor(task, regionId) {
        const def = this.TASKS.find(t => t.id === task);
        const auto = this.autoPick(task, regionId);
        const out = [{
            value: 'auto',
            label: `Tự động — ${this.modelLabel(auto.provider, auto.model)}${auto.paidOnly ? ' (trả phí)' : ' (miễn phí)'}${this._noteOf(auto.provider, auto.model)}`
        }];
        this.visibleProviders(regionId).forEach(p => {
            if (def.vision && !this.PROVIDERS[p].vision) return;
            this.getModelsOf(p, def.vision).forEach(m => {
                out.push({ value: `${p}|${m.id}`, label: `${m.label} · ${m.paid ? 'trả phí' : 'miễn phí'}${this._noteOf(p, m.id)}` });
            });
        });
        return out;
    },
    _noteOf(provider, model) {
        const a = this.availability(provider, model);
        return a.note ? ` · ⛔ ${a.note}` : '';
    },
    /** Dùng khi người dùng chọn nhà cung cấp theo kiểu cũ (wizard): gán mô hình mặc định phù hợp. */
    setTaskProvider(task, provider) {
        const def = this.TASKS.find(t => t.id === task);
        const models = this.getModelsOf(provider, def && def.vision);
        const pick = models.find(m => !m.paid) || models[0];
        const tasks = Object.assign({}, DataManager.getSettings().aiTasks, { [task]: `${provider}|${pick.id}` });
        DataManager.saveSettings({ aiTasks: tasks });
    },

    // ---------------------------------------------------------------- Chi phí / hạn mức trần (RIÊNG TỪNG AI)
    priceOf(model) {
        const rule = this.PRICE_RULES.find(r => r[0].test(model));
        return rule ? rule[1] : this.DEFAULT_PRICE;
    },
    estimateCost(model, inTok, outTok) {
        const [pi, po] = this.priceOf(model);
        return (inTok * pi + outTok * po) / 1e6;
    },
    monthKey() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    },
    /** Người dùng đã nhập hạn mức trần riêng cho AI này chưa (số >= 0)? */
    hasOwnCap(provider) {
        const v = (DataManager.getSettings().aiCaps || {})[provider];
        return v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0;
    },
    /**
     * Hạn mức trần trả phí (USD/tháng) của một AI.
     *  - AI KHÔNG có gói miễn phí (ChatGPT, Claude, DeepSeek): phải do người dùng nhập; chưa nhập hoặc = 0 thì hạn mức là 0 -> API đóng.
     *  - AI có gói miễn phí (Gemini, Zhipu): chưa nhập thì dùng giá trị chung cũ/mặc định cho phần trả phí dự phòng; nhập 0 thì không dùng trả phí.
     */
    getCap(provider) {
        if (this.hasOwnCap(provider)) return Number(DataManager.getSettings().aiCaps[provider]);
        if (this.PROVIDERS[provider] && !this.PROVIDERS[provider].freeSlot) return 0;
        const legacy = Number(DataManager.getSettings().aiCapUsd);
        return Number.isFinite(legacy) && legacy >= 0 ? legacy : this.DEFAULT_CAP_USD;
    },
    getSpend(provider) {
        const all = DataManager.getSettings().aiSpendBy || {};
        const s = all[provider];
        if (!s || s.month !== this.monthKey()) return { month: this.monthKey(), usd: 0, calls: 0 };
        return s;
    },
    resetSpend(provider) {
        const all = Object.assign({}, DataManager.getSettings().aiSpendBy);
        all[provider] = { month: this.monthKey(), usd: 0, calls: 0 };
        DataManager.saveSettings({ aiSpendBy: all });
    },
    /** Hết hạn mức trả phí: chạm trần, hoặc trần = 0 (chưa nhập / nhập 0) -> API trả phí của AI này bị đóng. */
    isCapReached(provider) {
        const cap = this.getCap(provider);
        return cap <= 0 || this.getSpend(provider).usd >= cap;
    },
    recordUsage(provider, model, usage) {
        if (!usage) return;
        const cost = this.estimateCost(model, usage.in || 0, usage.out || 0);
        const sp = this.getSpend(provider);
        const cap = this.getCap(provider);
        const all = Object.assign({}, DataManager.getSettings().aiSpendBy);
        all[provider] = { month: sp.month, usd: sp.usd + cost, calls: (sp.calls || 0) + 1 };
        DataManager.saveSettings({ aiSpendBy: all });
        if (all[provider].usd >= cap && sp.usd < cap && typeof showToast === 'function') {
            showToast(`⚠️ ${this.PROVIDERS[provider].short} đã chạm hạn mức trần trả phí. App sẽ không dùng API trả phí của AI này nữa cho đến khi bạn nâng hạn mức.`, 'error');
        }
    },
    capError(provider) {
        const prov = this.PROVIDERS[provider];
        if (this.getCap(provider) <= 0) {
            const e0 = new Error(`Hết hạn mức API ${prov.name}: bạn chưa đặt hạn mức sử dụng (hoặc đang đặt 0) nên API này đang đóng. Hãy vào Cài đặt > Trí tuệ nhân tạo, mục ${prov.short}, nhập hạn mức trần (USD/tháng) lớn hơn 0 để mở lại.`);
            e0.isCap = true;
            return e0;
        }
        const e = new Error(`${prov.name} đã hết hạn mức trần API trả phí (đã dùng khoảng $${this.getSpend(provider).usd.toFixed(2)} / $${this.getCap(provider).toFixed(2)} trong tháng này). App không dùng API trả phí của AI này nữa. Muốn tiếp tục, hãy vào Cài đặt > Trí tuệ nhân tạo, mục ${prov.short}, và nâng hạn mức trần.`);
        e.isCap = true;
        return e;
    },

    // ---------------------------------------------------------------- Hạn mức MIỄN PHÍ: ghi nhận, thời gian phục hồi
    // Mỗi nhà cung cấp có NHIỀU kiểu giới hạn, mỗi kiểu phục hồi khác nhau, và tính RIÊNG cho từng mô hình:
    //  - kind 'day'    : hạn mức theo ngày -> 'daily-pt' = phục hồi lúc 00:00 giờ Thái Bình Dương (Gemini, theo tài liệu Google).
    //  - kind 'minute' : giới hạn theo phút/tần suất (RPM/TPM) -> phục hồi sau thời gian chờ nhà cung cấp báo (retryDelay), mặc định defaultSec.
    //  - kind 'unknown': nhà cung cấp trả 429 nhưng không nói rõ loại -> tạm nghỉ defaultSec rồi thử lại.
    // Nhà cung cấp đổi chính sách thì chỉnh ở đây.
    FREE_RULES: {
        gemini: {
            docUrl: 'https://aistudio.google.com/rate-limit',
            text: 'Google tính giới hạn miễn phí RIÊNG cho từng mô hình và theo dự án (project): theo phút (RPM/TPM) và theo ngày (RPD, một số mô hình còn giới hạn token/ngày). Hạn mức theo ngày phục hồi lúc 00:00 giờ Thái Bình Dương; giới hạn theo phút phục hồi sau khoảng 1 phút. Mức cụ thể của từng mô hình xem trong Google AI Studio.',
            kinds: {
                day: { reset: 'daily-pt', label: 'hạn mức theo ngày (RPD)' },
                minute: { reset: 'cooldown', defaultSec: 60, label: 'giới hạn theo phút (RPM/TPM)' },
                unknown: { reset: 'cooldown', defaultSec: 900, label: 'giới hạn (Google không nói rõ loại)' }
            }
        },
        zhipu: {
            docUrl: 'https://open.bigmodel.cn/',
            text: 'Mô hình miễn phí GLM-4 Flash giới hạn theo tần suất/đồng thời; nhà cung cấp không công bố mốc reset cố định. Khi bị chặn app tạm nghỉ rồi tự thử lại (giới hạn tần suất khoảng 1 phút, loại khác khoảng 30 phút).',
            kinds: {
                day: { reset: 'cooldown', defaultSec: 1800, label: 'hạn mức' },
                minute: { reset: 'cooldown', defaultSec: 60, label: 'giới hạn tần suất' },
                unknown: { reset: 'cooldown', defaultSec: 1800, label: 'giới hạn' }
            }
        }
    },
    freeRule(provider) {
        return this.FREE_RULES[provider] || null;
    },
    kindRule(provider, kind) {
        const r = this.freeRule(provider);
        return (r && (r.kinds[kind] || r.kinds.unknown)) || { reset: 'cooldown', defaultSec: 900, label: 'giới hạn' };
    },
    _ptParts(ms) {
        const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const o = {};
        f.formatToParts(new Date(ms)).forEach(p => { o[p.type] = p.value; });
        return o;
    },
    /** Mốc 00:00 kế tiếp theo giờ Thái Bình Dương (có tính giờ mùa hè), tính bằng mili-giây UTC. */
    nextMidnightPT(now) {
        const p = this._ptParts(now);
        const wall = (q) => Date.UTC(+q.year, +q.month - 1, +q.day, +q.hour, +q.minute, +q.second);
        const target = Date.UTC(+p.year, +p.month - 1, +p.day + 1, 0, 0, 0);
        let guess = target - (wall(p) - Math.floor(now / 1000) * 1000);
        guess += target - wall(this._ptParts(guess)); // chỉnh lại nếu ngày đó đổi giờ mùa hè
        return guess;
    },
    /** Khóa "ngày" để đếm lượt miễn phí: theo ngày Thái Bình Dương nếu AI có hạn mức theo ngày PT, ngược lại theo ngày máy. */
    _freeDayKey(provider, now) {
        const r = this.freeRule(provider);
        if (r && r.kinds.day && r.kinds.day.reset === 'daily-pt') { const p = this._ptParts(now); return `${p.year}-${p.month}-${p.day}`; }
        const d = new Date(now);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    },
    /** Khóa theo dõi: giới hạn tính riêng từng mô hình. */
    freeKey(provider, model, keyId) {
        return `${provider}|${model || '*'}${keyId && keyId !== 'free' ? '|' + keyId : ''}`;
    },
    /** Mốc phục hồi (mili-giây) của một kiểu giới hạn. info.retryMs = thời gian chờ nhà cung cấp báo (nếu có). */
    computeReset(provider, kind, info, now = Date.now()) {
        const kr = this.kindRule(provider, kind);
        if (kr.reset === 'daily-pt') return this.nextMidnightPT(now);
        const ms = info && info.retryMs > 0 ? info.retryMs : (kr.defaultSec || 900) * 1000;
        return now + ms + 1000;
    },
    /** Trạng thái hạn mức miễn phí của (AI, mô hình): { exhausted, resetAt, kind, calls }. Tự gỡ "hết" khi đã tới giờ phục hồi. */
    getFreeState(provider, model, now = Date.now(), keyId) {
        const all = DataManager.getSettings().aiFreeState || {};
        const k = this.freeKey(provider, model, keyId);
        const st = all[k] || {};
        const calls = st.day === this._freeDayKey(provider, now) ? (st.calls || 0) : 0;
        if (st.resetAt && now < st.resetAt) return { exhausted: true, resetAt: st.resetAt, kind: st.kind || 'unknown', exhaustedAt: st.exhaustedAt || null, calls, model, keyId: keyId || 'free' };
        if (st.resetAt) { // đã tới giờ phục hồi -> dùng lại API miễn phí
            DataManager.saveSettings({ aiFreeState: Object.assign({}, all, { [k]: { day: st.day, calls: st.day === this._freeDayKey(provider, now) ? (st.calls || 0) : 0 } }) });
        }
        return { exhausted: false, resetAt: null, kind: null, calls, model, keyId: keyId || 'free' };
    },
    /** Mọi mô hình đã theo dõi của một AI: [{ model, exhausted, resetAt, kind, calls }]. */
    freeStatesOf(provider, now = Date.now()) {
        const all = DataManager.getSettings().aiFreeState || {};
        return Object.keys(all).filter(k => k.startsWith(provider + '|')).map(k => {
            const [model, keyId] = k.slice(provider.length + 1).split('|');
            return this.getFreeState(provider, model, now, keyId);
        });
    },
    /**
     * Hạn mức miễn phí gộp của (AI, mô hình) qua TẤT CẢ key miễn phí đang bật (mỗi key có hạn mức riêng):
     * { keys:[{key, state}], available:[key chưa hết], allExhausted, earliest: trạng thái phục hồi sớm nhất }.
     */
    freePool(provider, model, now = Date.now()) {
        const keys = this.activeKeys(provider, false).map((k, idx) => ({ key: k, state: this.getFreeState(provider, model, now, k.id), idx }));
        // Xoay vòng đều tải giữa nhiều key miễn phí: ưu tiên key có ít lượt gọi nhất trong ngày để nhân bội hạn mức RPM/RPD.
        const available = keys
            .filter(x => !x.state.exhausted)
            .sort((a, b) => ((a.state.calls || 0) - (b.state.calls || 0)) || (a.idx - b.idx))
            .map(x => x.key);
        const blocked = keys.filter(x => x.state.exhausted).map(x => x.state);
        // Chỉ khi mọi key đều hết thì mới cần "phục hồi sớm nhất"; ưu tiên loại giới hạn theo ngày (nặng hơn) làm đại diện nếu có.
        const earliest = blocked.slice().sort((a, b) => a.resetAt - b.resetAt)[0] || null;
        return { keys, available, allExhausted: keys.length > 0 && available.length === 0, earliest };
    },
    /** Tìm một mô hình MIỄN PHÍ khác (cùng AI, phù hợp tác vụ) vẫn còn hạn mức miễn phí để gợi ý chuyển nhanh khi mô hình hiện tại hết hạn mức. */
    alternateFreeModel(task, provider, currentModel, now = Date.now()) {
        const def = this.TASKS.find(t => t.id === task) || { vision: false };
        if (!this.PROVIDERS[provider] || !this.PROVIDERS[provider].freeSlot) return null;
        if (!this.activeKeys(provider, false).length) return null;
        const candidates = this.getModelsOf(provider, def.vision)
            .filter(m => !m.paid && m.id !== currentModel && this.isStableRelease(m.id));
        const usable = candidates.filter(m => !this.freePool(provider, m.id, now).allExhausted);
        return this.newest(usable) || usable[0] || null;
    },
    /** Ghi nhận API miễn phí vừa hết hạn mức của (AI, mô hình) và tính mốc phục hồi theo đúng kiểu giới hạn. */
    markFreeExhausted(provider, model, info, now = Date.now(), keyId) {
        const kind = (info && info.kind) || 'unknown';
        const resetAt = this.computeReset(provider, kind, info, now);
        const all = Object.assign({}, DataManager.getSettings().aiFreeState);
        const k = this.freeKey(provider, model, keyId);
        const prev = all[k] || {};
        const day = this._freeDayKey(provider, now);
        all[k] = { day, calls: prev.day === day ? (prev.calls || 0) : 0, exhaustedAt: now, resetAt, kind };
        DataManager.saveSettings({ aiFreeState: all });
        return { resetAt, kind };
    },
    recordFreeUse(provider, model, now = Date.now(), keyId) {
        const all = Object.assign({}, DataManager.getSettings().aiFreeState);
        const k = this.freeKey(provider, model, keyId);
        const prev = all[k] || {};
        const day = this._freeDayKey(provider, now);
        all[k] = Object.assign({}, prev, { day, calls: (prev.day === day ? (prev.calls || 0) : 0) + 1 });
        DataManager.saveSettings({ aiFreeState: all });
    },
    /** "14:00 ngày 25/11 (còn 5 giờ 3 phút)" */
    formatReset(resetAt, now = Date.now()) {
        const d = new Date(resetAt);
        const pad = (n) => String(n).padStart(2, '0');
        const mins = Math.max(0, Math.ceil((resetAt - now) / 60000));
        const left = mins >= 60 ? `${Math.floor(mins / 60)} giờ ${mins % 60} phút` : `${mins} phút`;
        return `${pad(d.getHours())}:${pad(d.getMinutes())} ngày ${pad(d.getDate())}/${pad(d.getMonth() + 1)} (còn ${left})`;
    },
    /** "14:00 ngày 25/11" (không kèm thời gian còn lại — dùng cùng đồng hồ đếm ngược). */
    formatResetAt(resetAt) {
        const d = new Date(resetAt);
        const pad = (n) => String(n).padStart(2, '0');
        return `${pad(d.getHours())}:${pad(d.getMinutes())} ngày ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
    },
    /** "HH:MM:SS" cho đồng hồ đếm ngược. */
    formatCountdown(ms) {
        const t = Math.max(0, Math.ceil(ms / 1000));
        const pad = (n) => String(n).padStart(2, '0');
        return `${pad(Math.floor(t / 3600))}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}`;
    },
    /** "14:00 25/11" — gọn, dùng trong nhãn ô chọn. */
    formatResetShort(resetAt) {
        const d = new Date(resetAt);
        const pad = (n) => String(n).padStart(2, '0');
        return `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
    },
    /** API trả phí của AI này có dùng được không (có key trả phí và chưa chạm/chưa bị đóng hạn mức trần)? */
    paidUsable(provider) {
        return !!this.getKeys(provider).paid && !this.isCapReached(provider);
    },
    /**
     * AI + mô hình này có đang bị chặn vì hạn mức không? { ok, note }.
     * ok=false: app sẽ không gọi AI này (hết hạn mức miễn phí mà không có trả phí dùng được, chưa đặt/đã chạm hạn mức trần).
     */
    availability(provider, model) {
        const k = this.getKeys(provider);
        const prov = this.PROVIDERS[provider];
        if (!k.free && !k.paid) return { ok: true, note: '' };
        if (prov.freeSlot && k.free) {
            const pool = this.freePool(provider, model);
            if (pool.allExhausted) {
                const st = pool.earliest;
                if (this.paidUsable(provider)) return { ok: true, note: 'hết hạn mức miễn phí — sẽ hỏi dùng trả phí' };
                return { ok: false, note: `hết hạn mức, dùng lại lúc ${this.formatResetShort(st.resetAt)}` };
            }
            return { ok: true, note: '' };
        }
        if (this.isCapReached(provider)) return { ok: false, note: this.getCap(provider) <= 0 ? 'chưa đặt hạn mức trần' : 'đã chạm hạn mức trần' };
        return { ok: true, note: '' };
    },
    /** Câu mô tả rõ API NÀO hết hạn mức, kiểu giới hạn gì, bao giờ phục hồi. */
    freeExhaustedMessage(provider, model, st) {
        const prov = this.PROVIDERS[provider];
        const label = this.kindRule(provider, st.kind).label;
        return `API MIỄN PHÍ của ${prov.name}${model ? ` (mô hình ${this.modelLabel(provider, model)})` : ''} đã hết ${label}. Phục hồi lúc ${this.formatReset(st.resetAt)}.`;
    },
    /**
     * Lỗi "AI tạm dừng vì hết hạn mức miễn phí". reason: 'nopaid' (không có API trả phí dùng được) | 'declined' (người dùng từ chối trả phí) | 'short' (giới hạn ngắn hạn theo phút).
     * e.notice mang dữ liệu để hiện thông báo có đồng hồ đếm ngược.
     */
    pausedError(provider, model, st, reason) {
        const prov = this.PROVIDERS[provider];
        const base = this.freeExhaustedMessage(provider, model, st);
        const tail = reason === 'paidoff'
            ? ` API trả phí của ${prov.short} đang TẮT nên app tạm dừng ${prov.short} tới lúc đó, rồi tự dùng lại API miễn phí. Muốn dùng tiếp ngay, hãy bật lại công tắc API trả phí trong Cài đặt > Trí tuệ nhân tạo.`
            : reason === 'declined'
            ? ` Bạn đã từ chối dùng API trả phí nên app tạm dừng ${prov.short} tới lúc đó, rồi tự dùng lại API miễn phí.`
            : reason === 'short'
                ? ' Đây là giới hạn ngắn hạn: app tạm chờ rồi tự thử lại, không cần dùng API trả phí.'
                : ` Chưa có API trả phí dùng được nên app tạm dừng ${prov.short} tới lúc đó, rồi tự dùng lại. Muốn dùng tiếp ngay, hãy thêm API Key trả phí và đặt hạn mức trần trong Cài đặt > Trí tuệ nhân tạo.`;
        const e = new Error(base + tail);
        e.isPaused = true;
        e.isDeclined = reason === 'declined';
        e.resumeAt = st.resetAt;
        e.notice = { tone: 'free', provider, model, kind: st.kind, resetAt: st.resetAt, reason };
        return e;
    },

    // ---------------------------------------------------------------- Xác nhận dùng API trả phí (theo từng AI + mô hình)
    // _approved[khóa]: mốc phục hồi mà người dùng đã đồng ý dùng trả phí tới đó (lý do 'quota') hoặc 'session' (lý do 'model').
    // _declined[khóa]: mốc phục hồi mà người dùng đã từ chối -> không hỏi lại cho tới lúc đó.
    // Chỉ lưu trong bộ nhớ: mở app lần sau sẽ hỏi lại.
    _approved: {},
    _declined: {},
    resetApprovals() {
        this._approved = {};
        this._declined = {};
        this._pending = {};
        this.sessionApproved = false;
    },
    /** Cho phép dùng API trả phí của AI/mô hình này tới khi hạn mức miễn phí phục hồi (nút bấm sau khi đã từ chối). */
    allowPaidUntilReset(provider, model) {
        const pool = this.freePool(provider, model);
        if (pool.allExhausted) { const ak = this.freeKey(provider, model); this._approved[ak] = pool.earliest.resetAt; delete this._declined[ak]; }
    },
    async authorizePaid(info) {
        const p = info.provider;
        if (this.isCapReached(p)) throw this.capError(p);
        if (this.sessionApproved) return;
        const ak = this.freeKey(p, info.model);
        const isQuota = info.reason === 'quota' && info.resetAt;
        if (isQuota) {
            if (this._approved[ak] === info.resetAt) return;
        } else if (this._approved[ak] === 'session') {
            return;
        }
        this._pending = this._pending || {};
        const pk = ak + '|' + (isQuota ? info.resetAt : 'model');
        if (!this._pending[pk]) {
            this._pending[pk] = this._askPaidConsent(info).finally(() => { delete this._pending[pk]; });
        }
        const ok = await this._pending[pk];
        if (!ok) {
            const e = new Error('Bạn chưa đồng ý dùng API trả phí. Thao tác đang làm đã được hủy.');
            e.isDeclined = true;
            throw e;
        }
        this._approved[ak] = isQuota ? info.resetAt : 'session';
        if (this.isCapReached(p)) throw this.capError(p);
    },
    /**
     * Hộp thoại xin đồng ý dùng API trả phí. Ghi RÕ: tác vụ nào, AI nào, mô hình nào, key trả phí nào, chi phí tháng này.
     * info: { provider, model, reason, resetAt, kind, providerName, modelLabel, taskLabel?, keyLabel? }
     */
    _askPaidConsent(info) {
        return new Promise(resolve => {
            const sp = this.getSpend(info.provider);
            const cap = this.getCap(info.provider);
            const overlay = document.createElement('div');
            overlay.className = 'modal-overlay';
            overlay.style.zIndex = '10050';
            overlay.setAttribute('role', 'alertdialog');
            overlay.setAttribute('aria-modal', 'true');
            const box = document.createElement('div');
            box.className = 'modal-content neumorphic-modal ai-consent-box';
            box.style.maxWidth = '440px';
            const h = document.createElement('h3');
            h.style.cssText = 'margin:0 0 10px;color:var(--primary-blue);';
            h.textContent = '💳 Cần dùng API trả phí';

            // Bảng tóm tắt: việc gì · AI nào · mô hình nào · key nào
            const prov = this.PROVIDERS[info.provider];
            const card = document.createElement('div');
            card.className = 'ai-consent-card';
            card.style.borderLeftColor = prov ? prov.color : '#2563eb';
            const addRow = (label, value, badge) => {
                const r = document.createElement('div');
                r.className = 'ai-consent-row';
                const l = document.createElement('span');
                l.className = 'ai-consent-label';
                l.textContent = label;
                const v = document.createElement('span');
                v.className = 'ai-consent-value';
                v.textContent = value;
                if (badge) {
                    const b = document.createElement('span');
                    b.className = 'ai-badge ai-badge-paid';
                    b.textContent = badge;
                    v.append(' ', b);
                }
                r.append(l, v);
                card.appendChild(r);
            };
            if (info.taskLabel) addRow('Tác vụ', info.taskLabel);
            addRow('AI', info.providerName);
            addRow('Mô hình', info.modelLabel, 'Trả phí');
            if (info.keyLabel) addRow('API Key', info.keyLabel);
            addRow('Tháng này', `đã dùng ước tính $${sp.usd.toFixed(2)} / trần $${cap.toFixed(2)}`);

            const p1 = document.createElement('p');
            p1.style.cssText = 'font-size:14px;line-height:1.5;margin:10px 0 8px;';
            if (info.reason === 'quota') {
                p1.textContent = `API MIỄN PHÍ của ${info.providerName} đã hết ${this.kindRule(info.provider, info.kind || 'day').label}. Hạn mức miễn phí sẽ phục hồi lúc ${this.formatReset(info.resetAt)}. Bạn có đồng ý chuyển sang API TRẢ PHÍ để hoàn tất tác vụ đang làm không?`;
            } else if (info.reason === 'overload') {
                p1.textContent = `Máy chủ MIỄN PHÍ của ${info.providerName} hiện đang quá tải tạm thời (503 High Demand). Bạn có đồng ý chuyển sang API TRẢ PHÍ để hoàn tất tác vụ đang làm không?`;
            } else if (info.reason === 'timeout') {
                p1.textContent = `API MIỄN PHÍ của ${info.providerName} phản hồi quá chậm nên chưa tạo xong báo cáo. Đây chưa phải thông báo hết hạn mức. Bạn có đồng ý chuyển sang API TRẢ PHÍ để hoàn tất tác vụ đang làm không?`;
            } else if (info.reason === 'freeoff') {
                p1.textContent = `API MIỄN PHÍ của ${info.providerName} đang TẮT. Tác vụ này sẽ dùng API TRẢ PHÍ. Bạn có đồng ý không?`;
            } else {
                p1.textContent = `Mô hình "${info.modelLabel}" chỉ có ở API trả phí, nên tác vụ này sẽ tính phí. Bạn có đồng ý không?`;
            }
            const p2 = document.createElement('p');
            p2.style.cssText = 'font-size:13px;color:var(--text-muted);line-height:1.5;margin:0 0 14px;';
            p2.textContent = info.reason === 'quota'
                ? 'Nếu đồng ý, app dùng API trả phí để làm tiếp tác vụ này, rồi tự chuyển về API miễn phí khi hạn mức phục hồi. Nếu không đồng ý, thao tác bị hủy và quay về màn hình chính.'
                : 'Nếu đồng ý, app dùng API trả phí để hoàn tất tác vụ đang làm. Nếu không đồng ý, thao tác bị hủy và quay về màn hình chính.';
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;';
            const no = document.createElement('button');
            no.type = 'button'; no.className = 'secondary-btn neumorphic-btn'; no.textContent = 'Không đồng ý';
            const yes = document.createElement('button');
            yes.type = 'button'; yes.className = 'primary-btn neumorphic-btn'; yes.textContent = 'Đồng ý dùng';
            const done = (val) => {
                overlay.remove();
                resolve(val);
            };
            no.addEventListener('click', () => done(false));
            yes.addEventListener('click', () => done(true));
            row.append(no, yes);
            box.append(h, card, p1, p2, row);
            overlay.appendChild(box);
            document.body.appendChild(overlay);
            yes.focus();
        });
    }
};
