/**
 * AISettingsUI — giao diện "Cài đặt Trí tuệ nhân tạo": chọn quốc gia -> chỉ hiện các AI phù hợp,
 * 2 ô API Key (miễn phí / trả phí) cho mỗi AI, mô hình theo từng tác vụ (Tự động hoặc chọn tay),
 * và hạn mức trần chi phí API trả phí. Logic chính sách nằm ở js/ai-policy.js.
 */
const AISettingsUI = {
    _expanded: {}, // AI nào được người dùng mở/thu gọn thủ công (mặc định: AI đang tắt thì thu gọn)
    draftKeys: {}, // khóa đã gõ nhưng chưa lưu (giữ lại khi đổi quốc gia qua lại)
    _bound: false,

    init() {
        if (this._bound) return;
        this._bound = true;
        document.getElementById('input-ai-region')?.addEventListener('change', () => {
            this.captureKeys();
            this.renderHint();
            this.renderKeys();
            this.renderTasks(this.collectTasks());
        });
    },

    /** Dựng lại toàn bộ khu vực cài đặt AI từ dữ liệu đã lưu (gọi mỗi lần mở Cài đặt). */
    render() {
        this.draftKeys = {};
        this._expanded = {};
        const region = document.getElementById('input-ai-region');
        if (region) region.value = AIConfig.getRegion();
        this.renderHint();
        this.renderKeys();
        this.renderTasks(DataManager.getSettings().aiTasks || {});
    },

    currentRegion() {
        const el = document.getElementById('input-ai-region');
        return (el && el.value) || AIConfig.getRegion();
    },

    renderHint() {
        const el = document.getElementById('ai-region-hint');
        if (!el) return;
        el.textContent = AIConfig.getGroup(this.currentRegion()) === 'cn'
            ? 'Đang hiển thị AI của Trung Quốc (DeepSeek, Zhipu GLM). Các AI quốc tế được ẩn cho gọn.'
            : 'Mặc định dùng Google Gemini. AI của Trung Quốc được ẩn cho gọn.';
    },

    /** Các dòng key đang hiển thị của AI p (đọc từ giao diện; chưa dựng thì lấy từ dữ liệu đã lưu). */
    rowsOf(p) {
        const wrap = document.getElementById(`ai-keyrows-${p}`);
        if (!wrap) return AIConfig.keyList(p);
        return [...wrap.querySelectorAll('.ai-key-row')].map(r => ({
            id: r.dataset.keyId,
            key: r.querySelector('.ai-key-input').value.trim(),
            paid: r.querySelector('.ai-paid-tick input').checked,
            off: !r.querySelector('.ai-key-switch input').checked
        }));
    },

    captureKeys() {
        AIConfig.visibleProviders(this._renderedRegion).forEach(p => {
            if (!document.getElementById(`ai-keyrows-${p}`)) return;
            const c = document.getElementById(`ai-cap-${p}`);
            this.draftKeys[p] = { rows: this.rowsOf(p), cap: c ? c.value.trim() : undefined };
        });
    },

    /** Dòng key mặc định khi AI chưa có key nào: AI có gói miễn phí -> 1 ô miễn phí + 1 ô trả phí; AI chỉ trả phí -> 1 ô trả phí. */
    _blankRows(prov) {
        return prov.freeSlot
            ? [{ id: 'free', key: '', paid: false, off: false }, { id: 'paid', key: '', paid: true, off: false }]
            : [{ id: 'paid', key: '', paid: true, off: false }];
    },

    renderKeys() {
        const box = document.getElementById('ai-keys-container');
        if (!box) return;
        const region = this.currentRegion();
        this._renderedRegion = region;
        box.innerHTML = '';
        AIConfig.visibleProviders(region).forEach(p => {
            const prov = AIConfig.PROVIDERS[p];
            const draft = this.draftKeys[p] || {};
            const saved = AIConfig.keyList(p);
            const rows = (draft.rows && draft.rows.length ? draft.rows : saved).map(r => Object.assign({}, r));
            // Luôn có sẵn ít nhất 1 ô trống cho mỗi loại key mà AI này hỗ trợ (ô trống không được lưu)
            this._blankRows(prov).forEach(b => { if (!rows.some(r => r.paid === b.paid) && !rows.some(r => r.id === b.id)) rows.push(b); });

            const card = document.createElement('section');
            card.className = 'ai-provider-card';
            card.dataset.provider = p;
            card.style.setProperty('--pc', prov.color);

            // Đầu thẻ: tên AI + tóm tắt + công tắc BẬT/TẮT cả AI; bấm vào đầu thẻ để mở/thu gọn
            const head = document.createElement('div');
            head.className = 'ai-provider-head';
            head.setAttribute('role', 'button');
            head.tabIndex = 0;
            const titleBox = document.createElement('div');
            titleBox.className = 'ai-provider-titlebox';
            const dot = document.createElement('span');
            dot.className = 'ai-provider-dot';
            dot.textContent = prov.short.charAt(0);
            const tt = document.createElement('div');
            const title = document.createElement('div');
            title.className = 'ai-provider-title';
            title.textContent = prov.name;
            const sum = document.createElement('div');
            sum.className = 'ai-provider-sum';
            sum.id = `ai-keysum-${p}`;
            tt.append(title, sum);
            titleBox.append(dot, tt);
            const headRight = document.createElement('div');
            headRight.className = 'ai-provider-headright';
            const master = document.createElement('label');
            master.className = 'ai-key-switch';
            master.title = 'Bật/tắt dùng AI này (bật/tắt tất cả key của AI). AI đang tắt sẽ được thu gọn.';
            const mc = document.createElement('input');
            mc.type = 'checkbox';
            mc.id = `ai-master-${p}`;
            const mtrack = document.createElement('span');
            mtrack.className = 'ai-key-switch-track';
            const mtxt = document.createElement('span');
            mtxt.className = 'ai-key-switch-text';
            master.append(mc, mtrack, mtxt);
            const chev = document.createElement('span');
            chev.className = 'material-symbols-rounded ai-provider-chev';
            chev.textContent = 'expand_more';
            headRight.append(master, chev);
            head.append(titleBox, headRight);
            card.appendChild(head);

            const body = document.createElement('div');
            body.className = 'ai-provider-body';
            card.appendChild(body);
            const links = document.createElement('div');
            links.className = 'ai-provider-links';
            const a1 = document.createElement('a');
            a1.href = prov.keyUrl; a1.target = '_blank'; a1.rel = 'noopener noreferrer';
            a1.className = 'ai-link-getkey';
            a1.textContent = 'Lấy key ↗';
            const a2 = document.createElement('a');
            a2.href = '#'; a2.className = 'btn-create-key ai-link-guide'; a2.dataset.provider = p;
            a2.textContent = 'Hướng dẫn';
            links.append(a1, a2);
            body.appendChild(links);

            const hasActive = rows.some(r => r.key && !r.off);
            const setOpen = (open) => {
                this._expanded[p] = open;
                card.classList.toggle('is-collapsed', !open);
                head.setAttribute('aria-expanded', String(open));
            };
            setOpen(this._expanded[p] !== undefined ? this._expanded[p] : hasActive);
            const toggle = (e) => { if (e.target.closest('.ai-key-switch')) return; setOpen(card.classList.contains('is-collapsed')); };
            head.addEventListener('click', toggle);
            head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e); } });
            card._setOpen = setOpen;

            // Khối API Key: nhiều key, mỗi key có ô tick "Trả phí"
            const sec = document.createElement('div');
            sec.className = 'ai-section';
            const st = document.createElement('div');
            st.className = 'ai-section-title';
            st.textContent = 'API Key';
            const hint = document.createElement('div');
            hint.className = 'help-text ai-keys-hint';
            hint.textContent = prov.freeSlot
                ? 'Có thể nhập nhiều key. Key KHÔNG tick "Trả phí" dùng cho mô hình miễn phí (hết hạn mức thì tự chuyển sang key miễn phí kế tiếp). Key có tick "Trả phí" chỉ dùng cho yêu cầu trả phí, sau khi bạn đồng ý.'
                : 'AI này chỉ có API trả phí. Có thể nhập nhiều key; app dùng lần lượt, key nào bị giới hạn thì chuyển sang key kế tiếp.';
            const list = document.createElement('div');
            list.id = `ai-keyrows-${p}`;
            list.className = 'ai-keyrows';
            rows.forEach(r => list.appendChild(this.buildKeyRow(p, prov, r)));
            const add = document.createElement('button');
            add.type = 'button';
            add.className = 'secondary-btn neumorphic-btn ai-key-add';
            add.id = `ai-key-add-${p}`;
            add.innerHTML = '<span class="material-symbols-rounded" style="font-size:18px;">add</span> Thêm API Key';
            add.addEventListener('click', () => {
                const row = this.buildKeyRow(p, prov, { id: AIConfig.newKeyId(), key: '', paid: !prov.freeSlot, off: false });
                list.appendChild(row);
                this.refreshSummary(p);
                row.querySelector('.ai-key-input').focus();
            });
            sec.append(st, hint, list, add);
            body.appendChild(sec);
            body.appendChild(this.buildQuotaBox(p, prov, draft));
            body.appendChild(this.buildModelTools(p, prov));

            // Công tắc tổng của AI: tắt/bật tất cả key đã nhập
            mc.addEventListener('change', () => {
                const withKey = [...list.querySelectorAll('.ai-key-row')].filter(r => r.querySelector('.ai-key-input').value.trim());
                if (!withKey.length) {
                    mc.checked = false;
                    setOpen(true);
                    showToast(`Hãy nhập API Key của ${prov.short} trước.`, 'error');
                    list.querySelector('.ai-key-input')?.focus();
                    return;
                }
                withKey.forEach(r => {
                    const cb = r.querySelector('.ai-key-switch input');
                    if (cb.checked !== mc.checked) { cb._silent = true; cb.checked = mc.checked; cb.dispatchEvent(new Event('change')); }
                });
                setOpen(mc.checked);
                this.refreshSummary(p);
                showToast(`${mc.checked ? 'Đã BẬT' : 'Đã TẮT'} ${prov.short}.`, mc.checked ? 'success' : 'error');
            });
            box.appendChild(card);
            this.refreshSummary(p);
            this.renderModelList(p);
        });
    },

    /** Dòng tóm tắt số key dưới tên AI: "3 key · 2 miễn phí · 1 trả phí". */
    refreshSummary(p) {
        const el = document.getElementById(`ai-keysum-${p}`);
        if (!el) return;
        const rows = this.rowsOf(p).filter(r => r.key);
        const free = rows.filter(r => !r.paid).length;
        const paid = rows.filter(r => r.paid).length;
        const on = rows.some(r => !r.off);
        el.textContent = !rows.length ? 'Chưa có API Key · đang tắt' : `${on ? 'Đang bật' : 'Đang tắt'} · ${rows.length} key (${free} miễn phí, ${paid} trả phí)`;
        el.classList.toggle('ai-provider-sum-empty', !on);
        const mc = document.getElementById(`ai-master-${p}`);
        if (mc) { mc.checked = on; const t = mc.parentElement.querySelector('.ai-key-switch-text'); if (t) t.textContent = on ? 'Bật' : 'Tắt'; }
        const card = el.closest('.ai-provider-card');
        if (card) card.classList.toggle('is-off', !on);
    },

    /** Một dòng API Key: [công tắc Bật/Tắt] [ô nhập key] [☑ Trả phí] [xóa]. */
    buildKeyRow(p, prov, r) {
        const row = document.createElement('div');
        row.className = 'ai-key-row';
        row.dataset.keyId = r.id;

        const top = document.createElement('div');
        top.className = 'ai-key-line';
        const input = document.createElement('input');
        input.type = 'password';
        input.id = `ai-key-${p}-${r.id}`;
        input.className = 'neumorphic-input ai-key-input';
        input.placeholder = `API Key (${prov.placeholder})`;
        input.autocomplete = 'off';
        input.value = r.key || '';

        // Ô tick "Trả phí": key này là key TRẢ PHÍ (dùng cho yêu cầu trả phí). Không tick = key MIỄN PHÍ.
        const tick = document.createElement('label');
        tick.className = 'ai-paid-tick';
        tick.title = prov.freeSlot
            ? 'Tick = key TRẢ PHÍ (chỉ dùng cho yêu cầu trả phí, sau khi bạn đồng ý). Không tick = key MIỄN PHÍ (dùng cho mô hình miễn phí).'
            : 'AI này chỉ có API trả phí nên mọi key đều là key trả phí.';
        const pc = document.createElement('input');
        pc.type = 'checkbox';
        pc.id = `ai-key-${p}-${r.id}-paid`;
        pc.checked = prov.freeSlot ? !!r.paid : true;
        pc.disabled = !prov.freeSlot;
        const pt = document.createElement('span');
        pt.textContent = 'Trả phí';
        tick.append(pc, pt);
        top.append(input, tick);

        const bottom = document.createElement('div');
        bottom.className = 'ai-key-line ai-key-line-sub';
        const badge = document.createElement('span');
        badge.className = 'ai-badge';
        // Công tắc BẬT/TẮT riêng cho key này: tắt = app không dùng key (key vẫn được giữ lại)
        const sw = document.createElement('label');
        sw.className = 'ai-key-switch';
        sw.title = 'Bật/tắt dùng API Key này. Tắt = app tạm không dùng key (key vẫn được giữ), bật lại khi cần.';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.id = `ai-key-${p}-${r.id}-on`;
        cb.checked = !r.off;
        const track = document.createElement('span');
        track.className = 'ai-key-switch-track';
        const txt = document.createElement('span');
        txt.className = 'ai-key-switch-text';
        sw.append(cb, track, txt);
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'ai-key-del';
        del.title = 'Xóa key này (bấm Lưu để áp dụng)';
        del.setAttribute('aria-label', 'Xóa API Key');
        del.innerHTML = '<span class="material-symbols-rounded" style="font-size:18px;">delete</span>';
        bottom.append(badge, sw, del);
        row.append(top, bottom);

        const paint = () => {
            const paid = pc.checked;
            row.classList.toggle('is-paid', paid);
            row.classList.toggle('is-free', !paid);
            badge.className = `ai-badge ${paid ? 'ai-badge-paid' : 'ai-badge-free'}`;
            const hintTxt = AIConfig.keyHint(input.value.trim());
            badge.textContent = (paid ? 'Key trả phí' : 'Key miễn phí') + (hintTxt ? ` ${hintTxt}` : '');
            txt.textContent = cb.checked ? 'Bật' : 'Tắt';
            input.classList.toggle('ai-key-off', !cb.checked);
        };
        paint();
        input.addEventListener('input', () => { paint(); this.refreshSummary(p); this.renderQuotaStatus(p); });
        pc.addEventListener('change', () => { paint(); this.refreshSummary(p); this.renderQuotaStatus(p); });
        cb.addEventListener('change', () => {
            paint();
            // Công tắc là cơ chế an toàn nên lưu NGAY nếu key này đã được lưu từ trước
            if (AIConfig.keyById(p, r.id)) AIConfig.setKeyOffById(p, r.id, !cb.checked);
            this.renderQuotaStatus(p);
            this.renderTasks(this.collectTasks());
            this.refreshSummary(p);
            if (cb._silent) { cb._silent = false; return; }
            showToast(`${cb.checked ? 'Đã BẬT' : 'Đã TẮT'} API Key ${pc.checked ? 'trả phí' : 'miễn phí'} của ${prov.short}.`, cb.checked ? 'success' : 'error');
        });
        del.addEventListener('click', async () => {
            if (input.value.trim() && !(await window.showConfirm(`Xóa API Key này của ${prov.short}? (Bấm Lưu để áp dụng)`))) return;
            row.remove();
            this.refreshSummary(p);
            this.renderQuotaStatus(p);
        });
        return row;
    },

    /** Khung hạn mức của RIÊNG nhà cung cấp p: hạn mức miễn phí (nếu có) + hạn mức trần trả phí. */
    buildQuotaBox(p, prov, draft) {
        const box = document.createElement('div');
        box.id = `ai-quota-${p}`;
        box.className = 'ai-section ai-quota';
        const qt = document.createElement('div');
        qt.className = 'ai-section-title';
        qt.textContent = 'Hạn mức & chi phí';
        box.appendChild(qt);
        if (prov.freeSlot) {
            const free = document.createElement('div');
            free.id = `ai-free-${p}`;
            free.style.marginBottom = '8px';
            box.appendChild(free);
        }
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
        const lab = document.createElement('label');
        lab.setAttribute('for', `ai-cap-${p}`);
        lab.style.cssText = 'font-weight:600; white-space:nowrap;';
        lab.textContent = 'Hạn mức trần trả phí / tháng (USD)';
        const input = document.createElement('input');
        input.type = 'number'; input.id = `ai-cap-${p}`;
        input.className = 'neumorphic-input';
        input.min = '0'; input.step = '0.5'; input.inputMode = 'decimal';
        input.style.cssText = 'max-width:110px; padding:6px 10px;';
        input.placeholder = prov.freeSlot ? String(AIConfig.DEFAULT_CAP_USD) : 'bắt buộc > 0';
        if (draft && draft.cap !== undefined) input.value = draft.cap;
        else if (AIConfig.hasOwnCap(p)) input.value = String(AIConfig.getCap(p));
        else input.value = prov.freeSlot ? String(AIConfig.getCap(p)) : '';
        input.addEventListener('input', () => this.renderQuotaStatus(p));
        row.append(lab, input);
        box.appendChild(row);
        const hint = document.createElement('div');
        hint.className = 'help-text';
        hint.style.cssText = 'margin:4px 0 0;';
        hint.textContent = prov.freeSlot
            ? 'Nhập 0 nếu không muốn app dùng API trả phí của AI này. Hết hạn mức trần thì app dừng dùng API trả phí của AI này.'
            : 'AI này không có gói miễn phí: chưa nhập hoặc nhập 0 thì API bị đóng, không dùng được. Hết hạn mức trần thì app dừng dùng AI này.';
        box.appendChild(hint);
        const spend = document.createElement('div');
        spend.id = `ai-spend-text-${p}`;
        spend.style.marginTop = '6px';
        box.appendChild(spend);
        const barWrap = document.createElement('div');
        barWrap.style.cssText = 'height:7px; border-radius:4px; background:rgba(0,0,0,0.08); margin-top:5px; overflow:hidden;';
        const bar = document.createElement('div');
        bar.id = `ai-spend-bar-${p}`;
        bar.style.cssText = 'height:100%; width:0; background:#10b981; transition:width 0.3s;';
        barWrap.appendChild(bar);
        box.appendChild(barWrap);
        const btns = document.createElement('div');
        btns.style.cssText = 'display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;';
        const reset = document.createElement('button');
        reset.type = 'button'; reset.className = 'secondary-btn neumorphic-btn';
        reset.style.cssText = 'font-size:12px; padding:5px 10px;';
        reset.textContent = 'Đặt lại số đã dùng tháng này';
        reset.addEventListener('click', async () => {
            if (await window.showConfirm(`Đặt lại số tiền ước tính đã dùng của ${prov.short} trong tháng này về 0?`)) {
                AIConfig.resetSpend(p);
                this.renderQuotaStatus(p);
            }
        });
        const allow = document.createElement('button');
        allow.type = 'button'; allow.id = `ai-allow-paid-${p}`;
        allow.className = 'secondary-btn neumorphic-btn hidden';
        allow.style.cssText = 'font-size:12px; padding:5px 10px;';
        allow.textContent = 'Cho phép dùng API trả phí tới lúc hạn mức miễn phí phục hồi';
        btns.append(reset, allow);
        box.appendChild(btns);
        queueMicrotask(() => this.renderQuotaStatus(p));
        return box;
    },

    /** Mở Cài đặt, mở mục AI, cuộn tới đúng ô (hạn mức trần / key trả phí của một AI) và làm nổi bật. */
    focusField(inputId) {
        const modal = document.getElementById('modal-settings');
        if (modal && modal.classList.contains('hidden')) document.getElementById('btn-settings')?.click();
        const go = (tries) => {
            const el = document.getElementById(inputId);
            if (!el) { if (tries > 0) setTimeout(() => go(tries - 1), 120); return; }
            const card = el.closest('.ai-provider-card');
            if (card && card._setOpen) card._setOpen(true);
            let d = el.closest('details');
            while (d) { d.open = true; d = d.parentElement ? d.parentElement.closest('details') : null; }
            el.scrollIntoView({ block: 'center', behavior: 'smooth' });
            el.focus({ preventScroll: true });
            el.classList.add('quota-highlight');
            setTimeout(() => el.classList.remove('quota-highlight'), 3000);
        };
        setTimeout(() => go(8), 150);
    },

    /** Cuộn tới ô key (what='input') hoặc công tắc bật/tắt (what='on') của key trả phí/miễn phí đầu tiên của AI p; chưa có thì tới nút "Thêm API Key". */
    focusKeyRow(p, slot, what) {
        const wantPaid = slot === 'paid';
        const r = this.rowsOf(p).find(x => x.paid === wantPaid && (what === 'on' ? x.key : true));
        this.focusField(r ? `ai-key-${p}-${r.id}${what === 'on' ? '-on' : ''}` : `ai-key-add-${p}`);
    },

    /** Hạn mức trần đang hiệu lực theo ô nhập (chưa lưu): AI không có gói miễn phí để trống = 0 = đóng. */
    _capFromInput(p) {
        const el = document.getElementById(`ai-cap-${p}`);
        const raw = el ? el.value.trim() : '';
        if (raw === '') return AIConfig.PROVIDERS[p].freeSlot ? AIConfig.DEFAULT_CAP_USD : 0;
        const v = Number(raw);
        return Number.isFinite(v) && v >= 0 ? v : 0;
    },

    /** Cập nhật dòng trạng thái hạn mức miễn phí + mức dùng/trần trả phí của nhà cung cấp p. */
    renderQuotaStatus(p) {
        const prov = AIConfig.PROVIDERS[p];
        const now = Date.now();
        const rows = this.rowsOf(p).filter(r => r.key);
        const paidOff = !rows.some(r => r.paid && !r.off) && rows.some(r => r.paid && r.off);
        const paidKey = rows.some(r => r.paid && !r.off) ? 'x' : '';
        const freeRows = rows.filter(r => !r.paid && !r.off);
        const cap = this._capFromInput(p);
        const sp = AIConfig.getSpend(p);

        const free = document.getElementById(`ai-free-${p}`);
        const allow = document.getElementById(`ai-allow-paid-${p}`);
        if (allow) { allow.classList.add('hidden'); allow.onclick = null; }
        if (free) {
            free.dataset.provider = p;
            const rule = AIConfig.freeRule(p);
            const freeIds = new Set(freeRows.map(r => r.id));
            const states = AIConfig.freeStatesOf(p, now).filter(st => freeIds.has(st.keyId));
            const blocked = states.filter(st => st.exhausted);
            const totalCalls = states.reduce((n, st) => n + (st.calls || 0), 0);
            free.innerHTML = '';
            const line = document.createElement('div');
            line.style.fontWeight = '600';
            if (!freeRows.length) {
                line.style.color = 'var(--text-muted)';
                line.textContent = 'Chưa có API Key miễn phí đang bật. Key KHÔNG tick "Trả phí" sẽ là key miễn phí.';
            } else if (blocked.length) {
                line.style.color = '#b91c1c';
                line.textContent = `⛔ API MIỄN PHÍ đang hết hạn mức (${blocked.length} mục):`;
            } else {
                line.style.color = '#047857';
                line.textContent = `✅ API miễn phí còn dùng được · app đã ghi nhận ${totalCalls} lượt miễn phí hôm nay.`;
            }
            free.appendChild(line);
            blocked.forEach(st => {
                const row = document.createElement('div');
                row.style.cssText = 'margin:3px 0 0 4px;';
                const name = AIConfig.modelLabel(p, st.model);
                row.append(`• ${name}${freeRows.length > 1 ? ' · ' + AIConfig.keyLabel(p, st.keyId) : ''}: hết ${AIConfig.kindRule(p, st.kind).label} — phục hồi sau `);
                const cd = document.createElement('b');
                cd.className = 'quota-countdown-clock';
                cd.dataset.countdownTo = String(st.resetAt);
                cd.textContent = AIConfig.formatCountdown(st.resetAt - now);
                row.append(cd, ` (lúc ${AIConfig.formatResetAt(st.resetAt)})`);
                const mode = document.createElement('div');
                mode.style.cssText = 'margin-left:12px; color:var(--text-muted);';
                if (st.kind === 'minute') mode.textContent = 'Giới hạn ngắn hạn: app tự chờ rồi thử lại, không cần dùng API trả phí.';
                else if (paidOff) mode.textContent = 'API trả phí đang TẮT: app tạm dừng mô hình này tới lúc phục hồi rồi tự dùng lại. Bật công tắc API trả phí nếu muốn dùng tiếp ngay.';
                else if (!paidKey) mode.textContent = 'Chưa có API trả phí: app tạm dừng mô hình này tới lúc phục hồi rồi tự dùng lại.';
                else if (cap <= 0 || sp.usd >= cap) mode.textContent = 'API trả phí đang đóng (hạn mức trần = 0 hoặc đã chạm trần): app tạm dừng mô hình này tới lúc phục hồi.';
                else if (AIConfig._approved[AIConfig.freeKey(p, st.model)] === st.resetAt) mode.textContent = 'Đang dùng API trả phí theo sự đồng ý của bạn; tới giờ phục hồi app tự chuyển về API miễn phí.';
                else if (AIConfig._declined[AIConfig.freeKey(p, st.model)] === st.resetAt) {
                    mode.textContent = 'Bạn đã từ chối dùng API trả phí: app tạm dừng mô hình này tới lúc phục hồi.';
                    if (allow) {
                        allow.classList.remove('hidden');
                        allow.onclick = () => { AIConfig.allowPaidUntilReset(p, st.model); this.renderQuotaStatus(p); };
                    }
                } else mode.textContent = 'Khi cần dùng mô hình này, app sẽ hỏi bạn có đồng ý dùng API trả phí cho tới lúc phục hồi hay không.';
                free.append(row, mode);
            });
            if (rule) {
                const r = document.createElement('div');
                r.className = 'help-text';
                r.style.cssText = 'margin:4px 0 0;';
                r.textContent = rule.text;
                free.appendChild(r);
            }
            if (blocked.length) QuotaUI.startTicker();
        }

        const txt = document.getElementById(`ai-spend-text-${p}`);
        const bar = document.getElementById(`ai-spend-bar-${p}`);
        let pct = 0;
        if (txt) {
            if (cap <= 0) {
                txt.style.color = '#b91c1c';
                txt.textContent = prov.freeSlot
                    ? 'Hạn mức trần trả phí = 0: app không dùng API trả phí của AI này.'
                    : '⛔ Hết hạn mức API: chưa nhập hạn mức (hoặc = 0) nên API này đang đóng.';
                pct = 100;
            } else {
                const reached = sp.usd >= cap;
                txt.style.color = reached ? '#b91c1c' : '';
                txt.textContent = `Tháng ${sp.month}: đã dùng ước tính $${sp.usd.toFixed(2)} / trần $${cap.toFixed(2)} (${sp.calls || 0} lượt gọi trả phí).` + (reached ? ' ĐÃ CHẠM TRẦN — app không dùng API trả phí của AI này.' : '');
                pct = Math.min(100, (sp.usd / cap) * 100);
            }
        }
        if (bar) {
            bar.style.width = pct + '%';
            bar.style.background = pct >= 100 ? '#e11d48' : (pct >= 80 ? '#f59e0b' : '#10b981');
        }
    },

    /** Nút «Tải mô hình» + danh sách mô hình của RIÊNG nhà cung cấp p (đặt ngay dưới ô API Key của AI đó). */
    buildModelTools(p, prov) {
        const tools = document.createElement('div');
        tools.style.cssText = 'margin-top:10px;';
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; align-items:center; gap:10px; flex-wrap:wrap;';
        if (this.LISTABLE.includes(p)) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = `ai-load-models-${p}`;
            btn.className = 'secondary-btn neumorphic-btn';
            btn.style.cssText = 'padding:6px 12px; font-size:12.5px;';
            btn.dataset.helpTitle = `Tải mô hình ${prov.short}`;
            btn.dataset.helpDesc = `Kết nối tới ${prov.name} bằng API Key ở trên để tải danh sách các mô hình mới nhất mà key này dùng được.`;
            btn.innerHTML = '<span class="material-symbols-rounded" style="font-size:17px; margin-right:5px; vertical-align:text-bottom;">sync</span>Tải mô hình';
            btn.addEventListener('click', () => this.loadModels(p));
            row.appendChild(btn);
        } else {
            const note = document.createElement('span');
            note.className = 'help-text';
            note.style.margin = '0';
            note.textContent = `${prov.short} không có API liệt kê mô hình — dùng danh sách có sẵn bên dưới.`;
            row.appendChild(note);
        }
        const status = document.createElement('span');
        status.id = `ai-load-status-${p}`;
        status.style.cssText = 'font-size:12px; color:var(--text-muted);';
        row.appendChild(status);
        tools.appendChild(row);
        const list = document.createElement('details');
        list.id = `ai-models-${p}`;
        list.style.cssText = 'margin-top:8px;';
        tools.appendChild(list);
        return tools;
    },

    /** Vẽ danh sách mô hình của nhà cung cấp p (có sẵn + đã tải), mới nhất lên đầu. */
    renderModelList(p) {
        const box = document.getElementById(`ai-models-${p}`);
        if (!box) return;
        const prov = AIConfig.PROVIDERS[p];
        const st = DataManager.getSettings();
        const builtin = new Set(prov.models.map(m => m.id));
        const all = AIConfig.getModelsOf(p);
        const order = AIConfig.sortNewest(all.map(m => m.id));
        const byId = new Map(all.map(m => [m.id, m]));
        const at = (st.customModelsAt || {})[p];
        box.innerHTML = '';
        const sum = document.createElement('summary');
        sum.style.cssText = 'cursor:pointer; font-size:12.5px; font-weight:600; color:var(--text-muted);';
        const when = at ? ` · tải lúc ${new Date(at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}` : '';
        sum.textContent = `Mô hình của ${prov.short} (${all.length})${when}`;
        box.appendChild(sum);
        const ul = document.createElement('ul');
        ul.style.cssText = 'margin:6px 0 0; padding-left:18px; font-size:12.5px; line-height:1.7; max-height:220px; overflow:auto;';
        order.forEach(id => {
            const m = byId.get(id);
            const li = document.createElement('li');
            const name = document.createElement('b');
            name.textContent = m.label === id ? id : m.label;
            li.appendChild(name);
            if (m.label !== id) li.append(` (${id})`);
            const tag = document.createElement('span');
            tag.style.cssText = `margin-left:6px; font-size:11px; padding:1px 6px; border-radius:6px; ${m.paid ? 'background:rgba(245,158,11,0.18); color:#b45309;' : 'background:rgba(16,185,129,0.15); color:#047857;'}`;
            tag.textContent = m.paid ? 'trả phí' : 'miễn phí';
            li.appendChild(tag);
            if (!builtin.has(id)) {
                const nw = document.createElement('span');
                nw.style.cssText = 'margin-left:4px; font-size:11px; color:var(--primary-blue);';
                nw.textContent = 'đã tải';
                li.appendChild(nw);
            }
            ul.appendChild(li);
        });
        box.appendChild(ul);
    },

    collectTasks() {
        const out = {};
        AIConfig.TASKS.forEach(t => {
            const sel = document.getElementById(`ai-task-${t.id}`);
            if (sel) out[t.id] = sel.value;
        });
        return out;
    },

    /** Dòng "Đang dùng: AI · mô hình · loại" dưới ô chọn của một tác vụ. */
    paintTaskPlan(taskId, value) {
        const el = document.getElementById(`ai-task-plan-${taskId}`);
        if (!el) return;
        const plan = AIConfig.planFor(taskId, value, this.currentRegion());
        const prov = AIConfig.PROVIDERS[plan.provider];
        el.style.setProperty('--pc', prov.color);
        el.innerHTML = '';
        const lab = document.createElement('span');
        lab.className = 'ai-task-plan-label';
        lab.textContent = 'Sẽ dùng:';
        const who = document.createElement('b');
        who.textContent = `${prov.name} · ${AIConfig.modelLabel(plan.provider, plan.model)}`;
        const tag = document.createElement('span');
        tag.className = `ai-badge ${plan.paidOnly ? 'ai-badge-paid' : 'ai-badge-free'}`;
        tag.textContent = plan.paidOnly ? 'Trả phí' : 'Miễn phí';
        el.append(lab, who, tag);
        if (plan.paidOnly) {
            const n = document.createElement('div');
            n.className = 'ai-task-plan-note';
            n.textContent = 'Mỗi lần dùng, app sẽ hỏi bạn xác nhận (ghi rõ AI và mô hình) vì có tính phí.';
            el.appendChild(n);
        }
    },

    renderTasks(current) {
        const box = document.getElementById('ai-tasks-container');
        if (!box) return;
        const region = this.currentRegion();
        box.innerHTML = '';
        AIConfig.TASKS.forEach(t => {
            const group = document.createElement('div');
            group.className = 'ai-task-card';
            const label = document.createElement('label');
            label.setAttribute('for', `ai-task-${t.id}`);
            label.className = 'ai-task-title';
            label.textContent = t.label;
            const sel = document.createElement('select');
            sel.id = `ai-task-${t.id}`;
            sel.className = 'neumorphic-input';
            sel.style.fontWeight = '500';
            const choices = AIConfig.choicesFor(t.id, region);
            choices.forEach(c => {
                const o = document.createElement('option');
                o.value = c.value;
                o.textContent = c.label;
                sel.appendChild(o);
            });
            const want = current && current[t.id];
            sel.value = want && choices.some(c => c.value === want) ? want : 'auto';
            const plan = document.createElement('div');
            plan.id = `ai-task-plan-${t.id}`;
            plan.className = 'ai-task-plan';
            sel.addEventListener('change', () => this.paintTaskPlan(t.id, sel.value));
            group.append(label, sel, plan);
            box.appendChild(group);
            this.paintTaskPlan(t.id, sel.value);
        });
    },

    /** Gom giá trị đang nhập thành object để lưu vào cài đặt. */
    collect() {
        this.captureKeys();
        const patch = { aiRegion: this.currentRegion(), aiTasks: this.collectTasks() };
        const saved = DataManager.getSettings();
        const acc = { aiKeyList: saved.aiKeyList, aiKeyOff: saved.aiKeyOff };
        Object.keys(this.draftKeys).forEach(p => {
            const k = this.draftKeys[p];
            if (!AIConfig.PROVIDERS[p] || !k.rows) return;
            const pt = AIConfig.keyListPatch(p, k.rows, acc);
            Object.assign(acc, pt);
            Object.assign(patch, pt);
        });
        // Hạn mức trần trả phí RIÊNG từng AI: để trống = chưa đặt (AI không có gói miễn phí sẽ bị đóng), số >= 0 = đã đặt
        const caps = Object.assign({}, saved.aiCaps);
        Object.keys(this.draftKeys).forEach(p => {
            const raw = this.draftKeys[p].cap;
            if (raw === undefined || !AIConfig.PROVIDERS[p]) return;
            const v = parseFloat(raw);
            if (raw === '' || !Number.isFinite(v) || v < 0) delete caps[p];
            else caps[p] = Math.round(v * 100) / 100;
        });
        patch.aiCaps = caps;
        return patch;
    },

    // Nhà cung cấp có API liệt kê mô hình (Zhipu thì không).
    LISTABLE: ['gemini', 'openai', 'anthropic', 'deepseek'],

    /** Các key đang bật của nhà cung cấp p (theo ô đang gõ), không trùng. */
    _keysFor(p) {
        return [...new Set(this.rowsOf(p).filter(r => r.key && !r.off).map(r => r.key))];
    },

    /** Tải danh sách mô hình mới nhất mà key của RIÊNG nhà cung cấp p dùng được, lưu và hiện ngay dưới AI đó. */
    async loadModels(p) {
        const prov = AIConfig.PROVIDERS[p];
        const btn = document.getElementById(`ai-load-models-${p}`);
        const status = document.getElementById(`ai-load-status-${p}`);
        const say = (text, ok) => {
            if (status) { status.textContent = text; status.style.color = ok ? '#047857' : '#e11d48'; }
        };
        const keys = this._keysFor(p);
        if (!keys.length) {
            say('Hãy nhập API Key của AI này trước.', false);
            return;
        }
        const orig = btn ? btn.innerHTML : '';
        if (btn) { btn.disabled = true; btn.textContent = 'Đang tải...'; }
        say('', true);
        try {
            const found = new Set();
            let firstError = null;
            for (const key of keys) {
                try {
                    (await this._listModels(p, key)).forEach(id => found.add(id));
                } catch (e) {
                    firstError = firstError || e;
                }
            }
            if (!found.size) throw firstError || new Error('không có mô hình nào');
            const known = new Set(prov.models.map(m => m.id));
            const fresh = AIConfig.sortNewest([...found].filter(id => !known.has(id))).slice(0, 40);
            const custom = Object.assign({}, DataManager.getSettings().customModels, { [p]: fresh });
            const at = Object.assign({}, DataManager.getSettings().customModelsAt, { [p]: Date.now() });
            DataManager.saveSettings({ customModels: custom, customModelsAt: at });
            this.renderModelList(p);
            this.renderTasks(this.collectTasks());
            say(`Đã tải ${found.size} mô hình${firstError ? ' (một key bị lỗi: ' + firstError.message + ')' : ''}.`, true);
            showToast(`${prov.short}: đã tải ${found.size} mô hình`, 'success');
        } catch (e) {
            say(`Không tải được: ${e.message}`, false);
        } finally {
            if (btn) { btn.disabled = false; btn.innerHTML = orig; }
        }
    },

    /** Trả về danh sách id mô hình dùng được với key (đọc hết các trang). Lỗi thì ném Error có lý do ngắn. */
    async _listModels(provider, key) {
        const getJson = async (url, headers) => {
            let res;
            try {
                res = await fetch(url, { headers });
            } catch {
                throw new Error('không kết nối được mạng');
            }
            if (!res.ok) throw new Error(res.status === 401 || res.status === 403 || res.status === 400 ? 'API Key không hợp lệ hoặc chưa được cấp quyền' : `máy chủ trả lỗi ${res.status}`);
            return res.json();
        };
        if (provider === 'gemini') {
            const out = [];
            const deprecated = (typeof DataManager !== 'undefined' && Array.isArray(DataManager.DEPRECATED_GEMINI_MODELS))
                ? new Set(DataManager.DEPRECATED_GEMINI_MODELS)
                : new Set();
            let token = '';
            for (let page = 0; page < 10; page++) {
                const j = await getJson(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200${token ? '&pageToken=' + encodeURIComponent(token) : ''}`, { 'x-goog-api-key': key });
                (j.models || [])
                    .filter(m => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/.test(m.name) && !/embed|tts|image|live|audio|robotics|computer|learnlm|aqa|tuning|veo|imagen/i.test(m.name))
                    .forEach(m => {
                        const id = m.name.replace('models/', '');
                        if (!deprecated.has(id) && !/^gemini-[12]\./i.test(id)) out.push(id);
                    });
                token = j.nextPageToken || '';
                if (!token) break;
            }
            return out;
        }
        if (provider === 'openai') {
            const j = await getJson('https://api.openai.com/v1/models', { Authorization: `Bearer ${key}` });
            return (j.data || []).map(m => m.id)
                .filter(id => /^(gpt-|o1|o3|o4)/.test(id) && !/embed|audio|realtime|image|tts|transcribe|search|moderation|instruct/i.test(id));
        }
        if (provider === 'anthropic') {
            const j = await getJson('https://api.anthropic.com/v1/models?limit=1000', { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' });
            return (j.data || []).map(m => m.id).filter(id => /claude/.test(id));
        }
        if (provider === 'deepseek') {
            const j = await getJson('https://api.deepseek.com/models', { Authorization: `Bearer ${key}` });
            return (j.data || []).map(m => m.id);
        }
        throw new Error('nhà cung cấp này không có API liệt kê mô hình');
    }
};

/**
 * QuotaUI — thông báo hết hạn mức có ĐỒNG HỒ ĐẾM NGƯỢC tới lúc phục hồi, kèm nút dẫn tới đúng ô cài đặt.
 * Mọi phần tử có data-countdown-to="<mili-giây>" đều được cập nhật mỗi giây (cả trong Cài đặt).
 */
const QuotaUI = {
    _timer: null,

    startTicker() {
        if (!this._timer) this._timer = setInterval(() => this.tick(), 1000);
        this.tick();
    },

    tick() {
        const now = Date.now();
        const els = document.querySelectorAll('[data-countdown-to]');
        els.forEach(el => {
            const left = Number(el.dataset.countdownTo) - now;
            if (left > 0) {
                el.textContent = AIConfig.formatCountdown(left);
                return;
            }
            el.textContent = '00:00:00';
            el.removeAttribute('data-countdown-to');
            const notice = el.closest('.quota-notice');
            if (notice) this._markRecovered(notice);
            const status = el.closest('[data-provider]');
            if (status && typeof AISettingsUI !== 'undefined') AISettingsUI.renderQuotaStatus(status.dataset.provider);
        });
        if (!document.querySelector('[data-countdown-to]') && this._timer) {
            clearInterval(this._timer);
            this._timer = null;
        }
    },

    isShown(key) {
        return [...document.querySelectorAll('#quota-notice-container .quota-notice')].some(n => n.dataset.key === key && !n.classList.contains('quota-notice-recovered'));
    },

    _markRecovered(notice) {
        const box = notice.querySelector('.quota-countdown');
        if (box) box.textContent = '✅ Đã phục hồi — có thể dùng lại AI này.';
        notice.classList.add('quota-notice-recovered');
        setTimeout(() => notice.remove(), 8000);
    },

    /** spec: { key, tone: 'free'|'paid'|'cap', title, lines[], resetAt?, actions[{label, run?|url?}], note? } */
    show(spec) {
        let box = document.getElementById('quota-notice-container');
        if (!box) {
            box = document.createElement('div');
            box.id = 'quota-notice-container';
            box.setAttribute('aria-live', 'polite');
            document.body.appendChild(box);
        }
        box.querySelectorAll('.quota-notice').forEach(n => { if (n.dataset.key === spec.key) n.remove(); });
        const el = document.createElement('div');
        el.className = `quota-notice quota-notice-${spec.tone || 'free'}`;
        el.dataset.key = spec.key || '';
        el.setAttribute('role', 'alert');
        const close = document.createElement('button');
        close.type = 'button'; close.className = 'quota-notice-close'; close.setAttribute('aria-label', 'Đóng');
        close.textContent = '×';
        close.addEventListener('click', () => el.remove());
        const title = document.createElement('div');
        title.className = 'quota-notice-title';
        title.textContent = `⚠️ ${spec.title}`;
        el.append(close, title);
        (spec.lines || []).forEach(t => {
            const p = document.createElement('div');
            p.className = 'quota-notice-line';
            p.textContent = t;
            el.appendChild(p);
        });
        if (spec.resetAt) {
            const cd = document.createElement('div');
            cd.className = 'quota-countdown';
            cd.append('⏳ Phục hồi sau ');
            const clock = document.createElement('b');
            clock.className = 'quota-countdown-clock';
            clock.dataset.countdownTo = String(spec.resetAt);
            clock.textContent = AIConfig.formatCountdown(spec.resetAt - Date.now());
            cd.append(clock, ` (lúc ${AIConfig.formatResetAt(spec.resetAt)})`);
            el.appendChild(cd);
        }
        if (spec.note) {
            const n = document.createElement('div');
            n.className = 'quota-notice-note';
            n.textContent = spec.note;
            el.appendChild(n);
        }
        if ((spec.actions || []).length) {
            const row = document.createElement('div');
            row.className = 'quota-notice-actions';
            spec.actions.forEach(a => {
                const b = document.createElement(a.url ? 'a' : 'button');
                b.className = 'quota-notice-link';
                b.textContent = a.label;
                if (a.url) { b.href = a.url; b.target = '_blank'; b.rel = 'noopener noreferrer'; }
                else {
                    b.type = 'button';
                    b.addEventListener('click', () => { try { a.run(); } finally { if (!a.keep) el.remove(); } });
                }
                row.appendChild(b);
            });
            el.appendChild(row);
        }
        box.appendChild(el);
        if (spec.resetAt) this.startTicker();
    }
};
