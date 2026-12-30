/**
 * UI — tập hợp các hàm hiển thị (render) và tiện ích định dạng dùng chung cho toàn bộ ứng dụng.
 * Quy ước: mọi dữ liệu do người dùng nhập (tên, ghi chú, chẩn đoán...) phải đi qua
 * `UI.escapeHtml()` trước khi được chèn vào chuỗi HTML bằng template literal, để tránh
 * lỗi hiển thị vỡ layout hoặc chèn mã HTML/script không mong muốn (XSS lưu trữ).
 * Nội dung do AI trả về (định dạng Markdown) phải đi qua `UI.renderMarkdown()` thay vì
 * gọi `marked.parse()` trực tiếp, vì hàm này khử trùng (sanitize) kết quả bằng DOMPurify.
 */
const UI = {
    // ==================== TIỆN ÍCH CHUNG ====================

    /**
     * Chuyển các ký tự đặc biệt HTML thành entity tương ứng để chèn an toàn vào innerHTML.
     * @param {*} value - giá trị bất kỳ (sẽ được ép kiểu chuỗi)
     * @returns {string}
     */
    escapeHtml(value) {
        if (value === null || value === undefined) return '';
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    },

    /**
     * Escape HTML rồi chuyển ký tự xuống dòng thành thẻ <br>.
     * Hỗ trợ cả xuống dòng thật (\n, từ textarea) lẫn chuỗi "\n" hai ký tự
     * (đôi khi xuất hiện trong dữ liệu do AI trả về dưới dạng JSON string).
     * @param {string} text
     * @returns {string}
     */
    nl2br(text) {
        if (!text) return '';
        return this.escapeHtml(text)
            .replace(/\\n/g, '\n')
            .replace(/\r\n|\r|\n/g, '<br>');
    },

    /**
     * Render Markdown (từ AI) thành HTML đã được khử trùng (sanitize) bằng DOMPurify.
     * Luôn dùng hàm này thay vì gọi marked.parse() trực tiếp khi chèn vào innerHTML.
     * @param {string} text - nội dung Markdown
     * @returns {string} HTML an toàn để gán vào innerHTML
     */
    renderMarkdown(text) {
        if (!text) return '';
        let raw;
        if (typeof marked !== 'undefined') {
            raw = marked.parse(text);
        } else {
            console.warn('Thư viện marked chưa tải được — hiển thị văn bản thô.');
            raw = this.nl2br(text);
        }
        if (typeof DOMPurify !== 'undefined') {
            return DOMPurify.sanitize(raw);
        }
        // Fail-closed: không có DOMPurify thì TUYỆT ĐỐI không chèn HTML thô do AI/Markdown sinh ra — chỉ hiện văn bản đã escape.
        console.warn('Thư viện DOMPurify chưa tải được — hiển thị văn bản thô (đã escape) thay vì HTML.');
        return this.nl2br(text);
    },

    /**
     * Trả về URL ảnh đại diện: dùng ảnh đã lưu nếu có, nếu không thì tạo ảnh chữ cái
     * đầu tự động (thay cho đường dẫn cục bộ 'assets/default-avatar.png' vốn không tồn tại
     * trong dự án, gây lỗi ảnh vỡ trước đây).
     * @param {{name?: string, nickname?: string, avatar?: string}|null} member
     * @returns {string}
     */
    getAvatarUrl(member) {
        if (member && member.avatar) return member.avatar;
        // Tự vẽ ảnh chữ cái đầu bằng SVG nội tuyến — không gửi tên thành viên tới dịch vụ bên thứ ba.
        const label = ((member && (member.nickname || member.name)) || '?').trim();
        const initials = (label.split(/\s+/).filter(Boolean).slice(-2).map(w => Array.from(w)[0]).join('') || '?').toUpperCase();
        let h = 0;
        for (const ch of label) h = (h * 31 + ch.codePointAt(0)) % 360;
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">' +
            '<rect width="128" height="128" fill="hsl(' + h + ',55%,48%)"/>' +
            '<text x="64" y="64" dy=".35em" text-anchor="middle" font-family="Arial,sans-serif" font-size="52" font-weight="600" fill="#fff">' +
            initials.replace(/[<>&"']/g, '') + '</text></svg>';
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    },

    /**
     * Copy thuộc tính title -> aria-label cho các phần tử chưa có aria-label, để hỗ trợ
     * trình đọc màn hình (screen reader) hiểu được các nút chỉ có icon, không có chữ.
     * @param {ParentNode} [scope] - phạm vi tìm kiếm, mặc định toàn bộ document
     */
    enhanceA11y(scope) {
        (scope || document).querySelectorAll('[title]:not([aria-label])').forEach(el => {
            el.setAttribute('aria-label', el.getAttribute('title'));
        });
    },

    /**
     * Điền danh sách <option> cho một <datalist>.
     * @param {string} id - id của phần tử <datalist>
     * @param {string[]} values
     */
    populateDatalist(id, values) {
        const el = document.getElementById(id);
        if (!el) return;
        el.innerHTML = '';
        values.forEach(v => {
            const opt = document.createElement('option');
            opt.value = v;
            el.appendChild(opt);
        });
    },

    // ==================== ĐỊNH DẠNG ====================

    formatDate(dateString) {
        if (!dateString) return "";
        const parts = dateString.split('-');
        if (parts.length === 3) {
            return `${parts[2]}/${parts[1]}/${parts[0]}`;
        }
        return dateString;
    },
    /** Chuyển mọi giá trị chi phí (số hoặc chuỗi có dấu chấm/phẩy phân cách hàng nghìn như "30.490.000") về số nguyên VNĐ chuẩn. */
    parseCostNumber(value) {
        if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
        if (value === null || value === undefined) return 0;
        const s = String(value).trim();
        if (!s) return 0;
        if (/^\d+\.\d{1,2}$/.test(s)) return Math.max(0, Math.round(parseFloat(s)));
        const digits = s.replace(/\D+/g, '');
        if (!digits) return 0;
        const n = parseInt(digits, 10);
        return Number.isFinite(n) && n > 0 ? n : 0;
    },
    /** Định dạng chi phí cho ô nhập liệu (có dấu phân cách hàng nghìn dễ đọc, vd: "30.490.000"; để trống nếu chưa nhập). */
    formatCostInput(value) {
        if (value === '' || value === null || value === undefined) return '';
        const s = String(value).trim();
        if (!s) return '';
        const n = this.parseCostNumber(value);
        if (n === 0) return /0/.test(s) ? '0' : '';
        return new Intl.NumberFormat('vi-VN').format(n);
    },
    formatCurrency(amount) {
        const n = this.parseCostNumber(amount);
        if (!n) return "0 VNĐ";
        return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(n);
    },

    /**
     * Ước tính tuổi từ ngày sinh (member.dob). Hỗ trợ cả 2 định dạng đang được lưu:
     * - "dd/mm/yyyy" (khi người dùng nhập ngày sinh đầy đủ)
     * - "yyyy" (khi người dùng chỉ nhập năm sinh, chế độ "Chỉ nhập Năm")
     * @param {string} dob
     * @returns {{label: string}|null} null nếu không có/không đọc được ngày sinh
     */
    calculateAge(dob) {
        if (!dob) return null;

        // Chỉ có năm sinh -> chỉ ước tính theo năm, không tính chính xác theo ngày/tháng
        if (/^\d{4}$/.test(dob)) {
            const years = new Date().getFullYear() - parseInt(dob, 10);
            if (isNaN(years) || years < 0 || years > 130) return null;
            const suffix = (typeof I18n !== 'undefined') ? I18n.t('member_age_suffix', 'tuổi') : 'tuổi';
            return { label: `~${years} ${suffix}` };
        }

        let birthDate;
        if (dob.includes('/')) {
            const [dd, mm, yyyy] = dob.split('/');
            birthDate = new Date(`${yyyy}-${mm}-${dd}`);
        } else {
            birthDate = new Date(dob);
        }
        if (isNaN(birthDate.getTime())) return null;

        const today = new Date();
        let years = today.getFullYear() - birthDate.getFullYear();
        const monthDiff = today.getMonth() - birthDate.getMonth();
        if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
            years--;
        }
        if (years < 0 || years > 130) return null;
        const suffix = (typeof I18n !== 'undefined') ? I18n.t('member_age_suffix', 'tuổi') : 'tuổi';
        return { label: `${years} ${suffix}` };
    },

    /**
     * Chuẩn hoá & phân loại "Loại khám" (type) thành nhãn hiển thị + màu sắc.
     * Nhận diện các giá trị cũ/hệ thống (routine/mild/severe/chronic...) lẫn các giá trị
     * tự do người dùng/AI nhập vào, sinh màu ổn định theo hash cho các loại chưa biết.
     */
    getTypeInfo(type) {
        const t = (k, f) => (typeof I18n !== 'undefined') ? I18n.t(k, f) : f;
        if (!type) return { text: t('type_uncategorized', 'Chưa phân loại'), style: 'background: #f5f5f5; color: #7f8c8d;' };

        // Handle legacy/standard strings
        const typeLower = type.toLowerCase().trim();
        if (typeLower === 'routine' || typeLower === 'khám sức khỏe tổng quát' || typeLower === 'định kỳ' || typeLower === 'general checkup' || typeLower === '健康診断' || typeLower === '常规体检')
            return { text: t('type_routine', 'Khám sức khỏe tổng quát'), style: 'background: #e1f5fe; color: #0277bd;' };
        if (typeLower === 'mild' || typeLower === 'bệnh lý cấp tính (nhẹ)' || typeLower === 'nhẹ' || typeLower === 'acute (mild)' || typeLower === '急性疾患（軽度）' || typeLower === '急性病（轻度）')
            return { text: t('type_mild', 'Bệnh lý cấp tính (Nhẹ)'), style: 'background: #f1f8e9; color: #33691e;' };
        if (typeLower === 'severe' || typeLower === 'bệnh lý cấp tính (nặng)' || typeLower === 'bệnh lý cấp tính (nặng/cấp cứu)' || typeLower === 'nặng' || typeLower === 'acute (severe)' || typeLower === 'emergency' || typeLower === '急性疾患（重度・救急）' || typeLower === '急性病（重度/急诊）')
            return { text: t('type_severe', 'Bệnh lý cấp tính (Nặng/Cấp cứu)'), style: 'background: #fbe9e7; color: #bf360c;' };
        if (typeLower === 'chronic' || typeLower === 'bệnh lý mạn tính' || typeLower === 'mãn tính' || typeLower === 'chronic disease' || typeLower === '慢性疾患' || typeLower === '慢性病')
            return { text: t('type_chronic', 'Bệnh lý mạn tính'), style: 'background: #f3e5f5; color: #4a148c;' };

        // Dynamic types
        const hue = this._hashHue(type);
        return {
            text: type,
            style: `background: hsla(${hue}, 70%, 90%, 1); color: hsl(${hue}, 80%, 30%);`
        };
    },

    /** Trả về một mã màu đặc (solid) ổn định ứng với một nhãn "Loại khám", dùng cho biểu đồ cột. */
    getTypeColor(type) {
        const known = {
            'Khám sức khỏe tổng quát': '#0277bd',
            'Bệnh lý cấp tính (Nhẹ)': '#33691e',
            'Bệnh lý cấp tính (Nặng/Cấp cứu)': '#bf360c',
            'Bệnh lý mạn tính': '#4a148c',
            'Chưa phân loại': '#7f8c8d'
        };
        const label = this.getTypeInfo(type).text;
        if (known[label]) return known[label];
        return `hsl(${this._hashHue(label)}, 65%, 42%)`;
    },

    _hashHue(str) {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            hash = str.charCodeAt(i) + ((hash << 5) - hash);
        }
        return Math.abs(hash) % 360;
    },

    // ==================== 1. Render Members Dashboard ====================
    renderMembersList(members) {
        const grid = document.getElementById('members-grid');
        grid.innerHTML = '';

        if (members.length === 0) {
            grid.innerHTML = `<div style="grid-column: 1/-1; text-align: center; color: var(--text-muted);">
                <span class="material-symbols-rounded" style="font-size: 48px; margin-bottom: 10px; display: block;">group</span>
                ${(typeof I18n !== 'undefined' ? I18n.t('no_members', 'Chưa có thành viên nào. Hãy thêm thành viên mới!') : 'Chưa có thành viên nào. Hãy thêm thành viên mới!')}
            </div>`;
            return;
        }

        members.forEach(member => {
            const records = DataManager.getRecords(member.id);
            const totalRecords = records.length;
            const lastVisit = records.length > 0 ? this.formatDate(records[0].date) : (typeof I18n !== 'undefined' ? I18n.t('not_visited_yet', 'Chưa khám') : 'Chưa khám');

            const card = document.createElement('div');
            card.className = 'member-card';
            card.dataset.id = member.id;
            card.setAttribute('role', 'button');
            card.setAttribute('tabindex', '0');
            const displayNameRaw = member.nickname ? member.nickname : member.name;
            const displayName = this.escapeHtml(displayNameRaw);
            card.setAttribute('aria-label', `Xem hồ sơ của ${displayNameRaw}`);
            card.innerHTML = `
                <img src="${this.escapeHtml(this.getAvatarUrl(member))}" alt="${displayName}" class="member-avatar">
                <h3>${displayName}</h3>
                <div class="member-stats">
                    <span class="stat-badge">${totalRecords} ${(typeof I18n !== 'undefined' ? I18n.t('records_suffix', 'hồ sơ') : 'hồ sơ')}</span>
                    <span class="stat-badge">${this.escapeHtml(lastVisit)}</span>
                </div>
            `;
            grid.appendChild(card);
        });

        this.enhanceA11y(grid);
    },

    // ==================== 2. Render Member Profile ====================
    renderMemberProfile(member) {
        const profileContainer = document.getElementById('tab-profile');

        let customFieldsHTML = '';
        if (member.customFields && member.customFields.length > 0) {
            member.customFields.forEach(field => {
                customFieldsHTML += `
                <div class="profile-item">
                    <label>${this.escapeHtml(field.key)}</label>
                    <p>${this.escapeHtml(field.value)}</p>
                </div>
                `;
            });
        }

        const ageInfo = this.calculateAge(member.dob);

        profileContainer.innerHTML = `
            <div class="profile-grid">
                <div class="profile-item">
                    <label>Họ và Tên</label>
                    <p>${this.escapeHtml(member.name)}</p>
                </div>
                <div class="profile-item">
                    <label>Ngày sinh / Năm sinh</label>
                    <p>${this.escapeHtml(this.formatDate(member.dob))}</p>
                </div>
                <div class="profile-item">
                    <label>Số tuổi</label>
                    <p>${ageInfo ? this.escapeHtml(ageInfo.label) : 'Chưa xác định'}</p>
                </div>
                <div class="profile-item">
                    <label>Nhóm máu</label>
                    <p>${this.escapeHtml(member.blood) || 'Chưa cập nhật'}</p>
                </div>
                <div class="profile-item">
                    <label>Chiều cao / Cân nặng</label>
                    <p>${member.height ? this.escapeHtml(member.height) + ' cm' : '--'} / ${member.weight ? this.escapeHtml(member.weight) + ' kg' : '--'}</p>
                </div>
                ${customFieldsHTML}
                <div class="profile-item">
                    <label>Tiền sử bệnh / Dị ứng</label>
                    <p>${this.escapeHtml(member.conditions) || 'Không có ghi nhận'}</p>
                </div>
            </div>
        `;
    },

    // ==================== 3. Render Records List ====================
    renderRecordsList(records) {
        const list = document.getElementById('records-list');
        list.innerHTML = '';

        if (records.length === 0) {
            list.innerHTML = `<div style="text-align: center; color: var(--text-muted); margin-top: 30px;">
                Chưa có hồ sơ khám bệnh nào.
            </div>`;
            return;
        }

        records.forEach(record => {
            const images = record.originalImages || (record.originalImage ? [record.originalImage] : []);
            let imgBtn = '';
            if (images.length > 0) {
                imgBtn = `<span title="Có ${images.length} tệp đính kèm" style="color: var(--text-muted); display: flex; align-items: center; font-size: 13px; margin-right: 10px; flex-shrink: 0;"><span class="material-symbols-rounded" style="font-size: 16px; margin-right: 3px;">attach_file</span>${images.length}</span>`;
            }
            const activeMemId = (typeof currentMemberId !== 'undefined' && currentMemberId) ? currentMemberId : null;
            const searchQuery = (record.disease || record.labs || record.symptoms || record.type || '').trim();
            const savedAssessCount = (activeMemId && typeof DataManager !== 'undefined' && DataManager.getAiArchivesForRecord)
                ? DataManager.getAiArchivesForRecord(activeMemId, record.id, 'assessment').length
                : 0;
            const savedSearchCount = (activeMemId && searchQuery && typeof DataManager !== 'undefined' && DataManager.getAiArchivesForRecord)
                ? DataManager.getAiArchivesForRecord(activeMemId, record.id, 'search', searchQuery).length
                : 0;
            const assessBadge = savedAssessCount > 0
                ? `<span style="font-size: 10.5px; padding: 1px 6px; border-radius: 10px; background: rgba(37,99,235,0.12); color: var(--primary-blue); font-weight: 700;" title="Đã lưu ${savedAssessCount} bản đánh giá trên máy">Đã lưu${savedAssessCount > 1 ? ' ' + savedAssessCount : ''}</span>`
                : '';
            const searchBadge = savedSearchCount > 0
                ? `<span style="font-size: 10.5px; padding: 1px 6px; border-radius: 10px; background: rgba(155,89,182,0.14); color: #8e44ad; font-weight: 700;" title="Đã lưu ${savedSearchCount} bản tra cứu trên máy">Đã lưu${savedSearchCount > 1 ? ' ' + savedSearchCount : ''}</span>`
                : '';

            const aiBtn = `<button class="neumorphic-btn btn-ai-assessment" data-id="${this.escapeHtml(record.id)}" title="${savedAssessCount > 0 ? 'Xem lại bản Phân tích AI đã lưu hoặc cho phân tích lại' : 'AI Phân tích tình trạng'}" data-help-title="Phân tích bệnh án" data-help-desc="Xem lại bản Phân tích AI đã lưu của hồ sơ này hoặc cho AI phân tích lại bản mới." style="flex: 1; display: flex; align-items: center; justify-content: center; gap: 5px; font-size: 13px; flex-wrap: wrap;"><span class="material-symbols-rounded ai-sparkle" style="font-size: 18px;">psychiatry</span> <span>Phân tích AI</span>${assessBadge}</button>`;
            // Hồ sơ chỉ là phiếu xét nghiệm (chưa có chẩn đoán/kết luận của bác sĩ) vẫn cần tra cứu được:
            // dùng chẩn đoán nếu có, nếu không thì lùi về kết quả xét nghiệm/triệu chứng/loại khám.
            const searchBtn = searchQuery
                ? `<button class="neumorphic-btn btn-search-disease" data-id="${this.escapeHtml(record.id)}" data-disease="${this.escapeHtml(searchQuery)}" title="${savedSearchCount > 0 ? 'Xem lại thông tin Tra cứu chuyên sâu đã lưu hoặc cho tra cứu lại' : 'Tra cứu chuyên sâu về ' + (record.disease ? 'bệnh này' : 'kết quả này') + ' trên mạng'}" data-help-title="Tra cứu chuyên sâu" data-help-desc="Xem lại bài Tra cứu chuyên sâu đã lưu trên máy hoặc cho AI tra cứu lại bản mới." style="flex: 1; display: flex; align-items: center; justify-content: center; gap: 5px; font-size: 13px; flex-wrap: wrap;"><span class="material-symbols-rounded" style="color: #9b59b6; font-size: 18px;">travel_explore</span> <span>Tra cứu</span>${searchBadge}</button>`
                : '';

            const el = document.createElement('div');
            el.className = 'record-item neumorphic-card';
            el.dataset.id = record.id;
            const typeInfo = this.getTypeInfo(record.type);
            el.innerHTML = `
                <div class="record-header">
                    <span class="record-date">${this.escapeHtml(this.formatDate(record.date))}</span>
                    <span class="type-badge" style="${typeInfo.style}">${this.escapeHtml(typeInfo.text)}</span>
                </div>
                <div class="record-body" style="grid-template-columns: 1fr; gap: 5px;">
                    <div class="record-detail" style="font-size: 16px;">
                        <strong>${this.escapeHtml(record.hospital)}</strong> - ${this.escapeHtml(record.disease)}
                    </div>
                    <div class="record-detail" style="color: var(--text-muted); font-size: 13px;">
                        Bác sĩ: ${this.escapeHtml(record.doctor) || 'N/A'} &nbsp;|&nbsp; Chi phí: ${this.formatCurrency(record.cost)}
                    </div>
                </div>
                <div class="record-actions" style="border-top: 1px solid rgba(0,0,0,0.05); padding-top: 10px; display: flex; gap: 10px; align-items: center;">
                    ${searchBtn}
                    ${aiBtn}
                    ${imgBtn}
                    <button class="icon-btn neumorphic-btn btn-edit-record" data-id="${this.escapeHtml(record.id)}" title="Sửa" style="flex-shrink: 0;"><span class="material-symbols-rounded">edit</span></button>
                </div>
            `;
            list.appendChild(el);
        });

        this.enhanceA11y(list);
    },

    async renderRecordDetailModal(record) {
        const typeInfo = this.getTypeInfo(record.type);
        
        // 1. Header chi tiết hồ sơ (Tối ưu co giãn, không bị chật hẹp)
        let html = `
            <div class="record-detail-header" style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 12px; border-bottom: 1px solid rgba(0,0,0,0.08); padding-bottom: 15px; margin-bottom: 18px;">
                <div style="flex: 1; min-width: 220px;">
                    <h4 style="color: var(--primary-blue); font-size: 21px; margin: 0 0 6px 0; word-break: break-word; line-height: 1.35; font-weight: 700;">${this.escapeHtml(record.hospital)}</h4>
                    <div style="display: flex; flex-wrap: wrap; gap: 14px; font-size: 13.5px; color: var(--text-color);">
                        <span><strong>Ngày khám:</strong> ${this.escapeHtml(this.formatDate(record.date))}</span>
                        <span><strong>Bác sĩ:</strong> ${this.escapeHtml(record.doctor) || 'Chưa cập nhật'}</span>
                    </div>
                </div>
                <div style="flex-shrink: 0;">
                    <span class="type-badge" style="${typeInfo.style}; white-space: nowrap; font-size: 13px; padding: 6px 14px; display: inline-block; box-shadow: 0 2px 5px rgba(0,0,0,0.05); font-weight: 600;">${this.escapeHtml(typeInfo.text)}</span>
                </div>
            </div>
        `;

        // 2. Lưới 2 cột mở rộng chiều ngang (giảm chiều dài cuộn trang)
        html += `<div class="record-detail-grid">`;

        // --- CỘT 1: Chẩn đoán & Điều trị + Lời khuyên + Chi phí ---
        html += `
            <div class="record-detail-col-main" style="display: flex; flex-direction: column; gap: 14px;">
                <div class="detail-section-card section-card-diagnosis" style="background: var(--bg-color); box-shadow: var(--shadow-inner); padding: 16px; border-radius: var(--radius-sm); border-left: 4px solid var(--primary-blue);">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                        <h4 style="color: var(--primary-blue); margin: 0; font-size: 15.5px; display: flex; align-items: center; gap: 6px;">
                            <span class="material-symbols-rounded" style="font-size: 18px;">coronavirus</span> Chẩn đoán & Điều trị
                        </h4>
                        <button type="button" class="tts-speak-btn btn-speak-section neumorphic-btn" data-section-name="Chẩn đoán và điều trị" data-target=".section-card-diagnosis" title="Đọc khung Chẩn đoán & Điều trị">
                            <span class="material-symbols-rounded" style="font-size: 15px;">volume_up</span>
                            <span>Đọc</span>
                        </button>
                    </div>
                    <div style="font-size: 14px; line-height: 1.6;">
                        <p style="margin: 0 0 8px 0;"><strong>Chẩn đoán:</strong> ${record.disease ? this.escapeHtml(record.disease) : '<em style="color:var(--text-muted);">(Chưa có kết luận chẩn đoán)</em>'}</p>
                        <div style="margin-bottom: 8px;">
                            <strong>Điều trị / Đơn thuốc:</strong><br>${record.treatment ? this.nl2br(record.treatment) : '<span style="color:var(--text-muted);">Không có đơn thuốc</span>'}
                            
                            ${record.treatment && !record.medicationAnalysis ? `
                            <div style="margin-top: 8px;">
                                <button type="button" class="neumorphic-btn btn-analyze-meds" data-id="${this.escapeHtml(record.id)}" style="font-size: 12px; color: #d35400; display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border: 1px solid rgba(211,84,0,0.3); background: white;">
                                    <span class="material-symbols-rounded ai-sparkle" style="font-size: 15px;">medication</span> Phân tích đơn thuốc chuyên sâu (AI)
                                </button>
                            </div>` : ''}
                            
                            ${record.medicationAnalysis ? `
                            <div style="margin-top: 10px; padding: 12px; background: rgba(211, 84, 0, 0.05); border-left: 3px solid #d35400; border-radius: 8px;">
                                <h5 style="color: #d35400; margin: 0 0 8px 0; font-size: 13.5px; display: flex; align-items: center; gap: 5px;"><span class="material-symbols-rounded" style="font-size: 16px;">medication</span> Phân tích thuốc chuyên sâu</h5>
                                <div class="markdown-body" style="font-size: 13px;">${this.renderMarkdown(record.medicationAnalysis)}</div>
                            </div>` : ''}
                        </div>
                        ${record.note ? `<p style="margin: 0 0 8px 0; color: var(--danger);"><strong>Lời khuyên:</strong> ${this.escapeHtml(record.note)}</p>` : ''}
                        <p style="margin: 0;"><strong>Chi phí:</strong> <span style="color: var(--primary-blue); font-weight: 700; font-size: 15px;">${this.formatCurrency(record.cost)}</span></p>
                    </div>
                </div>
            </div>
        `;

        // --- CỘT 2: Sinh hiệu & Lâm sàng / Cận lâm sàng / Tiêm chủng ---
        html += `
            <div class="record-detail-col-side" style="display: flex; flex-direction: column; gap: 14px;">
        `;

        if (record.bp || record.hr || record.temp || record.spo2) {
            html += `
                <div class="detail-section-card section-card-vitals" style="background: rgba(52, 152, 219, 0.05); padding: 14px 16px; border-radius: var(--radius-sm); border-left: 4px solid var(--primary-blue);">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                        <h4 style="color: var(--primary-blue); margin: 0; font-size: 15px; display: flex; align-items: center; gap: 6px;">
                            <span class="material-symbols-rounded" style="font-size: 18px;">favorite</span> Sinh hiệu (Vital Signs)
                        </h4>
                        <button type="button" class="tts-speak-btn btn-speak-section neumorphic-btn" data-section-name="Chỉ số sinh hiệu" data-target=".section-card-vitals" title="Đọc khung Sinh hiệu">
                            <span class="material-symbols-rounded" style="font-size: 15px;">volume_up</span>
                            <span>Đọc</span>
                        </button>
                    </div>
                    <div style="display: flex; flex-wrap: wrap; gap: 12px; font-size: 13.5px;">
                        ${record.bp ? `<span><strong>HA:</strong> ${this.escapeHtml(record.bp)} mmHg</span>` : ''}
                        ${record.hr ? `<span><strong>Nhịp tim:</strong> ${this.escapeHtml(record.hr)} bpm</span>` : ''}
                        ${record.temp ? `<span><strong>Nhiệt độ:</strong> ${this.escapeHtml(record.temp)}°C</span>` : ''}
                        ${record.spo2 ? `<span><strong>SpO2:</strong> ${this.escapeHtml(record.spo2)}%</span>` : ''}
                    </div>
                </div>
            `;
        }

        if (record.symptoms || record.labs) {
            html += `
                <div class="detail-section-card section-card-labs" style="background: rgba(142, 68, 173, 0.04); padding: 14px 16px; border-radius: var(--radius-sm); border-left: 4px solid #8e44ad;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                        <h4 style="color: #8e44ad; margin: 0; font-size: 15px; display: flex; align-items: center; gap: 6px;">
                            <span class="material-symbols-rounded" style="font-size: 18px;">biotech</span> Lâm sàng & Cận lâm sàng
                        </h4>
                        <button type="button" class="tts-speak-btn btn-speak-section neumorphic-btn" data-section-name="Lâm sàng và cận lâm sàng" data-target=".section-card-labs" title="Đọc khung Lâm sàng">
                            <span class="material-symbols-rounded" style="font-size: 15px;">volume_up</span>
                            <span>Đọc</span>
                        </button>
                    </div>
                    <div style="font-size: 13.5px; line-height: 1.55;">
                        ${record.symptoms ? `<p style="margin: 0 0 6px 0;"><strong>Triệu chứng:</strong><br>${this.nl2br(record.symptoms)}</p>` : ''}
                        ${record.labs ? `<p style="margin: 0;"><strong>Kết quả cận lâm sàng:</strong><br>${this.nl2br(record.labs)}</p>` : ''}
                    </div>
                </div>
            `;
        }

        // Kiểm tra thông tin tiêm chủng & phác đồ
        const isVaccineRecord = record.type === 'Tiêm chủng' || (record.type && record.type.toLowerCase().includes('tiêm')) || (typeof AIService !== 'undefined' && AIService.findVaccineInfo(record.disease || record.treatment));
        const btnVaccineGuide = document.getElementById('btn-view-vaccine-guide');
        if (btnVaccineGuide) {
            if (isVaccineRecord) {
                btnVaccineGuide.classList.remove('hidden');
                btnVaccineGuide.dataset.vaccineText = record.disease || record.treatment || 'Tiêm chủng';
                btnVaccineGuide.dataset.date = record.date || '';
            } else {
                btnVaccineGuide.classList.add('hidden');
            }
        }

        if (isVaccineRecord && typeof AIService !== 'undefined') {
            const vInfo = AIService.calculateNextVaccineDose(record.disease || record.treatment || record.symptoms || '', record.date);
            if (vInfo) {
                html += `
                <div class="vaccine-detail-card detail-section-card section-card-vaccine" style="background: linear-gradient(135deg, rgba(39, 174, 96, 0.06), rgba(22, 160, 133, 0.06)); border: 1px solid rgba(39, 174, 96, 0.25); border-radius: var(--radius-sm); padding: 14px 16px;">
                    <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; border-bottom: 1px solid rgba(39, 174, 96, 0.15); padding-bottom: 8px;">
                        <h4 style="color: #27ae60; margin: 0; font-size: 15px; display: flex; align-items: center; gap: 6px;">
                            <span class="material-symbols-rounded" style="font-size: 18px;">vaccines</span> Thông tin & Phác đồ Tiêm chủng
                        </h4>
                        <div style="display: flex; align-items: center; gap: 6px;">
                            <span style="background: #27ae60; color: white; padding: 2px 9px; border-radius: 20px; font-size: 11.5px; font-weight: 600;">Mũi ${vInfo.currentDose}</span>
                            <button type="button" class="tts-speak-btn btn-speak-section neumorphic-btn" data-section-name="Phác đồ tiêm chủng" data-target=".section-card-vaccine" title="Đọc khung Tiêm chủng">
                                <span class="material-symbols-rounded" style="font-size: 15px;">volume_up</span>
                                <span>Đọc</span>
                            </button>
                        </div>
                    </div>
                    <div style="display: flex; flex-direction: column; gap: 6px; font-size: 13.5px;">
                        <p style="margin: 0;"><strong>Tên vắc xin:</strong> ${this.escapeHtml(vInfo.vaccineName)}</p>
                        <p style="margin: 0;"><strong>Phòng bệnh:</strong> ${this.escapeHtml(vInfo.diseaseTarget)}</p>
                        <p style="margin: 0;"><strong>Phác đồ chuẩn:</strong> ${this.escapeHtml(vInfo.schedule)}</p>
                        ${vInfo.nextDoseDate ? `
                        <div style="background: white; border: 1px solid #27ae60; border-radius: 8px; padding: 8px 12px; margin-top: 4px; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
                            <div>
                                <strong style="color: #27ae60;"><span class="material-symbols-rounded" style="vertical-align: middle; font-size: 16px;">event</span> Mũi tiếp theo:</strong>
                                <span style="font-weight: 700; color: var(--text-color); margin-left: 4px;">${this.formatDate(vInfo.nextDoseDate)}</span>
                            </div>
                            <button type="button" class="btn-create-vaccine-reminder-inline neumorphic-btn" data-title="${this.escapeHtml(vInfo.nextDoseTitle)}" data-date="${this.escapeHtml(vInfo.nextDoseDate)}" data-note="${this.escapeHtml(vInfo.defaultNote)}" style="font-size: 11.5px; padding: 4px 10px; color: #27ae60; background: rgba(39,174,96,0.1); border: 1px solid #27ae60; font-weight: 600;">
                                + Đặt lịch nhắc
                            </button>
                        </div>
                        ` : ''}
                    </div>
                </div>
                `;
            }
        }

        html += `</div>`; // Đóng cột 2
        html += `</div>`; // Đóng lưới 2 cột

        // 3. Bảng Chi tiết Xét nghiệm (Full width phía dưới)
        if (record.dynamicFields && record.dynamicFields.length > 0) {
            html += `
                <div class="detail-section-card section-card-dynamic-labs" style="margin-top: 18px; border-top: 1px solid rgba(0,0,0,0.06); padding-top: 15px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                        <h4 style="color: var(--primary-blue); margin: 0; font-size: 15.5px; display: flex; align-items: center; gap: 6px;">
                            <span class="material-symbols-rounded" style="font-size: 18px;">science</span> Chi tiết chỉ số xét nghiệm (${record.dynamicFields.length})
                        </h4>
                        <button type="button" class="tts-speak-btn btn-speak-section neumorphic-btn" data-section-name="Bảng chỉ số xét nghiệm" data-target=".section-card-dynamic-labs" title="Đọc bảng Xét nghiệm">
                            <span class="material-symbols-rounded" style="font-size: 15px;">volume_up</span>
                            <span>Đọc</span>
                        </button>
                    </div>
                    <table style="width: 100%; border-collapse: collapse; margin-bottom: 15px; background: var(--bg-color); box-shadow: var(--shadow-outer); border-radius: var(--radius-sm); overflow: hidden;">
                        <tr style="background: var(--primary-blue); color: white;">
                            <th style="padding: 10px 12px; text-align: left; font-size: 13.5px;">Chỉ số</th>
                            <th style="padding: 10px 12px; text-align: left; font-size: 13.5px;">Kết quả</th>
                        </tr>`;
            record.dynamicFields.forEach((f, idx) => {
                const bg = idx % 2 === 0 ? 'rgba(0,0,0,0.02)' : 'transparent';
                const color = f.isAbnormal ? '#e74c3c' : 'var(--primary-blue)';
                html += `<tr class="clickable-row" data-keyword="${this.escapeHtml(f.key)}" title="Bấm để xem giải thích ngắn" style="background: ${bg}; border-bottom: 1px solid rgba(0,0,0,0.05);">
                            <td style="padding: 10px 12px; font-size: 13.5px;">${this.escapeHtml(f.key)}</td>
                            <td style="padding: 10px 12px; font-weight: 600; color: ${color}; font-size: 13.5px;">${this.escapeHtml(f.value)}</td>
                         </tr>
                         <tr class="inline-info-row hidden" id="inline-info-${idx}">
                            <td colspan="2" style="padding: 0;">
                                <div class="inline-info-content" id="inline-info-content-${idx}">
                                    <!-- Loaded by JS -->
                                </div>
                            </td>
                         </tr>`;
            });
            html += `</table>
                </div>`;
        }

        document.getElementById('view-record-form-data').innerHTML = html;
        this.enhanceA11y(document.getElementById('view-record-form-data'));

        // 4. Báo cáo nhận xét AI chuyên sâu (ở giữa)
        const reportData = document.getElementById('view-record-report-data');
        if (record.comprehensiveReport) {
            reportData.style.display = 'block';
            reportData.className = 'section-card-ai-report';
            reportData.innerHTML = `
                <div class="detail-section-card" style="background: rgba(142, 68, 173, 0.04); border-left: 4px solid #8e44ad; padding: 16px; border-radius: var(--radius-sm);">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                        <h4 style="color: #8e44ad; margin: 0; font-size: 15.5px; display: flex; align-items: center; gap: 6px;">
                            <span class="material-symbols-rounded" style="font-size: 18px;">neurology</span> Báo cáo nhận xét chuyên sâu (AI)
                        </h4>
                        <button type="button" class="tts-speak-btn btn-speak-section neumorphic-btn" data-section-name="Báo cáo chuyên sâu AI" data-target=".section-card-ai-report" title="Đọc nhận xét AI">
                            <span class="material-symbols-rounded" style="font-size: 15px;">volume_up</span>
                            <span>Đọc</span>
                        </button>
                    </div>
                    <div class="markdown-body" style="font-size: 13.5px; line-height: 1.6;">
                        ${this.renderMarkdown(record.comprehensiveReport)}
                    </div>
                </div>
            `;
        } else {
            reportData.style.display = 'none';
            reportData.innerHTML = '';
        }

        // 5. Tài liệu & Hình ảnh gốc đính kèm (Collapsible Accordion ở CUỐI CÙNG của toàn bộ trang)
        const docsContainer = document.getElementById('view-record-attached-docs-data');
        const images = record.originalImages || (record.originalImage ? [record.originalImage] : []);
        
        if (docsContainer) {
            if (images.length > 0) {
                let docsHtml = `
                    <div class="attached-docs-collapsible" style="border: 1px solid rgba(0,0,0,0.1); border-radius: 10px; overflow: hidden; background: var(--bg-color); box-shadow: var(--shadow-outer);">
                        <button type="button" id="btn-toggle-attached-docs" class="btn-toggle-attached-docs" style="width: 100%; display: flex; justify-content: space-between; align-items: center; padding: 12px 14px; background: rgba(52, 152, 219, 0.08); border: none; cursor: pointer; text-align: left; transition: background 0.2s;">
                            <span style="font-size: 14px; font-weight: 600; color: var(--primary-blue); display: flex; align-items: center; gap: 6px;">
                                <span class="material-symbols-rounded" style="font-size: 20px;">folder_open</span>
                                Tài liệu & Hình ảnh gốc đính kèm (${images.length})
                            </span>
                            <span style="display: flex; align-items: center; gap: 4px; font-size: 12.5px; color: var(--primary-blue); font-weight: 600;">
                                <span id="attached-docs-toggle-text">Xem tài liệu</span>
                                <span class="material-symbols-rounded" id="attached-docs-toggle-icon" style="font-size: 20px; transition: transform 0.3s ease;">expand_more</span>
                            </span>
                        </button>
                        
                        <div id="attached-docs-body" class="hidden" style="padding: 14px; background: white; border-top: 1px solid rgba(0,0,0,0.06); animation: slideDown 0.25s ease-out;">
                            <div style="display: flex; justify-content: flex-end; margin-bottom: 12px;">
                                <button type="button" class="btn-print-all-docs neumorphic-btn" data-record-id="${this.escapeHtml(record.id)}" style="font-size: 12px; padding: 5px 12px; color: #27ae60; border: 1px solid #27ae60; background: white; font-weight: 600; display: inline-flex; align-items: center; gap: 4px;">
                                    <span class="material-symbols-rounded" style="font-size: 16px;">print</span> In toàn bộ tài liệu
                                </button>
                            </div>
                            <div class="attached-docs-grid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 10px;">
                `;

                for (let i = 0; i < images.length; i++) {
                    const img = images[i];
                    let src = img;
                    if (img.startsWith('img_')) {
                        src = await ImageStore.getImage(img);
                    }
                    const safeSrc = src || '';
                    
                    docsHtml += `
                        <div class="attached-doc-card" data-img="${this.escapeHtml(img)}" data-index="${i + 1}">
                            <div class="attached-doc-thumb-wrap btn-view-img" data-img="${this.escapeHtml(img)}" title="Bấm để xem phóng to chi tiết">
                                <span class="attached-doc-badge">Trang ${i + 1}</span>
                                <img src="${this.escapeHtml(safeSrc)}" class="attached-doc-thumb" alt="Tài liệu gốc ${i + 1}">
                            </div>
                            <div class="attached-doc-actions">
                                <button type="button" class="attached-doc-btn btn-view-img" data-img="${this.escapeHtml(img)}" title="Phóng to xem nét">
                                    <span class="material-symbols-rounded" style="font-size: 15px;">zoom_in</span> Xem
                                </button>
                                <button type="button" class="attached-doc-btn print-btn btn-print-single-doc" data-img="${this.escapeHtml(img)}" title="In tài liệu này">
                                    <span class="material-symbols-rounded" style="font-size: 15px;">print</span> In
                                </button>
                            </div>
                        </div>
                    `;
                }

                docsHtml += `
                            </div>
                        </div>
                    </div>
                `;
                docsContainer.innerHTML = docsHtml;
                docsContainer.style.display = 'block';
            } else {
                docsContainer.innerHTML = '';
                docsContainer.style.display = 'none';
            }
        }
        
        // Save current record id to the modal for chat/actions reference
        document.getElementById('modal-view-record').dataset.id = record.id;
        
        // Reset deep chat state just in case
        document.getElementById('modal-deep-chat').classList.add('hidden');
        window.currentDeepChatHistory = [];

        // Inject TTS buttons to all headings in markdown bodies so users can read section by section
        setTimeout(() => {
            document.querySelectorAll('#view-record-report-data .markdown-body h2, #view-record-report-data .markdown-body h3, #view-record-form-data .markdown-body h2, #view-record-form-data .markdown-body h3').forEach(heading => {
                if(heading.querySelector('.tts-speak-btn')) return;
                
                const playBtn = document.createElement('button');
                playBtn.className = 'icon-btn tts-speak-btn';
                playBtn.style.cssText = 'font-size: 12px; padding: 2px 8px; margin-left: 8px; vertical-align: middle; color: #8e44ad; background: rgba(142,68,173,0.1); border-radius: 12px; border: none; cursor: pointer;';
                playBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 14px; vertical-align: middle;">volume_up</span> Nghe phần này';
                playBtn.title = 'Nghe phần này';
                
                playBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (window.TTSService && TTSService.isPlaying && TTSService.activeBtnElement === playBtn) {
                        TTSService.stop();
                        return;
                    }
                    
                    let textToRead = heading.innerText.replace('Nghe phần này', '').trim() + '\\n';
                    let nextEl = heading.nextElementSibling;
                    const stopTags = ['H1', 'H2', 'H3'];
                    while(nextEl && !stopTags.includes(nextEl.tagName)) {
                        textToRead += nextEl.innerText + '\\n';
                        nextEl = nextEl.nextElementSibling;
                    }
                    
                    if (window.TTSService) {
                        TTSService.speak(textToRead.trim(), heading.innerText.replace('volume_up', '').replace('Nghe phần này', '').trim(), playBtn, 'section', heading.closest('.markdown-body'));
                    }
                });
                heading.appendChild(playBtn);
            });
        }, 50);
    },

    // ==================== 4. Render Statistics ====================
    /**
     * Vẽ 2 thẻ tổng quan (tổng chi phí, số lần khám) và biểu đồ cột phân loại theo "Loại khám".
     * Phân loại được nhóm theo nhãn CHUẨN HOÁ (qua getTypeInfo) thay vì so khớp trực tiếp
     * chuỗi 'routine'/'mild'/'severe'/'chronic' như phiên bản cũ — vì trường "Loại khám" trong
     * form là văn bản tự do (datalist gợi ý) nên hầu như không còn khớp các khoá cũ đó nữa.
     */
    renderStatistics(records) {
        const statsCards = document.getElementById('stats-cards');
        const chartContainer = document.getElementById('stats-chart');

        if (!statsCards || !chartContainer) return;

        if (records.length === 0) {
            statsCards.innerHTML = `<div class="stat-card neumorphic-card" style="grid-column: 1 / -1;"><p>${(typeof I18n !== 'undefined' ? I18n.t('stat_no_data', 'Chưa có dữ liệu thống kê.') : 'Chưa có dữ liệu thống kê.')}</p></div>`;
            chartContainer.innerHTML = '';
            return;
        }

        // --- Render Stats Cards ---
        const totalCost = records.reduce((sum, r) => sum + this.parseCostNumber(r.cost), 0);
        const totalVisits = records.length;

        statsCards.innerHTML = `
            <div class="stat-card neumorphic-card cost">
                <h3>${(typeof I18n !== 'undefined' ? I18n.t('stat_total_cost', 'Tổng chi phí y tế') : 'Tổng chi phí y tế')}</h3>
                <div class="stat-value">${this.formatCurrency(totalCost)}</div>
            </div>
            <div class="stat-card neumorphic-card">
                <h3>${(typeof I18n !== 'undefined' ? I18n.t('stat_total_visits', 'Số lần đi khám') : 'Số lần đi khám')}</h3>
                <div class="stat-value">${totalVisits}</div>
            </div>
        `;

        // --- Render Bar Chart (Thống kê theo loại khám, nhóm động theo nhãn chuẩn hoá) ---
        const counts = {};
        records.forEach(r => {
            const label = this.getTypeInfo(r.type).text;
            counts[label] = (counts[label] || 0) + 1;
        });

        const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
        const barsHTML = entries
            .map(([label, count]) => this.createBarRow(this.escapeHtml(label), count, totalVisits, this.getTypeColor(label)))
            .join('');

        chartContainer.innerHTML = `
            <div class="neumorphic-card">
                <h3>${(typeof I18n !== 'undefined' ? I18n.t('stat_chart_title', 'Thống kê theo loại khám') : 'Thống kê theo loại khám')}</h3>
                <div class="bar-chart">
                    ${barsHTML}
                </div>
            </div>
        `;
    },

    createBarRow(label, count, total, color) {
        const percent = total > 0 ? Math.round((count / total) * 100) : 0;
        return `
            <div class="bar-row">
                <div class="bar-label">${label} (${count})</div>
                <div class="bar-track">
                    <div class="bar-fill" style="width: ${percent}%; background: ${color};"></div>
                </div>
                <div style="font-size: 12px; width: 40px; text-align: right;">${percent}%</div>
            </div>
        `;
    },

    // ==================== 5. Render Reminders ====================
    renderRemindersList(reminders, containerId, showMemberName = false) {
        const container = document.getElementById(containerId);
        if (!container) return;
        container.innerHTML = '';
        
        if (reminders.length === 0) {
            container.innerHTML = `<div style="text-align: center; color: var(--text-muted); padding: 20px;">Không có lịch hẹn nào.</div>`;
            return;
        }

        const now = new Date();
        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const tomorrowStart = todayStart + 24 * 60 * 60 * 1000;

        const medPlans = [];
        const mainReminders = [];
        const futureMedicineReminders = [];
        const completedReminders = [];

        const isMedicineReminder = (rm) => {
            const str = (rm.title + ' ' + (rm.note || '')).toLowerCase();
            return str.includes('thuốc') || str.includes('uống') || str.includes('medication') || str.includes('pill');
        };

        reminders.forEach(rm => {
            if (rm.type === 'medication_plan' || rm.isPlan) {
                medPlans.push(rm);
                return; // Không xét completed/past/future cho Plan ở đây
            }

            const rmDate = new Date(rm.datetime).getTime();
            const isMedicine = isMedicineReminder(rm);
            
            if (rm.completed) {
                completedReminders.push(rm);
            } else if (rmDate >= tomorrowStart && isMedicine) {
                // Tương lai VÀ LÀ lịch uống thuốc lẻ tẻ -> Ẩn đi để tránh rối mắt
                futureMedicineReminders.push(rm);
            } else {
                // Quá khứ, Hôm nay, HOẶC KHÔNG PHẢI LỊCH UỐNG THUỐC
                mainReminders.push(rm);
            }
        });

        // 1. Render Medication Plans (Ghim lên đầu)
        medPlans.forEach(plan => {
            const el = document.createElement('div');
            el.className = 'record-item';
            el.style.borderLeft = `4px solid #3b82f6`;
            el.style.backgroundColor = '#f0f9ff';
            el.style.cursor = 'pointer';
            
            const memberNameHtml = showMemberName ? `<strong>👤 ${this.escapeHtml(plan.memberName)}</strong><br>` : '';
            
            el.innerHTML = `
                <div class="record-header" style="margin-bottom: 5px; align-items: center;">
                    <span class="record-date" style="color: #3b82f6">${this.escapeHtml(this.formatDate(plan.startDate))} - ${this.escapeHtml(this.formatDate(plan.endDate))}</span>
                    <div style="display: flex; gap: 8px; align-items: center;">
                        <span class="type-badge" style="background: #bfdbfe; color: #1d4ed8; margin: 0;">${plan.times.length} lần/ngày</span>
                        ${showMemberName ? '' : `<button class="icon-btn neumorphic-btn btn-card-export-ics" data-id="${this.escapeHtml(plan.id)}" title="Thêm vào Lịch điện thoại (Báo thức)" style="width: 28px; height: 28px; padding: 0; color: #10b981;"><span class="material-symbols-rounded" style="font-size: 16px;">calendar_add_on</span></button><button class="icon-btn neumorphic-btn btn-edit-reminder" data-id="${this.escapeHtml(plan.id)}" title="Sửa lịch uống thuốc" style="width: 28px; height: 28px; padding: 0;"><span class="material-symbols-rounded" style="font-size: 16px;">edit</span></button><button class="icon-btn neumorphic-btn btn-delete-plan" data-id="${this.escapeHtml(plan.id)}" title="Xóa lịch uống thuốc này" style="width: 28px; height: 28px; padding: 0; color: #ef4444;"><span class="material-symbols-rounded" style="font-size: 16px;">delete</span></button>`}
                    </div>
                </div>
                <div class="record-body" style="grid-template-columns: 1fr;">
                    <div class="record-detail">
                        ${memberNameHtml}
                        <span class="material-symbols-rounded">pill</span> <strong style="color: #1e40af;">${this.escapeHtml(plan.title)}</strong>
                    </div>
                    <div class="record-detail" style="color: #475569; font-size: 13px;">
                        Gồm ${plan.medications.length} loại thuốc. Nhấn để xem chi tiết...
                    </div>
                </div>
            `;
            
            el.addEventListener('click', (e) => {
                if (e.target.closest('.btn-edit-reminder') || e.target.closest('.btn-card-export-ics') || e.target.closest('.btn-delete-plan')) return;
                if (typeof window.openMedicationPlanModal === 'function') {
                    window.openMedicationPlanModal(plan);
                }
            });
            
            container.appendChild(el);
        });

        const renderGroup = (group, parentEl) => {
            group.forEach(rm => {
                const rmDateObj = new Date(rm.datetime);
                const isPast = rmDateObj < now;
                
                let statusObj = { text: '', color: '', bg: '', border: '', isCompleted: !!rm.completed, isOverdue: false, isUpcoming: false };
                
                if (rm.completed) {
                    statusObj.text = 'Đã hoàn thành';
                    statusObj.color = '#10b981';
                    statusObj.bg = '#d1fae5';
                    statusObj.border = '#10b981';
                    statusObj.isCompleted = true;
                } else if (isPast) {
                    statusObj.text = 'Quá hạn';
                    statusObj.color = '#e11d48';
                    statusObj.bg = '#ffe4e6';
                    statusObj.border = '#e11d48';
                    statusObj.isOverdue = true;
                } else {
                    statusObj.text = 'Sắp tới';
                    statusObj.color = '#f39c12';
                    statusObj.bg = '#fef3c7';
                    statusObj.border = '#f39c12';
                    statusObj.isUpcoming = true;
                }

                const el = document.createElement('div');
                el.className = 'record-item'; 
                el.style.borderLeft = `4px solid ${statusObj.border}`;
                
                if (statusObj.isOverdue || statusObj.isCompleted) {
                    el.style.opacity = '0.6';
                    if (statusObj.isOverdue) el.style.backgroundColor = 'rgba(225, 29, 72, 0.05)';
                }

                const memberNameHtml = showMemberName ? `<strong>👤 ${this.escapeHtml(rm.memberName)}</strong><br>` : '';
                const statusHtml = `<span class="type-badge" style="background:${statusObj.bg}; color:${statusObj.color};">${statusObj.text}</span>`;

                el.innerHTML = `
                    <div class="record-header" style="margin-bottom: 5px;">
                        <span class="record-date" style="color: ${statusObj.border}">${this.escapeHtml(this.formatDate(rm.date))} ${this.escapeHtml(rm.time)}</span>
                        ${statusHtml}
                    </div>
                    <div class="record-body" style="grid-template-columns: 1fr;">
                        <div class="record-detail" style="${statusObj.isCompleted ? 'text-decoration: line-through;' : ''}">
                            ${memberNameHtml}
                            <span class="material-symbols-rounded">alarm</span> <strong>${this.escapeHtml(rm.title)}</strong>
                        </div>
                        ${rm.note ? `<div class="record-detail"><span class="material-symbols-rounded">notes</span> ${this.escapeHtml(rm.note)}</div>` : ''}
                    </div>
                    <div class="record-actions" style="margin-top: 10px;">
                        <label style="display:flex; align-items:center; gap:5px; cursor:pointer; font-weight:600; color:${rm.completed ? '#10b981' : 'var(--text-muted)'}; font-size:14px; margin-right:auto;">
                            <input type="checkbox" class="chk-complete-reminder" data-id="${this.escapeHtml(rm.id)}" aria-label="Hoàn thành lịch hẹn" ${rm.completed ? 'checked' : ''} style="width:16px;height:16px;"> Hoàn thành
                        </label>
                        ${!showMemberName ? '' : `<button class="icon-btn neumorphic-btn btn-go-member" data-id="${this.escapeHtml(rm.memberId)}" title="Xem hồ sơ"><span class="material-symbols-rounded">person</span></button>`}
                        ${showMemberName ? '' : `<button class="icon-btn neumorphic-btn btn-card-export-ics" data-id="${this.escapeHtml(rm.id)}" title="Thêm vào Lịch điện thoại (Báo thức)" style="color: #10b981;"><span class="material-symbols-rounded">calendar_add_on</span></button><button class="icon-btn neumorphic-btn btn-edit-reminder" data-id="${this.escapeHtml(rm.id)}" title="Sửa lịch hẹn"><span class="material-symbols-rounded">edit</span></button><button class="icon-btn neumorphic-btn btn-delete-reminder-card" data-id="${this.escapeHtml(rm.id)}" title="Xóa lịch hẹn này" style="color: #ef4444;"><span class="material-symbols-rounded">delete</span></button>`}
                    </div>
                `;
                parentEl.appendChild(el);
            });
        };

        if (mainReminders.length > 0) {
            renderGroup(mainReminders, container);
        } else if (futureMedicineReminders.length > 0) {
            const emptyMsg = document.createElement('div');
            emptyMsg.innerHTML = `<div style="text-align: center; color: var(--text-muted); padding: 20px;">Hôm nay không có lịch hẹn nào.</div>`;
            container.appendChild(emptyMsg);
        }

        if (futureMedicineReminders.length > 0) {
            const details = document.createElement('details');
            details.style.marginTop = '15px';
            details.style.background = 'rgba(0,0,0,0.02)';
            details.style.borderRadius = '12px';
            details.style.padding = '5px 15px 15px 15px';
            
            const summary = document.createElement('summary');
            summary.style.fontWeight = 'bold';
            summary.style.cursor = 'pointer';
            summary.style.color = 'var(--text-muted)';
            summary.style.display = 'flex';
            summary.style.alignItems = 'center';
            summary.style.gap = '5px';
            summary.innerHTML = `<span class="material-symbols-rounded" style="font-size:18px;">medication</span> Hiện thêm ${futureMedicineReminders.length} lịch uống thuốc của các ngày tiếp theo...`;
            details.appendChild(summary);

            const futureContainer = document.createElement('div');
            futureContainer.style.marginTop = '15px';
            futureContainer.style.display = 'flex';
            futureContainer.style.flexDirection = 'column';
            futureContainer.style.gap = '15px';
            
            renderGroup(futureMedicineReminders, futureContainer);
            details.appendChild(futureContainer);
            container.appendChild(details);
        }

        if (completedReminders.length > 0) {
            const btnCompleted = document.createElement('button');
            btnCompleted.className = 'neumorphic-btn';
            btnCompleted.style.width = '100%';
            btnCompleted.style.marginTop = '20px';
            btnCompleted.style.padding = '12px';
            btnCompleted.style.color = '#10b981';
            btnCompleted.style.display = 'flex';
            btnCompleted.style.alignItems = 'center';
            btnCompleted.style.justifyContent = 'center';
            btnCompleted.style.gap = '8px';
            btnCompleted.style.fontWeight = '600';
            btnCompleted.innerHTML = `<span class="material-symbols-rounded">task_alt</span> Xem ${completedReminders.length} nhắc nhở đã hoàn thành`;
            
            btnCompleted.addEventListener('click', () => {
                const modal = document.getElementById('modal-completed-reminders');
                if (!modal) return;
                const list = document.getElementById('completed-reminders-list');
                list.innerHTML = '';
                renderGroup(completedReminders, list);
                modal.classList.remove('hidden');
            });
            
            container.appendChild(btnCompleted);
        }

        this.enhanceA11y(container);
    },

    updateNotificationBadge(count) {
        const badge = document.getElementById('notification-badge');
        if (count > 0) {
            badge.innerText = count;
            badge.style.display = 'block';
            badge.classList.remove('hidden');
        } else {
            badge.style.display = 'none';
            badge.classList.add('hidden');
        }

        // Cập nhật số thông báo lên App Icon (PWA)
        if (navigator.setAppBadge) {
            if (count > 0) {
                navigator.setAppBadge(count).catch(e => console.warn('AppBadge error:', e));
            } else if (navigator.clearAppBadge) {
                navigator.clearAppBadge().catch(e => console.warn('AppBadge error:', e));
            }
        }

        // Cập nhật số thông báo lên Favicon (Tab trình duyệt)
        try {
            const canvas = document.createElement('canvas');
            canvas.width = 64;
            canvas.height = 64;
            const ctx = canvas.getContext('2d');
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.src = 'favicon.jpg?v=1.7.15'; // Đảm bảo lấy ảnh gốc
            img.onload = () => {
                ctx.drawImage(img, 0, 0, 64, 64);
                if (count > 0) {
                    // Vẽ hình tròn đỏ
                    ctx.beginPath();
                    ctx.arc(48, 16, 16, 0, 2 * Math.PI);
                    ctx.fillStyle = '#e74c3c';
                    ctx.fill();
                    // Vẽ số
                    ctx.font = 'bold 20px Arial';
                    ctx.fillStyle = 'white';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(count > 9 ? '9+' : count.toString(), 48, 18);
                }
                
                let link = document.querySelector("link[rel~='icon']");
                if (!link) {
                    link = document.createElement('link');
                    link.rel = 'icon';
                    document.head.appendChild(link);
                }
                link.href = canvas.toDataURL('image/png');
            };
        } catch (e) {
            console.warn('Favicon update error:', e);
        }
    }
};
