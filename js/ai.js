/**
 * AIService — lớp bao (wrapper) gọi các nhà cung cấp AI (Google Gemini, OpenAI, Anthropic Claude)
 * để thực hiện OCR trích xuất dữ liệu từ ảnh/tài liệu y tế, tạo báo cáo tổng hợp, và tư vấn sức khỏe.
 *
 * LƯU Ý BẢO MẬT: Các API Key được gọi trực tiếp từ trình duyệt (client-side). Điều này phù hợp
 * với một ứng dụng cá nhân/gia đình chạy hoàn toàn cục bộ (không có backend), nhưng đồng nghĩa
 * là bất kỳ ai truy cập được thiết bị/trình duyệt này đều có thể đọc được các key đã lưu.
 * Không nên dùng chung thiết bị này với người không tin tưởng, và không nên triển khai kiến trúc
 * này cho một sản phẩm nhiều người dùng có backend dùng chung.
 */
const AIService = {
    // Thời gian chờ mặc định cho yêu cầu văn bản (120s). Báo cáo đánh giá dài trên API miễn phí thường cần hơn 50s.
    // Với yêu cầu có ảnh, tổng ngân sách thời gian của cả đợt co giãn theo số ảnh: 60s + 15s × số ảnh (4 ảnh = 120s, tối đa 240s).
    DEFAULT_TIMEOUT_MS: 120000,
    // Ngân sách riêng cho Bước 2 viết báo cáo: đủ cho 1 lần chờ dài và 1 lần đổi nhánh dự phòng, không bị cắt còn ~24s.
    REPORT_TIMEOUT_MS: 180000,
    // Bộ nhớ đệm ngắn hạn trong phiên (tối đa 30 kết quả tra cứu tĩnh) giúp tiết kiệm 100% token & hạn mức khi bấm xem lại cùng nội dung.
    _responseCache: new Map(),
    CACHE_MAX_ENTRIES: 30,

    _getCached(key) {
        if (!key || !this._responseCache.has(key)) return null;
        const val = this._responseCache.get(key);
        // Đưa lên cuối Map (LRU)
        this._responseCache.delete(key);
        this._responseCache.set(key, val);
        return val;
    },
    _setCached(key, val) {
        if (!key || !val) return;
        if (this._responseCache.has(key)) this._responseCache.delete(key);
        this._responseCache.set(key, val);
        if (this._responseCache.size > this.CACHE_MAX_ENTRIES) {
            const oldest = this._responseCache.keys().next().value;
            this._responseCache.delete(oldest);
        }
    },

    /** Tính tổng thời gian chờ tối đa (ms) cho 1 đợt gọi AI (bao gồm mọi lần thử lại, không bao giờ treo vượt ngưỡng này). */
    computeTimeoutMs(imageCount = 0) {
        const n = Math.max(0, Number(imageCount) || 0);
        if (n === 0) return this.DEFAULT_TIMEOUT_MS;
        return Math.min(240000, 60000 + n * 15000);
    },

    /** Thời gian chờ tối đa cho MỘT lần kết nối đơn lẻ (ngắn hơn tổng ngân sách để nếu kẹt mạng vẫn còn dư thời gian đổi sang nhánh dự phòng). */
    computeAttemptTimeoutMs(imageCount = 0) {
        const n = Math.max(0, Number(imageCount) || 0);
        if (n === 0) return 90000;
        return Math.min(85000, 40000 + n * 10000);
    },

    getLanguagePromptInstruction() {
        const lang = (typeof DataManager !== 'undefined' && DataManager.getLanguage) ? DataManager.getLanguage() : 'vi';
        if (lang === 'en') {
            return "\n\n[IMPORTANT LANGUAGE REQUIREMENT]: Please write the entire response in English. All explanations, headings, and recommendations must be in clear and natural English.";
        } else if (lang === 'ja') {
            return "\n\n[IMPORTANT LANGUAGE REQUIREMENT]: 回答はすべて自然な日本語で記述してください。すべての見出し、解説、アドバイスを日本語で出力してください。";
        } else if (lang === 'zh') {
            return "\n\n[IMPORTANT LANGUAGE REQUIREMENT]: 请务必全部使用简体中文回答。所有标题、分析说明和健康建议必须使用标准中文。";
        }
        return "";
    },

    /**
     * fetch() có kèm timeout tự động hủy request bằng AbortController.
     * @param {string} url
     * @param {RequestInit} options
     * @param {number} timeoutMs
     */
    _makeTimeoutError(timeoutMs, label = '') {
        const sec = Math.max(1, Math.round(timeoutMs / 1000));
        const who = label ? ` (${label})` : '';
        const te = new Error(`Yêu cầu tới máy chủ AI${who} đã hết thời gian chờ sau ${sec} giây. Có thể mạng/VPN đang chậm — bạn có thể bấm "Tiếp tục" để chạy tiếp phần chưa xong.`);
        te.isTimeout = true;
        return te;
    },

    /**
     * Thực thi fetch() (và tùy chọn đọc luôn body JSON/text) dưới cùng một đồng hồ giới hạn cứng (Promise.race + AbortController).
     * Khắc phục triệt để lỗi treo vô tận trên điện thoại khi máy chủ đã trả HTTP header nhưng kẹt luồng dữ liệu body giữa chừng.
     */
    async _fetchWithTimeout(url, options = {}, timeoutMs = this.DEFAULT_TIMEOUT_MS, externalSignal = null, label = '', readJson = false) {
        if (externalSignal && externalSignal.aborted) {
            const ce = new Error('Đã hủy phân tích AI.');
            ce.isCancelled = true;
            throw ce;
        }
        const effectiveMs = Math.max(200, Number(timeoutMs) || this.DEFAULT_TIMEOUT_MS);
        const controller = new AbortController();
        let timedOut = false;
        let timer = null;
        const onExternalAbort = () => controller.abort();
        if (externalSignal) externalSignal.addEventListener('abort', onExternalAbort, { once: true });

        const deadlinePromise = new Promise((_, reject) => {
            timer = setTimeout(() => {
                timedOut = true;
                try { controller.abort(); } catch (e) {}
                reject(this._makeTimeoutError(effectiveMs, label));
            }, effectiveMs);
        });
        const cancelPromise = externalSignal
            ? new Promise((_, reject) => {
                externalSignal.addEventListener('abort', () => {
                    const ce = new Error('Đã hủy phân tích AI.');
                    ce.isCancelled = true;
                    reject(ce);
                }, { once: true });
            })
            : null;

        const workPromise = (async () => {
            const response = await fetch(url, { ...options, signal: controller.signal });
            if (!readJson) return response;
            const data = await this._readApiJson(response);
            return { response, data };
        })();

        try {
            const racers = cancelPromise ? [workPromise, deadlinePromise, cancelPromise] : [workPromise, deadlinePromise];
            return await Promise.race(racers);
        } catch (err) {
            if ((err && err.isCancelled) || (externalSignal && externalSignal.aborted)) {
                const ce = new Error('Đã hủy phân tích AI.');
                ce.isCancelled = true;
                throw ce;
            }
            if ((err && err.isTimeout) || err?.name === 'AbortError' || timedOut) {
                throw (err && err.isTimeout) ? err : this._makeTimeoutError(effectiveMs, label);
            }
            if (err && /failed to fetch|networkerror|load failed/i.test(String(err.message || ''))) {
                const who = label ? ` (${label})` : '';
                const ne = new Error(`Không kết nối được tới máy chủ AI${who}: đường truyền mạng/VPN bị gián đoạn (Failed to fetch). Hãy kiểm tra Wi-Fi/5G hoặc tắt/đổi VPN rồi bấm "Tiếp tục".`);
                ne.isNetwork = true;
                throw ne;
            }
            throw err;
        } finally {
            if (timer) clearTimeout(timer);
            if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
        }
    },

    // Hệ số thời gian chờ giữa các lần thử lại. Bản chạy thật = 1. Kiểm thử tự đặt 0 để không phải chờ.
    RETRY_DELAY_SCALE: 1,
    // Giao diện quét hồ sơ gắn hàm này để hiện "đang tự thử lại" thay vì để người dùng tưởng máy bị treo.
    onRetry: null,

    _scaledDelay(ms) {
        const scale = Number(this.RETRY_DELAY_SCALE);
        if (!Number.isFinite(scale) || scale <= 0) return 0;
        return Math.round(ms * scale);
    },

    _emitRetry(info) {
        if (typeof this.onRetry !== 'function') return;
        try { this.onRetry(info); } catch (err) { console.warn('Không cập nhật được tiến độ thử lại AI:', err); }
    },

    _isTransientStatus(status) {
        return status === 408 || status === 500 || status === 502 || status === 503 || status === 504;
    },

    _retryAfterMs(response) {
        const raw = response && response.headers && typeof response.headers.get === 'function'
            ? response.headers.get('retry-after')
            : null;
        const sec = Number(raw);
        if (!Number.isFinite(sec) || sec <= 0) return 0;
        return Math.min(20000, Math.round(sec * 1000));
    },

    /** Đọc JSON từ phản hồi. Giữ tương thích với bản giả lập chỉ có json(); bản thật đọc text() để bắt được trang lỗi HTML của 502/503. */
    async _readApiJson(response) {
        if (response && typeof response.text === 'function') {
            const raw = await response.text();
            if (!raw || !String(raw).trim()) {
                if (response.ok) throw new Error('Máy chủ AI trả về phản hồi rỗng. Vui lòng thử lại.');
                return {};
            }
            try {
                return JSON.parse(raw);
            } catch (parseErr) {
                const pe = new Error(response.ok
                    ? 'Máy chủ AI trả về dữ liệu không đọc được. Vui lòng thử lại.'
                    : `Máy chủ AI trả về lỗi ${response.status}. Vui lòng thử lại.`);
                pe.httpStatus = response.status;
                pe.nonJson = true;
                if (!response.ok && this._isTransientStatus(response.status)) {
                    pe.isTransient = true;
                    pe.isOverload = response.status === 502 || response.status === 503 || response.status === 504;
                }
                throw pe;
            }
        }
        return await response.json();
    },

    _transientError(message, status, retryAfterMs) {
        const e = new Error(message);
        e.isTransient = true;
        e.isOverload = status === 502 || status === 503 || status === 504 || /high demand|overloaded|quá tải/i.test(message || '');
        e.httpStatus = status || 0;
        e.retryAfterMs = retryAfterMs || 0;
        return e;
    },

    _isRetryableCallError(error) {
        return !!(error && !error.isCancelled && !error.isQuota && (error.isOverload || error.isTransient || error.isNetwork || error.nonJson));
    },

    async _waitRetry(ms, signal) {
        if (!ms || ms <= 0) {
            if (signal && signal.aborted) {
                const ce = new Error('Đã hủy phân tích AI.');
                ce.isCancelled = true;
                throw ce;
            }
            return;
        }
        await new Promise((resolve, reject) => {
            if (signal && signal.aborted) {
                const ce = new Error('Đã hủy phân tích AI.');
                ce.isCancelled = true;
                return reject(ce);
            }
            const t = setTimeout(() => {
                if (signal) signal.removeEventListener('abort', onAbort);
                resolve();
            }, ms);
            const onAbort = () => {
                clearTimeout(t);
                const ce = new Error('Đã hủy phân tích AI.');
                ce.isCancelled = true;
                reject(ce);
            };
            if (signal) signal.addEventListener('abort', onAbort, { once: true });
        });
    },

    _retryWaitMs(attempt, retryAfterMs) {
        if (retryAfterMs > 0) return this._scaledDelay(Math.min(20000, Math.max(1000, retryAfterMs)));
        const table = [3000, 6000, 12000, 20000];
        return this._scaledDelay(table[Math.min(Math.max(attempt, 1) - 1, table.length - 1)]);
    },

    /** Thử lại các lỗi tạm thời (quá tải, 5xx, mất mạng) cho nhà cung cấp ngoài Gemini. */
    async _retryTransient(signal, label, fn, maxAttempts = 4) {
        let attempts = 0;
        while (attempts < maxAttempts) {
            try {
                return await fn();
            } catch (error) {
                if (error && error.isCancelled) throw error;
                attempts++;
                if (!this._isRetryableCallError(error) || attempts >= maxAttempts || (signal && signal.aborted)) throw error;
                const waitMs = this._retryWaitMs(attempts, error.retryAfterMs || 0);
                this._emitRetry({
                    attempt: attempts + 1,
                    max: maxAttempts,
                    waitMs,
                    label,
                    reason: error.isOverload ? `${label} đang quá tải` : `Kết nối tới ${label} bị gián đoạn`
                });
                console.warn(`${label} lỗi tạm thời. Thử lại sau ${waitMs}ms (lần ${attempts}/${maxAttempts}).`);
                await this._waitRetry(waitMs, signal);
            }
        }
    },

    // ======================================================================
    // ĐIỀU PHỐI AI THEO CHÍNH SÁCH (xem js/ai-policy.js)
    // ======================================================================

    /**
     * Chạy 1 tác vụ AI theo chính sách: dùng API MIỄN PHÍ trước; chỉ dùng API TRẢ PHÍ khi (a) hết hạn
     * mức miễn phí hoặc (b) mô hình đang chọn chỉ có ở bản trả phí — và khi đó phải được người dùng
     * xác nhận (1 lần/phiên) và chưa chạm hạn mức trần.
     * @param {string} task - 'ocr' | 'assessment' | 'search' | 'trend' | 'chat'
     * @param {(ctx:{provider:string,model:string,apiKey:string,tier:string,usage:?object})=>Promise<string>} fn
     */
    async _run(task, fn, runOpts = {}) {
        try {
            return await this._runInner(task, fn, runOpts);
        } catch (e) {
            if (e && e.isDeclined && typeof window.returnHomeAfterPaidDeclined === 'function') {
                window.returnHomeAfterPaidDeclined();
            } else if (e && !e.isCancelled && (e.isPaused || e.isCap || e.isKeyOff)) {
                this._notifyUnavailable(task, e);
            }
            throw e;
        }
    },

    /** Tất cả key cần dùng đều đang TẮT. */
    _keyOffError(provider, slot) {
        const prov = AIConfig.PROVIDERS[provider];
        const e = new Error(`API Key ${slot === 'paid' ? 'trả phí' : 'miễn phí'} của ${prov.name} đang TẮT (bạn đã tắt tạm thời) nên app không dùng AI này. Muốn dùng, hãy bật lại công tắc của key trong Cài đặt > Trí tuệ nhân tạo.`);
        e.isKeyOff = true;
        e.notice = { tone: 'keyoff', provider, slot };
        return e;
    },

    /** API TRẢ PHÍ bị nhà cung cấp giới hạn (hạn mức/tần suất của tài khoản trả phí). Khác với hạn mức trần do bạn đặt trong app. */
    _paidProviderLimitError(provider, model, cause) {
        const prov = AIConfig.PROVIDERS[provider];
        const info = cause.quotaInfo || {};
        const kind = info.kind || 'unknown';
        if (kind === 'billing') {
            const eb = new Error(`${prov.name} từ chối vì TÀI KHOẢN hết tiền/credit hoặc chưa thanh toán (mô hình ${AIConfig.modelLabel(provider, model)}). Lỗi này KHÔNG tự phục hồi sau vài phút và không liên quan hạn mức trần trong app: hãy nạp thêm tiền/kiểm tra thanh toán trên trang ${prov.short}. Nhà cung cấp báo: ${info.apiMessage || ''}`);
            eb.isPaused = true;
            eb.notice = { tone: 'paid-provider', provider, model, kind, apiMessage: info.apiMessage };
            return eb;
        }
        const resetAt = AIConfig.computeReset(provider, kind === 'unknown' ? 'minute' : kind, info);
        const label = AIConfig.kindRule(provider, kind).label;
        const e = new Error(`API TRẢ PHÍ của ${prov.name} (mô hình ${AIConfig.modelLabel(provider, model)}) bị nhà cung cấp giới hạn: ${label}. Thử lại lúc ${AIConfig.formatReset(resetAt)}. Đây là giới hạn của tài khoản ${prov.short}, không phải hạn mức trần trong app.${info.apiMessage ? ` Nhà cung cấp báo: ${info.apiMessage}` : ''} (Thời gian chờ là ước tính của app${info.retryMs ? ' theo nhà cung cấp' : ''}; nếu thử lại vẫn lỗi thì kiểm tra tài khoản/thanh toán.)`);
        e.isPaused = true;
        e.notice = { tone: 'paid-provider', provider, model, kind, resetAt, apiMessage: info.apiMessage };
        return e;
    },

    /** Dữ liệu hiển thị thông báo (tiêu đề, dòng chữ, đồng hồ đếm ngược, nút hành động) cho một lỗi hết hạn mức. */
    _noticeSpec(task, e) {
        const def = AIConfig.TASKS.find(t => t.id === task);
        const taskLabel = def ? def.label : task;
        const plan = AIConfig.resolve(task);
        const p = plan.provider;
        const prov = AIConfig.PROVIDERS[p];
        const n = e.notice || {};
        const modelName = AIConfig.modelLabel(p, n.model || plan.model);
        const goCap = { label: `Nâng hạn mức trần của ${prov.short}`, run: () => AISettingsUI.focusField(`ai-cap-${p}`) };
        if (e.isKeyOff) {
            const slot = n.slot || 'paid';
            return {
                key: `keyoff|${p}|${slot}`, tone: 'cap',
                title: `${prov.short}: API Key ${slot === 'paid' ? 'trả phí' : 'miễn phí'} đang TẮT`,
                lines: [`Công việc «${taskLabel}» cần ${prov.name} (${modelName}) nhưng key này đang được tắt tạm thời nên app không dùng.`],
                actions: [{ label: `Bật API Key ${slot === 'paid' ? 'trả phí' : 'miễn phí'} của ${prov.short}`, run: () => AISettingsUI.focusKeyRow(p, slot, 'on') }]
            };
        }
        if (e.isCap) {
            const closed = AIConfig.getCap(p) <= 0;
            return {
                key: `cap|${p}`, tone: 'cap',
                title: closed ? `${prov.short}: hết hạn mức API (chưa đặt hạn mức trần)` : `${prov.short}: API TRẢ PHÍ đã chạm hạn mức trần`,
                lines: [`Công việc «${taskLabel}» đang dùng ${prov.name} (${modelName}) nhưng app đã dừng AI này.`,
                    closed ? 'Muốn dùng tiếp: nhập hạn mức trần (USD/tháng) lớn hơn 0 cho AI này.' : `Đã dùng khoảng $${AIConfig.getSpend(p).usd.toFixed(2)} / trần $${AIConfig.getCap(p).toFixed(2)} tháng này. Muốn dùng tiếp: nâng hạn mức trần của ${prov.short}.`],
                actions: [goCap]
            };
        }
        if (n.tone === 'paid-provider' && n.kind === 'billing') {
            return {
                key: `paid|${p}|billing`, tone: 'paid',
                title: `${prov.short}: tài khoản hết tiền/credit hoặc chưa thanh toán`,
                lines: [`Công việc «${taskLabel}» (${modelName}) không chạy được. KHÔNG tự phục hồi theo thời gian và không phải hạn mức trần trong app.`, `${prov.short} báo: ${n.apiMessage || 'insufficient quota'}`],
                actions: [{ label: `Mở trang tài khoản ${prov.short}`, url: prov.keyUrl }]
            };
        }
        if (n.tone === 'paid-provider') {
            const rule = AIConfig.freeRule(p);
            return {
                key: `paid|${p}`, tone: 'paid', resetAt: n.resetAt,
                title: `${prov.short}: API TRẢ PHÍ bị nhà cung cấp giới hạn (${AIConfig.kindRule(p, n.kind).label})`,
                lines: [`Công việc «${taskLabel}» (${modelName}) tạm không chạy được. Đây là giới hạn của tài khoản ${prov.short}, không phải hạn mức trần trong app.`, ...(n.apiMessage ? [`${prov.short} báo: ${n.apiMessage}`] : [])],
                actions: rule && rule.docUrl ? [{ label: 'Xem/nâng giới hạn trên trang nhà cung cấp', url: rule.docUrl }] : []
            };
        }
        // API MIỄN PHÍ hết hạn mức
        const actions = [];
        const curModel = n.model || plan.model;
        const altFree = AIConfig.alternateFreeModel(task, p, curModel);
        if (altFree) {
            actions.push({
                label: `Dùng mô hình miễn phí khác (${AIConfig.modelLabel(p, altFree.id)})`,
                run: () => {
                    const tasks = Object.assign({}, DataManager.getSettings().aiTasks, { [task]: `${p}|${altFree.id}` });
                    DataManager.saveSettings({ aiTasks: tasks });
                    if (typeof AISettingsUI !== 'undefined') AISettingsUI.renderTasks(tasks);
                    if (typeof showToast === 'function') {
                        showToast(`Đã chuyển «${taskLabel}» sang ${AIConfig.modelLabel(p, altFree.id)} (miễn phí). Bạn có thể bấm thực hiện lại ngay!`, 'success', 5000);
                    }
                }
            });
        }
        if (n.reason === 'short' && AIConfig.paidUsable(p)) {
            actions.push({
                label: 'Dùng API trả phí ngay (không cần chờ)',
                run: () => {
                    AIConfig.allowPaidUntilReset(p, curModel);
                    if (typeof showToast === 'function') {
                        showToast(`Đã cho phép dùng tạm API trả phí của ${prov.short} tới khi hết giới hạn phút. Bấm "Tiếp tục" để chạy ngay!`, 'success', 5000);
                    }
                }
            });
        }
        if (n.reason === 'declined') actions.push({ label: 'Cho phép dùng API trả phí tới lúc phục hồi', run: () => AIConfig.allowPaidUntilReset(p, curModel) });
        if (n.reason === 'paidoff') actions.push({ label: `Bật API Key trả phí của ${prov.short}`, run: () => AISettingsUI.focusKeyRow(p, 'paid', 'on') });
        if (n.reason === 'nopaid') actions.push({ label: `Thêm API Key trả phí cho ${prov.short}`, run: () => AISettingsUI.focusKeyRow(p, 'paid', 'input') });
        if (n.reason !== 'short' && AIConfig.getKeys(p).paid && AIConfig.isCapReached(p)) actions.push(goCap);
        const rule = AIConfig.freeRule(p);
        return {
            key: `free|${p}|${n.model || plan.model}|${n.reason || ''}`, tone: 'free', resetAt: n.resetAt,
            title: `${prov.short}: API MIỄN PHÍ đã hết ${AIConfig.kindRule(p, n.kind).label}`,
            lines: [`Công việc «${taskLabel}» dùng mô hình ${modelName}.`, n.reason === 'short' ? 'Giới hạn ngắn hạn — app tự thử lại khi hết thời gian chờ.' : (n.reason === 'declined' ? 'Bạn đã từ chối dùng API trả phí nên AI này tạm dừng.' : (n.reason === 'paidoff' ? 'API trả phí đang TẮT nên AI này tạm dừng.' : 'Chưa có API trả phí dùng được nên AI này tạm dừng.'))],
            actions, note: rule ? rule.text : ''
        };
    },

    /** Khi tới công việc cần AI mà AI đó hết hạn mức: hiện thông báo có đồng hồ đếm ngược / hướng dẫn nâng hạn mức. */
    _notifyUnavailable(task, e) {
        const spec = this._noticeSpec(task, e);
        if (typeof QuotaUI !== 'undefined') {
            if (QuotaUI.isShown(spec.key)) return; // đúng thông báo này đang hiện: không hiện lặp
            QuotaUI.show(spec);
        }
        else if (typeof showToast === 'function') showToast(`⚠️ ${spec.title}. ${e.message}`, 'error', 9000);
    },

    async _runInner(task, fn, runOpts = {}) {
        const signal = runOpts.signal || null;
        const checkCancelled = () => {
            if (signal && signal.aborted) {
                const ce = new Error('Đã hủy phân tích AI.');
                ce.isCancelled = true;
                throw ce;
            }
        };
        checkCancelled();
        const plan = AIConfig.resolve(task);
        const p = plan.provider;
        const prov = AIConfig.PROVIDERS[p];
        const all = AIConfig.keyList(p); // gồm cả key đang tắt
        const freeKeys = AIConfig.activeKeys(p, false);
        const paidKeys = AIConfig.activeKeys(p, true);
        const rawFree = all.some(k => !k.paid);
        const rawPaid = all.some(k => k.paid);
        const modelLabel = AIConfig.modelLabel(p, plan.model);
        const taskDef = AIConfig.TASKS.find(t => t.id === task);
        const timeoutMs = runOpts.timeoutMs || this.DEFAULT_TIMEOUT_MS;
        const mk = (tier, k, budgetMs = timeoutMs) => ({
            provider: p, model: plan.model, apiKey: k.key, keyId: k.id, tier,
            usage: null, signal, timeoutMs: budgetMs, deadlineAt: Date.now() + budgetMs,
            finishReason: null, truncated: false
        });
        let reason = 'model';
        let resetAt = null;
        let kind = null;

        if (!plan.paidOnly && freeKeys.length) {
            // Thử lần lượt các key MIỄN PHÍ còn hạn mức (ưu tiên key ít dùng nhất trong ngày); key nào hết thì chuyển key kế tiếp.
            let pool = AIConfig.freePool(p, plan.model);
            let overloadError = null;
            for (let idx = 0; idx < pool.available.length; idx++) {
                const k = pool.available[idx];
                const isLastFreeKey = idx === pool.available.length - 1;
                checkCancelled();
                try {
                    const out = await fn(mk('free', k));
                    AIConfig.recordFreeUse(p, plan.model, Date.now(), k.id);
                    return out;
                } catch (e) {
                    if (e && e.isCancelled) throw e;
                    // Nếu nhánh miễn phí bị quá tải máy chủ (503 High Demand) sau khi đã thử lại & thử model dự phòng:
                    // nếu còn key miễn phí khác thì thử tiếp, nếu hết mà có key trả phí khả dụng thì xin phép chuyển sang nhánh trả phí ưu tiên.
                    if (e && e.isOverload) {
                        overloadError = e;
                        if (!isLastFreeKey) continue;
                        if (paidKeys.length && AIConfig.paidUsable(p)) {
                            reason = 'overload';
                            break;
                        }
                        throw e;
                    }
                    // Hết giờ trên API miễn phí: Google chưa kịp báo hết hạn mức, nhưng nhánh miễn phí không hoàn tất được.
                    // Nếu có API trả phí dùng được thì hỏi chuyển sang để làm tiếp tác vụ đang chạy.
                    if (e && e.isTimeout) {
                        overloadError = e;
                        if (!isLastFreeKey) continue;
                        if (paidKeys.length && AIConfig.paidUsable(p)) {
                            reason = 'timeout';
                            break;
                        }
                        throw e;
                    }
                    if (!(e && e.isQuota)) throw e;
                    // Nếu chỉ chạm giới hạn tần suất ngắn theo phút (<= 8s) ở key miễn phí cuối cùng -> tự nghỉ ngắn rồi thử lại 1 lần để không văng lỗi oan.
                    const qi = e.quotaInfo || {};
                    if (isLastFreeKey && qi.kind === 'minute' && qi.retryMs > 0 && qi.retryMs <= 8000) {
                        await new Promise(r => setTimeout(r, qi.retryMs + 300));
                        checkCancelled();
                        try {
                            const outRetry = await fn(mk('free', k));
                            AIConfig.recordFreeUse(p, plan.model, Date.now(), k.id);
                            return outRetry;
                        } catch (e2) {
                            if (e2 && e2.isCancelled) throw e2;
                            if (!(e2 && e2.isQuota)) throw e2;
                            e = e2;
                        }
                    }
                    AIConfig.markFreeExhausted(p, plan.model, e.quotaInfo, Date.now(), k.id);
                    console.warn(`[AI] Hết hạn mức miễn phí của ${prov.name} (${plan.model}, ${AIConfig.keyLabel(p, k.id)}).`);
                }
            }
            if (reason !== 'overload' && reason !== 'timeout') {
                // Tới đây: MỌI key miễn phí của mô hình này đang hết hạn mức và chưa tới giờ phục hồi.
                pool = AIConfig.freePool(p, plan.model);
                const st = pool.earliest;
                if (!st) throw overloadError || new Error('Không có API Key miễn phí nào dùng được.');
                if (pool.keys.every(x => x.state.kind === 'minute') && !(paidKeys.length && AIConfig.paidUsable(p))) {
                    throw AIConfig.pausedError(p, plan.model, st, 'short'); // chưa có API trả phí dùng được: chờ rồi thử lại
                }
                if (!paidKeys.length) throw AIConfig.pausedError(p, plan.model, st, rawPaid ? 'paidoff' : 'nopaid');
                reason = 'quota';
                resetAt = st.resetAt;
                kind = st.kind;
            }
        } else if (!paidKeys.length) {
            if (rawPaid) throw this._keyOffError(p, 'paid');
            if (plan.paidOnly && freeKeys.length) {
                throw new Error(`Mô hình "${modelLabel}" (${prov.name}) chỉ có ở API trả phí. Hãy thêm API Key và tick "Trả phí" trong Cài đặt > Trí tuệ nhân tạo, hoặc chọn mô hình miễn phí cho tác vụ này.`);
            }
            if (rawFree) throw this._keyOffError(p, 'free');
            throw new Error(`Vui lòng thiết lập ${prov.name} API Key trong Cài đặt > Trí tuệ nhân tạo trước khi dùng tính năng này.`);
        }
        // Key miễn phí đang tắt nhưng key trả phí còn bật: hỏi rõ trước khi dùng trả phí
        if (!plan.paidOnly && rawFree && !freeKeys.length) reason = 'freeoff';

        const hint = AIConfig.keyHint(paidKeys[0].key);
        await AIConfig.authorizePaid({
            provider: p, model: plan.model, reason, resetAt, kind, providerName: prov.name, modelLabel,
            taskLabel: taskDef ? taskDef.label : '',
            keyLabel: AIConfig.keyLabel(p, paidKeys[0].id) + (hint ? ` (${hint})` : '') + (paidKeys.length > 1 ? ` · còn ${paidKeys.length - 1} key trả phí dự phòng` : '')
        });
        checkCancelled();
        // Thử lần lượt các key TRẢ PHÍ; nếu chuyển từ nhánh miễn phí bị quá tải sang thì giới hạn ngân sách gọn (tối đa 75s) để không chờ lê thê.
        const paidBudgetMs = (reason === 'overload' || reason === 'timeout') ? Math.max(timeoutMs, this.DEFAULT_TIMEOUT_MS) : timeoutMs;
        let lastQuota = null;
        for (const k of paidKeys) {
            checkCancelled();
            const ctx = mk('paid', k, paidBudgetMs);
            try {
                const text = await fn(ctx);
                AIConfig.recordUsage(p, plan.model, ctx.usage);
                return text;
            } catch (e) {
                if (e && e.isCancelled) throw e;
                if (e && e.isQuota) { lastQuota = e; continue; }
                throw e;
            }
        }
        throw this._paidProviderLimitError(p, plan.model, lastQuota); // API TRẢ PHÍ bị chính nhà cung cấp giới hạn (không phải hạn mức trần của app)
    },

    /**
     * Gửi prompt (và ảnh nếu có) tới nhà cung cấp/mô hình đang được chọn cho tác vụ.
     * @param {string} task
     * @param {string} prompt
     * @param {{temperature?:number,json?:boolean,images?:string[]|string|null}} [opts]
     */
    async route(task, prompt, opts = {}) {
        const { temperature = 0.3, json = false, images = null, signal = null, metaOut = null, noThinking = false } = opts;
        const hasImages = !!images && (!Array.isArray(images) || images.length > 0);
        const imageCount = hasImages ? (Array.isArray(images) ? images.length : 1) : 0;
        const timeoutMs = opts.timeoutMs || this.computeTimeoutMs(imageCount);
        const resolvedPlan = AIConfig.resolve(task);
        const cacheKey = opts.cacheable && !hasImages
            ? `${task}|${AIConfig.getRegion()}|${resolvedPlan.provider}|${resolvedPlan.model}|${prompt}`
            : '';
        if (cacheKey) {
            const cached = this._getCached(cacheKey);
            if (cached) {
                if (typeof cached === 'object' && cached !== null) {
                    if (metaOut && typeof metaOut === 'object') {
                        metaOut.provider = cached.provider || resolvedPlan.provider;
                        metaOut.model = cached.model || resolvedPlan.model;
                        metaOut.finishReason = cached.finishReason || 'STOP';
                        metaOut.truncated = false;
                    }
                    return cached.text;
                }
                if (metaOut && typeof metaOut === 'object') {
                    metaOut.provider = resolvedPlan.provider;
                    metaOut.model = resolvedPlan.model;
                    metaOut.finishReason = 'STOP';
                    metaOut.truncated = false;
                }
                return cached;
            }
        }
        const outText = await this._run(task, async (ctx) => {
            ctx.noThinking = !!noThinking;
            let text;
            switch (ctx.provider) {
                case 'openai':
                    text = hasImages ? await this.callOpenAIVision(prompt, images, json, ctx) : await this.callOpenAI(prompt, temperature, json, ctx);
                    break;
                case 'anthropic':
                    text = await this.callAnthropic(prompt, temperature, ctx);
                    break;
                case 'deepseek':
                    text = await this.callDeepSeek(prompt, temperature, json, ctx);
                    break;
                case 'zhipu':
                    text = hasImages ? await this.callZhipuVision(prompt, images, json, ctx) : await this.callZhipu(prompt, temperature, json, ctx);
                    break;
                default:
                    text = await this.callGeminiAPI(prompt, hasImages ? images : null, json, ctx.model, temperature, ctx);
            }
            if (!ctx.usage) {
                // Nhà cung cấp không trả số token: ước tính thô theo số ký tự (≈3 ký tự/token) + ~1500 token/ảnh.
                const nImg = hasImages ? (Array.isArray(images) ? images.length : 1) : 0;
                ctx.usage = { in: Math.ceil(prompt.length / 3) + nImg * 1500, out: Math.ceil(String(text || '').length / 3), estimated: true };
            }
            if (metaOut && typeof metaOut === 'object') {
                metaOut.provider = ctx.provider;
                metaOut.model = ctx.model;
                metaOut.finishReason = ctx.finishReason || 'STOP';
                metaOut.truncated = !!ctx.truncated;
            }
            return text;
        }, { signal, timeoutMs });
        if (cacheKey && outText && !(metaOut && metaOut.truncated)) {
            this._setCached(cacheKey, {
                text: outText,
                provider: (metaOut && metaOut.provider) || resolvedPlan.provider,
                model: (metaOut && metaOut.model) || resolvedPlan.model,
                finishReason: (metaOut && metaOut.finishReason) || 'STOP'
            });
        }
        return outText;
    },

    /** Gắn cờ lỗi "hết hạn mức" để _run biết cần chuyển sang API trả phí. */
    _quotaError(message, info) {
        const e = new Error(message);
        e.isQuota = true;
        e.quotaInfo = info || {};
        return e;
    },
    /** Lỗi do hết tiền/hết credit/chưa thanh toán của tài khoản (KHÔNG tự phục hồi theo thời gian). */
    _isBilling(msg, code) {
        return /insufficient_quota|billing|credit balance|current quota|insufficient balance|exceeded your current quota/i.test(`${msg || ''} ${code || ''}`);
    },
    _isQuotaResponse(response, apiMsg, code) {
        return response.status === 429 && (/quota|balance|exceed|insufficient|billing|limit/i.test(apiMsg || '') || /quota|balance/i.test(String(code || '')));
    },

    // ======================================================================
    // CÁC HÀM GỌI API TỪNG NHÀ CUNG CẤP (nhận ctx = {model, apiKey, usage})
    // ======================================================================

    /**
     * Gọi Gemini API. Khóa API gửi qua header (không đưa vào URL để tránh lọt vào log/lịch sử).
     * @param {number} temperature - 0 = ổn định nhất; ứng dụng y tế ưu tiên tính nhất quán.
     */
    async callGeminiAPI(prompt, base64Images = null, isJson = false, overrideModel = null, temperature = 0.2, ctx = null) {
        const geminiKeys = AIConfig.getKeys('gemini');
        const apiKey = ctx ? ctx.apiKey : (geminiKeys.free || geminiKeys.paid);
        if (!apiKey) {
            throw new Error("Vui lòng thiết lập API Key trong phần Cài đặt trước khi sử dụng tính năng này.");
        }

        let model = overrideModel || (ctx && ctx.model) || 'gemini-3.0-flash';
        // Nếu model thuộc thế hệ cũ đã bị Google ngừng hỗ trợ, tự dùng gemini-3.0-flash
        if (!model || (DataManager.DEPRECATED_GEMINI_MODELS && DataManager.DEPRECATED_GEMINI_MODELS.includes(model)) || /^gemini-[12]\./.test(model)) {
            model = 'gemini-3.0-flash';
        }
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

        let parts = [{ text: prompt }];

        if (base64Images) {
            const imagesArray = Array.isArray(base64Images) ? base64Images : [base64Images];
            imagesArray.forEach(img => {
                if (img.includes('base64,')) {
                    const base64Data = img.split(',')[1];
                    // Lấy chính xác mimeType từ data URI (image/jpeg, image/png, application/pdf...)
                    const mimeTypeMatches = img.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,/);
                    let mimeType = 'image/jpeg';
                    if (mimeTypeMatches) mimeType = mimeTypeMatches[1];
                    parts.push({ inlineData: { data: base64Data, mimeType: mimeType } });
                }
            });
        }

        const body = {
            contents: [{ role: "user", parts: parts }],
            generationConfig: { temperature: temperature, maxOutputTokens: 16384 }
        };
        if (isJson) {
            body.generationConfig.responseMimeType = "application/json";
        }
        const wantMinimalThinking = (isJson || (ctx && ctx.noThinking)) && /flash/i.test(model);
        // Bước 0: thinkingBudget: 0 (Gemini 2.5 / tương thích chuẩn); nếu Gemini 3 trả 400 không hỗ trợ thinkingBudget: 0 -> Bước 1 tự chuyển sang thinkingLevel: "minimal" (tránh rơi về HIGH thinking làm treo 2-3 phút!).
        let thinkingMode = 0; // 0 = thinkingBudget:0, 1 = thinkingLevel:'minimal', 2 = tắt hẳn tham số
        if (wantMinimalThinking) {
            body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
        }

        const imageCount = base64Images ? (Array.isArray(base64Images) ? base64Images.length : 1) : 0;
        const totalBudgetMs = (ctx && ctx.timeoutMs) || this.computeTimeoutMs(imageCount);
        const deadlineAt = (ctx && ctx.deadlineAt) || (Date.now() + totalBudgetMs);
        const perAttemptCapMs = this.computeAttemptTimeoutMs(imageCount);

        let attempts = 0;
        const maxAttempts = 4;
        const signal = ctx ? ctx.signal : null;
        let switchedOverloadFallbackModel = false;
        let activeModel = model;

        const switchToBackupModelIfAvailable = (why) => {
            if (switchedOverloadFallbackModel) return false;
            let altModel = null;
            if (/flash/i.test(activeModel)) {
                altModel = activeModel === 'gemini-flash-latest' ? 'gemini-3.0-flash' : 'gemini-flash-latest';
            } else if (/gemini/i.test(activeModel)) {
                altModel = 'gemini-flash-latest';
            }
            if (altModel && altModel !== activeModel) {
                switchedOverloadFallbackModel = true;
                console.warn(`Gemini "${activeModel}" ${why} — tự chuyển sang nhánh dự phòng "${altModel}"...`);
                activeModel = altModel;
                if ((isJson || (ctx && ctx.noThinking)) && /flash/i.test(activeModel)) {
                    thinkingMode = 0;
                    body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
                }
                return true;
            }
            return false;
        };

        while (attempts < maxAttempts) {
            const remainingBeforeCall = deadlineAt - Date.now();
            if (attempts > 0 && remainingBeforeCall < 5000) {
                throw this._makeTimeoutError(totalBudgetMs, `Gemini · ${activeModel}`);
            }
            const reqTimeout = Math.max(200, Math.min(remainingBeforeCall, perAttemptCapMs));
            const attemptStartedAt = Date.now();
            try {
                const activeUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent`;
                const { response, data } = await this._fetchWithTimeout(activeUrl, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
                    body: JSON.stringify(body)
                }, reqTimeout, signal, `Gemini · ${activeModel}`, true);

                if (!response.ok) {
                    const apiMsg = data.error?.message || "Lỗi khi gọi Google Gemini API.";
                    // Gemini 3 không nhận thinkingBudget: 0 (trả 400) -> chuyển sang thinkingLevel: 'minimal' trước khi bỏ hẳn, tránh để model chạy HIGH thinking gây treo 2-3 phút!
                    if (response.status === 400 && body.generationConfig.thinkingConfig && /thinking/i.test(apiMsg)) {
                        if (thinkingMode === 0) {
                            body.generationConfig.thinkingConfig = { thinkingLevel: "minimal" };
                            thinkingMode = 1;
                            continue;
                        }
                        if (thinkingMode === 1) {
                            delete body.generationConfig.thinkingConfig;
                            thinkingMode = 2;
                            continue;
                        }
                    }
                    // Model bị Google ngừng hỗ trợ thường trả 404/NOT_FOUND với thông điệp chung chung.
                    const isModelNotFound = response.status === 404 || data.error?.status === 'NOT_FOUND' || (/model/i.test(apiMsg) && /not found|not supported|does not exist/i.test(apiMsg));
                    if (isModelNotFound) {
                        throw new Error(`Model AI "${activeModel}" hiện không khả dụng (có thể đã bị Google ngừng hỗ trợ). Hãy vào Cài đặt > Trí tuệ nhân tạo > "Cập nhật danh sách mô hình" hoặc chọn mô hình khác. (Chi tiết lỗi gốc: ${apiMsg})`);
                    }

                    // Hết hạn mức / quá giới hạn request (429 RESOURCE_EXHAUSTED)
                    const isQuotaExceeded = response.status === 429 || data.error?.status === 'RESOURCE_EXHAUSTED' || /quota|rate limit|resource_exhausted/i.test(apiMsg);
                    if (isQuotaExceeded) {
                        const detailText = JSON.stringify(data.error?.details || '');
                        // Google hết công suất mô hình: không phải hết hạn mức của người dùng -> gắn cờ isOverload để tự thử lại / đổi nhánh dự phòng
                        if (/MODEL_CAPACITY_EXHAUSTED/i.test(detailText)) {
                            const oe = new Error(`Mô hình "${activeModel}" của Google đang quá tải (hết công suất phía Google, không phải hết hạn mức của bạn). Vui lòng thử lại sau ít phút.`);
                            oe.isOverload = true;
                            oe.isTransient = true;
                            oe.retryAfterMs = this._retryAfterMs(response);
                            throw oe;
                        }
                        const all = apiMsg + ' ' + detailText;
                        // Phân loại: theo ngày (RPD/TPD) | theo phút (RPM/TPM) | không rõ
                        const kind = /PerDay|per day|daily|RequestsPerDay|TokensPerDay/i.test(all) ? 'day'
                            : (/PerMinute|per minute|\brpm\b|\btpm\b|minute/i.test(all) ? 'minute' : 'unknown');
                        const retry = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(detailText) || /retry in (\d+(?:\.\d+)?)s/i.exec(apiMsg);
                        throw this._quotaError(`Hết hạn mức của API Key Gemini (${kind === 'day' ? 'theo ngày' : kind === 'minute' ? 'theo phút' : 'không rõ loại'}).`, { kind, model: activeModel, retryMs: retry ? Math.round(parseFloat(retry[1]) * 1000) : 0 });
                    }

                    // Quá tải hoặc lỗi máy chủ tạm thời (500/502/503/504)
                    const isOverloadStatus = response.status === 503 || /high demand|overloaded/i.test(apiMsg);
                    if (isOverloadStatus || this._isTransientStatus(response.status)) {
                        const oe = this._transientError(
                            isOverloadStatus || response.status === 503
                                ? `Hệ thống AI của Google hiện đang bị quá tải tạm thời (503 High Demand). Ứng dụng sẽ tự thử lại.`
                                : `Máy chủ Google AI tạm thời không phản hồi (${response.status}). Ứng dụng sẽ tự thử lại.`,
                            response.status,
                            this._retryAfterMs(response)
                        );
                        if (isOverloadStatus) oe.isOverload = true;
                        throw oe;
                    }

                    throw new Error(apiMsg);
                }

                if (ctx && data.usageMetadata) {
                    ctx.usage = {
                        in: data.usageMetadata.promptTokenCount || 0,
                        out: (data.usageMetadata.candidatesTokenCount || 0) + (data.usageMetadata.thoughtsTokenCount || 0)
                    };
                }
                if (data.candidates && data.candidates.length > 0) {
                    const cand = data.candidates[0];
                    const finishReason = cand.finishReason || 'STOP';
                    const respParts = (cand.content && Array.isArray(cand.content.parts)) ? cand.content.parts : [];
                    const visibleParts = respParts.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text);
                    const text = (visibleParts.length > 0 ? visibleParts : respParts.map(p => (typeof p.text === 'string' ? p.text : ''))).join('');
                    if (ctx) {
                        ctx.model = activeModel;
                        ctx.finishReason = finishReason;
                        ctx.truncated = finishReason === 'MAX_TOKENS';
                    }
                    if (!text.trim()) {
                        throw new Error(`AI không trả về nội dung (lý do dừng: ${finishReason}). Vui lòng thử lại.`);
                    }
                    return text;
                } else {
                    throw new Error("Không nhận được phản hồi hợp lệ từ AI.");
                }
            } catch (error) {
                if (error && error.isCancelled) throw error;
                const attemptElapsed = Date.now() - attemptStartedAt;
                const isOverloaded = !!(error && (error.isOverload || /quá tải|high demand|\b503\b|overloaded/i.test(error.message || '')));
                if (isOverloaded && error) error.isOverload = true;
                attempts++;

                // Nếu 1 lần gọi đã treo quá lâu (>= 25s hoặc hết giờ per-attempt) -> KHÔNG lặp lại nhiều lần trên cùng nhánh kẹt đó nữa:
                // chỉ cho phép thử nhanh 1 lần duy nhất sang nhánh Flash dự phòng nếu tổng ngân sách thời gian của đợt vẫn còn >= 15s.
                const wasSlowHang = attemptElapsed >= 25000 || !!(error && error.isTimeout);
                const remainingNow = deadlineAt - Date.now();
                const canTryFastAltAfterHang = wasSlowHang && !switchedOverloadFallbackModel && remainingNow >= 15000;
                const retryable = (this._isRetryableCallError(error) || isOverloaded) && !wasSlowHang;

                if ((retryable || canTryFastAltAfterHang) && attempts < maxAttempts && remainingNow >= 6000 && !(signal && signal.aborted)) {
                    if (canTryFastAltAfterHang) {
                        if (!switchToBackupModelIfAvailable('phản hồi quá chậm/kẹt kết nối')) throw error;
                        this._emitRetry({
                            attempt: attempts + 1,
                            max: maxAttempts,
                            waitMs: 500,
                            label: `Gemini · ${activeModel}`,
                            reason: 'Nhánh AI chính phản hồi chậm — đang đổi sang nhánh dự phòng'
                        });
                        await this._waitRetry(this._scaledDelay(500), signal);
                        continue;
                    }
                    // Sau 2 lần lỗi nhanh (hoặc ngay lần 1 nếu 503): chuyển sang nhánh Flash dự phòng
                    if (attempts >= 2) {
                        switchToBackupModelIfAvailable('đang quá tải');
                    }
                    const rawWait = this._retryWaitMs(attempts, (error && error.retryAfterMs) || 0);
                    const waitMs = Math.min(rawWait, Math.max(0, remainingNow - 5000));
                    this._emitRetry({
                        attempt: attempts + 1,
                        max: maxAttempts,
                        waitMs,
                        label: `Gemini · ${activeModel}`,
                        reason: isOverloaded ? 'Google AI đang quá tải' : 'Kết nối tới Google AI bị gián đoạn'
                    });
                    console.warn(`Gemini API tạm thời lỗi. Thử lại sau ${waitMs}ms... (lần ${attempts}/${maxAttempts}, model ${activeModel})`);
                    await this._waitRetry(waitMs, signal);
                } else {
                    if (!error.isQuota) console.error("Gemini API Error:", error); // hết hạn mức là tình huống bình thường (sẽ chuyển sang key trả phí)
                    throw error;
                }
            }
        }
    },

    /** Gọi các API tương thích OpenAI (OpenAI, DeepSeek, Zhipu) và chuẩn hóa lỗi/usage. */
    async _callChatCompletions(url, ctx, payload, label) {
        const totalMs = (ctx && ctx.timeoutMs) || this.DEFAULT_TIMEOUT_MS;
        const remMs = (ctx && ctx.deadlineAt) ? Math.max(4000, ctx.deadlineAt - Date.now()) : totalMs;
        const { response, data } = await this._fetchWithTimeout(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", "Authorization": `Bearer ${ctx.apiKey}` },
            body: JSON.stringify(payload)
        }, Math.min(totalMs, remMs), ctx ? ctx.signal : null, `${label}${ctx && ctx.model ? ' · ' + ctx.model : ''}`, true);
        return { response, data, label };
    },
    _finishChat({ response, data, label }, ctx) {
        if (!response.ok) {
            const msg = data.error?.message || `Lỗi khi gọi ${label} API.`;
            if (this._isQuotaResponse(response, msg, data.error?.code)) {
                const ra = Number(response.headers && response.headers.get && response.headers.get('retry-after'));
                throw this._quotaError(`Hết hạn mức sử dụng của API Key ${label}. ${msg}`, {
                    kind: this._isBilling(msg, data.error?.code) ? 'billing' : ([1302, 1305].includes(Number(data.error?.code)) ? 'minute' : 'unknown'),
                    retryMs: ra > 0 ? ra * 1000 : 0, apiMessage: msg
                });
            }
            if (this._isTransientStatus(response.status) || /overloaded|high demand/i.test(msg)) {
                throw this._transientError(`Hệ thống ${label} đang quá tải hoặc tạm thời không phản hồi (${response.status}).`, response.status, this._retryAfterMs(response));
            }
            throw new Error(msg);
        }
        if (data.usage) ctx.usage = { in: data.usage.prompt_tokens || 0, out: data.usage.completion_tokens || 0 };
        const choice = data.choices && data.choices[0];
        if (!choice || !choice.message) throw new Error(`Không nhận được phản hồi hợp lệ từ ${label}.`);
        if (ctx) {
            ctx.finishReason = choice.finish_reason || 'stop';
            ctx.truncated = choice.finish_reason === 'length';
        }
        return choice.message.content;
    },

    async callOpenAI(prompt, temperature = 0.3, isJson = false, ctx) {
        const model = (ctx.model || 'gpt-4o').trim();
        const bodyObj = { model, messages: [{ role: "user", content: prompt }] };
        // Các model dòng o1/o3 của OpenAI không hỗ trợ tùy chỉnh temperature
        const lowerModel = model.toLowerCase();
        if (!lowerModel.startsWith('o1') && !lowerModel.startsWith('o3')) bodyObj.temperature = temperature;

        const url = "https://api.openai.com/v1/chat/completions";
        return await this._retryTransient(ctx && ctx.signal, 'OpenAI', async () => {
            let res = await this._callChatCompletions(url, ctx, bodyObj, 'OpenAI');
            // Fallback tự động nếu API từ chối tham số temperature
            if (!res.response.ok && res.data.error?.message?.includes('temperature') && res.data.error.message.includes('supported')) {
                delete bodyObj.temperature;
                res = await this._callChatCompletions(url, ctx, bodyObj, 'OpenAI');
            }
            return this._finishChat(res, ctx);
        });
    },

    async callAnthropic(prompt, temperature = 0.3, ctx) {
        return await this._retryTransient(ctx && ctx.signal, 'Claude', async () => {
        const response = await this._fetchWithTimeout("https://api.anthropic.com/v1/messages", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "x-api-key": ctx.apiKey,
                "anthropic-version": "2023-06-01",
                "anthropic-dangerous-direct-browser-access": "true"
            },
            body: JSON.stringify({
                model: ctx.model,
                max_tokens: 4096,
                temperature: temperature,
                messages: [{ role: "user", content: prompt }]
            })
        }, (ctx && ctx.timeoutMs) || this.DEFAULT_TIMEOUT_MS, ctx ? ctx.signal : null, `Claude${ctx && ctx.model ? ' · ' + ctx.model : ''}`);
        const data = await this._readApiJson(response);
        if (!response.ok) {
            const msg = data.error?.message || "Lỗi khi gọi Anthropic API.";
            if (this._isQuotaResponse(response, msg)) throw this._quotaError(`Hết hạn mức sử dụng của API Key Claude. ${msg}`, { kind: this._isBilling(msg) ? 'billing' : 'unknown', apiMessage: msg });
            if (this._isTransientStatus(response.status) || /overloaded|high demand/i.test(msg)) {
                throw this._transientError(`Hệ thống Claude đang quá tải hoặc tạm thời không phản hồi (${response.status}).`, response.status, this._retryAfterMs(response));
            }
            throw new Error(msg);
        }
        if (data.usage) ctx.usage = { in: data.usage.input_tokens || 0, out: data.usage.output_tokens || 0 };
        if (ctx) {
            ctx.finishReason = data.stop_reason || 'end_turn';
            ctx.truncated = data.stop_reason === 'max_tokens';
        }
        return data.content[0].text;
        });
    },

    async callDeepSeek(prompt, temperature = 0.3, isJson = false, ctx) {
        const payload = { model: ctx.model || 'deepseek-chat', temperature, messages: [{ role: "user", content: prompt }] };
        if (isJson) payload.response_format = { type: "json_object" };
        return await this._retryTransient(ctx && ctx.signal, 'DeepSeek', async () => {
            return this._finishChat(await this._callChatCompletions("https://api.deepseek.com/chat/completions", ctx, payload, 'DeepSeek'), ctx);
        });
    },

    async callZhipu(prompt, temperature = 0.3, isJson = false, ctx) {
        const payload = { model: ctx.model || 'glm-4-flash', temperature, messages: [{ role: "user", content: prompt }] };
        return await this._retryTransient(ctx && ctx.signal, 'Zhipu AI', async () => {
            return this._finishChat(await this._callChatCompletions("https://open.bigmodel.cn/api/paas/v4/chat/completions", ctx, payload, 'Zhipu AI'), ctx);
        });
    },

    _visionContent(prompt, base64Images) {
        const imagesArray = Array.isArray(base64Images) ? base64Images : [base64Images];
        return [
            { type: "text", text: prompt },
            ...imagesArray.map(img => ({
                type: "image_url",
                image_url: { url: img.startsWith('data:') ? img : `data:image/jpeg;base64,${img}` }
            }))
        ];
    },

    async callZhipuVision(prompt, base64Images, isJson = false, ctx) {
        const payload = { model: ctx.model || 'glm-4v-flash', temperature: 0.1, messages: [{ role: "user", content: this._visionContent(prompt, base64Images) }] };
        return await this._retryTransient(ctx && ctx.signal, 'Zhipu AI', async () => {
            return this._finishChat(await this._callChatCompletions("https://open.bigmodel.cn/api/paas/v4/chat/completions", ctx, payload, 'Zhipu AI Vision'), ctx);
        });
    },

    async callOpenAIVision(prompt, base64Images, isJson = false, ctx) {
        const payload = { model: ctx.model || 'gpt-4o', temperature: 0.1, messages: [{ role: "user", content: this._visionContent(prompt, base64Images) }] };
        return await this._retryTransient(ctx && ctx.signal, 'OpenAI', async () => {
            return this._finishChat(await this._callChatCompletions("https://api.openai.com/v1/chat/completions", ctx, payload, 'OpenAI Vision'), ctx);
        });
    },

    /**
     * 1. OCR & Trích xuất dữ liệu: đọc ảnh/PDF phiếu khám và trả về object dữ liệu hồ sơ dạng JSON.
     * Luôn dùng Gemini vì đây là nhà cung cấp duy nhất được cấu hình cho việc đọc file đính kèm.
     * @param {string[]|string} base64Images - danh sách (hoặc 1) data URI base64 của ảnh/PDF
     * @returns {Promise<object>} object dữ liệu hồ sơ đã trích xuất
     */
    async extractDataFromImage(base64Images, opts = {}) {
        const prompt = `Bạn là một trợ lý y tế chuyên nghiệp. Hãy đọc toàn bộ các hình ảnh đính kèm (phiếu kết quả xét nghiệm, hồ sơ khám bệnh, sổ tiêm chủng, đơn thuốc, phim X-quang, v.v.) và tổng hợp trích xuất các thông tin sau. Nếu có nhiều ảnh, hãy kết hợp thông tin một cách logic.
TUYỆT ĐỐI CHỈ TRẢ VỀ JSON, KHÔNG THÊM BẤT KỲ ĐOẠN VĂN BẢN HAY LỜI CHÀO NÀO KHÁC. Trích xuất dữ liệu thành cấu trúc JSON nghiêm ngặt với các key sau:
- "date": Ngày khám/tiêm chủng (định dạng YYYY-MM-DD). QUY TẮC ƯU TIÊN KHI HỒ SƠ CÓ NHIỀU NGÀY (ví dụ xét nghiệm chuyên sâu/gen mất nhiều ngày mới trả kết quả): (1) Ưu tiên cao nhất là Ngày khám / Ngày vào viện / Ngày chỉ định / Ngày thanh toán khám; (2) Nếu không có mới lấy Ngày lấy mẫu / Ngày nhận mẫu; (3) Chỉ lấy Ngày trả kết quả / Ngày ký / Ngày in khi hoàn toàn không có các mốc ngày ở (1) và (2). Nếu ngày trả kết quả khác ngày khám, hãy ghi chú rõ mốc ngày nhận mẫu & ngày trả kết quả vào trường "note" hoặc "labs". Nếu hoàn toàn không có ngày nào, để chuỗi rỗng "".
- "hospital": Tên bệnh viện, trạm y tế hoặc trung tâm tiêm chủng.
- "doctor": Tên bác sĩ điều trị/người tiêm.
- "type": Phân loại khám. BẮT BUỘC chọn ĐÚNG NGUYÊN VĂN một trong các giá trị sau (không tự đặt ra giá trị khác, không diễn giải lại bằng từ ngữ khác dù ý nghĩa tương đương — luôn chọn đúng 1 nhãn có sẵn dưới đây để cùng một loại hồ sơ luôn được phân loại nhất quán giữa các lần đọc khác nhau): "Khám sức khỏe tổng quát", "Bệnh lý cấp tính (Nhẹ)", "Bệnh lý cấp tính (Nặng)", "Bệnh lý mạn tính", "Khám thai", "Tiêm chủng", "Nha khoa". Nếu là phiếu/sổ tiêm phòng vắc xin, BẮT BUỘC chọn "Tiêm chủng". Nếu ảnh chỉ là phiếu kết quả xét nghiệm đơn thuần, chọn "Khám sức khỏe tổng quát".
- "bp": Huyết áp (vd: "120/80").
- "hr": Nhịp tim (vd: 80 - số nguyên).
- "temp": Nhiệt độ (vd: 37.0 - số thực).
- "spo2": Nồng độ oxy trong máu (vd: 98 - số nguyên).
- "symptoms": Lý do khám hoặc các triệu chứng lâm sàng.
- "labs": Tóm tắt các kết quả xét nghiệm cận lâm sàng (máu, X-Quang, siêu âm...).
- "disease": Chẩn đoán bệnh hoặc tên vắc xin tiêm chủng (kèm số mũi, vd: "Tiêm vắc xin 6 trong 1 (Hexaxim) mũi 1").
- "treatment": Phương án điều trị. NẾU CÓ ĐƠN THUỐC, BẮT BUỘC PHẢI GHI CHÉP LẠI ĐẦY ĐỦ VÀ CHI TIẾT TOÀN BỘ CÁC LOẠI THUỐC, LIỀU LƯỢNG, CÁCH DÙNG, SỐ NGÀY UỐNG (TUYỆT ĐỐI KHÔNG ĐƯỢC TÓM TẮT HAY BỎ SÓT BẤT KỲ LOẠI THUỐC NÀO DÙ CÓ NHIỀU ĐƠN THUỐC ĐI KÈM). Nếu là vắc xin thì ghi tên, số lô, đường tiêm.
- "note": Lời khuyên của bác sĩ, kiêng cữ. NẾU CÓ NHIỀU ẢNH HOẶC NHIỀU ĐƠN THUỐC, BẮT BUỘC TỔNG HỢP VÀ GHI RÕ NGÀY THÁNG CỦA **TẤT CẢ** CÁC LỊCH HẸN TÁI KHÁM, XÉT NGHIỆM TỪ TẤT CẢ CÁC TRANG VÀO ĐÂY (không được bỏ sót lịch hẹn nào).
- "cost": Tổng chi phí (chỉ lấy con số, ví dụ 500000. Nếu không thấy, trả về 0).
- "dynamicFields": Mảng các chỉ số xét nghiệm/đột biến CÓ KẾT QUẢ ĐO CỤ THỂ của bệnh nhân (tối đa 30 chỉ số quan trọng nhất; TUYỆT ĐỐI BỎ QUA các trang phụ lục kỹ thuật, danh sách gen tham khảo/khảo sát chung hoặc ghi chú tiêu chuẩn không có giá trị đo riêng của bệnh nhân). Mỗi phần tử là một object có "key" (Tên chỉ số, vd: "Glucose" hoặc "TP53"), "value" (Kết quả kèm đơn vị), "isAbnormal" (boolean: true/false), và "explanation" (Giải thích siêu ngắn 1 câu về ý nghĩa của chỉ số này, vd: "Đường huyết, dùng để theo dõi bệnh tiểu đường"). Nếu không có, để mảng rỗng [].
- "vaccineInfo": Nếu đây là hồ sơ tiêm chủng, trả về object: { "name": string, "dose": number/string, "diseaseTarget": string, "nextDoseDate": "YYYY-MM-DD", "nextDoseTitle": string, "careInstructions": string, "sideEffects": string }. Nếu không phải tiêm chủng, để null.

Nếu bất kỳ thông tin nào không thể tìm thấy trong ảnh, hãy để chuỗi rỗng "" (hoặc 0 đối với số, [] đối với mảng, null đối với vaccineInfo).`;

        // temperature = 0: đây là tác vụ trích xuất/phân loại dữ liệu (không phải viết văn), nên
        // ưu tiên tuyệt đối tính nhất quán — cùng 1 ảnh đọc nhiều lần nên ra cùng 1 kết quả, thay
        // vì "sáng tạo" ra các cách diễn đạt/phân loại khác nhau mỗi lần gọi.
        const meta = (opts && opts.metaOut && typeof opts.metaOut === 'object') ? opts.metaOut : {};
        const result = await this.route('ocr', prompt, {
            temperature: 0,
            json: true,
            images: base64Images,
            signal: opts.signal || null,
            metaOut: meta,
            timeoutMs: opts.timeoutMs,
            noThinking: true
        });
        try {
            let cleanResult = result.trim();
            // Try parsing directly first
            try {
                let parsed = JSON.parse(cleanResult);
                return Array.isArray(parsed) ? parsed[0] : parsed;
            } catch (directErr) {
                // Fallback: extract JSON from markdown if wrapped
                const firstBrace = cleanResult.indexOf('{');
                const lastBrace = cleanResult.lastIndexOf('}');
                const firstBracket = cleanResult.indexOf('[');
                const lastBracket = cleanResult.lastIndexOf(']');
                
                let extractObj = "";
                let extractArr = "";
                if (firstBrace !== -1 && lastBrace !== -1) {
                    extractObj = cleanResult.substring(firstBrace, lastBrace + 1);
                }
                if (firstBracket !== -1 && lastBracket !== -1) {
                    extractArr = cleanResult.substring(firstBracket, lastBracket + 1);
                }
                
                // Prefer the one that parses successfully
                try {
                    if (extractArr) {
                        let parsed = JSON.parse(extractArr);
                        return Array.isArray(parsed) ? parsed[0] : parsed;
                    }
                } catch(e) {}
                
                if (extractObj) {
                    let parsed = JSON.parse(extractObj);
                    return parsed;
                }
                throw new Error("No valid JSON found");
            }
        } catch (e) {
            console.error("Lỗi parse JSON từ AI:", result);
            if (meta.truncated) {
                const te = new Error("Kết quả AI bị cắt giữa chừng do hồ sơ quá dài (vượt giới hạn độ dài phản hồi), dữ liệu không đầy đủ. Hãy thử chia nhỏ số ảnh và quét lại.");
                te.isTruncated = true;
                throw te;
            }
            throw new Error("Không thể trích xuất dữ liệu. AI trả về định dạng không đúng. Chi tiết: " + result.substring(0, 100));
        }
    },

    // 1.5. Khám Tổng Quát / Đa chuyên khoa (Comprehensive Report)
    async generateComprehensiveReport(base64Files, overrideModel = null, opts = {}) {
        const prompt = `Bạn là một hội đồng y khoa bác sĩ chuyên gia. Dưới đây là kết quả khám bệnh (dưới dạng ảnh hoặc tài liệu PDF) của một bệnh nhân. Đặc biệt lưu ý nếu đây là đợt Khám tổng quát, sẽ có rất nhiều hạng mục xét nghiệm và kiểm tra khác nhau.
Nhiệm vụ của bạn là: Hãy đọc CẨN THẬN TOÀN BỘ các file/hình ảnh đính kèm (không bỏ sót bất kỳ trang nào) và phân tích, đánh giá kết quả theo từng hạng mục xét nghiệm/chuyên khoa một cách chi tiết, rõ ràng nhất để tạo thành một "Báo cáo Đánh giá Sức khỏe Toàn diện".

Yêu cầu định dạng báo cáo (Sử dụng Markdown rõ ràng, đẹp mắt):
1. Phần Tổng Quan: Nhận định nhanh về tình trạng sức khỏe tổng thể.
2. Chi tiết từng chuyên khoa / hạng mục xét nghiệm (Mỗi hạng mục là một Heading 3 \`###\`):
   - Nêu rõ tên hạng mục kiểm tra/xét nghiệm (Ví dụ: ### Xét nghiệm máu sinh hóa, ### Siêu âm ổ bụng, ### Điện tâm đồ, ### Khám Mắt...)
   - Bác sĩ phụ trách / Nơi khám (nếu có).
   - Phân tích chi tiết các chỉ số/kết quả chính (đặc biệt nhấn mạnh giải thích các chỉ số bất thường).
   - Kết luận / Chẩn đoán cụ thể của hạng mục đó.
   - Hướng điều trị / Đơn thuốc / Lời khuyên cụ thể cho riêng hạng mục đó.
3. Phần Tổng Kết & Lời Khuyên Chung: Khuyên bệnh nhân nên làm gì tiếp theo, chế độ sinh hoạt, dinh dưỡng tổng thể.
4. Tài Liệu Tham Khảo: Cung cấp các đường link tham khảo đáng tin cậy về loại bệnh mắc phải, các phác đồ điều trị chuẩn y khoa hiện nay để bệnh nhân tự tìm hiểu thêm.

Chú ý: Trình bày nội dung cực kỳ chuyên nghiệp, dễ hiểu cho bệnh nhân, xuống dòng rõ ràng, sử dụng bullet points \`-\` hoặc in đậm \`**\` để làm nổi bật thông tin quan trọng.`;

        // overrideModel được giữ lại để tương thích cũ; nhà cung cấp/mô hình thực tế do Cài đặt AI (tác vụ "Quét thông minh") quyết định.
        // temperature thấp (0.1): báo cáo tổng hợp SỐ LIỆU y khoa cần nhất quán/trung thực với dữ liệu gốc.
        const meta = (opts && opts.metaOut && typeof opts.metaOut === 'object') ? opts.metaOut : {};
        const result = await this.route('ocr', prompt + this.getLanguagePromptInstruction(), {
            temperature: 0.1,
            images: base64Files,
            signal: opts.signal || null,
            metaOut: meta,
            timeoutMs: opts.timeoutMs || this.REPORT_TIMEOUT_MS,
            noThinking: true
        });
        // Clean markdown block wrapper if AI mistakenly wraps standard text in ```markdown
        let cleanResult = result.trim();
        if (cleanResult.startsWith("```")) {
            cleanResult = cleanResult.replace(/^```(markdown)?\s*/i, "").replace(/\s*```$/i, "");
        }
        return cleanResult;
    },

    /**
     * Tạo Báo cáo Đánh giá Tổng hợp từ dữ liệu đã trích xuất xong qua nhiều đợt (dùng khi hồ sơ
     * có nhiều trang > 4 ảnh, tránh phải tải lại toàn bộ ảnh lần 2 gây quá tải/timeout).
     */
    async generateComprehensiveReportFromData(extractedData, totalPages = 0, opts = {}) {
        const d = extractedData || {};
        const fieldsText = Array.isArray(d.dynamicFields) && d.dynamicFields.length > 0
            ? d.dynamicFields.map(f => `- ${f.key}: ${f.value}${f.isAbnormal ? ' (BẤT THƯỜNG)' : ''}${f.explanation ? ' — ' + f.explanation : ''}`).join('\n')
            : '(Không có bảng chỉ số riêng)';

        const prompt = `Bạn là một hội đồng y khoa bác sĩ chuyên gia. Dưới đây là toàn bộ thông tin đã được trích xuất đầy đủ từ ${totalPages || 'nhiều'} trang hồ sơ khám bệnh/xét nghiệm của một bệnh nhân.
Hãy phân tích và tổng hợp thành một "Báo cáo Đánh giá Sức khỏe Toàn diện" chi tiết, rõ ràng.

[DỮ LIỆU HỒ SƠ ĐÃ TRÍCH XUẤT]
- Ngày khám: ${d.date || 'Chưa rõ'}
- Nơi khám: ${d.hospital || 'Chưa rõ'}
- Bác sĩ: ${d.doctor || 'Chưa rõ'}
- Loại khám: ${d.type || 'Chưa rõ'}
- Sinh hiệu: HA ${d.bp || '-'}, Nhịp tim ${d.hr || '-'}, Nhiệt độ ${d.temp || '-'}, SpO2 ${d.spo2 || '-'}
- Triệu chứng / Lý do khám: ${d.symptoms || 'Không ghi nhận'}
- Chẩn đoán chính: ${d.disease || 'Chưa có chẩn đoán cụ thể'}
- Cận lâm sàng & Kết quả xét nghiệm: ${d.labs || 'Không ghi nhận'}
- Phương án điều trị / Đơn thuốc: ${d.treatment || 'Không ghi nhận'}
- Lời khuyên / Ghi chú / Lịch hẹn: ${d.note || 'Không ghi nhận'}
- Chi phí: ${(() => { const n = (typeof UI !== 'undefined' && UI.parseCostNumber) ? UI.parseCostNumber(d.cost) : (Number(d.cost) || 0); return n > 0 ? new Intl.NumberFormat('vi-VN').format(n) + ' VNĐ' : 'Chưa ghi nhận'; })()}
- Chi tiết các chỉ số xét nghiệm:
${fieldsText}

Yêu cầu định dạng báo cáo (Sử dụng Markdown rõ ràng, đẹp mắt):
1. Phần Tổng Quan: Nhận định nhanh về tình trạng sức khỏe tổng thể.
2. Chi tiết từng chuyên khoa / hạng mục xét nghiệm (Mỗi hạng mục là một Heading 3 \`###\`):
   - Phân tích chi tiết các chỉ số/kết quả chính (nhấn mạnh giải thích các chỉ số bất thường).
   - Kết luận / Chẩn đoán cụ thể và hướng điều trị / đơn thuốc / lời khuyên.
3. Phần Tổng Kết & Lời Khuyên Chung: Khuyên bệnh nhân nên làm gì tiếp theo, chế độ sinh hoạt, dinh dưỡng, lịch tái khám.
4. Tài Liệu Tham Khảo: Cung cấp các nguồn/từ khóa tham khảo y khoa đáng tin cậy để bệnh nhân tìm hiểu thêm.`;

        const meta = (opts && opts.metaOut && typeof opts.metaOut === 'object') ? opts.metaOut : {};
        const result = await this.route('ocr', prompt + this.getLanguagePromptInstruction(), {
            temperature: 0.1,
            signal: opts.signal || null,
            metaOut: meta,
            timeoutMs: opts.timeoutMs || this.REPORT_TIMEOUT_MS,
            noThinking: true
        });
        let cleanResult = result.trim();
        if (cleanResult.startsWith("```")) {
            cleanResult = cleanResult.replace(/^```(markdown)?\s*/i, "").replace(/\s*```$/i, "");
        }
        return cleanResult;
    },

    // 2. Health Assessment
    async generateHealthAssessment(recordData, memberProfile, opts = {}) {
        let extraInfo = '';
        if (recordData.bp || recordData.hr || recordData.temp || recordData.spo2) {
            extraInfo += `\n- Sinh hiệu: HA ${recordData.bp || '-'}, Nhịp tim ${recordData.hr || '-'}, Nhiệt độ ${recordData.temp || '-'}, SpO2 ${recordData.spo2 || '-'}%`;
        }
        if (recordData.symptoms) extraInfo += `\n- Triệu chứng: ${recordData.symptoms}`;
        if (recordData.labs) extraInfo += `\n- Cận lâm sàng: ${recordData.labs}`;
        if (recordData.dynamicFields && recordData.dynamicFields.length > 0) {
            extraInfo += `\n- Chỉ số chi tiết: ` + recordData.dynamicFields.map(f => `${f.key}: ${f.value} ${f.isAbnormal ? '(Bất thường)' : ''}`).join(', ');
        }

        const prompt = `Bạn là một bác sĩ gia đình tận tâm, thân thiện. Dựa vào hồ sơ dưới đây, hãy đưa ra nhận xét chuyên sâu về sức khỏe và lời khuyên y tế chi tiết.
Trình bày bằng định dạng Markdown rõ ràng, dễ đọc.
*LƯU Ý QUAN TRỌNG VỀ XƯNG HÔ:* Tên bệnh nhân có thể là các danh xưng trong gia đình (Ba, Mẹ, Vợ, Chồng, Anh, Em...). Tuyệt đối không tự ý ghép thêm từ "Bác", "Chú", "Cô" vào trước các danh xưng này (Ví dụ: Không gọi là "Bác Ba", "Cô Mẹ"). Hãy xưng là "Bác sĩ" và gọi bệnh nhân là "bạn", hoặc gọi trực tiếp bằng danh xưng gia đình đó một cách lịch sự.

[Thông tin Bệnh nhân]
- Tên: ${memberProfile.name}
- Ngày sinh: ${memberProfile.dob}
- Nhóm máu: ${memberProfile.blood || "Chưa rõ"}
- Bệnh lý nền: ${memberProfile.conditions || "Không có"}

[Hồ sơ khám bệnh hiện tại]
- Ngày khám: ${recordData.date}
- Bệnh viện/Phòng khám: ${recordData.hospital}
- Bác sĩ: ${recordData.doctor || "Chưa rõ"}
- Chẩn đoán: ${recordData.disease}
- Phân loại: ${recordData.type}
- Phương án điều trị / Thuốc: ${recordData.treatment}${extraInfo}

Vui lòng phân tích và đưa ra nhận xét:
1. Đánh giá chi tiết về tình trạng hiện tại dựa trên chẩn đoán, triệu chứng, kết quả cận lâm sàng và bệnh lý nền.
2. Phân tích các chỉ số xét nghiệm/sinh hiệu bất thường (nếu có) và giải thích ý nghĩa của chúng.
3. Lời khuyên cụ thể về cách sinh hoạt, chế độ dinh dưỡng, vận động để cải thiện tình trạng.
4. Những dấu hiệu nguy hiểm cần theo dõi thêm và khi nào cần đi tái khám.`;

        return await this.route('assessment', prompt + this.getLanguagePromptInstruction(), {
            temperature: 0.2,
            metaOut: (opts && opts.metaOut) || null
        });
    },

    // Đánh giá xu hướng sức khỏe từ toàn bộ hồ sơ
    async evaluateHealthTrend(records, memberProfile, opts = {}) {
        // Sắp xếp records theo thời gian tăng dần
        const sortedRecords = [...records].sort((a, b) => new Date(a.date) - new Date(b.date));
        
        let recordsText = '';
        sortedRecords.forEach((recordData, index) => {
            let extraInfo = '';
            if (recordData.bp || recordData.hr || recordData.temp || recordData.spo2) {
                extraInfo += `\n- Sinh hiệu: HA ${recordData.bp || '-'}, Nhịp tim ${recordData.hr || '-'}, Nhiệt độ ${recordData.temp || '-'}, SpO2 ${recordData.spo2 || '-'}%`;
            }
            if (recordData.symptoms) extraInfo += `\n- Triệu chứng: ${recordData.symptoms}`;
            if (recordData.labs) extraInfo += `\n- Cận lâm sàng: ${recordData.labs}`;
            if (recordData.dynamicFields && recordData.dynamicFields.length > 0) {
                extraInfo += `\n- Chỉ số chi tiết: ` + recordData.dynamicFields.map(f => `${f.key}: ${f.value} ${f.isAbnormal ? '(Bất thường)' : ''}`).join(', ');
            }
            recordsText += `
--- Lần khám ${index + 1} (${recordData.date}) ---
- Bệnh viện/Phòng khám: ${recordData.hospital}
- Chẩn đoán: ${recordData.disease}
- Phương án điều trị / Thuốc: ${recordData.treatment}${extraInfo}
`;
        });

        const prompt = `Bạn là một bác sĩ gia đình tận tâm và chuyên gia phân tích dữ liệu y tế. Dưới đây là toàn bộ lịch sử khám bệnh của bệnh nhân từ trước đến nay, được sắp xếp theo thời gian tăng dần. Hãy phân tích và đưa ra đánh giá xu hướng sức khỏe tổng thể.
Trình bày bằng định dạng Markdown rõ ràng, dễ đọc.
*LƯU Ý QUAN TRỌNG VỀ XƯNG HÔ:* Tên bệnh nhân có thể là các danh xưng trong gia đình (Ba, Mẹ, Vợ, Chồng, Anh, Em...). Tuyệt đối không tự ý ghép thêm từ "Bác", "Chú", "Cô" vào trước các danh xưng này (Ví dụ: Không gọi là "Bác Ba", "Cô Mẹ"). Hãy xưng là "Bác sĩ" và gọi bệnh nhân là "bạn", hoặc gọi trực tiếp bằng danh xưng gia đình đó một cách lịch sự.

[Thông tin Bệnh nhân]
- Tên: ${memberProfile.name}
- Ngày sinh: ${memberProfile.dob}
- Nhóm máu: ${memberProfile.blood || "Chưa rõ"}
- Bệnh lý nền: ${memberProfile.conditions || "Không có"}

[Lịch sử khám bệnh]
${recordsText}

Vui lòng phân tích và xuất Báo cáo Đánh giá Xu hướng Sức khỏe gồm các phần sau:
1. **Tổng kết chung:** Tóm tắt ngắn gọn tình trạng sức khỏe của bệnh nhân qua các đợt khám (ví dụ: đang tốt lên, giữ nguyên, hay xấu đi).
2. **Biến động chỉ số (Đặc biệt chú ý Đường huyết & Huyết áp):** So sánh sự thay đổi của các chỉ số sinh tồn (Huyết áp, Nhịp tim...) và các chỉ số xét nghiệm (đặc biệt là Đường huyết, mỡ máu...) qua các lần khám. Nếu có chỉ số nào đang tăng dần/giảm dần, tiến sát hoặc vượt ngưỡng nguy hiểm, hãy phân tích chi tiết và nhấn mạnh ảnh hưởng của nó đến sức khỏe tổng thể. Có thể dùng bảng (table markdown) để so sánh các chỉ số nếu thấy cần thiết. (QUAN TRỌNG: Ở bảng so sánh, tiêu đề cột chứa ngày tháng HÃY VIẾT THEO FORMAT RÚT GỌN dd/mm/yy, ví dụ: 25/06/25 thay vì 25/06/2025, để tiết kiệm diện tích hiển thị trên điện thoại).
3. **Phân tích bệnh lý:** Các bệnh lý nào thường xuyên lặp lại hoặc có xu hướng tiến triển? Nguyên nhân có thể do đâu?
4. **Kế hoạch hành động:** Đưa ra lời khuyên thiết thực về cách theo dõi sức khỏe tại nhà, thay đổi chế độ dinh dưỡng, vận động, và lịch tái khám định kỳ để cải thiện tình hình sức khỏe hiện tại, tập trung vào việc ổn định huyết áp và đường huyết nếu bệnh nhân có tiền sử bất thường.`;

        return await this.route('trend', prompt, {
            temperature: 0.2,
            metaOut: (opts && opts.metaOut) || null
        });
    },

    // 3. Tra cứu chuyên sâu về bệnh
    async searchDiseaseInfo(diseaseName, opts = {}) {
        // Lưu ý: đầu vào có thể là một chẩn đoán chính thức ("Trào ngược dạ dày") HOẶC chỉ là
        // tóm tắt kết quả xét nghiệm/triệu chứng (khi hồ sơ chưa có kết luận của bác sĩ, ví dụ
        // phiếu xét nghiệm máu chưa được bác sĩ chẩn đoán) — nên prompt không mặc định đây đã
        // là một bệnh được chẩn đoán chính thức, để AI tự nhận diện và tra cứu phù hợp.
        const prompt = `Bạn là một Bác sĩ và Chuyên gia y khoa hàng đầu thế giới. Dưới đây là thông tin y tế của bệnh nhân (có thể là tên bệnh/chẩn đoán chính thức, hoặc chỉ là tóm tắt kết quả xét nghiệm/triệu chứng nếu hồ sơ chưa có kết luận chẩn đoán): "${diseaseName}".
Họ muốn tìm hiểu chuyên sâu về tình trạng này trên Internet để nắm rõ tình hình.
Nếu thông tin trên chưa phải một chẩn đoán cụ thể (chỉ là chỉ số/kết quả xét nghiệm), hãy dựa vào kiến thức y khoa để nêu các khả năng/tình trạng liên quan có thể gặp, trước khi đi vào các mục dưới đây.
Vui lòng cung cấp một bài viết tham khảo y khoa chi tiết, sử dụng định dạng Markdown rõ ràng, bao gồm:
1. **Tổng quan:** Đây là bệnh/tình trạng gì (hoặc kết quả xét nghiệm này có thể liên quan đến những vấn đề gì)? Nguyên nhân chính?
2. **Triệu chứng thường gặp:** Các dấu hiệu nhận biết từ nhẹ đến nặng.
3. **Biến chứng nguy hiểm:** Nếu không điều trị tốt sẽ dẫn đến hậu quả gì?
4. **Phương pháp điều trị hiện đại nhất hiện nay:** Thuốc, phẫu thuật, hoặc lối sống.
5. **Cách phòng ngừa và chăm sóc tại nhà:** (Dành cho bản thân người bệnh và gia đình).

Hãy viết với văn phong đồng cảm, khoa học, chính xác, nhưng dễ hiểu đối với người không có chuyên môn y tế. Nếu thông tin đầu vào chưa đủ để kết luận chắc chắn, hãy nói rõ đây chỉ là tham khảo và khuyên bệnh nhân gặp bác sĩ để có chẩn đoán chính xác.`;

        return await this.route('search', prompt + this.getLanguagePromptInstruction(), {
            temperature: 0.2,
            cacheable: !(opts && opts.skipCache),
            metaOut: (opts && opts.metaOut) || null
        });
    },

    /**
     * 4. Trợ lý AI Hướng dẫn sử dụng phần mềm
     */
    async askHelpAssistant(userQuestion) {
        const langInstruction = this.getLanguagePromptInstruction();
        const systemInstruction = `Bạn là Trợ lý AI Chăm sóc khách hàng & Hướng dẫn sử dụng của ứng dụng "Hồ sơ Sức khỏe Gia đình" (Family Health Manager 3D).
Nhiệm vụ của bạn là giải đáp chi tiết, thân thiện và hướng dẫn người dùng cách thao tác các tính năng trong phần mềm.
Ứng dụng hoạt động theo kiến trúc Offline-First (toàn bộ dữ liệu bệnh án, ảnh chụp, thông tin cá nhân đều lưu trữ 100% cục bộ trên thiết bị của người dùng, không bao giờ gửi lên server ngoài).

Các tính năng chính và nâng cấp mới nhất:
1. Đa ngôn ngữ (v2.9.94): Hỗ trợ 4 ngôn ngữ (Tiếng Việt, English, 日本語, 简体中文). Có bộ chuyển đổi ngôn ngữ tức thì ngay tại thanh tiêu đề Trang chủ, Màn hình tạo PIN lần đầu, Màn hình khóa và Cài đặt. Toàn bộ giao diện và phản hồi AI đồng bộ tức thì.
2. Quản lý Thành viên Gia đình: Thêm/Sửa/Xóa thành viên, hệ thống tự động tính tuổi theo ngày sinh. Quản lý nhóm máu, tiền sử bệnh nền và dị ứng thuốc.
3. Quét thông minh bằng AI (Smart OCR): Cho phép nạp hồ sơ bằng 3 nút riêng biệt: Thư viện ảnh, Chụp ảnh trực tiếp từ camera, và Tải tệp PDF nhiều trang (tự động tách từng trang). AI tự động đọc và điền đầy đủ bệnh viện, bác sĩ, ngày khám, chẩn đoán, sinh hiệu và đơn thuốc.
4. Đánh giá Xu hướng Sức khỏe (Trend Analysis): AI tổng hợp toàn bộ lịch sử bệnh án để phân tích tiến trình, cảnh báo sớm nguy cơ. Báo cáo được tự động lưu lại trong lịch sử, hỗ trợ Xuất PDF chuẩn y khoa và Nghe đọc chia nhỏ từng đoạn (TTS Karaoke).
5. Lịch Uống Thuốc & Báo Thức Thông Minh: Tự động gom đơn thuốc thành lộ trình duy nhất theo 4 cữ (Sáng - Trưa - Chiều - Tối). Chuông báo thức lớn đa tầng (Web Audio Synthesizer) hoạt động ngay cả khi mất mạng. Điểm danh "Đã uống", "Nhắc lại 30 phút", "Bỏ qua". Đồng bộ 1 chạm vào Google Calendar hoặc Apple Calendar qua tệp .ics.
6. Hỗ trợ AI Trung Quốc không cần VPN (v2.9.93): Tích hợp sẵn DeepSeek (V3/R1) và Zhipu AI (GLM-4-Flash miễn phí 100%, GLM-4V đọc ảnh), có nút chuyển đổi 1 chạm "Dùng AI TQ" trong Cài đặt, hoạt động mượt mà tại Trung Quốc.
7. Bảo mật Mã PIN: Khóa PIN (4-6 số) bảo vệ quyền riêng tư, xác thực PIN khi xóa hồ sơ hoặc khôi phục cài đặt gốc.
8. Sao lưu & Khôi phục: Tải file dự phòng (.json), chia sẻ qua Zalo/Messenger/AirDrop, tự động lưu 10 bản sao lưu gần nhất.

Hãy trả lời câu hỏi của người dùng một cách ngắn gọn, dễ hiểu, thân thiện, và định dạng bằng Markdown (in đậm, danh sách) để dễ đọc:
Câu hỏi của người dùng: "${userQuestion}"${langInstruction}`;

        return await this.route('chat', systemInstruction, { temperature: 0.2, noThinking: true, cacheable: true });
    },

    // 5. Phân tích thuốc chuyên sâu
    async analyzeMedications(treatmentText, opts = {}) {
        const prompt = `Bạn là một dược sĩ lâm sàng giàu kinh nghiệm. Dưới đây là nội dung phần "Điều trị / Thuốc" trích xuất từ một hồ sơ khám bệnh:
"${treatmentText}"

Hãy phân tích chuyên sâu về các loại thuốc (nếu có) trong nội dung trên. Yêu cầu định dạng bằng Markdown rõ ràng, dễ đọc, với các mục sau cho mỗi loại thuốc:
- **Tên thuốc & Tác dụng chính:** Thuốc này dùng để chữa gì?
- **Tác dụng phụ thường gặp:** Những triệu chứng cần lưu ý.
- **Tương tác thuốc & Lưu ý khi dùng:** Có kiêng kỵ thức ăn nào không? Uống lúc no hay đói?

Nếu văn bản trên không chứa tên thuốc rõ ràng hoặc chỉ là lời khuyên chung chung, hãy giải thích ngắn gọn ý nghĩa của lời khuyên đó.
*LƯU Ý QUAN TRỌNG:* Cuối bài, luôn thêm dòng cảnh báo in nghiêng: "*Lưu ý: Thông tin trên chỉ mang tính chất tham khảo. Vui lòng luôn tuân thủ chính xác liều lượng và chỉ định của Bác sĩ điều trị. Không tự ý ngưng thuốc.*"`;

        return await this.route('chat', prompt, {
            temperature: 0.2,
            metaOut: (opts && opts.metaOut) || null
        });
    },

    // 6. Hỏi đáp AI với Hồ sơ bệnh án
    async chatWithRecord(record, chatHistory, userMessage) {
        // Chuẩn bị context hồ sơ
        let recordContext = `THÔNG TIN HỒ SƠ KHÁM BỆNH:
- Ngày khám: ${record.date || 'Không rõ'}
- Nơi khám: ${record.hospital || 'Không rõ'}
- Chẩn đoán: ${record.disease || 'Không rõ'}
- Điều trị/Thuốc: ${record.treatment || 'Không'}
- Ghi chú/Lời khuyên: ${record.note || 'Không'}
- Triệu chứng: ${record.symptoms || 'Không'}
- Cận lâm sàng: ${record.labs || 'Không'}
- Sinh hiệu: HA ${record.bp || '-'}, Nhịp tim ${record.hr || '-'}, Nhiệt độ ${record.temp || '-'}, SpO2 ${record.spo2 || '-'}
`;
        if (record.dynamicFields && record.dynamicFields.length > 0) {
            recordContext += "- Các chỉ số xét nghiệm chi tiết:\n";
            record.dynamicFields.forEach(f => {
                recordContext += `  + ${f.key}: ${f.value} ${f.isAbnormal ? '(BẤT THƯỜNG)' : ''}\n`;
            });
        }

        const systemPrompt = `Bạn là một trợ lý y tế AI. Dựa vào DUY NHẤT [THÔNG TIN HỒ SƠ KHÁM BỆNH] được cung cấp dưới đây, hãy trả lời câu hỏi của người bệnh một cách ngắn gọn, thân thiện và dễ hiểu.
Nếu câu hỏi vượt ra ngoài phạm vi thông tin của hồ sơ, hãy dựa vào kiến thức y khoa nền tảng nhưng phải nói rõ: "Dựa vào kiến thức y khoa chung...".
TUYỆT ĐỐI KHÔNG kê đơn thuốc mới, KHÔNG khuyên đổi liều thuốc, KHÔNG đưa ra chẩn đoán thay thế bác sĩ. 
Nếu người dùng hỏi ý kiến chẩn đoán nghiêm trọng, hãy khuyên họ tái khám.

[THÔNG TIN HỒ SƠ KHÁM BỆNH]
${recordContext}
`;
        
        let fullPrompt = systemPrompt + "\n\n[LỊCH SỬ TRÒ CHUYỆN]\n";
        if (chatHistory && chatHistory.length > 0) {
            chatHistory.forEach(msg => {
                const roleName = msg.role === 'user' ? 'Bệnh nhân' : 'Trợ lý AI';
                fullPrompt += `${roleName}: ${msg.content}\n`;
            });
        } else {
            fullPrompt += "(Chưa có)\n";
        }
        
        fullPrompt += `\nBệnh nhân vừa hỏi: "${userMessage}"\nHãy đóng vai Trợ lý AI để trả lời câu hỏi trên ngay lập tức. Đừng lặp lại câu hỏi.`;

        return await this.route('chat', fullPrompt, { temperature: 0.4 });
    },

    async getShortExplanation(keyword, disease, treatment) {
        
        let prompt = `Bạn là chuyên gia y tế. Bệnh nhân đang được chẩn đoán: "${disease || 'Không rõ'}". Đơn thuốc: "${treatment || 'Không có'}".
Hãy giải thích SIÊU NGẮN GỌN (chỉ 2-3 câu) về chỉ số/thuật ngữ y khoa sau: "${keyword}".
Không cần lời chào hỏi, đi thẳng vào giải thích ý nghĩa.`;

        return await this.route('chat', prompt + this.getLanguagePromptInstruction(), { temperature: 0.2, noThinking: true, cacheable: true });
    },

    /** Kiểm tra nhanh xem hồ sơ có đơn thuốc hoặc ghi chú hẹn tái khám đáng để gọi AI trích xuất lịch hay không (tránh tốn API vô ích). */
    hasExtractableReminderText(recordData) {
        if (!recordData) return false;
        const clean = (s) => String(s || '').trim();
        const treatment = clean(recordData.treatment);
        const note = clean(recordData.note);
        const noContentRe = /^(không|không có|không rõ|không ghi nhận|trống|none|n\/a|-|\.+)$/i;
        const hasRealTreatment = treatment.length >= 4 && !noContentRe.test(treatment);
        if (hasRealTreatment) return true;
        // Không có đơn thuốc: chỉ gọi AI nếu phần ghi chú có dấu hiệu nhắc hẹn/ngày tháng tái khám
        if (note.length >= 4 && !noContentRe.test(note)) {
            return /(tái khám|khám lại|hẹn|lịch|xét nghiệm lại|siêu âm lại|kiểm tra lại|mũi\s*\d|nhắc lại|sau\s+\d+\s*(ngày|tuần|tháng|năm)|\b\d{1,2}[\/.-]\d{1,2}([\/.-]\d{2,4})?\b|\b20\d{2}-\d{2}-\d{2}\b)/i.test(note);
        }
        return false;
    },

    async extractSmartReminders(recordData) {
        // Tiết kiệm hạn mức API: nếu không có đơn thuốc và không có dấu hiệu hẹn tái khám (hoặc chưa cấu hình key OCR) thì bỏ qua ngay, không gọi AI.
        if (!this.hasExtractableReminderText(recordData)) {
            return { medications: [], followups: [] };
        }
        if (typeof AIConfig !== 'undefined' && !AIConfig.hasAnyKey('ocr')) {
            return null;
        }
        const settings = DataManager.getSettings();
        const tMorning = settings.medTimeMorning || '08:00';
        const tNoon = settings.medTimeNoon || '12:00';
        const tAfternoon = settings.medTimeAfternoon || '16:00';
        const tEvening = settings.medTimeEvening || '20:00';

        const prompt = `Hôm nay là: ${recordData.date}. Dựa vào hồ sơ dưới đây, hãy trích xuất lịch hẹn thông minh.
- Chẩn đoán: ${recordData.disease || 'Không rõ'}
- Đơn thuốc/Điều trị: ${recordData.treatment || 'Không rõ'}
- Ghi chú: ${recordData.note || 'Không rõ'}
- Loại hồ sơ: ${recordData.type || 'Không rõ'}

Nhiệm vụ của bạn là phân tích và trả về ĐÚNG 1 ĐỐI TƯỢNG JSON ĐƠN THUẦN (không bọc trong \`\`\`json markdown), có định dạng sau:
{
  "medications": [
    {
      "name": "Tên thuốc",
      "days": 5, // số ngày uống (số nguyên, mặc định 5 nếu không rõ)
      "times": ["${tMorning}", "${tEvening}"], // mảng các giờ uống. Chỉ dùng 3 mốc mặc định: Sáng=${tMorning}, Trưa=${tNoon}, Tối=${tEvening}. Nếu bắt buộc phải có chiều thì tự thêm giờ.
      "usage": "Uống trước khi ăn", // Cách dùng (trước ăn/sau ăn/ngậm/thoa...)
      "purpose": "Giảm đau, hạ sốt", // Công dụng (ngắn gọn)
      "contraindications": "Không dùng chung với rượu bia" // Chống chỉ định hoặc lưu ý quan trọng (nếu có)
    }
  ],
  "followups": [
      {
        "title": "Tên lịch hẹn (BẮT BUỘC KÈM TÊN CHUYÊN KHOA HOẶC PHÒNG KHÁM, vd: Tái khám Khoa Sản, Xét nghiệm máu Nhi Đồng... để tránh trùng lặp)",
        "date": "YYYY-MM-DD", // ngày hẹn. NẾU BÁC SĨ CHỈ GHI "sau 3 tháng" HAY "sau 1 tuần", HÃY TỰ TÍNH TOÁN RA NGÀY YYYY-MM-DD CHÍNH XÁC TỪ NGÀY KHÁM.
          "note": "Ghi chú hẹn chi tiết (BẮT BUỘC giữ lại ĐẦY ĐỦ các chỉ định xét nghiệm, siêu âm...)"
        }
    ]
  }
  
  Chú ý quan trọng về Lịch hẹn (followups):
  - NGUYÊN TẮC GỘP/TÁCH LỊCH HẸN: 
    + Nếu CÙNG 1 BÁC SĨ (cùng 1 tờ đơn/chuyên khoa) yêu cầu nhiều mục (vd: "Tái khám, xét nghiệm máu, siêu âm") trong CÙNG 1 NGÀY, hãy GỘP CHUNG chúng lại thành 1 lịch hẹn duy nhất (tiêu đề liệt kê đủ các mục) cho gọn gàng.
    + NHƯNG nếu có nhiều lịch hẹn diễn ra CÙNG NGÀY nhưng do CÁC BÁC SĨ KHÁC NHAU (từ các chuyên khoa khác nhau, vd: Phụ khoa và Nội khoa) chỉ định, thì BẮT BUỘC PHẢI TÁCH thành các lịch hẹn riêng biệt (tiêu đề ghi rõ tên chuyên khoa).
}

Chú ý:
- Nếu hồ sơ KHÔNG CÓ đơn thuốc, trả về "medications": [].
- Hãy đoán giờ uống hợp lý. Nếu bác sĩ ghi rõ giờ thì lấy đúng giờ đó. Nếu chỉ nói "uống 2 lần" hoặc "sáng tối", hãy dùng đúng mốc giờ mặc định: Sáng=${tMorning}, Tối=${tEvening}.`;

        try {
            let resText = '';
            // Trích xuất lịch uống thuốc & tái khám dùng chung AI đọc hồ sơ ('ocr') — trích xuất JSON nhẹ, không dùng AI tra cứu/phân tích trả phí
            resText = await this.route('ocr', prompt, { temperature: 0.1, json: true });

            let cleanResult = resText.trim();
            if (cleanResult.startsWith("```json")) cleanResult = cleanResult.replace(/^```json/, "");
            else if (cleanResult.startsWith("```")) cleanResult = cleanResult.replace(/^```/, "");
            if (cleanResult.endsWith("```")) cleanResult = cleanResult.replace(/```$/, "");
            
            return JSON.parse(cleanResult.trim());
        } catch (err) {
            console.error("Smart Reminder extraction error:", err);
            return null;
        }
    },

    // ==================== 7. VACCINE INTELLIGENCE (HỖ TRỢ TIÊM CHỦNG THÔNG MINH) ====================
    VACCINE_DATABASE: [
        {
            id: '6in1',
            keywords: ['6 trong 1', '6in1', '6 in 1', 'hexaxim', 'infanrix hexa', 'bạch hầu, ho gà, uốn ván, bại liệt, hib, viêm gan b'],
            name: 'Vắc xin 6 trong 1 (Hexaxim / Infanrix Hexa)',
            disease: 'Phòng 6 bệnh nguy hiểm: Bạch hầu, Ho gà, Uốn ván, Bại liệt, Viêm gan B và các bệnh do vi khuẩn Hib (Viêm phổi, Viêm màng não mủ).',
            schedule: 'Phác đồ 3 mũi cơ bản (2, 3, 4 tháng tuổi - mỗi mũi cách nhau 1 tháng), mũi 4 nhắc lại lúc 16-18 tháng tuổi.',
            totalDoses: 4,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 30, title: 'Tiêm mũi 2 vắc xin 6 trong 1 (Hexaxim/Infanrix)' },
                2: { nextDose: 3, intervalDays: 30, title: 'Tiêm mũi 3 vắc xin 6 trong 1 (Hexaxim/Infanrix)' },
                3: { nextDose: 4, intervalDays: 365, title: 'Tiêm mũi 4 nhắc lại vắc xin 6 trong 1 (lúc 16-18 tháng tuổi)' }
            },
            sideEffects: 'Sốt nhẹ 37.5°C - 38.5°C (thường trong 24-48h đầu), sưng đỏ, đau tại vị trí tiêm, quấy khóc nhẹ, biếng ăn thoáng qua.',
            careInstructions: 'Mặc quần áo thoáng mát, thấm hút mồ hôi. Chườm mát (khăn sạch thấm nước mát) tại vị trí tiêm để giảm sưng đau, tuyệt đối KHÔNG đắp khoai tây hay chanh lên vết tiêm. Cho bú nhiều lần hoặc uống nhiều nước. Dùng hạ sốt Paracetamol (10-15mg/kg/lần) nếu sốt >= 38.5°C.',
            warningSigns: 'Sốt cao liên tục >= 39°C không đáp ứng thuốc hạ sốt, co giật, khóc thét liên tục > 3 giờ, khó thở, thở rít, tím tái quanh môi, li bì khó đánh thức, phát ban toàn thân.'
        },
        {
            id: '5in1',
            keywords: ['5 trong 1', '5in1', '5 in 1', 'pentaxim', 'quinvaxem', 'sii'],
            name: 'Vắc xin 5 trong 1 (Pentaxim / SII)',
            disease: 'Phòng 5 bệnh: Bạch hầu, Ho gà, Uốn ván, Bại liệt (hoặc Viêm gan B), và Hib.',
            schedule: 'Phác đồ 3 mũi cơ bản (2, 3, 4 tháng tuổi - mỗi mũi cách 1 tháng), mũi 4 nhắc lại lúc 16-18 tháng.',
            totalDoses: 4,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 30, title: 'Tiêm mũi 2 vắc xin 5 trong 1' },
                2: { nextDose: 3, intervalDays: 30, title: 'Tiêm mũi 3 vắc xin 5 trong 1' },
                3: { nextDose: 4, intervalDays: 365, title: 'Tiêm mũi 4 nhắc lại vắc xin 5 trong 1' }
            },
            sideEffects: 'Sốt nhẹ, quấy khóc, sưng đỏ vết tiêm trong 1-2 ngày.',
            careInstructions: 'Theo dõi nhiệt độ mỗi 2-4h, cho trẻ bú nhiều, dùng thuốc hạ sốt theo chỉ định khi sốt >= 38.5°C.',
            warningSigns: 'Sốt cao liên tục, co giật, thở gấp, tím tái.'
        },
        {
            id: 'pneumo',
            keywords: ['phế cầu', 'synflorix', 'prevenar', 'prevenar 13', 'streptococcus pneumoniae'],
            name: 'Vắc xin Phế cầu (Synflorix / Prevenar 13)',
            disease: 'Phòng ngừa Viêm phổi, Viêm màng não, Viêm tai giữa cấp và Nhiễm trùng huyết do phế cầu khuẩn Streptococcus pneumoniae.',
            schedule: 'Trẻ nhỏ: 3 mũi cơ bản (cách nhau 1 tháng) + 1 mũi nhắc lại sau mũi 3 ít nhất 6 tháng (lúc 11-15 tháng tuổi). Người lớn/người già: 1 liều duy nhất.',
            totalDoses: 4,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 30, title: 'Tiêm mũi 2 vắc xin Phế cầu (Synflorix/Prevenar)' },
                2: { nextDose: 3, intervalDays: 30, title: 'Tiêm mũi 3 vắc xin Phế cầu' },
                3: { nextDose: 4, intervalDays: 180, title: 'Tiêm mũi 4 nhắc lại vắc xin Phế cầu' }
            },
            sideEffects: 'Đau, sưng cứng tại chỗ tiêm, sốt nhẹ, chán ăn, quấy khóc trong 24-48h.',
            careInstructions: 'Chườm mát chỗ tiêm, cho trẻ bú nhiều, không xoa dầu nóng vào vết tiêm.',
            warningSigns: 'Sốt cao >= 39°C, phát ban, thở rít, co giật.'
        },
        {
            id: 'rota',
            keywords: ['rota', 'rotarix', 'rotateq', 'rotavin'],
            name: 'Vắc xin ngừa Rota Virus (Rotarix / Rotateq / Rotavin)',
            disease: 'Phòng ngừa Viêm dạ dày - ruột cấp tính và Tiêu chảy mất nước nặng do Rotavirus.',
            schedule: 'Rotarix (uống 2 liều, cách 1 tháng, hoàn thành trước 6 tháng tuổi). Rotateq (uống 3 liều, cách 1 tháng, hoàn thành trước 8 tháng tuổi).',
            totalDoses: 2,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 30, title: 'Uống liều 2 vắc xin ngừa Rota Virus' },
                2: { nextDose: 3, intervalDays: 30, title: 'Uống liều 3 vắc xin Rota (nếu dùng phác đồ Rotateq 3 liều)' }
            },
            sideEffects: 'Nôn trớ nhẹ, đi ngoài phân lỏng nhẹ trong 1-2 ngày.',
            careInstructions: 'Cho uống từng thìa nhỏ, không cho bú quá no ngay sau khi uống vắc xin 15-30 phút.',
            warningSigns: 'Nôn ói liên tục, tiêu chảy phân có máu, khóc thắt từng cơn do đau bụng.'
        },
        {
            id: 'flu',
            keywords: ['cúm', 'vaxigrip', 'vaxigrip tetra', 'influvac', 'gc flu', 'influenza'],
            name: 'Vắc xin Cúm mùa (Vaxigrip Tetra / Influvac Tetra)',
            disease: 'Phòng ngừa Cúm mùa do các chủng virus cúm A (H1N1, H3N2) và cúm B.',
            schedule: 'Trẻ 6 tháng - dưới 9 tuổi chưa từng tiêm cúm: 2 mũi cách nhau 1 tháng. Trẻ >= 9 tuổi và người lớn: 1 mũi/năm (tiêm nhắc định kỳ hàng năm).',
            totalDoses: 2,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 30, title: 'Tiêm mũi 2 vắc xin Cúm mùa (hoặc tiêm nhắc hàng năm)' },
                2: { nextDose: 'Nhắc lại hàng năm', intervalDays: 365, title: 'Tiêm nhắc lại vắc xin Cúm mùa định kỳ hàng năm' }
            },
            sideEffects: 'Đau mỏi cơ, sưng nhẹ bắp tay, sốt nhẹ hoặc ớn lạnh thoáng qua trong 24h.',
            careInstructions: 'Nghỉ ngơi, uống đủ nước, vận động nhẹ nhàng cánh tay để giảm ê ẩm.',
            warningSigns: 'Khó thở, phát ban nổi mề đay toàn thân, sưng mặt hoặc môi.'
        },
        {
            id: 'hpv',
            keywords: ['hpv', 'gardasil', 'gardasil 9', 'gardasil 4', 'ung thư cổ tử cung', 'sùi mào gà'],
            name: 'Vắc xin HPV (Gardasil 9 / Gardasil 4)',
            disease: 'Phòng ngừa Ung thư cổ tử cung, ung thư âm hộ/âm đạo/hậu môn, ung thư vòm họng và sùi mào gà sinh dục do virus HPV.',
            schedule: 'Từ 9 - 14 tuổi: Phác đồ 2 mũi (0 - 6 tháng). Từ 15 - 45 tuổi: Phác đồ 3 mũi (0 - 2 - 6 tháng: mũi 2 cách mũi 1 là 2 tháng, mũi 3 cách mũi 2 là 4 tháng).',
            totalDoses: 3,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 60, title: 'Tiêm mũi 2 vắc xin HPV (Gardasil)' },
                2: { nextDose: 3, intervalDays: 120, title: 'Tiêm mũi 3 vắc xin HPV (Gardasil)' }
            },
            sideEffects: 'Đau nhức bắp tay chỗ tiêm, sưng đỏ, sốt nhẹ, mệt mỏi hoặc đau đầu thoáng qua.',
            careInstructions: 'Ngồi nghỉ tại chỗ theo dõi ít nhất 30 phút sau tiêm để phòng ngừa phản xạ choáng ngất.',
            warningSigns: 'Choáng ngất kéo dài, nổi mề đay, khó thở, thở rít.'
        },
        {
            id: 'varicella',
            keywords: ['thủy đậu', 'varivax', 'varicella', 'varilrix', 'trái rạ'],
            name: 'Vắc xin Thủy đậu (Varivax / Varicella / Varilrix)',
            disease: 'Phòng bệnh Thủy đậu (Trái rạ) và các biến chứng nguy hiểm như viêm phổi, viêm não, nhiễm trùng da.',
            schedule: 'Trẻ em từ 9-12 tháng trở lên: 2 mũi. Trẻ nhỏ: Mũi 2 cách mũi 1 ít nhất 3 tháng (hoặc lúc 4-6 tuổi). Người lớn/trẻ >= 13 tuổi: Mũi 2 cách mũi 1 ít nhất 1 tháng.',
            totalDoses: 2,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 90, title: 'Tiêm mũi 2 vắc xin Thủy đậu' }
            },
            sideEffects: 'Sưng đau vết tiêm, có thể nổi vài nốt ban dạng phỏng nước nhẹ sau 1-2 tuần.',
            careInstructions: 'Giữ vệ sinh da sạch sẽ, không chà xát hoặc làm vỡ các nốt ban nếu có.',
            warningSigns: 'Sốt cao, nốt phỏng mưng mủ lan rộng toàn thân, lơ mơ.'
        },
        {
            id: 'mmr',
            keywords: ['sởi', 'quai bị', 'rubella', 'mmr', 'mmr ii', 'priorix', 'sởi - quai bị - rubella'],
            name: 'Vắc xin Sởi - Quai bị - Rubella (MMR II / Priorix)',
            disease: 'Phòng 3 bệnh truyền nhiễm nguy hiểm: Sởi (viêm phổi, viêm não), Quai bị (viêm tinh hoàn/buồng trứng), và Rubella (hội chứng Rubella bẩm sinh).',
            schedule: 'Mũi 1 lúc 9 hoặc 12 tháng tuổi, mũi 2 nhắc lại sau 3-5 năm (lúc 4-6 tuổi) hoặc cách mũi 1 ít nhất 1 tháng đối với người lớn.',
            totalDoses: 2,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 365 * 3, title: 'Tiêm mũi 2 nhắc lại vắc xin Sởi - Quai bị - Rubella (MMR)' }
            },
            sideEffects: 'Sốt nhẹ, phát ban dạng sởi thoáng qua sau 7-12 ngày, sưng nhẹ tuyến mang tai.',
            careInstructions: 'Theo dõi thân nhiệt, uống nhiều nước ấm, nghỉ ngơi.',
            warningSigns: 'Sốt cao liên tục, phát ban dày đặc kèm ho rũ rượi, co giật.'
        },
        {
            id: 'je',
            keywords: ['viêm não nhật bản', 'imojev', 'jevax'],
            name: 'Vắc xin Viêm não Nhật Bản (Imojev / Jevax)',
            disease: 'Phòng bệnh Viêm não Nhật Bản B do virus truyền qua muỗi Culex gây tổn thương hệ thần kinh trung ương vĩnh viễn.',
            schedule: 'Imojev: Mũi 1 lúc 9 tháng tuổi, mũi 2 sau mũi 1 là 1 năm. Jevax: Mũi 1, mũi 2 sau 1-2 tuần, mũi 3 sau 1 năm, sau đó mỗi 3 năm tiêm nhắc 1 lần.',
            totalDoses: 2,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 365, title: 'Tiêm mũi 2 vắc xin Viêm não Nhật Bản (Imojev)' }
            },
            sideEffects: 'Đau chỗ tiêm, sốt nhẹ, mệt mỏi trong 1-2 ngày.',
            careInstructions: 'Cho trẻ nghỉ ngơi, uống nhiều nước, chườm mát khi cần.',
            warningSigns: 'Sốt cao, co giật, nôn vọt, đau đầu dữ dội, li bì.'
        },
        {
            id: 'tetanus',
            keywords: ['uốn ván', 'vat', 'tetavax', 'td', 'boostrix'],
            name: 'Vắc xin Uốn ván (VAT / Boostrix / Td)',
            disease: 'Phòng bệnh Uốn ván do độc tố trực khuẩn Clostridium tetani xâm nhập qua vết thương trầy xước, rách da.',
            schedule: 'Phụ nữ mang thai: Mũi 1 khi thai > 20 tuần, mũi 2 cách ít nhất 1 tháng (trước sinh 1 tháng). Người có vết thương: tiêm ngay + mũi nhắc sau 1 tháng và 6 tháng. Tiêm nhắc định kỳ 10 năm/lần.',
            totalDoses: 3,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 30, title: 'Tiêm mũi 2 vắc xin Uốn ván' },
                2: { nextDose: 3, intervalDays: 180, title: 'Tiêm mũi 3 nhắc lại vắc xin Uốn ván' }
            },
            sideEffects: 'Đau buốt, sưng cứng tại bắp tay tiêm (rất phổ biến), sốt nhẹ.',
            careInstructions: 'Không xoa bóp bắp tay, có thể chườm mát nhẹ nhàng để giảm nhức.',
            warningSigns: 'Cứng hàm, co cứng cơ, sưng nề lan rộng toàn cánh tay.'
        },
        {
            id: 'rabies',
            keywords: ['dại', 'verorab', 'abhayrab', 'rabies', 'chó cắn', 'mèo cắn'],
            name: 'Vắc xin phòng Bệnh Dại (Verorab / Abhayrab)',
            disease: 'Phòng bệnh Dại sau khi bị động vật (chó, mèo, dơi...) cắn, cào hoặc liếm vào vết thương hở.',
            schedule: 'Phác đồ tiêm bắp 5 mũi sau phơi nhiễm: Ngày 0 - 3 - 7 - 14 - 28. Phác đồ tiêm trong da 4 lần: Ngày 0, 3, 7, 28.',
            totalDoses: 5,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 3, title: 'Tiêm mũi 2 vắc xin phòng Dại (Ngày 3)' },
                2: { nextDose: 3, intervalDays: 4, title: 'Tiêm mũi 3 vắc xin phòng Dại (Ngày 7)' },
                3: { nextDose: 4, intervalDays: 7, title: 'Tiêm mũi 4 vắc xin phòng Dại (Ngày 14)' },
                4: { nextDose: 5, intervalDays: 14, title: 'Tiêm mũi 5 vắc xin phòng Dại (Ngày 28)' }
            },
            sideEffects: 'Đau tại chỗ tiêm, sốt nhẹ, đau đầu, mệt mỏi.',
            careInstructions: 'Tuyệt đối KHÔNG bỏ dở phác đồ, phải tiêm đúng ngày hẹn để đảm bảo kháng thể.',
            warningSigns: 'Sốt cao, co giật, sợ gió, sợ nước.'
        },
        {
            id: 'hepb',
            keywords: ['viêm gan b', 'engerix b', 'euvax b', 'gene-hbvax'],
            name: 'Vắc xin Viêm gan B (Engerix B / Euvax B)',
            disease: 'Phòng bệnh Viêm gan virus B mạn tính, xơ gan và ung thư gan nguyên phát.',
            schedule: 'Người lớn/trẻ em: Phác đồ 3 mũi (0 - 1 - 6 tháng: mũi 2 cách mũi 1 là 1 tháng, mũi 3 cách mũi 2 là 5 tháng).',
            totalDoses: 3,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 30, title: 'Tiêm mũi 2 vắc xin Viêm gan B' },
                2: { nextDose: 3, intervalDays: 150, title: 'Tiêm mũi 3 vắc xin Viêm gan B' }
            },
            sideEffects: 'Đau nhẹ tại chỗ tiêm, sốt nhẹ thoáng qua.',
            careInstructions: 'Nghỉ ngơi, ăn uống đầy đủ dinh dưỡng.',
            warningSigns: 'Dị ứng, mề đay toàn thân, khó thở.'
        },
        {
            id: 'hepa',
            keywords: ['viêm gan a', 'avaxim', 'havax', 'mepaquin'],
            name: 'Vắc xin Viêm gan A (Avaxim / Havax)',
            disease: 'Phòng bệnh Viêm gan virus A lây truyền qua đường ăn uống, nước sinh hoạt.',
            schedule: 'Phác đồ 2 liều cách nhau 6 - 12 tháng.',
            totalDoses: 2,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 180, title: 'Tiêm mũi 2 nhắc lại vắc xin Viêm gan A' }
            },
            sideEffects: 'Đau chỗ tiêm, mệt mỏi nhẹ.',
            careInstructions: 'Uống đủ nước, ăn chín uống sôi.',
            warningSigns: 'Vàng da, sốt cao kéo dài.'
        },
        {
            id: 'meningo',
            keywords: ['não mô cầu', 'menactra', 'bexsero', 'mengoc bc', 'neisseria meningitidis'],
            name: 'Vắc xin Não mô cầu (Menactra / Bexsero / Mengoc BC)',
            disease: 'Phòng Viêm màng não mủ và Nhiễm khuẩn huyết tối cấp do vi khuẩn não mô cầu nhóm A, C, Y, W-135 hoặc nhóm B.',
            schedule: 'Menactra (ACWY): Trẻ 9-23 tháng tiêm 2 liều cách 3 tháng; trẻ >= 2 tuổi tiêm 1 liều. Bexsero (nhóm B): 2 liều cách nhau 1-2 tháng. Mengoc BC (nhóm B+C): 2 liều cách 6-8 tuần.',
            totalDoses: 2,
            nextDoseRules: {
                1: { nextDose: 2, intervalDays: 60, title: 'Tiêm mũi 2 vắc xin Não mô cầu' }
            },
            sideEffects: 'Đau nhức chỗ tiêm, sốt, cáu kỉnh ở trẻ nhỏ.',
            careInstructions: 'Chườm mát, cho trẻ bú nhiều, theo dõi thân nhiệt.',
            warningSigns: 'Sốt cao, xuất hiện các nốt ban xuất huyết hoại tử trên da, nôn vọt, cứng gáy.'
        }
    ],

    /**
     * Tìm thông tin vắc xin phù hợp trong từ điển dựa vào văn bản
     * @param {string} text - tên bệnh, đơn thuốc, ghi chú
     * @returns {object|null}
     */
    findVaccineInfo(text) {
        if (!text) return null;
        const lower = text.toLowerCase();
        for (const vac of this.VACCINE_DATABASE) {
            if (vac.keywords.some(kw => lower.includes(kw))) {
                return vac;
            }
        }
        return null;
    },

    /**
     * Trích xuất số mũi tiêm hiện tại từ văn bản (VD: "mũi 1", "mũi 2", "liều 1", "dose 1")
     * @param {string} text
     * @returns {number}
     */
    extractDoseNumber(text) {
        if (!text) return 1;
        const match = text.match(/mũi\s*(\d+)|liều\s*(\d+)|lần\s*(\d+)|dose\s*(\d+)/i);
        if (match) {
            return parseInt(match[1] || match[2] || match[3] || match[4], 10);
        }
        if (/nhắc lại|tiêm nhắc/i.test(text)) return 4;
        return 1;
    },

    /**
     * Tính toán ngày hẹn và thông tin mũi tiêm tiếp theo
     * @param {string} vaccineText - Tên vắc xin / chẩn đoán / ghi chú
     * @param {string} injectedDate - Ngày tiêm (YYYY-MM-DD)
     * @param {number} [overrideDose] - Mũi số mấy nếu đã biết
     * @returns {object|null}
     */
    calculateNextVaccineDose(vaccineText, injectedDate, overrideDose = null) {
        const vac = this.findVaccineInfo(vaccineText);
        const currentDose = overrideDose || this.extractDoseNumber(vaccineText);
        const baseDate = injectedDate ? new Date(injectedDate) : new Date();
        if (isNaN(baseDate.getTime())) return null;

        if (vac && vac.nextDoseRules && vac.nextDoseRules[currentDose]) {
            const rule = vac.nextDoseRules[currentDose];
            const nextDate = new Date(baseDate.getTime() + rule.intervalDays * 24 * 60 * 60 * 1000);
            const nextDateStr = nextDate.toISOString().split('T')[0];

            return {
                isVaccine: true,
                vaccineId: vac.id,
                vaccineName: vac.name,
                diseaseTarget: vac.disease,
                currentDose: currentDose,
                nextDose: rule.nextDose,
                nextDoseTitle: rule.title,
                nextDoseDate: nextDateStr,
                intervalDays: rule.intervalDays,
                schedule: vac.schedule,
                sideEffects: vac.sideEffects,
                careInstructions: vac.careInstructions,
                warningSigns: vac.warningSigns,
                defaultNote: `Nhắc lịch tiêm: ${rule.title}. Mang theo sổ tiêm chủng, kiểm tra sức khỏe tốt trước khi tiêm.`
            };
        }

        // Nếu là tiêm chủng nhưng không khớp vắc xin cụ thể, mặc định gợi ý mũi sau 30 ngày
        const isGenericVaccine = /tiêm phòng|tiêm chủng|vắc xin|vaccine/i.test(vaccineText);
        if (isGenericVaccine) {
            const nextDate = new Date(baseDate.getTime() + 30 * 24 * 60 * 60 * 1000);
            const nextDateStr = nextDate.toISOString().split('T')[0];
            return {
                isVaccine: true,
                vaccineId: 'generic',
                vaccineName: vaccineText,
                diseaseTarget: 'Phòng ngừa bệnh truyền nhiễm',
                currentDose: currentDose,
                nextDose: currentDose + 1,
                nextDoseTitle: `Tiêm mũi ${currentDose + 1} (${vaccineText})`,
                nextDoseDate: nextDateStr,
                intervalDays: 30,
                schedule: 'Tham khảo lịch hẹn trên sổ tiêm chủng hoặc tư vấn của bác sĩ.',
                sideEffects: 'Sốt nhẹ, sưng đau vị trí tiêm trong 24-48h.',
                careInstructions: 'Theo dõi thân nhiệt, chườm mát chỗ tiêm, uống nhiều nước.',
                warningSigns: 'Sốt cao liên tục >= 39°C, co giật, khó thở, phát ban toàn thân.',
                defaultNote: `Nhắc lịch tiêm: Tiêm mũi tiếp theo. Mang theo sổ tiêm chủng.`
            };
        }

        return null;
    },

    /**
     * Tạo bài viết tư vấn chuyên sâu về Vắc xin (dùng từ điển chuẩn + AI)
     * @param {string} vaccineText - Tên vắc xin / chẩn đoán
     * @param {string} injectedDate - Ngày tiêm
     * @param {string} [memberName] - Tên người tiêm
     * @returns {Promise<string>} Markdown bài viết tư vấn
     */
    async getVaccineConsultation(vaccineText, injectedDate = '', memberName = '') {
        const info = this.calculateNextVaccineDose(vaccineText, injectedDate);
        if (info && info.vaccineId !== 'generic') {
            return `### 💉 Cẩm nang Y khoa: ${info.vaccineName}

#### 1. Bệnh phòng ngừa
- **Tác dụng:** ${info.diseaseTarget}

#### 2. Phác đồ tiêm chủng chuẩn
- **Lịch tiêm:** ${info.schedule}
${info.nextDoseDate ? `- **Dự kiến mũi tiếp theo (${info.nextDoseTitle}):** Ngày **${info.nextDoseDate}** (cách mũi vừa tiêm khoảng ${info.intervalDays} ngày).` : ''}

#### 3. Phản ứng phụ thường gặp sau tiêm
- ${info.sideEffects}

#### 4. Hướng dẫn chăm sóc tại nhà
- ${info.careInstructions}

#### 5. 🚨 Dấu hiệu nguy hiểm cần đưa đi khám ngay
- ${info.warningSigns}

---
*Lưu ý: Thông tin trên mang tính chất tham khảo chuẩn y khoa. Vui lòng luôn mang theo Sổ tiêm chủng và tuân thủ chỉ định của Bác sĩ tại cơ sở tiêm chủng.*`;
        }

        // Nếu là loại vắc xin chưa có trong từ điển, gọi AI tra cứu chuyên sâu
        const prompt = `Bạn là một bác sĩ chuyên gia tiêm chủng vắc xin hàng đầu. Bệnh nhân${memberName ? ' ' + memberName : ''} vừa tiêm loại vắc xin sau: "${vaccineText}" vào ngày ${injectedDate || 'gần đây'}.
Hãy cung cấp một bài viết hướng dẫn chuyên sâu chi tiết bằng định dạng Markdown rõ ràng, bao gồm:
1. **Thông tin loại Vắc xin & Tác dụng:** Vắc xin này phòng ngừa bệnh gì? Hiệu quả bảo vệ?
2. **Phác đồ tiêm chuẩn:** Cần tiêm bao nhiêu mũi? Khoảng cách giữa các mũi là bao lâu? (Gợi ý cụ thể ngày tiêm mũi tiếp theo nếu có ngày tiêm).
3. **Phản ứng phụ thường gặp:** Sốt, sưng đau, quấy khóc... và thời gian kéo dài.
4. **Hướng dẫn chăm sóc & Hạ sốt:** Cách chườm vết tiêm, dùng thuốc hạ sốt an toàn, dinh dưỡng.
5. **Dấu hiệu cảnh báo cấp cứu:** Những biểu hiện bất thường nào cần đưa ngay đến bệnh viện?

Viết với văn phong khoa học, chuẩn y khoa, ân cần và dễ hiểu.`;

        return await this.route('search', prompt + this.getLanguagePromptInstruction(), { temperature: 0.2, cacheable: true });
    }
};

