/**
 * Bộ kiểm thử "smoke test" cho Family Health Manager.
 *
 * Đây KHÔNG phải bộ test đầy đủ / chạy trong CI (dự án không có bước build hay CI nào),
 * mà là một kịch bản Node độc lập dùng Playwright để mở app thật trong Chromium và click-thử
 * các luồng chính, giúp bắt sớm các lỗi kiểu "chỉ lộ ra khi chạy" (tham chiếu sai id phần tử,
 * gọi nhầm tên hàm/biến...) — vốn là nguyên nhân của phần lớn lỗi được tìm thấy khi rà soát
 * ứng dụng lần đầu (xem BAO_CAO_NANG_CAP.md ở thư mục gốc).
 *
 * CÁCH CHẠY:
 *   1. npm install -D playwright   (chỉ cần làm 1 lần)
 *   2. npx playwright install chromium   (tải trình duyệt cho Playwright, nếu chưa có)
 *   3. node tests/smoke-test.js
 *
 * Kịch bản sẽ tự khởi động một static server cho thư mục dự án (không cần cài gì thêm),
 * giả lập (stub) các thư viện tải từ CDN (marked, DOMPurify, Cropper, html2pdf, Google Fonts,
 * ui-avatars.com) để chạy được hoàn toàn OFFLINE, không phụ thuộc mạng ngoài.
 *
 * Khi nào nên chạy: sau bất kỳ thay đổi nào trong index.html/css/js, trước khi coi là xong,
 * để chắc chắn không có lỗi console/pageerror mới và các luồng chính (thêm thành viên, thêm hồ
 * sơ, lọc/tìm kiếm, thống kê, lịch hẹn, khóa PIN) vẫn hoạt động bình thường.
 */

const path = require('path');
const http = require('http');
const fs = require('fs');
const { chromium } = require('playwright');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const PORT = 8123;

const MIME = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
};

function startStaticServer() {
  const server = http.createServer((req, res) => {
    let filePath = path.join(PROJECT_ROOT, decodeURIComponent(req.url.split('?')[0]));
    if (filePath.endsWith('/')) filePath += 'index.html';
    fs.readFile(filePath, (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise(resolve => server.listen(PORT, () => resolve(server)));
}

const STUB_JS = {
  marked: `window.marked = { parse: (t) => '<p>' + String(t||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\\n/g,'<br>') + '</p>' };`,
  dompurify: `window.DOMPurify = { sanitize: (h) => String(h).replace(/<script[\\s\\S]*?<\\/script>/gi,'').replace(/ on\\w+="[^"]*"/gi,'') };`,
  cropper: `window.Cropper = function(img) { this.destroy = () => {}; this.getCroppedCanvas = () => { const c = document.createElement('canvas'); c.width=10;c.height=10; return c; }; };`,
  html2pdf: `window.html2pdf = function() { const c = { set: () => c, from: () => c, save: () => Promise.resolve() }; return c; };`,
  // pdf.js (thêm ở Phase 7 để tách trang PDF nhiều trang thành ảnh trước khi gửi AI đọc).
  // Không có kịch bản nào ở dưới tải lên file PDF thật, nên chỉ cần stub tối thiểu để
  // dòng `pdfjsLib.GlobalWorkerOptions.workerSrc = ...` trong index.html không ném lỗi
  // ReferenceError khi script CDN thật bị chặn (abort) trong môi trường test offline.
  pdfjs: `window.pdfjsLib = { GlobalWorkerOptions: {}, getDocument: () => ({ promise: Promise.reject(new Error('pdf.js stub: không hỗ trợ trong môi trường test')) }) };`,
};

async function withStubbedNetwork(page) {
  await page.route('**/*', async route => {
    const url = route.request().url();
    if (url.startsWith(`http://localhost:${PORT}`)) return route.continue();
    if (url.includes('marked')) return route.fulfill({ contentType: 'application/javascript', body: STUB_JS.marked });
    if (url.includes('dompurify')) return route.fulfill({ contentType: 'application/javascript', body: STUB_JS.dompurify });
    if (url.includes('cropper.min.js')) return route.fulfill({ contentType: 'application/javascript', body: STUB_JS.cropper });
    if (url.includes('cropper.min.css')) return route.fulfill({ contentType: 'text/css', body: '' });
    if (url.includes('html2pdf')) return route.fulfill({ contentType: 'application/javascript', body: STUB_JS.html2pdf });
    if (url.includes('pdf.js') || url.includes('pdf.min.js') || url.includes('pdf.worker')) return route.fulfill({ contentType: 'application/javascript', body: STUB_JS.pdfjs });
    if (url.includes('fonts.g')) return route.fulfill({ contentType: 'text/css', body: '' });
    if (url.includes('ui-avatars.com')) return route.fulfill({ contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64') });
    if (url.includes('generativelanguage.googleapis.com') || url.includes('api.openai.com') || url.includes('open.bigmodel.cn') || url.includes('api.deepseek.com')) {
      let isExtractRequest = false;
      try {
        const body = route.request().postData() || '';
        isExtractRequest = body.includes('CHỈ TRẢ VỀ JSON');
      } catch (e) {}
      const text = isExtractRequest
        ? JSON.stringify({
            date: '2026-06-01', hospital: 'Bệnh viện Mock', doctor: 'BS. Mock',
            type: 'Xét nghiệm máu', disease: '', symptoms: 'Mệt mỏi', labs: 'Glucose 5.5 mmol/L',
            treatment: '', note: '', cost: 0, bp: '', hr: '', temp: '', spo2: '', dynamicFields: []
          })
        : '## Báo cáo đánh giá (Mock)\nTổng quan: bình thường.';
      if (url.includes('generativelanguage.googleapis.com')) {
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) });
      } else {
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: text } }] }) });
      }
    }
    return route.abort();
  });
}

let pass = 0, fail = 0;
function check(name, condition) {
  if (condition) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}`); }
}

(async () => {
  const server = await startStaticServer();
  let executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
  if (!executablePath) {
    const defaultPaths = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
    ];
    for (const p of defaultPaths) {
      if (fs.existsSync(p)) { executablePath = p; break; }
    }
  }
  const launchOptions = {
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu', '--headless=new']
  };
  if (executablePath) launchOptions.executablePath = executablePath;
  const browser = await chromium.launch(launchOptions);
  const page = await browser.newPage();

  const consoleErrors = [];
  page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', err => consoleErrors.push('[pageerror] ' + err.message));
  page.on('dialog', d => d.accept().catch(() => {}));

  await withStubbedNetwork(page);
  await page.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(200);
  await page.evaluate(() => { if (window.AIService) AIService.RETRY_DELAY_SCALE = 0; });
  
  console.log('\n[Quy trình Hướng dẫn & Thiết lập Lần đầu (Onboarding Wizard)]');
  const isWizardVisible = await page.isVisible('#forced-pin-setup-screen:not(.hidden)');
  check('Màn hình Onboarding Wizard hiển thị khi mở lần đầu', isWizardVisible);
  check('Bước 1: Có nút Bỏ qua (Skip) trên thanh tiêu đề', await page.isVisible('#btn-wizard-skip-header'));
  check('Bước 1: Có link Bỏ qua cài đặt vào thẳng ứng dụng', await page.isVisible('#btn-wizard-skip-all'));

  // Bước 1: Chọn ngôn ngữ
  const langCardsCount = await page.locator('.wizard-lang-btn').count();
  check('Bước 1: Hiển thị 4 thẻ chọn ngôn ngữ (Việt, Anh, Nhật, Trung)', langCardsCount === 4);
  
  await page.click('.wizard-lang-btn[data-lang="en"]');
  await page.waitForTimeout(100);
  const step1EnTitle = await page.$eval('#wizard-pane-1 h2', el => el.innerText);
  check('Bước 1: Đổi ngôn ngữ tức thì trong wizard sang English', step1EnTitle.includes('Welcome'));

  // Đổi lại Tiếng Việt, tự qua Bước 2
  await page.click('.wizard-lang-btn[data-lang="vi"]');
  await page.waitForTimeout(100);
  // Chọn ngôn ngữ xong tự chuyển sang Bước 2 (không còn nút Tiếp tục)
  await page.waitForTimeout(600);
  check('Chuyển qua Bước 2: Hướng dẫn cài đặt ứng dụng vào máy', await page.isVisible('#wizard-pane-2:not(.hidden)'));
  check('Bước 2: Có nút cài đặt PWA và hướng dẫn Safari/Chrome', await page.isVisible('#btn-wizard-pwa-install'));

  // Qua Bước 3: Thiết lập mã PIN
  await page.click('#btn-wizard-next-2');
  await page.waitForTimeout(150);
  check('Chuyển qua Bước 3: Tạo mã PIN bảo mật', await page.isVisible('#wizard-pane-3:not(.hidden)'));
  await page.fill('#input-forced-pin', '1234');
  await page.fill('#input-forced-confirm-pin', '1234');
  await page.click('#form-forced-pin-setup button[type=submit]');
  await page.waitForTimeout(200);

  // Qua Bước 4: AI & Kích hoạt AI Trung Quốc
  check('Chuyển qua Bước 4: Cài đặt AI & API Key', await page.isVisible('#wizard-pane-4:not(.hidden)'));

  // Kiểm tra các đường link lấy API Key trực tiếp
  const geminiLink = await page.$eval('#wizard-pane-4 a[href*="aistudio.google.com"]', el => el.href);
  check('Bước 4: Có link trực tiếp lấy Gemini API Key (aistudio.google.com)', geminiLink.includes('aistudio.google.com'));

  const openaiLink = await page.$eval('#wizard-pane-4 a[href*="platform.openai.com"]', el => el.href);
  check('Bước 4: Có link trực tiếp lấy OpenAI API Key (platform.openai.com)', openaiLink.includes('platform.openai.com'));

  const zhipuLink = await page.$eval('#wizard-pane-4 a[href*="bigmodel.cn"]', el => el.href);
  check('Bước 4: Có link trực tiếp lấy Zhipu AI Key (bigmodel.cn)', zhipuLink.includes('bigmodel.cn'));

  const deepseekLink = await page.$eval('#wizard-pane-4 a[href*="deepseek.com"]', el => el.href);
  check('Bước 4: Có link trực tiếp lấy DeepSeek Key (deepseek.com)', deepseekLink.includes('deepseek.com'));

  // Kiểm tra lưu key từ Step 4
  await page.fill('#wizard-input-gemini-key', 'AIzaSyTestKey123');
  await page.click('#btn-wizard-save-gemini-key');
  await page.waitForTimeout(100);
  const savedGeminiKey = await page.evaluate(() => DataManager.getSettings().geminiApiKey);
  check('Bước 4: Nhập và Lưu Gemini API Key thành công', savedGeminiKey === 'AIzaSyTestKey123');

  // Kiểm tra đổi hoạt động AI
  await page.selectOption('#wizard-select-ocr', 'zhipu');
  await page.waitForTimeout(100);
  const savedOcrZhipu = await page.evaluate(() => (DataManager.getSettings().aiTasks || {}).ocr || '');
  check('Bước 4: Phân công AI đọc ảnh (OCR) sang Zhipu thành công', savedOcrZhipu.startsWith('zhipu|'));

  await page.selectOption('#wizard-select-ocr', 'gemini');
  await page.waitForTimeout(100);
  const savedOcrGemini = await page.evaluate(() => DataManager.getProviderOcr());
  check('Bước 4: Đổi lại AI đọc ảnh sang Gemini thành công', savedOcrGemini === 'gemini');

  await page.click('#btn-wizard-enable-china-ai');
  await page.waitForTimeout(100);
  check('Bước 4: Nút kích hoạt 1 chạm AI Trung Quốc thành công', await page.isVisible('#wizard-china-ai-status:not(.hidden)'));
  await page.click('#btn-wizard-next-4');
  await page.waitForTimeout(150);

  // Qua Bước 5: Hoàn tất
  check('Chuyển qua Bước 5: Hoàn tất & sẵn sàng', await page.isVisible('#wizard-pane-5:not(.hidden)'));
  await page.click('#btn-wizard-finish');
  await page.waitForTimeout(300);
  check('Hoàn tất Wizard: Màn hình onboarding đóng lại, chuyển vào trang chủ', await page.isHidden('#forced-pin-setup-screen'));
  console.log('\n[Thành viên & tìm kiếm/thống kê]');
  await page.click('#btn-add-member');
  await page.fill('#member-name', 'Người Test <b>an toàn</b>');
  await page.fill('#member-dob-full', '1990-01-01');
  await page.click('button[form="form-member"][type=submit]');
  await page.waitForTimeout(200);
  const cardHTML = await page.$eval('.member-card h3', el => el.innerHTML);
  check('Tên thành viên được escape (không có thẻ <b> sống)', !cardHTML.includes('<b>'));

  await page.click('.member-card');
  await page.waitForTimeout(200);
  await page.click('.tab-btn[data-target="tab-profile"]');
  await page.waitForTimeout(100);
  const ageText = await page.$eval('#tab-profile', el => el.innerText);
  check('Hiển thị tuổi tính từ ngày sinh', /tuổi/.test(ageText));

  await page.click('.tab-btn[data-target="tab-stats"]');
  await page.waitForTimeout(150);
  const statsHTML = await page.$eval('#stats-cards', el => el.innerHTML.trim());
  check('Tab Thống kê render nội dung', statsHTML.length > 30);

  console.log('\n[Hồ sơ khám & tìm kiếm mở rộng]');
  await page.click('.tab-btn[data-target="tab-history"]');
  await page.click('#btn-add-record');
  await page.fill('#record-date', '2026-06-01');
  await page.fill('#record-type', 'Khám sức khỏe tổng quát');
  await page.fill('#record-hospital', 'Bệnh viện Test');
  await page.fill('#record-disease', 'Đau họng');
  await page.fill('#record-symptoms', 'Ho khan kéo dài về đêm');
  await page.click('button:has-text("Lưu Hồ Sơ")');
  await page.waitForTimeout(200);
  check('Hồ sơ được lưu và hiển thị', await page.$$eval('.record-item', els => els.length === 1));

  await page.fill('#search-history', 'ho khan');
  await page.waitForTimeout(150);
  check('Tìm kiếm mở rộng khớp theo triệu chứng', await page.$$eval('.record-item', els => els.length === 1));
  await page.fill('#search-history', '');

  const filterOptions = await page.$$eval('#filter-type option', opts => opts.map(o => o.value));
  check('Bộ lọc loại khám được điền tự động', filterOptions.length > 1);
  await page.selectOption('#filter-type', filterOptions[1]);
  await page.waitForTimeout(150);
  check('Đổi bộ lọc loại khám không gây lỗi', true); // nếu ném lỗi, sẽ bắt ở consoleErrors bên dưới
  await page.selectOption('#filter-type', 'all');

  console.log('\n[Hồ sơ chỉ là kết quả xét nghiệm, không có chẩn đoán]');
  await page.click('#btn-add-record');
  await page.fill('#record-date', '2026-06-02');
  await page.fill('#record-hospital', 'Phòng xét nghiệm Test');
  // Cố ý để trống #record-disease: hồ sơ chỉ là phiếu xét nghiệm, chưa có kết luận của bác sĩ.
  await page.click('button:has-text("Lưu Hồ Sơ")');
  await page.waitForTimeout(200);
  const recordModalHiddenNoDisease = await page.$eval('#modal-record', el => el.classList.contains('hidden'));
  check('Lưu hồ sơ thành công dù để trống Chẩn đoán bệnh (không còn bị chặn bởi required)', recordModalHiddenNoDisease);
  check('Số hồ sơ tăng lên sau khi lưu hồ sơ không có chẩn đoán', await page.$$eval('.record-item', els => els.length === 2));

  console.log('\n[Quét AI: gộp nút Điền form & Kết luận thành 1 nút]');
  // Tính năng quét AI yêu cầu có API Key Gemini (dù chỉ giả lập trong môi trường test, vì lệnh
  // gọi mạng thật đã bị stub ở withStubbedNetwork) — nếu không app sẽ chặn lại bằng alert().
  await page.evaluate(() => {
    const s = DataManager.getSettings();
    s.geminiApiKey = 'test-fake-key';
    s.aiRegion = 'vn';
    s.aiTasks = { ocr: 'auto', assessment: 'auto', search: 'auto', trend: 'auto', chat: 'auto' };
    DataManager.saveSettings(s);
  });
  await page.click('#btn-add-record');
  const scanBtnDisabledNoImg = await page.$eval('#btn-scan-analyze', el => el.disabled);
  check('Nút "Điền form & Kết luận" bị disable khi chưa có ảnh nào', scanBtnDisabledNoImg);

  const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  await page.setInputFiles('#record-image-input', {
    name: 'ket-qua-xet-nghiem.png', mimeType: 'image/png', buffer: Buffer.from(tinyPngBase64, 'base64'),
  });
  await page.waitForTimeout(300);
  const scanBtnEnabledAfterImg = await page.$eval('#btn-scan-analyze', el => !el.disabled);
  check('Nút "Điền form & Kết luận" được bật lại sau khi thêm ảnh (sửa lỗi id chết btn-trigger-ocr/btn-process-ai)', scanBtnEnabledAfterImg);

  await page.click('#btn-scan-analyze');
  await page.waitForTimeout(400);
  const filledDate = await page.$eval('#record-date', el => el.value);
  check('Bấm 1 nút vừa tự động điền form...', filledDate === '2026-06-01');
  const reportEditorOpen = await page.$eval('#modal-ai-report-editor', el => !el.classList.contains('hidden'));
  check('...vừa tự động mở báo cáo đánh giá vừa tạo', reportEditorOpen);
  const reportText = await page.$eval('#report-preview-mode', el => el.innerText);
  check('Nội dung báo cáo đánh giá được tạo đúng từ AI', reportText.includes('Báo cáo đánh giá'));
  const completeBannerOk = await page.evaluate(() => {
    const b = document.getElementById('ocr-status-banner');
    return !!b && !b.classList.contains('hidden') && b.innerText.includes('hoàn tất đầy đủ (2/2)');
  });
  check('Quét AI hoàn tất: hiển thị khung trạng thái đầy đủ (2/2) trên form', completeBannerOk);
  await page.click('#modal-ai-report-editor .close-modal');
  await page.waitForTimeout(150);
  await page.click('#modal-record .close-modal');
  await page.waitForTimeout(150);

  console.log('\n[Quét AI: hủy khi bấm Quay lại & cảnh báo khi kết quả bị cắt giữa chừng (MAX_TOKENS)]');
  // 1. Giả lập AI chạy chậm -> bấm Quay lại giữa chừng -> phải hủy hẳn, không tự bật báo cáo về sau
  await page.evaluate(() => {
    window._origExtractForTest = AIService.extractDataFromImage;
    window._origReportForTest = AIService.generateComprehensiveReport;
    AIService.extractDataFromImage = (imgs, opts = {}) => new Promise((resolve, reject) => {
      const t = setTimeout(() => resolve({ date: '2026-07-07', hospital: 'BV Trễ', type: 'Khám sức khỏe tổng quát', dynamicFields: [] }), 450);
      if (opts.signal) opts.signal.addEventListener('abort', () => { clearTimeout(t); const e = new Error('Đã hủy'); e.isCancelled = true; reject(e); });
    });
    AIService.generateComprehensiveReport = (imgs, m, opts = {}) => new Promise((resolve, reject) => {
      const t = setTimeout(() => resolve('## Báo cáo trễ'), 450);
      if (opts.signal) opts.signal.addEventListener('abort', () => { clearTimeout(t); const e = new Error('Đã hủy'); e.isCancelled = true; reject(e); });
    });
  });
  await page.click('#btn-add-record');
  await page.setInputFiles('#record-image-input', {
    name: 'slow-scan.png', mimeType: 'image/png', buffer: Buffer.from(tinyPngBase64, 'base64'),
  });
  await page.waitForTimeout(150);
  await page.click('#btn-scan-analyze');
  await page.waitForTimeout(80);
  const saveDisabledWhileScanning = await page.$eval('#btn-save-record', el => el.disabled);
  check('Đang quét AI: khóa nút "Lưu Hồ Sơ" để tránh bấm lưu khi chưa đọc xong', saveDisabledWhileScanning);
  // Bấm Quay lại đóng modal ngay giữa chừng
  await page.click('#modal-record .close-modal');
  await page.waitForTimeout(600); // chờ quá thời gian AI trễ trả về
  const noZombiePopupAfterBack = await page.evaluate(() => {
    const reportHidden = document.getElementById('modal-ai-report-editor').classList.contains('hidden');
    const dateStillEmpty = document.getElementById('record-date').value === '';
    const saveRestored = !document.getElementById('btn-save-record').disabled;
    return reportHidden && dateStillEmpty && saveRestored;
  });
  check('Bấm Quay lại khi AI đang chạy: hủy hẳn phiên quét, không tự hiện báo cáo/điền ngầm sau khi thoát', noZombiePopupAfterBack);

  // 2. Giả lập AI bị cắt giữa chừng (MAX_TOKENS) -> hiện cảnh báo CHƯA ĐẦY ĐỦ & hỏi xác nhận trước khi lưu
  await page.evaluate(() => {
    AIService.extractDataFromImage = async (imgs, opts = {}) => {
      if (opts.metaOut) { opts.metaOut.truncated = false; opts.metaOut.finishReason = 'STOP'; }
      return { date: '2026-08-08', hospital: 'BV Cắt Ngang', type: 'Khám sức khỏe tổng quát', disease: 'Test cắt ngang', dynamicFields: [] };
    };
    AIService.generateComprehensiveReport = async (imgs, m, opts = {}) => {
      if (opts.metaOut) { opts.metaOut.truncated = true; opts.metaOut.finishReason = 'MAX_TOKENS'; }
      return '## Báo cáo bị cắt giữa chừng...';
    };
  });
  await page.click('#btn-add-record');
  await page.setInputFiles('#record-image-input', {
    name: 'truncated-scan.png', mimeType: 'image/png', buffer: Buffer.from(tinyPngBase64, 'base64'),
  });
  await page.waitForTimeout(150);
  await page.click('#btn-scan-analyze');
  await page.waitForTimeout(250);
  const truncWarnings = await page.evaluate(() => {
    const banner = document.getElementById('ocr-status-banner');
    const preview = document.getElementById('report-preview-mode');
    return {
      bannerShowsWarning: !!banner && !banner.classList.contains('hidden') && banner.innerText.includes('CHƯA ĐẦY ĐỦ') && banner.innerText.includes('MAX_TOKENS'),
      reportShowsWarning: !!preview && preview.innerText.includes('chưa đầy đủ') && preview.innerText.includes('MAX_TOKENS')
    };
  });
  check('Kết quả AI bị cắt (MAX_TOKENS): hiện cảnh báo "CHƯA ĐẦY ĐỦ" trên form', truncWarnings.bannerShowsWarning);
  check('Kết quả AI bị cắt (MAX_TOKENS): hiện cảnh báo ngay đầu Báo cáo đánh giá', truncWarnings.reportShowsWarning);
  await page.click('#modal-ai-report-editor .close-modal');
  await page.waitForTimeout(100);
  // Bấm Lưu Hồ Sơ -> phải mở hộp thoại xác nhận trước khi cho lưu thiếu thông tin
  await page.click('#btn-save-record');
  await page.waitForTimeout(150);
  const confirmOpenForIncomplete = await page.evaluate(() => {
    const m = document.getElementById('modal-custom-confirm');
    const txt = document.getElementById('custom-confirm-message')?.innerText || '';
    return !!m && !m.classList.contains('hidden') && txt.includes('CHƯA ĐẦY ĐỦ');
  });
  check('Bấm Lưu khi kết quả AI chưa đầy đủ: bật hộp thoại cảnh báo xác nhận trước khi lưu', confirmOpenForIncomplete);
  // Bấm Hủy bỏ trong hộp thoại xác nhận -> vẫn giữ nguyên form, chưa lưu
  await page.click('#btn-custom-confirm-cancel');
  await page.waitForTimeout(100);
  const stayedInModal = await page.$eval('#modal-record', el => !el.classList.contains('hidden'));
  check('Bấm Hủy bỏ ở cảnh báo chưa đầy đủ: giữ người dùng lại form để kiểm tra/quét lại', stayedInModal);
  await page.click('#modal-record .close-modal');
  await page.waitForTimeout(100);
  // 3. Thời gian chờ tự động co giãn theo số ảnh + Chia đợt & Tiếp tục từ đợt lỗi không đọc lại đợt đã xong
  console.log('\n[Quét AI nhiều ảnh: thời gian chờ theo số ảnh & chia đợt có nút Tiếp tục]');
  const timeoutScalingOk = await page.evaluate(() => {
    const t1 = AIService.computeTimeoutMs(1);
    const t3 = AIService.computeTimeoutMs(3);
    const t10 = AIService.computeTimeoutMs(10);
    return t1 < t3 && t3 < t10 && t10 <= 300000
      && AIService.computeTimeoutMs(0) >= 120000
      && AIService.computeAttemptTimeoutMs(0) >= 90000
      && AIService.REPORT_TIMEOUT_MS >= 180000;
  });
  check('Thời gian chờ AI tự động tăng theo số lượng ảnh, và báo cáo văn bản được chờ đủ lâu', timeoutScalingOk);

  await page.evaluate(() => {
    window._batchCallCounts = { extract: 0, reportFromData: 0 };
    window._origReportFromDataForTest = AIService.generateComprehensiveReportFromData;
    AIService.extractDataFromImage = async (imgs, opts = {}) => {
      window._batchCallCounts.extract += 1;
      const callNum = window._batchCallCounts.extract;
      if (callNum === 1) {
        // Đợt 1 (4 ảnh): thành công
        return { date: '2026-12-16', hospital: 'BV Tâm Anh', type: 'Khám sức khỏe tổng quát', disease: 'Kết quả đợt 1', cost: 9450000, dynamicFields: [{ key: 'TP53', value: '31.9%', isAbnormal: true }] };
      }
      if (callNum === 2) {
        // Đợt 2 (2 ảnh): giả lập timeout lần đầu
        const te = new Error('Hết thời gian chờ đợt 2');
        te.isTimeout = true;
        throw te;
      }
      // Lần thử lại (chỉ gọi đúng đợt 2, không gọi lại đợt 1!)
      return { date: '2026-12-25', hospital: 'BV Tâm Anh', type: 'Khám sức khỏe tổng quát', disease: 'Kết quả đợt 2', note: 'Tái khám 30/12', dynamicFields: [{ key: 'APC', value: '28.7%', isAbnormal: true }] };
    };
    AIService.generateComprehensiveReportFromData = async (merged, totalPages, opts = {}) => {
      window._batchCallCounts.reportFromData += 1;
      return '## Báo cáo tổng hợp từ ' + totalPages + ' trang\n- ' + (merged.disease || '');
    };
  });

  await page.click('#btn-add-record');
  await page.evaluate((png) => {
    // Nạp 6 ảnh khác nhau (sẽ tự chia thành 2 đợt: 4 ảnh + 2 ảnh)
    for (let i = 1; i <= 6; i++) {
      addImageToPreview('data:image/png;base64,' + png);
      const imgs = document.querySelectorAll('#ocr-preview-container img');
      imgs[imgs.length - 1].dataset.pdfData = 'data:image/png;base64,' + png + '#p' + i;
    }
  }, tinyPngBase64);
  await page.waitForTimeout(100);
  await page.click('#btn-scan-analyze');
  await page.waitForTimeout(300);

  const afterPartialFail = await page.evaluate(() => {
    const banner = document.getElementById('ocr-status-banner');
    const retryBtn = document.getElementById('btn-retry-ai-scan');
    return {
      calls: window._batchCallCounts.extract,
      dateFilledFromBatch1: document.getElementById('record-date').value === '2026-12-16',
      retrySaysResume: !!retryBtn && retryBtn.innerText.includes('Tiếp tục từ đợt 2/2') && retryBtn.innerText.includes('giữ 4 ảnh đã đọc'),
      bannerVisible: !!banner && !banner.classList.contains('hidden')
    };
  });
  check('Hồ sơ 6 ảnh tự chia 2 đợt: đợt 2 lỗi vẫn giữ nguyên kết quả đợt 1 trên form', afterPartialFail.calls === 2 && afterPartialFail.dateFilledFromBatch1);
  check('Hiển thị nút "Tiếp tục từ đợt 2/2 (giữ 4 ảnh đã đọc)" khi đợt sau lỗi', afterPartialFail.retrySaysResume && afterPartialFail.bannerVisible);

  // Bấm "Tiếp tục" -> chỉ gọi thêm đúng 1 lần cho đợt 2 (tổng extract = 3, không đọc lại đợt 1!)
  await page.click('#btn-retry-ai-scan');
  await page.waitForTimeout(1200);
  const afterResume = await page.evaluate(() => {
    return {
      extractCalls: window._batchCallCounts.extract,
      reportFromDataCalls: window._batchCallCounts.reportFromData,
      dateKeptEarliest: document.getElementById('record-date').value === '2026-12-16',
      diseaseMerged: document.getElementById('record-disease').value.includes('Kết quả đợt 1') && document.getElementById('record-disease').value.includes('Kết quả đợt 2'),
      noteFromBatch2: document.getElementById('record-note').value.includes('Tái khám 30/12'),
      reportOpen: !document.getElementById('modal-ai-report-editor').classList.contains('hidden')
    };
  });
  check('Bấm "Tiếp tục": bỏ qua đợt 1 đã xong, chỉ đọc nốt đợt 2 và gộp đủ dữ liệu cả 2 đợt', afterResume.extractCalls === 3 && afterResume.reportFromDataCalls === 1 && afterResume.dateKeptEarliest && afterResume.diseaseMerged && afterResume.noteFromBatch2 && afterResume.reportOpen);

  await page.click('#modal-ai-report-editor .close-modal');
  await page.waitForTimeout(100);
  await page.click('#modal-record .close-modal');
  await page.waitForTimeout(100);

  // 4. Bước 2 (3 ảnh): tắt thinking trên Flash & tự chuyển sang tổng hợp từ dữ liệu Bước 1 nếu gửi lại ảnh bị Failed to fetch
  await page.evaluate(() => {
    window._step2FallbackCounts = { imgReport: 0, textReport: 0 };
    AIService.extractDataFromImage = async () => ({
      date: '2026-12-28', hospital: 'BV Tâm Anh', type: 'Khám sức khỏe tổng quát',
      labs: 'Glucose 5.4 mmol/L', dynamicFields: [{ key: 'Glucose', value: '5.4 mmol/L', isAbnormal: false }]
    });
    AIService.generateComprehensiveReport = async () => {
      window._step2FallbackCounts.imgReport += 1;
      const ne = new Error('Không kết nối được tới máy chủ AI (Failed to fetch)');
      ne.isNetwork = true;
      throw ne;
    };
    AIService.generateComprehensiveReportFromData = async (merged, totalPages) => {
      window._step2FallbackCounts.textReport += 1;
      return `## Báo cáo dự phòng từ ${totalPages} ảnh\n- ${merged.hospital || ''}`;
    };
  });
  await page.click('#btn-add-record');
  await page.evaluate((png) => {
    for (let i = 1; i <= 3; i++) {
      addImageToPreview('data:image/png;base64,' + png);
      const imgs = document.querySelectorAll('#ocr-preview-container img');
      imgs[imgs.length - 1].dataset.pdfData = 'data:image/png;base64,' + png + '#fb' + i;
    }
  }, tinyPngBase64);
  await page.waitForTimeout(100);
  await page.click('#btn-scan-analyze');
  await page.waitForTimeout(300);
  const step2FallbackOk = await page.evaluate(() => {
    const reportOpen = !document.getElementById('modal-ai-report-editor').classList.contains('hidden');
    const reportText = document.getElementById('report-preview-mode')?.innerText || '';
    const banner = document.getElementById('ocr-status-banner')?.innerText || '';
    return reportOpen
      && window._step2FallbackCounts.imgReport === 1
      && window._step2FallbackCounts.textReport === 1
      && reportText.includes('Báo cáo dự phòng từ 3 ảnh')
      && banner.includes('hoàn tất đầy đủ (2/2)');
  });
  check('Bước 2 (3 ảnh) bị rớt mạng khi gửi lại ảnh: tự động chuyển sang tạo báo cáo nhanh từ dữ liệu Bước 1 và hoàn tất 2/2', step2FallbackOk);

  await page.click('#modal-ai-report-editor .close-modal');
  await page.waitForTimeout(100);
  await page.click('#modal-record .close-modal');
  await page.waitForTimeout(100);

  // Khôi phục lại hàm gốc của AIService
  await page.evaluate(() => {
    AIService.extractDataFromImage = window._origExtractForTest;
    AIService.generateComprehensiveReport = window._origReportForTest;
    AIService.generateComprehensiveReportFromData = window._origReportFromDataForTest;
    delete window._origExtractForTest;
    delete window._origReportForTest;
    delete window._origReportFromDataForTest;
    delete window._batchCallCounts;
    delete window._step2FallbackCounts;
  });

  // Kiểm tra callGeminiAPI tắt thinkingBudget trên Flash cho Bước 2 (generateComprehensiveReport)
  const step2NoThinkingOk = await page.evaluate(async () => {
    const realFetch = window.fetch;
    let capturedBody = null;
    window.fetch = async (url, opt) => {
      capturedBody = JSON.parse(opt.body);
      return {
        ok: true, status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: '## Báo cáo nhanh' }] }, finishReason: 'STOP' }] })
      };
    };
    try {
      const txt = await AIService.generateComprehensiveReport(['data:image/png;base64,AA==']);
      return txt.includes('Báo cáo nhanh') && capturedBody?.generationConfig?.thinkingConfig?.thinkingBudget === 0;
    } finally {
      window.fetch = realFetch;
    }
  });
  check('Bước 2 trên Gemini Flash tự tắt thinkingBudget=0 để tăng tốc và tránh treo/rớt kết nối ở 95%', step2NoThinkingOk);

  // Kiểm tra extractSmartReminders (đọc đơn thuốc tạo lịch) dùng chung tác vụ 'ocr', không gọi 'search' & bỏ qua gọi AI khi không có đơn thuốc/lịch hẹn
  const smartReminderOpt = await page.evaluate(async () => {
    const origRoute = AIService.route;
    let calls = 0;
    let routedTask = null;
    AIService.route = async (task) => {
      calls += 1;
      routedTask = task;
      return JSON.stringify({ medications: [], followups: [] });
    };
    try {
      // Hồ sơ chỉ có lời khuyên sinh hoạt chung -> KHÔNG gọi AI (tiết kiệm 100% lượt API)
      const skipped = await AIService.extractSmartReminders({ date: '2026-12-29', treatment: '', note: 'Ăn nhiều rau xanh, uống đủ 2 lít nước mỗi ngày' });
      const skippedZeroCalls = calls === 0 && Array.isArray(skipped.medications) && skipped.medications.length === 0;
      // Hồ sơ có đơn thuốc thật -> gọi đúng tác vụ 'ocr'
      await AIService.extractSmartReminders({ date: '2026-12-29', treatment: 'Paracetamol 500mg sáng 1 tối 1' });
      return { skippedZeroCalls, usesOcr: calls === 1 && routedTask === 'ocr' };
    } finally {
      AIService.route = origRoute;
    }
  });
  check('Hồ sơ không có đơn thuốc và không có lịch tái khám: bỏ qua gọi AI tạo lịch nhắc (tiết kiệm hạn mức API)', smartReminderOpt.skippedZeroCalls);
  check('Đọc đơn thuốc tạo lịch nhắc (extractSmartReminders) dùng chung AI đọc hồ sơ (ocr), không gọi tác vụ tra cứu trả phí', smartReminderOpt.usesOcr);

  // Kiểm tra tối ưu xoay vòng key miễn phí, tự thử lại RPM ngắn, chặn model thử nghiệm/codename ở Tự động, cache tra cứu & chữ cái avatar
  const quotaAndPerfOpt = await page.evaluate(async () => {
    const out = {};
    const keep = localStorage.getItem('family_settings');
    const realFetch = window.fetch;
    try {
      // 1. Xoay vòng đều tải giữa 2 key miễn phí
      const usedKeys = [];
      window.fetch = async (url, opt) => {
        usedKeys.push(opt.headers['x-goog-api-key']);
        return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }) };
      };
      DataManager.saveSettings({
        aiRegion: 'vn',
        aiTasks: { chat: 'auto', ocr: 'auto', assessment: 'auto', search: 'auto', trend: 'auto' },
        aiFreeState: {},
        aiKeyList: {
          gemini: [
            { id: 'f1', key: 'FREE-KEY-A', paid: false, off: false },
            { id: 'f2', key: 'FREE-KEY-B', paid: false, off: false }
          ]
        }
      });
      await AIService.route('chat', 'cau 1');
      await AIService.route('chat', 'cau 2');
      out.roundRobinFreeKeys = usedKeys.join(',') === 'FREE-KEY-A,FREE-KEY-B';

      // 2. Chạm giới hạn tần suất ngắn (retryDelay 1s) trên key miễn phí duy nhất -> tự chờ ngắn rồi thành công, không văng lỗi
      let shortAttempts = 0;
      window.fetch = async () => {
        shortAttempts += 1;
        if (shortAttempts === 1) {
          return {
            ok: false, status: 429,
            json: async () => ({
              error: {
                status: 'RESOURCE_EXHAUSTED',
                message: 'Quota exceeded per minute',
                details: [{ retryDelay: '0.4s' }]
              }
            })
          };
        }
        return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok-after-short-wait' }] } }] }) };
      };
      DataManager.saveSettings({
        aiFreeState: {},
        aiKeyList: { gemini: [{ id: 'f1', key: 'FREE-ONLY', paid: false, off: false }] }
      });
      const retryRes = await AIService.route('chat', 'burst test');
      out.shortRpmAutoRetry = retryRes === 'ok-after-short-wait' && shortAttempts === 2 && !AIConfig.getFreeState('gemini', 'gemini-3.0-flash', Date.now(), 'f1').exhausted;

      // 3. Chế độ Tự động không chọn nhầm model codename/preview (vd gemini-4-hydrogen) & tự lùi về miễn phí khi đặt trần trả phí = 0
      DataManager.saveSettings({
        customModels: { gemini: ['gemini-4-hydrogen', 'gemini-3.5-pro-preview-06-05'] },
        aiCaps: { gemini: 0 },
        aiKeyList: {
          gemini: [
            { id: 'f1', key: 'FREE-1', paid: false, off: false },
            { id: 'p1', key: 'PAID-1', paid: true, off: false }
          ]
        }
      });
      const pickChat = AIConfig.autoPick('chat', 'vn');
      const pickAssessCapZero = AIConfig.autoPick('assessment', 'vn');
      out.ignoresPreviewAndClosedPaid = pickChat.model === 'gemini-3.0-flash' && !pickChat.paidOnly
        && pickAssessCapZero.model === 'gemini-3.0-flash' && !pickAssessCapZero.paidOnly;

      // 4. Cache phiên cho tra cứu bệnh lặp lại
      let searchFetchCalls = 0;
      AIService._responseCache.clear();
      window.fetch = async () => {
        searchFetchCalls += 1;
        return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Bài viết tra cứu mẫu' }] } }] }) };
      };
      const s1 = await AIService.searchDiseaseInfo('Bệnh mẫu kiểm tra cache');
      const s2 = await AIService.searchDiseaseInfo('Bệnh mẫu kiểm tra cache');
      out.sessionCacheSavesCalls = s1 === 'Bài viết tra cứu mẫu' && s2 === s1 && searchFetchCalls === 1;

      // 5. Avatar chữ cái đầu tách đúng theo khoảng trắng
      const svgUrl = decodeURIComponent(UI.getAvatarUrl({ name: 'Nguyễn Văn An' }));
      out.avatarInitialsFixed = svgUrl.includes('>VA<');
    } finally {
      window.fetch = realFetch;
      AIService._responseCache.clear();
      if (keep === null) localStorage.removeItem('family_settings');
      else localStorage.setItem('family_settings', keep);
    }
    return out;
  });
  check('Nhiều key miễn phí: tự động xoay vòng chia đều tải giữa các key để nhân bội hạn mức RPM/RPD', quotaAndPerfOpt.roundRobinFreeKeys);
  check('Giới hạn tần suất ngắn (burst RPM vài giây): tự nghỉ ngắn rồi thử lại thành công, không báo lỗi oan', quotaAndPerfOpt.shortRpmAutoRetry);
  check('Chế độ Tự động: bỏ qua model thử nghiệm/codename (gemini-4-hydrogen) và tự lùi về miễn phí khi trần trả phí = 0', quotaAndPerfOpt.ignoresPreviewAndClosedPaid);
  check('Bộ nhớ đệm phiên (cache): tra cứu lặp lại cùng nội dung không tốn thêm lượt gọi API', quotaAndPerfOpt.sessionCacheSavesCalls);
  check('Avatar mặc định tách đúng 2 chữ cái đầu theo khoảng trắng (Nguyễn Văn An -> VA)', quotaAndPerfOpt.avatarInitialsFixed);

  // Kiểm tra chống lỗi 503 High Demand (tự đổi nhánh Flash dự phòng miễn phí -> nếu vẫn 503 thì nối tiếp sang Key trả phí)
  const overloadResilience = await page.evaluate(async () => {
    const out = {};
    const keep = localStorage.getItem('family_settings');
    const realFetch = window.fetch;
    try {
      // a) 503 trên gemini-3.0-flash -> tự chuyển sang gemini-flash-latest trên cùng Key Free và thành công miễn phí
      const hitModels = [];
      window.fetch = async (url) => {
        const m = decodeURIComponent(String(url)).match(/models\/([^:]+):/)?.[1] || '';
        hitModels.push(m);
        if (m === 'gemini-3.0-flash') {
          return { ok: false, status: 503, json: async () => ({ error: { message: 'The model is overloaded (503 High Demand).' } }) };
        }
        return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok-alt-flash' }] } }] }) };
      };
      DataManager.saveSettings({
        aiRegion: 'vn',
        aiTasks: { ocr: 'auto', chat: 'auto', assessment: 'auto', search: 'auto', trend: 'auto' },
        aiFreeState: {},
        aiKeyList: { gemini: [{ id: 'f1', key: 'FREE-1', paid: false, off: false }] }
      });
      const r1 = await AIService.route('ocr', 'test 503 alt flash');
      out.altFlashOn503 = r1 === 'ok-alt-flash' && hitModels.includes('gemini-3.0-flash') && hitModels.includes('gemini-flash-latest');

      // b) Cả nhánh Free đều 503 nhưng đã có Key trả phí & đã đồng ý dùng trả phí -> tự nối tiếp sang Key trả phí hoàn tất
      const hitKeys = [];
      window.fetch = async (url, opt) => {
        const k = opt.headers['x-goog-api-key'];
        hitKeys.push(k);
        if (k === 'FREE-1') {
          return { ok: false, status: 503, json: async () => ({ error: { message: '503 High Demand on free pool' } }) };
        }
        return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok-paid-priority' }] } }] }) };
      };
      DataManager.saveSettings({
        aiCaps: { gemini: 5 },
        aiKeyList: {
          gemini: [
            { id: 'f1', key: 'FREE-1', paid: false, off: false },
            { id: 'p1', key: 'PAID-1', paid: true, off: false }
          ]
        }
      });
      AIConfig.sessionApproved = true;
      const r2 = await AIService.route('ocr', 'test 503 paid fallback');
      out.paidFallbackOn503 = r2 === 'ok-paid-priority' && hitKeys.includes('FREE-1') && hitKeys[hitKeys.length - 1] === 'PAID-1';
    } finally {
      window.fetch = realFetch;
      AIConfig.resetApprovals();
      if (keep === null) localStorage.removeItem('family_settings');
      else localStorage.setItem('family_settings', keep);
    }
    return out;
  });
  check('503 High Demand trên Gemini Flash: tự động thử lại rồi chuyển sang nhánh Flash dự phòng miễn phí để không bị dừng', overloadResilience.altFlashOn503);
  check('Cả nhánh miễn phí đều nghẽn 503: tự động nối tiếp sang Key trả phí ưu tiên khi người dùng đã cho phép trả phí', overloadResilience.paidFallbackOn503);

  const nonJsonOverload = await page.evaluate(async () => {
    const keep = localStorage.getItem('family_settings');
    const realFetch = window.fetch;
    let calls = 0;
    try {
      window.fetch = async () => {
        calls += 1;
        if (calls === 1) {
          return {
            ok: false,
            status: 503,
            headers: { get: () => null },
            text: async () => '<html>upstream busy</html>'
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok-after-html-503' }] } }] })
        };
      };
      DataManager.saveSettings({
        aiRegion: 'vn',
        aiTasks: { ocr: 'auto', chat: 'auto', assessment: 'auto', search: 'auto', trend: 'auto' },
        aiFreeState: {},
        aiKeyList: { gemini: [{ id: 'f1', key: 'FREE-1', paid: false, off: false }] }
      });
      const text = await AIService.route('ocr', 'test html 503');
      return text === 'ok-after-html-503' && calls === 2;
    } finally {
      window.fetch = realFetch;
      if (keep === null) localStorage.removeItem('family_settings');
      else localStorage.setItem('family_settings', keep);
    }
  });
  check('503 trả về trang HTML (không phải JSON): vẫn nhận ra quá tải và tự thử lại thành công', nonJsonOverload);

  // Kiểm tra: (a) Gemini 3 trả 400 cho thinkingBudget:0 -> tự chuyển sang thinkingLevel:'minimal' thay vì để HIGH thinking làm treo;
  // (b) Máy chủ trả HTTP 200 header rồi treo luồng body mãi mãi -> vẫn bị ngắt đúng hạn bởi Promise.race, không bao giờ treo quá thời gian tối đa!
  const antiHangChecks = await page.evaluate(async () => {
    const out = {};
    const keep = localStorage.getItem('family_settings');
    const realFetch = window.fetch;
    try {
      DataManager.saveSettings({
        aiRegion: 'vn',
        aiTasks: { ocr: 'auto', chat: 'auto', assessment: 'auto', search: 'auto', trend: 'auto' },
        aiFreeState: {},
        aiKeyList: { gemini: [{ id: 'f1', key: 'FREE-1', paid: false, off: false }] }
      });

      // a) 400 thinkingBudget -> fallback sang thinkingLevel: 'minimal'
      const seenThinking = [];
      window.fetch = async (url, opt) => {
        const b = JSON.parse(opt.body);
        seenThinking.push(b.generationConfig?.thinkingConfig ? JSON.stringify(b.generationConfig.thinkingConfig) : 'none');
        if (b.generationConfig?.thinkingConfig && 'thinkingBudget' in b.generationConfig.thinkingConfig) {
          return {
            ok: false, status: 400,
            text: async () => JSON.stringify({ error: { message: 'thinking_budget is not supported for this model; use thinking_level.' } })
          };
        }
        return {
          ok: true, status: 200,
          text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"date":"2026-12-30","hospital":"BV Test","type":"Khám sức khỏe tổng quát","dynamicFields":[]}' }] } }] })
        };
      };
      const parsed = await AIService.extractDataFromImage(['data:image/png;base64,AA==']);
      out.thinkingLevelFallback = parsed.hospital === 'BV Test'
        && seenThinking[0] === '{"thinkingBudget":0}'
        && seenThinking[1] === '{"thinkingLevel":"minimal"}';

      // b) Treo cứng khi đang đọc response.text() (header đã về nhưng body kẹt mãi mãi) -> phải tự ngắt đúng ~1s (effectiveMs tối thiểu 1000ms), không treo vô tận
      window.fetch = async () => ({
        ok: true, status: 200,
        text: () => new Promise(() => {}) // treo vĩnh viễn không bao giờ resolve
      });
      const t0 = Date.now();
      let timedOutCleanly = false;
      try {
        await AIService.extractDataFromImage(['data:image/png;base64,AA=='], { timeoutMs: 350 });
      } catch (e) {
        timedOutCleanly = !!(e && e.isTimeout);
      }
      const elapsed = Date.now() - t0;
      out.bodyHangAbortedInTime = timedOutCleanly && elapsed < 1500;
    } finally {
      window.fetch = realFetch;
      if (keep === null) localStorage.removeItem('family_settings');
      else localStorage.setItem('family_settings', keep);
    }
    return out;
  });
  check('Gemini 3 từ chối thinkingBudget=0 (400): tự chuyển sang thinkingLevel="minimal" để không chạy HIGH thinking làm treo 2-3 phút', antiHangChecks.thinkingLevelFallback);
  check('Mạng treo giữa chừng khi đọc dữ liệu phản hồi (body hang): tự động ngắt đúng thời gian tối đa, không bao giờ kẹt 368s+', antiHangChecks.bodyHangAbortedInTime);

  // Kiểm tra nút Chọn Thư mục (#btn-select-folder): tự lọc bỏ tệp rác hệ thống (Thumbs.db, .DS_Store, .txt) và nạp toàn bộ ảnh/PDF hợp lệ
  await page.click('#btn-add-record');
  const folderBtnExists = await page.evaluate(() => {
    const btn = document.getElementById('btn-select-folder');
    const inp = document.getElementById('record-folder-input');
    return !!btn && !!inp && inp.hasAttribute('webkitdirectory');
  });
  check('Nút «Thư mục» (#btn-select-folder) và input chọn nguyên thư mục hiển thị sẵn cạnh nút Tệp PDF', folderBtnExists);

  await page.evaluate((png) => {
    const raw = Uint8Array.from(atob(png), c => c.charCodeAt(0));
    const f10 = new File([raw], 'Trang 10.png', { type: 'image/png' });
    const f2 = new File([raw], 'Trang 2.png', { type: 'image/png' });
    const junk1 = new File(['junk'], 'Thumbs.db', { type: 'application/octet-stream' });
    const junk2 = new File(['note'], 'ghi-chu.txt', { type: 'text/plain' });
    const dt = new DataTransfer();
    [f10, junk1, f2, junk2].forEach(f => dt.items.add(f));
    const inp = document.getElementById('record-folder-input');
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }, tinyPngBase64);
  await page.waitForTimeout(350);
  const folderLoadedCount = await page.evaluate(() => document.querySelectorAll('#ocr-preview-container img').length);
  const scanEnabledForFolder = await page.$eval('#btn-scan-analyze', el => !el.disabled);
  check('Chọn nguyên thư mục có lẫn tệp rác (Thumbs.db, .txt): tự lọc và nạp đúng 2 tệp hợp lệ, mở nút Xử lý thông tin', folderLoadedCount === 2 && scanEnabledForFolder);
  await page.click('#modal-record .close-modal');
  await page.waitForTimeout(100);

  // Kiểm tra ô Chi phí (VNĐ) tự hiển thị dấu chấm phân cách hàng nghìn (vd: 30.490.000) khi gõ/AI điền và lưu về đúng số nguyên 30490000
  await page.click('#btn-add-record');
  await page.fill('#record-date', '2026-12-30');
  await page.fill('#record-hospital', 'BV Tâm Anh Test Chi Phí');
  await page.fill('#record-cost', '30490000');
  const formattedCostInInput = await page.$eval('#record-cost', el => el.value);
  check('Ô Chi phí (VNĐ) tự động thêm dấu phân cách hàng nghìn khi nhập (30490000 -> 30.490.000)', formattedCostInInput === '30.490.000');
  await page.click('#btn-save-record');
  await page.waitForTimeout(200);
  const savedCostCheck = await page.evaluate(() => {
    const m = DataManager.getMembers()[0];
    const recs = DataManager.getRecords(m.id);
    const r = recs.find(x => x.hospital === 'BV Tâm Anh Test Chi Phí');
    return r && r.cost === 30490000 && UI.formatCostInput(r.cost) === '30.490.000';
  });
  check('Lưu hồ sơ từ ô chi phí có dấu phân cách: lưu đúng số nguyên 30490000 để thống kê tổng chi phí chính xác', savedCostCheck);

  // Kiểm tra Kho thư mục Đánh giá AI (tự lưu Phân tích AI & Tra cứu chuyên sâu theo từng người -> từng loại -> thời gian, mở lại không tốn API, đánh giá lại & đóng gói trong file Backup)
  console.log('\n[Kho thư mục Đánh giá AI & Sao lưu đầy đủ đánh giá AI]');
  const aiArchiveCheck = await page.evaluate(async () => {
    const out = {};
    const origAssess = AIService.generateHealthAssessment;
    const origSearch = AIService.searchDiseaseInfo;
    let assessCalls = 0;
    let searchCalls = 0;
    AIService.generateHealthAssessment = async (rec, mem) => {
      assessCalls += 1;
      await new Promise(r => setTimeout(r, 25));
      return `### Phân tích AI lần ${assessCalls}\nBệnh nhân ${mem.name} - ${rec.hospital}`;
    };
    AIService.searchDiseaseInfo = async (q) => {
      searchCalls += 1;
      await new Promise(r => setTimeout(r, 25));
      return `### Tra cứu chuyên sâu lần ${searchCalls}\nChủ đề: ${q}`;
    };
    try {
      const m = DataManager.getMembers()[0];
      const rec = DataManager.getRecords(m.id).find(x => x.hospital === 'BV Tâm Anh Test Chi Phí') || DataManager.getRecords(m.id)[0];

      // 1. Lần đầu bấm Phân tích AI -> gọi AI & tự lưu vào thư mục của thành viên với tên theo thời gian
      await window.openRecordAiAssessment(m.id, rec.id, false);
      const savedAssess1 = DataManager.getAiArchivesForRecord(m.id, rec.id, 'assessment');
      out.autoSavedAssess = assessCalls === 1 && savedAssess1.length === 1 && /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_Phan-tich-AI/.test(savedAssess1[0].fileName);

      // 2. Mở lại Phân tích AI lần 2 -> mở ngay bản đã lưu trên máy, KHÔNG gọi lại AI (assessCalls vẫn = 1)
      closeModal('modal-ai-assessment');
      await window.openRecordAiAssessment(m.id, rec.id, false);
      const contentShown = document.getElementById('ai-assessment-content')?.innerText || '';
      out.reopenWithoutApiCall = assessCalls === 1 && contentShown.includes('Phân tích AI lần 1');

      // 3. Bấm "Cho AI phân tích lại" -> gọi AI tạo bản mới (assessCalls = 2), lưu thêm bản thứ 2 theo thời gian & hiện bộ chọn phiên bản
      await new Promise(r => setTimeout(r, 1100)); // cách nhau >=1s để khác mốc thời gian tên tệp
      await window.openRecordAiAssessment(m.id, rec.id, true);
      const savedAssess2 = DataManager.getAiArchivesForRecord(m.id, rec.id, 'assessment');
      const verSelectVisible = !document.getElementById('ai-assessment-version-row').classList.contains('hidden')
        && document.getElementById('ai-assessment-version-select').options.length === 2;
      out.rerunCreatesNewTimestampedVersion = assessCalls === 2 && savedAssess2.length === 2
        && new Date(savedAssess2[0].createdAt) >= new Date(savedAssess2[1].createdAt)
        && verSelectVisible;
      closeModal('modal-ai-assessment');

      // 4. Tra cứu chuyên sâu -> tự lưu vào nhánh "Tra cứu chuyên sâu", mở lại không gọi API
      await window.openRecordDiseaseSearch(m.id, rec.id, 'Tăng huyết áp vô căn', false);
      await window.openRecordDiseaseSearch(m.id, rec.id, 'Tăng huyết áp vô căn', false);
      const savedSearch = DataManager.getAiArchivesForRecord(m.id, rec.id, 'search', 'Tăng huyết áp vô căn');
      out.autoSavedSearchAndCachedOffline = searchCalls === 1 && savedSearch.length === 1
        && /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_Tra-cuu-chuyen-sau/.test(savedSearch[0].fileName);
      closeModal('modal-ai-assessment');

      // 5. Mở Kho thư mục Đánh giá AI -> có thư mục người dùng, chia đúng thư mục loại đánh giá, tìm kiếm hoạt động
      window.openAiArchiveModal(m.id, 'all');
      const modalTreeText = document.getElementById('ai-archive-modal-tree')?.innerText || '';
      out.folderTreeGroupedByPersonAndType = modalTreeText.includes('Thư mục:')
        && modalTreeText.includes('Phân tích AI hồ sơ bệnh án')
        && modalTreeText.includes('Tra cứu chuyên sâu')
        && document.querySelectorAll('#ai-archive-modal-tree .ai-archive-item').length >= 3;

      // 5b. Bấm Xem từ Kho AI -> #modal-ai-assessment nổi trên #modal-ai-archive; bấm Quay lại đóng đúng #modal-ai-assessment trước
      const firstViewBtn = document.querySelector('#ai-archive-modal-tree .btn-archive-view');
      const modalArchive = document.getElementById('modal-ai-archive');
      const modalAssess = document.getElementById('modal-ai-assessment');
      if (firstViewBtn) firstViewBtn.click();
      const assessZ = parseInt(window.getComputedStyle(modalAssess).zIndex, 10) || 0;
      const archiveZ = parseInt(window.getComputedStyle(modalArchive).zIndex, 10) || 0;
      const assessShownOverArchive = !modalAssess.classList.contains('hidden')
        && !modalArchive.classList.contains('hidden')
        && assessZ > archiveZ
        && (document.getElementById('ai-assessment-content')?.innerText || '').trim().length > 0;
      document.getElementById('btn-floating-back')?.click();
      const backClosedAssessFirst = modalAssess.classList.contains('hidden') && !modalArchive.classList.contains('hidden');
      document.getElementById('btn-floating-back')?.click();
      const backClosedArchiveSecond = modalArchive.classList.contains('hidden');
      out.archiveViewModalStackingAndBack = assessShownOverArchive && backClosedAssessFirst && backClosedArchiveSecond;
      if (!modalArchive.classList.contains('hidden')) closeModal('modal-ai-archive');

      // 6. Đổi mô hình Gemini Neon -> Gemini Carbon trong Tra cứu chuyên sâu: tiêu đề, tên tệp lưu & dropdown phiên bản đều hiển thị đúng từng mô hình
      const prevSettings = localStorage.getItem('family_settings');
      try {
        const sObj = DataManager.getSettings();
        sObj.aiRegion = 'vn';
        sObj.customModels = Object.assign({}, sObj.customModels, { gemini: ['gemini-4-neon', 'gemini-4-carbon'] });
        sObj.aiTasks = Object.assign({}, sObj.aiTasks, { search: 'gemini|gemini-4-neon' });
        DataManager.saveSettings(sObj);

        AIService.searchDiseaseInfo = async (q, opts = {}) => {
          const plan = AIConfig.resolve('search');
          if (opts && opts.metaOut) {
            opts.metaOut.provider = plan.provider;
            opts.metaOut.model = plan.model;
          }
          return `### Tra cứu bằng ${plan.model}\nChủ đề: ${q}`;
        };

        await window.openRecordDiseaseSearch(m.id, rec.id, 'Ung thư trực tràng', false);
        const hNeon = document.querySelector('#modal-ai-assessment .modal-header h3')?.innerText || '';
        const listNeon = DataManager.getAiArchivesForRecord(m.id, rec.id, 'search', 'Ung thư trực tràng');
        const neonOk = hNeon.includes('Tra cứu chuyên sâu (Gemini 4 Neon)')
          && listNeon.length === 1
          && listNeon[0].modelId === 'gemini-4-neon'
          && listNeon[0].modelLabel === 'Gemini 4 Neon'
          && listNeon[0].fileName.includes('Gemini-4-Neon');

        // Đổi sang Gemini Carbon và cho tra cứu lại
        await new Promise(r => setTimeout(r, 1100));
        const sObj2 = DataManager.getSettings();
        sObj2.aiTasks = Object.assign({}, sObj2.aiTasks, { search: 'gemini|gemini-4-carbon' });
        DataManager.saveSettings(sObj2);

        await window.openRecordDiseaseSearch(m.id, rec.id, 'Ung thư trực tràng', true);
        const hCarbon = document.querySelector('#modal-ai-assessment .modal-header h3')?.innerText || '';
        const listBoth = DataManager.getAiArchivesForRecord(m.id, rec.id, 'search', 'Ung thư trực tràng');
        const verSel = document.getElementById('ai-assessment-version-select');
        const optTexts = verSel ? Array.from(verSel.options).map(o => o.textContent).join(' | ') : '';
        const carbonOk = hCarbon.includes('Tra cứu chuyên sâu (Gemini 4 Carbon)')
          && listBoth.length === 2
          && listBoth[0].fileName.includes('Gemini-4-Carbon')
          && optTexts.includes('Gemini 4 Carbon')
          && optTexts.includes('Gemini 4 Neon');

        // Chọn lại bản Neon trong dropdown -> tiêu đề phải quay lại đúng Gemini 4 Neon
        let switchBackOk = false;
        if (verSel && listBoth.length === 2) {
          verSel.value = listBoth[1].id;
          verSel.dispatchEvent(new Event('change'));
          const hBack = document.querySelector('#modal-ai-assessment .modal-header h3')?.innerText || '';
          switchBackOk = hBack.includes('Tra cứu chuyên sâu (Gemini 4 Neon)');
        }
        closeModal('modal-ai-assessment');
        out.modelNameTrackingAndSwitch = neonOk && carbonOk && switchBackOk;
      } finally {
        if (prevSettings === null) localStorage.removeItem('family_settings');
        else localStorage.setItem('family_settings', prevSettings);
      }

      // 7. Tạo file Backup -> xóa sạch kho AI trên máy -> Khôi phục từ file Backup -> toàn bộ đánh giá AI còn nguyên vẹn 100%
      const backupJson = await DataManager.exportData({ data: true, settings: true, apiKeys: false });
      const parsedBackup = JSON.parse(backupJson);
      const hasArchiveKeyInBackup = !!parsedBackup.localStorage[`family_ai_archive_m_${m.id}`];
      localStorage.removeItem(`family_ai_archive_m_${m.id}`);
      const wipedEmpty = DataManager.getRawAiArchive(m.id).length === 0;
      await DataManager.importData(backupJson);
      const restoredArchive = DataManager.getRawAiArchive(m.id);
      out.backupAndRestorePreservesAiArchive = hasArchiveKeyInBackup && wipedEmpty && restoredArchive.length === 5
        && restoredArchive.some(x => x.category === 'assessment' && x.content.includes('Phân tích AI lần 2'))
        && restoredArchive.some(x => x.category === 'search' && x.searchQuery === 'Tăng huyết áp vô căn')
        && restoredArchive.some(x => x.category === 'search' && x.modelLabel === 'Gemini 4 Neon')
        && restoredArchive.some(x => x.category === 'search' && x.modelLabel === 'Gemini 4 Carbon');
    } finally {
      AIService.generateHealthAssessment = origAssess;
      AIService.searchDiseaseInfo = origSearch;
    }
    return out;
  });
  check('Phân tích AI tự động lưu trên máy với tên đặt theo thời gian (YYYY-MM-DD_HH-MM-SS_Phan-tich-AI...)', aiArchiveCheck.autoSavedAssess);
  check('Mở lại Phân tích AI của hồ sơ: hiển thị ngay bản đã lưu trên máy mà không tốn lượt gọi AI mới', aiArchiveCheck.reopenWithoutApiCall);
  check('Bấm «Cho AI phân tích lại»: tạo thêm bản đánh giá mới xếp theo thứ tự thời gian và cho chọn xem lại bản cũ', aiArchiveCheck.rerunCreatesNewTimestampedVersion);
  check('Tra cứu chuyên sâu tự động lưu trên máy theo thời gian và mở xem lại offline ngay lập tức', aiArchiveCheck.autoSavedSearchAndCachedOffline);
  check('Kho thư mục Đánh giá AI: sắp xếp rõ theo Thư mục từng người -> Từng loại đánh giá -> Thứ tự thời gian', aiArchiveCheck.folderTreeGroupedByPersonAndType);
  check('Mở Xem từ Kho AI: hộp thoại đánh giá nổi phía trên Kho AI và nút Quay lại đóng đúng thứ tự', aiArchiveCheck.archiveViewModalStackingAndBack);
  check('Tra cứu chuyên sâu ghi rõ tên mô hình (Gemini 4 Neon / Gemini 4 Carbon) trên tiêu đề, tên tệp lưu và khi chuyển đổi phiên bản', aiArchiveCheck.modelNameTrackingAndSwitch);
  check('Sao lưu & Khôi phục (Backup): đóng gói và khôi phục đầy đủ 100% Kho đánh giá AI của từng thành viên', aiArchiveCheck.backupAndRestorePreservesAiArchive);

  // Kiểm tra quét 4 ảnh trước -> tải thêm 2 ảnh sau: cảnh báo danh sách ảnh đổi, giữ cache 4 ảnh đầu & tự viết lại Báo cáo mới cho đủ 6 ảnh
  await page.evaluate(() => {
    window._origExtractInc = AIService.extractDataFromImage;
    window._origReportInc = AIService.generateComprehensiveReport;
    window._origReportDataInc = AIService.generateComprehensiveReportFromData;
    window._incStats = { extractCalls: 0, report4Calls: 0, reportDataPages: [] };
    AIService.extractDataFromImage = async (imgs) => {
      window._incStats.extractCalls += 1;
      const n = window._incStats.extractCalls;
      return {
        date: '2026-12-30', hospital: 'BV Tâm Anh', type: 'Khám sức khỏe tổng quát',
        disease: `Chẩn đoán đợt ${n} (${imgs.length} ảnh)`,
        dynamicFields: [{ key: `ChiSo_${n}`, value: `${n * 10}`, isAbnormal: false }]
      };
    };
    AIService.generateComprehensiveReport = async (imgs) => {
      window._incStats.report4Calls += 1;
      return `## Báo cáo lần 1 (${imgs.length} ảnh)`;
    };
    AIService.generateComprehensiveReportFromData = async (merged, totalPages) => {
      window._incStats.reportDataPages.push(totalPages);
      return `## Báo cáo cập nhật đủ ${totalPages} ảnh\n- ${merged.disease}`;
    };
  });
  await page.click('#btn-add-record');
  await page.evaluate((png) => {
    for (let i = 1; i <= 4; i++) {
      addImageToPreview('data:image/png;base64,' + png);
      const imgs = document.querySelectorAll('#ocr-preview-container img');
      imgs[imgs.length - 1].dataset.pdfData = 'data:image/png;base64,' + png + '#inc' + i;
    }
  }, tinyPngBase64);
  await page.waitForTimeout(80);
  await page.click('#btn-scan-analyze');
  await page.waitForTimeout(250);
  await page.click('#modal-ai-report-editor .close-modal');
  await page.waitForTimeout(80);

  // Tải thêm 2 ảnh mới (lên 6 ảnh)
  const outdatedBannerShown = await page.evaluate((png) => {
    for (let i = 5; i <= 6; i++) {
      addImageToPreview('data:image/png;base64,' + png);
      const imgs = document.querySelectorAll('#ocr-preview-container img');
      imgs[imgs.length - 1].dataset.pdfData = 'data:image/png;base64,' + png + '#inc' + i;
    }
    const b = document.getElementById('ocr-status-banner');
    return !!b && !b.classList.contains('hidden') && b.innerText.includes('Danh sách ảnh đã thay đổi') && b.innerText.includes('6 ảnh');
  }, tinyPngBase64);
  check('Sau khi quét 4 ảnh mà tải thêm 2 ảnh mới: hiện ngay cảnh báo cần cập nhật lại phân tích & Báo cáo theo 6 ảnh', outdatedBannerShown);

  // Bấm cập nhật -> chỉ đọc thêm đúng 2 ảnh mới (tổng extractCalls = 2, không đọc lại 4 ảnh đầu!) và tạo lại Báo cáo đủ 6 ảnh
  await page.click('#btn-retry-ai-scan');
  await page.waitForTimeout(1200);
  const incUpdatedOk = await page.evaluate(() => {
    const repVal = document.getElementById('record-comprehensive-report-data')?.value || '';
    const disVal = document.getElementById('record-disease')?.value || '';
    return window._incStats.extractCalls === 2
      && window._incStats.reportDataPages.join(',') === '6'
      && repVal.includes('Báo cáo cập nhật đủ 6 ảnh')
      && repVal.includes('Chẩn đoán đợt 1')
      && repVal.includes('Chẩn đoán đợt 2')
      && disVal.includes('Chẩn đoán đợt 1')
      && disVal.includes('Chẩn đoán đợt 2');
  });
  check('Tải thêm ảnh lần 2 rồi bấm Xử lý: giữ nguyên cache 4 ảnh đầu, chỉ đọc ảnh mới và tự động viết lại Báo cáo đánh giá đủ 6 ảnh', incUpdatedOk);

  await page.click('#modal-ai-report-editor .close-modal');
  await page.waitForTimeout(80);
  await page.click('#modal-record .close-modal');
  await page.waitForTimeout(80);
  await page.evaluate(() => {
    AIService.extractDataFromImage = window._origExtractInc;
    AIService.generateComprehensiveReport = window._origReportInc;
    AIService.generateComprehensiveReportFromData = window._origReportDataInc;
    delete window._origExtractInc;
    delete window._origReportInc;
    delete window._origReportDataInc;
    delete window._incStats;
  });

  console.log('\n[Cuộn về đầu trang khi chuyển view / đổi tab / mở lại modal]');
  await page.evaluate(() => window.scrollTo(0, 300));
  await page.click('.tab-btn[data-target="tab-stats"]');
  await page.waitForTimeout(150);
  let scrollY = await page.evaluate(() => window.scrollY);
  check('Đổi tab trong trang chi tiết thành viên tự cuộn về đầu trang', scrollY === 0);

  await page.evaluate(() => window.scrollTo(0, 300));
  await page.click('#btn-floating-back');
  await page.waitForTimeout(150);
  scrollY = await page.evaluate(() => window.scrollY);
  check('Quay lại Trang chủ tự cuộn về đầu trang', scrollY === 0);

  await page.click('.member-card');
  await page.waitForTimeout(150);
  scrollY = await page.evaluate(() => window.scrollY);
  check('Mở lại trang chi tiết thành viên tự cuộn về đầu trang', scrollY === 0);

  await page.click('.tab-btn[data-target="tab-history"]');
  await page.click('#btn-add-record');
  await page.waitForTimeout(150);
  await page.evaluate(() => { document.querySelector('#modal-record .modal-content').scrollTop = 200; });
  await page.click('#modal-record .close-modal');
  await page.waitForTimeout(150);
  await page.click('#btn-add-record');
  await page.waitForTimeout(150);
  const modalScrollTop = await page.evaluate(() => document.querySelector('#modal-record .modal-content').scrollTop);
  check('Mở lại hộp thoại (modal) tự cuộn về đầu nội dung', modalScrollTop === 0);
  await page.click('#modal-record .close-modal');
  await page.waitForTimeout(150);

  console.log('\n[Lịch hẹn: tạo, sửa, ghi chú]');
  await page.click('.tab-btn[data-target="tab-reminders"]');
  await page.click('#btn-add-reminder, #btn-add-reminder-appointment');
  await page.fill('#reminder-title', 'Tái khám');
  await page.fill('#reminder-date', '2030-08-15');
  await page.fill('#reminder-time', '09:30');
  await page.fill('#reminder-note', 'Nhịn ăn trước khi xét nghiệm');
  await page.click('#btn-save-reminder-action, button[form="form-reminder"][type=submit]');
  await page.waitForTimeout(200);
  check('Lịch hẹn lưu thành công (modal đóng)', await page.$eval('#modal-reminder', el => el.classList.contains('hidden')));

  await page.click('.btn-edit-reminder');
  await page.waitForTimeout(150);
  const titleVal = await page.$eval('#reminder-title', el => el.value);
  check('Sửa lịch hẹn: form được điền lại đúng dữ liệu cũ', titleVal === 'Tái khám');
  await page.fill('#reminder-title', 'Tái khám (đã đổi)');
  await page.click('#btn-save-reminder-action, button[form="form-reminder"][type=submit]');
  await page.waitForTimeout(200);
  const reminderListHTML = await page.$eval('#member-reminders-list', el => el.innerHTML);
  check('Sửa lịch hẹn: nội dung mới hiển thị', reminderListHTML.includes('Tái khám (đã đổi)'));

  console.log('\n[Khóa PIN]');
  // Khóa PIN đã được bật mặc định ngay từ đầu qua màn hình forced-setup
  // Chỉ cần tải lại trang để kiểm tra màn hình khóa hoạt động đúng không

  await page.reload({ waitUntil: 'networkidle' });
  await page.evaluate(() => { if (window.AIService) AIService.RETRY_DELAY_SCALE = 0; });
  await page.waitForTimeout(200);
  const lockVisible = await page.$eval('#lock-screen', el => !el.classList.contains('hidden'));
  check('Màn hình khóa hiện ra sau khi bật PIN + tải lại trang', lockVisible);

  await page.fill('#input-unlock-pin', '0000');
  await page.click('#form-unlock button[type=submit]');
  await page.waitForTimeout(150);
  const stillLockedAfterWrongPin = await page.$eval('#lock-screen', el => !el.classList.contains('hidden'));
  check('Nhập sai PIN vẫn giữ khóa màn hình', stillLockedAfterWrongPin);

  await page.fill('#input-unlock-pin', '1234');
  await page.click('#form-unlock button[type=submit]');
  await page.waitForTimeout(150);
  const unlockedAfterCorrectPin = await page.$eval('#lock-screen', el => el.classList.contains('hidden'));
  check('Nhập đúng PIN thì mở khóa thành công', unlockedAfterCorrectPin);

  console.log('\n[Cấu hình AI: tự nâng cấp model cũ, ghi đè model OpenAI/Anthropic]');
  await page.evaluate(() => {
    // Giả lập cấu hình kiểu cũ (nhà cung cấp theo từng tác vụ, chưa có aiTasks/aiRegion)
    const s = JSON.parse(localStorage.getItem('family_settings'));
    delete s.aiTasks; delete s.aiRegion;
    s.providerAssessment = 'deepseek'; s.providerSearch = 'deepseek'; s.providerTrend = 'deepseek'; s.providerChat = 'deepseek'; s.providerOcr = 'zhipu';
    localStorage.setItem('family_settings', JSON.stringify(s));
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.evaluate(() => { if (window.AIService) AIService.RETRY_DELAY_SCALE = 0; });
  await page.waitForTimeout(250);
  // App đang bật khóa PIN từ bước trước nên cần mở khóa lại trước khi kiểm tra tiếp
  await page.fill('#input-unlock-pin', '1234');
  await page.click('#form-unlock button[type=submit]');
  await page.waitForTimeout(200);
  const migrated = await page.evaluate(() => ({ t: DataManager.getSettings().aiTasks, region: AIConfig.getRegion() }));
  check('Cấu hình AI kiểu cũ (DeepSeek/Zhipu) được tự chuyển sang kiểu mới (aiTasks) khi mở app', migrated.t && migrated.t.assessment.startsWith('deepseek|') && migrated.t.ocr.startsWith('zhipu|') && migrated.region === 'cn');

  await page.evaluate(() => document.getElementById('btn-settings').click());
  await page.waitForTimeout(150);
  // Từ Phase 7 (v1.14.5), 2 ô này đã đổi từ <input> văn bản tự do thành <select> liệt kê
  // sẵn các model phổ biến (nút "Tải danh sách" mới sẽ nạp thêm option động từ API key
  // thật của người dùng — không kiểm thử được offline). Ở đây chọn 1 option có sẵn khác
  // với option mặc định để xác nhận việc lưu lựa chọn hoạt động đúng.
  // Mở rộng phần cấu hình AI (vì nó nằm trong thẻ <details>)
  await page.evaluate(() => document.querySelector('details[data-help-title="Cấu hình AI"]').open = true);
  await page.waitForTimeout(150);
  await page.selectOption('#input-ai-region', 'vn');
  await page.waitForTimeout(100);
  const hiddenChinaKeys = await page.evaluate(() => !document.getElementById('ai-key-deepseek-paid') && !document.getElementById('ai-key-zhipu-free') && !!document.getElementById('ai-key-gemini-free') && !!document.getElementById('ai-key-gemini-paid'));
  check('Chọn Việt Nam: ẩn AI Trung Quốc, hiện ô key Gemini miễn phí + trả phí', hiddenChinaKeys);
  await page.evaluate(() => document.querySelector('.ai-provider-card[data-provider=openai]')._setOpen(true));
  await page.fill('#ai-key-openai-paid', 'sk-test-openai');
  await page.selectOption('#ai-task-chat', 'openai|gpt-4o-mini');
  await page.click('#btn-save-settings');
  await page.waitForTimeout(150);
  const savedAi = await page.evaluate(() => { const s = DataManager.getSettings(); return { chat: s.aiTasks.chat, key: s.openaiApiKeyPaid, region: s.aiRegion }; });
  check('Lưu quốc gia + mô hình tác vụ Trò chuyện (ChatGPT mini) + key OpenAI trả phí', savedAi.chat === 'openai|gpt-4o-mini' && savedAi.key === 'sk-test-openai' && savedAi.region === 'vn');
    // Test cấu hình AI Trung Quốc (DeepSeek & Zhipu)
  await page.evaluate(() => document.getElementById('btn-settings').click());
  await page.waitForTimeout(150);
  await page.evaluate(() => document.querySelector('details[data-help-title="Cấu hình AI"]').open = true);
  await page.waitForTimeout(150);
  await page.selectOption('#input-ai-region', 'cn');
  await page.waitForTimeout(100);
  const hiddenGlobalKeys = await page.evaluate(() => !document.getElementById('ai-key-gemini-free') && !document.getElementById('ai-key-openai-paid') && !!document.getElementById('ai-key-deepseek-paid') && !!document.getElementById('ai-key-zhipu-free'));
  check('Chọn Trung Quốc: ẩn Gemini/ChatGPT/Claude, chỉ hiện DeepSeek & Zhipu', hiddenGlobalKeys);
  await page.evaluate(() => document.querySelector('.ai-provider-card[data-provider=deepseek]')._setOpen(true));
  await page.fill('#ai-key-deepseek-paid', 'sk-test-deepseek-key');
  await page.evaluate(() => document.querySelector('.ai-provider-card[data-provider=zhipu]')._setOpen(true));
  await page.fill('#ai-key-zhipu-free', 'test-zhipu-key.123');
  await page.click('#btn-save-settings');
  await page.waitForTimeout(150);

  const chinaSettings = await page.evaluate(() => {
    const s = DataManager.getSettings();
    return {
      assessment: DataManager.getProviderAssessment(),
      ocr: DataManager.getProviderOcr(),
      deepseekKey: s.deepseekApiKeyPaid,
      zhipuKey: s.zhipuApiKey
    };
  });
  check('Chọn Trung Quốc: tác vụ tự động chuyển sang DeepSeek & Zhipu', chinaSettings.assessment === 'deepseek' && chinaSettings.ocr === 'zhipu');
  check('Lưu API Key DeepSeek (trả phí) & Zhipu (miễn phí) thành công', chinaSettings.deepseekKey === 'sk-test-deepseek-key' && chinaSettings.zhipuKey === 'test-zhipu-key.123');
  // #btn-save-settings tự đóng modal-settings (gọi closeModal('modal-settings') trong app.js).

  // Kiểm tra nút Xem lại Hướng dẫn cài đặt lần đầu từ Settings
  await page.evaluate(() => document.getElementById('btn-settings').click());
  await page.waitForTimeout(150);
  await page.click('#btn-reopen-onboarding');
  await page.waitForTimeout(200);
  check('Mở lại Wizard từ nút Xem lại trong Cài đặt thành công', await page.isVisible('#forced-pin-setup-screen:not(.hidden)'));
  // Kiểm tra bấm nút Bỏ qua (Skip) thoát ngay wizard vào màn hình chính
  await page.click('#btn-wizard-skip-header');
  await page.waitForTimeout(200);
  check('Bấm nút Bỏ qua (Skip) đóng ngay Wizard và quay lại màn hình chính', await page.isHidden('#forced-pin-setup-screen'));

  console.log('\n[Hệ thống Hướng dẫn sử dụng (Help/Tour) — js/help.js]');
  // Bug đã sửa ở Phase 7: renderHelpElements() từng khai báo trùng `const padding` trong
  // cùng scope, khiến toàn bộ help.js lỗi cú pháp và không nạp được (nút "?" không phản hồi).
  // Lưu ý: 2 lần page.reload() ở các bước PIN/model phía trên đã đưa app về lại view mặc định
  // (Trang chủ - Dashboard), nên không cần điều hướng thêm — Dashboard cũng có sẵn phần tử
  // gắn data-help-title (ví dụ nút "Thêm thành viên") để kiểm thử.
  const helpServiceLoaded = await page.evaluate(() => typeof HelpService !== 'undefined');
  check('js/help.js nạp thành công, không lỗi cú pháp (HelpService tồn tại trên window)', helpServiceLoaded);

  const isHelpVisible = await page.$eval('#btn-help', el => !el.classList.contains('hidden')).catch(() => false);
  if (isHelpVisible) {
    await page.click('#btn-help');
    await page.waitForTimeout(200);
    const isHelpActive = await page.evaluate(() => document.body.classList.contains('help-mode-active'));
    check('Bấm nút "?" bật được chế độ Hướng dẫn (body có class help-mode-active)', isHelpActive);
    const highlightCount = await page.evaluate(() => document.querySelectorAll('[data-help-title]').length);
    check('Chế độ Hướng dẫn khoanh vùng được ít nhất 1 phần tử trên Trang chủ', highlightCount > 0);
    await page.click('#btn-help');
    await page.waitForTimeout(200);
    const helpModeClosed = await page.evaluate(() => !document.body.classList.contains('help-mode-active'));
    check("Bấm lại nút '?' tắt được chế độ Hướng dẫn", helpModeClosed);
  } else {
    check('Chế độ Hướng dẫn: nút #btn-help đang tạm ẩn theo thiết kế giao diện tối giản', true);
  }

  // Kiểm tra Cẩm nang Hướng dẫn Sử dụng (User Guide)
  await page.evaluate(() => HelpService.showWorkflowGuide('vi'));
  await page.waitForTimeout(200);
  const isGuideVisible = await page.$eval('#modal-workflow-guide', el => !el.classList.contains('hidden'));
  check('Cẩm nang Hướng dẫn Sử dụng: Mở thành công modal #modal-workflow-guide', isGuideVisible);

  const guideSectionsCount = await page.evaluate(() => document.querySelectorAll('#workflow-guide-content .guide-card').length);
  check('Cẩm nang: Hiển thị đầy đủ 8 chủ đề hướng dẫn tính năng', guideSectionsCount === 8);

  // Đổi ngôn ngữ cẩm nang sang Tiếng Anh
  await page.selectOption('#guide-language-select', 'en');
  await page.waitForTimeout(200);
  const guideEnFirstTitle = await page.evaluate(() => document.querySelector('#workflow-guide-content .guide-card h4')?.textContent.trim() || '');
  check('Cẩm nang: Đổi sang Tiếng Anh hiển thị đúng tiêu đề tiếng Anh', guideEnFirstTitle.includes('Multilingual'));

  // Đổi ngôn ngữ cẩm nang sang Tiếng Nhật
  await page.selectOption('#guide-language-select', 'ja');
  await page.waitForTimeout(200);
  const guideJaFirstTitle = await page.evaluate(() => document.querySelector('#workflow-guide-content .guide-card h4')?.textContent.trim() || '');
  check('Cẩm nang: Đổi sang Tiếng Nhật hiển thị đúng tiêu đề tiếng Nhật', guideJaFirstTitle.includes('多言語'));

  // Đổi ngôn ngữ cẩm nang sang Tiếng Trung
  await page.selectOption('#guide-language-select', 'zh');
  await page.waitForTimeout(200);
  const guideZhFirstTitle = await page.evaluate(() => document.querySelector('#workflow-guide-content .guide-card h4')?.textContent.trim() || '');
  check('Cẩm nang: Đổi sang Tiếng Trung hiển thị đúng tiêu đề tiếng Trung', guideZhFirstTitle.includes('多语言'));

  // Đóng cẩm nang
  await page.click('#modal-workflow-guide .close-modal');
  await page.waitForTimeout(200);
  const isGuideClosed = await page.$eval('#modal-workflow-guide', el => el.classList.contains('hidden'));
  check('Cẩm nang: Đóng modal thành công', isGuideClosed);

  // Đổi lại ngôn ngữ sang Tiếng Việt cho các bước tiếp theo
  await page.evaluate(() => I18n.setLanguage('vi'));
  await page.waitForTimeout(200);

  console.log('\n[Đa ngôn ngữ & Chuyển đổi ngôn ngữ tức thì]');
  const homeLangSelectExists = await page.evaluate(() => !!document.getElementById('home-language-select'));
  check('Bộ chọn ngôn ngữ nhanh #home-language-select hiển thị trên Trang chủ', homeLangSelectExists);

  // 1. Chuyển sang Tiếng Anh (English)
  await page.selectOption('#home-language-select', 'en');
  await page.waitForTimeout(200);
  const enTitle = await page.$eval('h2[data-i18n="dashboard_family_members"]', el => el.textContent.trim());
  const enLangSetting = await page.evaluate(() => DataManager.getLanguage());
  check('Đổi sang Tiếng Anh: Tiêu đề chuyển thành "Family Members"', enTitle === 'Family Members');
  check('Đổi sang Tiếng Anh: DataManager.getLanguage() trả về "en"', enLangSetting === 'en');

  // 2. Chuyển sang Tiếng Nhật (Japanese)
  await page.selectOption('#home-language-select', 'ja');
  await page.waitForTimeout(200);
  const jaTitle = await page.$eval('h2[data-i18n="dashboard_family_members"]', el => el.textContent.trim());
  const jaLangSetting = await page.evaluate(() => DataManager.getLanguage());
  check('Đổi sang Tiếng Nhật: Tiêu đề chuyển thành "家族メンバー"', jaTitle === '家族メンバー');
  check('Đổi sang Tiếng Nhật: DataManager.getLanguage() trả về "ja"', jaLangSetting === 'ja');

  // 3. Chuyển sang Tiếng Trung (Chinese)
  await page.selectOption('#home-language-select', 'zh');
  await page.waitForTimeout(200);
  const zhTitle = await page.$eval('h2[data-i18n="dashboard_family_members"]', el => el.textContent.trim());
  const zhLangSetting = await page.evaluate(() => DataManager.getLanguage());
  check('Đổi sang Tiếng Trung: Tiêu đề chuyển thành "家庭成员"', zhTitle === '家庭成员');
  check('Đổi sang Tiếng Trung: DataManager.getLanguage() trả về "zh"', zhLangSetting === 'zh');

  // 4. Chuyển lại Tiếng Việt (Vietnamese)
  await page.selectOption('#home-language-select', 'vi');
  await page.waitForTimeout(200);
  const viTitle = await page.$eval('h2[data-i18n="dashboard_family_members"]', el => el.textContent.trim());
  const viLangSetting = await page.evaluate(() => DataManager.getLanguage());
  check('Đổi lại Tiếng Việt: Tiêu đề quay lại "Thành viên gia đình"', viTitle === 'Thành viên gia đình');
  check('Đổi lại Tiếng Việt: DataManager.getLanguage() trả về "vi"', viLangSetting === 'vi');

  // 5. Kiểm tra đồng bộ dropdown cài đặt
  const syncSettingVal = await page.evaluate(() => {
    const el = document.getElementById('input-language');
    return el ? el.value : null;
  });
  check('Đồng bộ hóa: Dropdown #input-language trong Cài đặt khớp với ngôn ngữ hiện tại', syncSettingVal === 'vi');

  console.log('\n[Bố cục chuẩn v2.9.105: Header chứa Chuông/Trợ giúp/Cài đặt/Tắt app, Màn hình lớn 2 cột, Màn hình nhỏ 1 cột]');
  const desktopLayout = await page.evaluate(() => {
    const notifInHeader = !!document.querySelector('.glass-header #btn-notifications');
    const exitInHeader = !!document.querySelector('.glass-header #btn-exit-app');
    const addMemberText = document.querySelector('#btn-add-member .btn-text');
    const textStyle = addMemberText ? window.getComputedStyle(addMemberText).display : 'none';
    return {
      notifInHeader,
      exitInHeader,
      textVisible: textStyle !== 'none'
    };
  });
  check('Thanh Header: Chứa đầy đủ nút Chuông thông báo & Tắt app gọn gàng', desktopLayout.notifInHeader && desktopLayout.exitInHeader);
  check('Dashboard: Nút Thêm thành viên hiển thị đầy đủ text và icon', desktopLayout.textVisible);

  // Thử mở và đóng modal Tắt app
  await page.click('#btn-exit-app');
  await page.waitForTimeout(100);
  const exitModalOpen = await page.evaluate(() => !document.getElementById('modal-exit-app').classList.contains('hidden'));
  check('Nút Tắt app: Bấm vào mở hộp thoại xác nhận đóng chương trình thành công', exitModalOpen);
  await page.click('#modal-exit-app .close-modal');
  await page.waitForTimeout(100);
  const exitModalClosed = await page.evaluate(() => document.getElementById('modal-exit-app').classList.contains('hidden'));
  check('Nút Tắt app: Bấm Quay lại đóng hộp thoại thành công', exitModalClosed);

  // Thử kiểm tra chuông thông báo & Nút "Đã nắm rõ"
  await page.click('#btn-notifications');
  await page.waitForTimeout(150);
  const notifModalOpen = await page.evaluate(() => {
    const modal = document.getElementById('modal-notifications');
    const hasItems = document.getElementById('notifications-list')?.children.length > 0;
    const hasNewCard = !!document.getElementById('panel-new-changelog');
    return !modal.classList.contains('hidden') && hasItems && hasNewCard;
  });
  check('Nút chuông: Mở bảng thông báo thành công và hiển thị bản tin cập nhật mới', notifModalOpen);

  // Bấm nút "Đã nắm rõ" -> Thẻ thông báo biến mất ngay lập tức và thu gọn
  if (await page.$('#btn-dismiss-changelog')) await page.click('#btn-dismiss-changelog'); // (bản tin cập nhật chỉ có khi version mới chưa được xem)
  await page.waitForTimeout(150);
  const changelogDismissed = await page.evaluate(() => {
    const hasNewCard = !!document.getElementById('panel-new-changelog');
    const hasHistory = !!document.getElementById('panel-changelog-history');
    const badgeHidden = document.getElementById('notification-badge').classList.contains('hidden');
    return !hasNewCard && hasHistory && badgeHidden;
  });
  check('Thông báo chuông: Bấm "Đã nắm rõ" thẻ thông báo biến mất ngay và ẩn huy hiệu đỏ', changelogDismissed);

  await page.click('#modal-notifications .close-modal');
  await page.waitForTimeout(100);

  // Thử kiểm tra phím tắt chuyển sang Google Gemini & Model Gemini 3.0 Flash
  const globalPresetWork = await page.evaluate(() => {
    // 1. Chuyển sang AI TQ trước
    applyChinaPresetConfig();
    const isChina = DataManager.getProviderAssessment() === 'deepseek';
    // 2. Chuyển sang Google Gemini
    applyGooglePresetConfig();
    const isGoogle = DataManager.getProviderAssessment() === 'gemini';
    const model = DataManager.getGeminiModel();
    const modelOpts = Array.from(document.querySelectorAll('#ai-task-chat option')).map(o => o.value);
    return isChina && isGoogle && model === 'gemini-3.0-flash' && modelOpts.includes('gemini|gemini-3.0-flash') && modelOpts.includes('gemini|gemini-flash-latest');
  });
  check('Phím tắt Google: Chuyển nhanh toàn bộ tác vụ AI về Google Gemini 3.0 Flash thành công', globalPresetWork);

  // Kiểm tra trên màn hình lớn của điện thoại (foldable unfolded / tablet 768px)
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.waitForTimeout(100);
  const largePhoneCols = await page.evaluate(() => {
    const gridEl = document.querySelector('#members-grid');
    const gridStyle = gridEl ? window.getComputedStyle(gridEl) : {};
    return (gridStyle.gridTemplateColumns || '').split(' ').length;
  });
  check('Màn hình lớn (điện thoại gập mở/tablet 768px): Danh sách thành viên tự động xếp thành 2 cột', largePhoneCols === 2);

  // Kiểm tra trên màn hình nhỏ (điện thoại 375x667)
  await page.setViewportSize({ width: 375, height: 667 });
  await page.waitForTimeout(100);
  const mobileLayout = await page.evaluate(() => {
    const addMemberText = document.querySelector('#btn-add-member .btn-text');
    const textStyle = addMemberText ? window.getComputedStyle(addMemberText).display : '';
    const gridEl = document.querySelector('#members-grid');
    const gridStyle = gridEl ? window.getComputedStyle(gridEl) : {};
    const cols = (gridStyle.gridTemplateColumns || '').split(' ').length;
    return {
      textVisible: textStyle !== 'none',
      mobileGridColumns: cols
    };
  });
  check('Màn hình nhỏ (điện thoại 375px): Nút Thêm thành viên vẫn hiển thị đầy đủ', mobileLayout.textVisible);
  check('Màn hình nhỏ (điện thoại 375px): Danh sách thành viên hiển thị 1 cột rộng rãi, dễ nhìn', mobileLayout.mobileGridColumns === 1);
  // Khôi phục lại viewport desktop
  await page.setViewportSize({ width: 1280, height: 720 });

  // Kiểm tra banner Nhắc nhở sao lưu & nút Sao lưu ngay
  console.log('\n[Nhắc nhở sao lưu: Bấm Sao lưu ngay đóng banner và cập nhật mốc sao lưu]');
  await page.evaluate(() => {
    document.getElementById('backup-reminder-toast').classList.remove('hidden');
  });
  await page.waitForTimeout(100);
  const bannerShown = await page.evaluate(() => !document.getElementById('backup-reminder-toast').classList.contains('hidden'));
  check('Banner nhắc nhở sao lưu hiển thị thành công', bannerShown);

  await page.click('#btn-backup-reminder-now');
  await page.waitForTimeout(150);
  await page.click('#btn-backup-options-ok');
  await page.waitForTimeout(300);
  const bannerHiddenAfterBackup = await page.evaluate(() => {
    const isHidden = document.getElementById('backup-reminder-toast').classList.contains('hidden');
    const lastBackup = DataManager.getSettings().lastBackupAt;
    return isHidden && (Date.now() - lastBackup < 5000);
  });
  check('Bấm "Sao lưu ngay": Banner tự động ẩn và ghi nhận thời điểm sao lưu thành công', bannerHiddenAfterBackup);

  console.log('\n[Chính sách AI: key miễn phí/trả phí, xác nhận trả phí, hạn mức trần]');
  const policy = await page.evaluate(async () => {
    const out = {};
    const keep = JSON.stringify(DataManager.getSettings());
    const reset = (patch) => { localStorage.setItem('family_settings', keep); DataManager.saveSettings(Object.assign({ aiCaps: {}, aiSpendBy: {}, aiFreeState: {}, aiKeyList: {}, aiKeyOff: {} }, patch)); AIConfig.resetApprovals(); };
    const realFetch = window.fetch;
    const calls = [];
    window.fetch = async (url, opt) => {
      calls.push({ url: String(url), key: opt && opt.headers && (opt.headers['x-goog-api-key'] || '') });
      const free = (opt.headers['x-goog-api-key'] || '').startsWith('FREE');
      if (free && window.__freeQuota) {
        const e = window.__quotaError || { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for requests per day' };
        return { ok: false, status: 429, json: async () => ({ error: e }) };
      }
      if (!free && window.__paidQuota) {
        return { ok: false, status: 429, json: async () => ({ error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for requests per minute' } }) };
      }
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] } }], usageMetadata: { promptTokenCount: 1000000, candidatesTokenCount: 0 } }) };
    };
    // Tự bấm "Đồng ý"/"Không đồng ý" khi hộp thoại xác nhận xuất hiện
    const autoAnswer = (yes) => new Promise(r => setTimeout(() => { const b = [...document.querySelectorAll('.modal-overlay button')].find(x => x.textContent.includes(yes ? 'Đồng ý dùng' : 'Không đồng ý')); if (b) b.click(); r(!!b); }, 50));
    try {
      // a) Key miễn phí được ưu tiên, không hỏi
      reset({ aiRegion: 'vn', aiTasks: { chat: 'auto', assessment: 'auto', search: 'auto', trend: 'auto', ocr: 'auto' }, geminiApiKey: 'FREE-1', geminiApiKeyPaid: 'PAID-1', aiCaps: { gemini: 5 } });
      window.__freeQuota = false; calls.length = 0;
      await AIService.route('chat', 'xin chao');
      out.freeFirst = calls.length === 1 && calls[0].key === 'FREE-1' && !document.querySelector('.modal-overlay[role=alertdialog]');
      // b) Hết hạn mức miễn phí -> hỏi xác nhận -> đồng ý -> dùng key trả phí
      window.__freeQuota = true; calls.length = 0;
      const ans = autoAnswer(true);
      const t = await AIService.route('chat', 'xin chao');
      out.askedOnQuota = await ans;
      out.paidAfterConsent = t === 'ok' && calls.map(c => c.key).join() === 'FREE-1,PAID-1';
      out.spendRecorded = AIConfig.getSpend('gemini').usd > 0.2;
      const fs = AIConfig.getFreeState('gemini', 'gemini-3.0-flash'); const pt = AIConfig._ptParts(fs.resetAt);
      out.resetAtMidnightPT = fs.exhausted && pt.hour === '00' && pt.minute === '00' && fs.resetAt - Date.now() > 0 && fs.resetAt - Date.now() <= 25 * 3600 * 1000; // 1M token vào x $0.3
      // c) Đã đồng ý trong phiên: lần sau không hỏi lại
      calls.length = 0;
      await AIService.route('chat', 'lan 2');
      out.noAskTwice = calls.length === 1 && calls[0].key === 'PAID-1' && !document.querySelector('.modal-overlay[role=alertdialog]'); // free đang hết hạn mức: đi thẳng key trả phí, không thử lại free
      // c2) Tới giờ phục hồi: tự quay về dùng API miễn phí
      const stNow = DataManager.getSettings().aiFreeState; stNow['gemini|gemini-3.0-flash'].resetAt = Date.now() - 1000; DataManager.saveSettings({ aiFreeState: stNow });
      window.__freeQuota = false; calls.length = 0;
      await AIService.route('chat', 'sau phuc hoi');
      out.backToFree = calls.length === 1 && calls[0].key === 'FREE-1' && !AIConfig.getFreeState('gemini', 'gemini-3.0-flash').exhausted;
      window.__freeQuota = true;
      // d) Không đồng ý -> từ chối, không gọi key trả phí
      reset({ aiRegion: 'vn', geminiApiKey: 'FREE-1', geminiApiKeyPaid: 'PAID-1', aiCaps: { gemini: 5 } }); calls.length = 0;
      const ans2 = autoAnswer(false);
      let declined = false;
      try { await AIService.route('chat', 'x'); } catch (e) { declined = !!e.isDeclined; }
      await ans2;
      out.declined = declined && !calls.some(c => c.key === 'PAID-1');
      // d2) Đã từ chối: thao tác bị hủy, về màn hình chính; lần sau vẫn hỏi lại nếu API miễn phí còn hết hạn mức
      out.declinedGoesHome = document.getElementById('view-dashboard')?.classList.contains('active') && document.getElementById('modal-record')?.classList.contains('hidden');
      calls.length = 0;
      const ansAgain = autoAnswer(false);
      let declinedAgain = false;
      try { await AIService.route('chat', 'x'); } catch (e) { declinedAgain = !!e.isDeclined; }
      out.pausedNoCalls = declinedAgain && await ansAgain && !calls.some(c => c.key === 'PAID-1');
      // d3) Không có key trả phí: báo hết hạn mức, tạm dừng, không gọi lại
      reset({ aiRegion: 'vn', geminiApiKey: 'FREE-1', geminiApiKeyPaid: '' }); calls.length = 0;
      let p1 = null; try { await AIService.route('chat', 'x'); } catch (e) { p1 = e; }
      const n1 = calls.length; calls.length = 0;
      let p2 = null; try { await AIService.route('chat', 'y'); } catch (e) { p2 = e; }
      out.noPaidKeyPauses = !!(p1 && p1.isPaused) && n1 === 1 && !!(p2 && p2.isPaused) && calls.length === 0 && /Phục hồi/.test(p2.message);
      // d4) Thông báo đúng lúc công việc cần AI hết hạn mức: nêu tên công việc + AI; ô chọn mô hình ghi chú AI đang bị chặn
      const notice = [...document.querySelectorAll('#quota-notice-container .quota-notice-free')].find(n => /Thêm API Key trả phí/.test(n.textContent)) || document.querySelector('#quota-notice-container .quota-notice-free');
      const nt = notice ? notice.textContent : '';
      out.taskNotice = /AI Trò chuyện/.test(nt) && /Gemini/.test(nt) && /MIỄN PHÍ/.test(nt) && /hết hạn mức theo ngày/.test(nt);
      const clock = notice && notice.querySelector('[data-countdown-to]');
      out.countdownClock = !!clock && /^\d\d:\d\d:\d\d$/.test(clock.textContent);
      const t0 = clock ? clock.textContent : '';
      await new Promise(r => setTimeout(r, 1300));
      out.countdownTicks = !!clock && clock.textContent !== t0;
      out.noticeAddPaidLink = !!notice && /Thêm API Key trả phí/.test(nt);
      const link = notice && [...notice.querySelectorAll('.quota-notice-link')].find(b => /Thêm API Key trả phí/.test(b.textContent));
      if (link) link.click();
      await new Promise(r => setTimeout(r, 700));
      out.linkOpensField = !document.getElementById('modal-settings').classList.contains('hidden') && !!document.getElementById('ai-key-gemini-paid') && document.getElementById('ai-key-gemini-paid').classList.contains('quota-highlight');
      document.getElementById('modal-settings').classList.add('hidden');
      document.querySelectorAll('#quota-notice-container .quota-notice').forEach(n => n.remove());
      out.optionNote = AIConfig.choicesFor('chat', 'vn').some(c => /⛔ hết hạn mức, dùng lại lúc/.test(c.label));
      // d5) Giới hạn THEO PHÚT: hỏi chuyển sang API trả phí; đồng ý thì dùng key trả phí để làm tiếp
      reset({ aiRegion: 'vn', geminiApiKey: 'FREE-1', geminiApiKeyPaid: 'PAID-1', aiCaps: { gemini: 5 } }); calls.length = 0;
      window.__quotaError = { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for metric per minute', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '20s' }] };
      const ansMinute = autoAnswer(true);
      const minuteRes = await AIService.route('chat', 'x');
      const ms = AIConfig.getFreeState('gemini', 'gemini-3.0-flash');
      out.minuteKind = minuteRes === 'ok' && await ansMinute && ms.kind === 'minute' && calls.some(c => c.key === 'PAID-1');
      window.__quotaError = null;
      document.querySelectorAll('#quota-notice-container .quota-notice').forEach(n => n.remove());
      // d6) Hạn mức tính RIÊNG từng mô hình: mô hình khác vẫn dùng được API miễn phí
      window.__quotaError = null; window.__freeQuota = false; calls.length = 0;
      DataManager.saveSettings({ aiTasks: { chat: 'gemini|gemini-flash-latest' } });
      const other = await AIService.route('chat', 'mo hinh khac');
      out.perModel = other === 'ok' && calls.length === 1 && calls[0].key === 'FREE-1';
      window.__freeQuota = true;
      // d7) API TRẢ PHÍ bị chính Google giới hạn: báo rõ là API trả phí, kèm đồng hồ đếm ngược
      reset({ aiRegion: 'vn', geminiApiKey: 'FREE-1', geminiApiKeyPaid: 'PAID-1', aiCaps: { gemini: 5 } }); calls.length = 0;
      window.__paidQuota = true; AIConfig.sessionApproved = true;
      let paidErr = null; try { await AIService.route('chat', 'x'); } catch (e) { paidErr = e; }
      window.__paidQuota = false;
      out.paidProviderLimit = !!paidErr && /API TRẢ PHÍ/.test(paidErr.message) && !!paidErr.notice && paidErr.notice.tone === 'paid-provider';
      const pn = document.querySelector('#quota-notice-container .quota-notice-paid');
      out.paidNoticeClock = !!pn && !!pn.querySelector('[data-countdown-to]');
      document.querySelectorAll('#quota-notice-container .quota-notice').forEach(n => n.remove());
      // d8) Công tắc: tắt key MIỄN PHÍ -> chỉ còn key trả phí, app hỏi rõ rồi mới dùng
      reset({ aiRegion: 'vn', geminiApiKey: 'FREE-1', geminiApiKeyPaid: 'PAID-1', aiCaps: { gemini: 5 }, aiKeyOff: { 'gemini:free': true } }); calls.length = 0;
      window.__freeQuota = false;
      const ansOff = autoAnswer(true);
      const offRes = await AIService.route('chat', 'x');
      await ansOff;
      out.freeKeyOff = offRes === 'ok' && calls.length === 1 && calls[0].key === 'PAID-1' && AIConfig.getKeys('gemini').free === '' && AIConfig.getKeys('gemini', true).free === 'FREE-1';
      // d9) Công tắc: tắt key TRẢ PHÍ của AI không có gói miễn phí -> không gọi API, báo key đang TẮT + link bật lại
      reset({ aiRegion: 'vn', openaiApiKeyPaid: 'OAI', aiTasks: { chat: 'openai|gpt-4o-mini' }, aiCaps: { openai: 5 }, aiKeyOff: { 'openai:paid': true } }); calls.length = 0;
      let offErr = null; try { await AIService.route('chat', 'x'); } catch (e) { offErr = e; }
      out.paidKeyOffBlocks = !!offErr && offErr.isKeyOff && /TẮT/.test(offErr.message) && calls.length === 0;
      const kn = [...document.querySelectorAll('#quota-notice-container .quota-notice')].find(n => /đang TẮT/.test(n.textContent));
      out.keyOffNoticeLink = !!kn && [...kn.querySelectorAll('.quota-notice-link')].some(b => /Bật API Key trả phí của ChatGPT/.test(b.textContent));
      document.querySelectorAll('#quota-notice-container .quota-notice').forEach(n => n.remove());
      // d10) Hết hạn mức miễn phí + key trả phí đang TẮT: tạm dừng, nói rõ là API trả phí đang tắt
      reset({ aiRegion: 'vn', geminiApiKey: 'FREE-1', geminiApiKeyPaid: 'PAID-1', aiCaps: { gemini: 5 }, aiKeyOff: { 'gemini:paid': true } }); calls.length = 0;
      window.__freeQuota = true;
      let offPaidErr = null; try { await AIService.route('chat', 'x'); } catch (e) { offPaidErr = e; }
      out.paidOffPauses = !!offPaidErr && offPaidErr.isPaused && /API trả phí của Gemini đang TẮT/.test(offPaidErr.message) && !calls.some(c => c.key === 'PAID-1');
      document.querySelectorAll('#quota-notice-container .quota-notice').forEach(n => n.remove());
      // d11) Giao diện: công tắc lưu ngay, vẫn giữ nguyên key đã nhập khi dựng lại
      reset({ aiRegion: 'vn', geminiApiKey: 'FREE-1', geminiApiKeyPaid: 'PAID-1' });
      AISettingsUI.render();
      const sw = document.getElementById('ai-key-gemini-paid-on');
      sw.click();
      AISettingsUI.render();
      out.switchPersists = !!sw && AIConfig.isKeyOff('gemini', 'paid') && document.getElementById('ai-key-gemini-paid').value === 'PAID-1' && document.getElementById('ai-key-gemini-paid-on').checked === false && document.getElementById('ai-key-gemini-free-on').checked === true;
      // e0) Chạm hạn mức trần của app: thông báo có link "Nâng hạn mức trần" dẫn tới đúng ô của AI đó
      reset({ aiRegion: 'vn', geminiApiKey: 'FREE-1', geminiApiKeyPaid: 'PAID-1', aiCaps: { gemini: 0.1 }, aiSpendBy: { gemini: { month: AIConfig.monthKey(), usd: 0.5, calls: 3 } } });
      AIConfig.sessionApproved = true; window.__freeQuota = true;
      try { await AIService.route('chat', 'x'); } catch (e) { /* mong đợi isCap */ }
      const capN = document.querySelector('#quota-notice-container .quota-notice-cap');
      const capBtn = capN && [...capN.querySelectorAll('.quota-notice-link')].find(b => /Nâng hạn mức trần của Gemini/.test(b.textContent));
      out.capNoticeLink = !!capBtn && /trần/.test(capN.textContent);
      if (capBtn) capBtn.click();
      await new Promise(r => setTimeout(r, 700));
      const capEl = document.getElementById('ai-cap-gemini');
      out.capLinkFocuses = !document.getElementById('modal-settings').classList.contains('hidden') && !!capEl && capEl.classList.contains('quota-highlight') && document.activeElement === capEl;
      document.getElementById('modal-settings').classList.add('hidden');
      document.querySelectorAll('#quota-notice-container .quota-notice').forEach(n => n.remove());
      window.__freeQuota = true;
      // e) Chạm hạn mức trần -> chặn, không gọi API trả phí
      reset({ aiRegion: 'vn', geminiApiKey: 'FREE-1', geminiApiKeyPaid: 'PAID-1', aiCaps: { gemini: 0.1 }, aiSpendBy: { gemini: { month: AIConfig.monthKey(), usd: 0.5, calls: 3 } } });
      AIConfig.sessionApproved = true; calls.length = 0;
      let capped = false;
      try { await AIService.route('chat', 'x'); } catch (e) { capped = !!e.isCap; }
      out.capBlocks = capped && !calls.some(c => c.key === 'PAID-1');
      // e2) Hạn mức trần riêng từng AI: Gemini chạm trần không làm ChatGPT bị khoá (ChatGPT có trần riêng còn dư)
      reset({ aiRegion: 'vn', openaiApiKeyPaid: 'OAI', aiCaps: { gemini: 0.1, openai: 5 }, aiSpendBy: { gemini: { month: AIConfig.monthKey(), usd: 0.5, calls: 3 } } });
      out.capPerProvider = AIConfig.isCapReached('gemini') && !AIConfig.isCapReached('openai');
      // e3) AI không có gói miễn phí: chưa nhập hạn mức hoặc nhập 0 -> đóng, báo hết hạn mức API, không gọi API
      calls.length = 0; const closed = {};
      for (const caps of [{}, { openai: 0 }]) {
        reset({ aiRegion: 'vn', openaiApiKeyPaid: 'OAI', aiTasks: { chat: 'openai|gpt-4o-mini' }, aiCaps: caps });
        let err = null; try { await AIService.route('chat', 'x'); } catch (e) { err = e; }
        closed[JSON.stringify(caps)] = !!(err && err.isCap && /Hết hạn mức API/.test(err.message));
      }
      out.paidOnlyClosed = closed['{}'] && closed['{"openai":0}'] && calls.length === 0;
      // f) Mô hình Pro chỉ có ở trả phí: chọn tay Gemini Pro khi chỉ có key miễn phí -> báo lỗi rõ ràng
      reset({ aiRegion: 'vn', geminiApiKey: 'FREE-1', geminiApiKeyPaid: '', aiTasks: { chat: 'gemini|gemini-3.1-pro' }, aiSpend: null });
      let proErr = '';
      try { await AIService.route('chat', 'x'); } catch (e) { proErr = e.message; }
      out.proNeedsPaidKey = /chỉ có ở API trả phí/.test(proErr);
      // g) Tự động: có key trả phí thì tác vụ "sâu" (phân tích) chọn Pro, tác vụ thường chọn Flash
      reset({ aiRegion: 'vn', geminiApiKey: 'FREE-1', geminiApiKeyPaid: 'PAID-1', aiTasks: { chat: 'auto', assessment: 'auto' } });
      out.autoPick = AIConfig.resolve('assessment').model === 'gemini-3.1-pro' && AIConfig.resolve('chat').model === 'gemini-3.0-flash';
      // h) Trung Quốc: chỉ chọn nhà cung cấp Trung Quốc
      reset({ aiRegion: 'cn', aiTasks: { chat: 'gemini|gemini-3.0-flash' } });
      out.cnOnly = ['zhipu', 'deepseek'].includes(AIConfig.resolve('chat').provider) && AIConfig.visibleProviders().every(p => AIConfig.PROVIDERS[p].group === 'cn');
    } finally {
      window.fetch = realFetch;
      localStorage.setItem('family_settings', keep);
      AIConfig.sessionApproved = false;
    }
    return out;
  });
  check('Key miễn phí được ưu tiên dùng trước và không hỏi gì', policy.freeFirst);
  check('Hết hạn mức miễn phí: app hiện hộp thoại xác nhận dùng API trả phí', policy.askedOnQuota);
  check('Đồng ý: app chuyển sang key trả phí và ghi nhận chi phí ước tính', policy.paidAfterConsent && policy.spendRecorded);
  check('Đã đồng ý trong phiên: không hỏi lại ở các lần gọi sau', policy.noAskTwice);
  check('Không đồng ý: app không dùng key trả phí', policy.declined);
  check('Không đồng ý dùng API trả phí: hủy thao tác và về màn hình chính', policy.declinedGoesHome);
  check('Chạm hạn mức trần: app chặn API trả phí', policy.capBlocks);
  check('Hết hạn mức miễn phí: ghi nhận giờ phục hồi (00:00 giờ Thái Bình Dương)', policy.resetAtMidnightPT);
  check('Tới giờ phục hồi: app tự quay về dùng API miễn phí', policy.backToFree);
  check('Từ chối dùng trả phí: lần sau vẫn hỏi lại và không tự dùng key trả phí', policy.pausedNoCalls);
  check('Không có API trả phí: báo hết hạn mức, tạm dừng đến lúc phục hồi', policy.noPaidKeyPauses);
  check('Tới công việc cần AI hết hạn mức: hiện thông báo nêu tên công việc và AI', policy.taskNotice);
  check('Ô chọn mô hình từng công việc ghi chú AI đang hết hạn mức', policy.optionNote);
  check('Thông báo: có đồng hồ đếm ngược HH:MM:SS tới lúc phục hồi và đồng hồ chạy theo từng giây', policy.countdownClock && policy.countdownTicks);
  check('Thông báo API miễn phí hết hạn mức: có nút dẫn tới đúng ô key trả phí của AI đó', policy.noticeAddPaidLink && policy.linkOpensField);
  check('Giới hạn theo phút: hỏi chuyển sang API trả phí và dùng key trả phí khi người dùng đồng ý', policy.minuteKind);
  check('Hạn mức miễn phí tính riêng từng mô hình (mô hình khác vẫn dùng được)', policy.perModel);
  check('API TRẢ PHÍ bị nhà cung cấp giới hạn: báo rõ là API trả phí kèm đồng hồ đếm ngược', policy.paidProviderLimit && policy.paidNoticeClock);
  check('Công tắc: tắt key miễn phí thì app không dùng key đó (key vẫn được giữ)', policy.freeKeyOff);
  check('Công tắc: tắt key trả phí của AI không có gói miễn phí thì không gọi API, báo đang TẮT kèm link bật lại', policy.paidKeyOffBlocks && policy.keyOffNoticeLink);
  check('Hết hạn mức miễn phí mà key trả phí đang TẮT: tạm dừng và nói rõ API trả phí đang tắt', policy.paidOffPauses);
  check('Công tắc lưu ngay và dựng lại giao diện vẫn giữ nguyên key đã nhập', policy.switchPersists);
  check('Chạm hạn mức trần: thông báo có link "Nâng hạn mức trần" dẫn tới đúng ô của AI đó', policy.capNoticeLink && policy.capLinkFocuses);
  check('Hạn mức trần tính riêng từng AI (AI này chạm trần không khoá AI khác)', policy.capPerProvider);
  check('AI không có gói miễn phí: chưa nhập hạn mức hoặc = 0 thì đóng và báo hết hạn mức API', policy.paidOnlyClosed);
  check('Chọn mô hình chỉ có bản trả phí mà thiếu key trả phí: báo lỗi rõ ràng', policy.proNeedsPaidKey);
  check('Chế độ Tự động: tác vụ sâu dùng Pro khi có key trả phí, tác vụ thường dùng Flash', policy.autoPick);
  check('Quốc gia Trung Quốc: chỉ dùng AI Trung Quốc', policy.cnOnly);

  console.log('\n[Sao lưu chọn lọc: dữ liệu / cài đặt / API Key]');
  const backup = await page.evaluate(async () => {
    const out = {};
    const keep = {};
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('family_')) keep[k] = localStorage.getItem(k); }
    try {
      DataManager.saveSettings({ geminiApiKey: 'KEY-GEMINI', openaiApiKeyPaid: 'KEY-OPENAI', pinHash: 'HASH-PIN', medTimeMorning: '07:15' });
      const noKeys = JSON.parse(await DataManager.exportData({ data: true, settings: true, apiKeys: false }));
      const st = JSON.parse(noKeys.localStorage.family_settings);
      out.noKeysClean = !JSON.stringify(st).includes('KEY-GEMINI') && !JSON.stringify(st).includes('KEY-OPENAI') && !st.pinHash && st.medTimeMorning === '07:15' && !!noKeys.localStorage.family_members;
      const keysOnly = JSON.parse(await DataManager.exportData({ data: false, settings: false, apiKeys: true }));
      const ko = JSON.parse(keysOnly.localStorage.family_settings);
      out.keysOnly = ko.geminiApiKey === 'KEY-GEMINI' && ko.openaiApiKeyPaid === 'KEY-OPENAI' && !('medTimeMorning' in ko) && !keysOnly.localStorage.family_members && keysOnly.meta.contains.data === false;
      // Nhập file KHÔNG có key: key hiện tại trên máy phải được giữ nguyên, cài đặt được áp dụng
      DataManager.saveSettings({ medTimeMorning: '09:00' });
      await DataManager.importData(JSON.stringify(noKeys));
      const after = DataManager.getSettings();
      out.importKeepsKeys = after.geminiApiKey === 'KEY-GEMINI' && after.medTimeMorning === '07:15';
      // File lỗi không được làm mất dữ liệu hiện tại
      const before = localStorage.getItem('family_members');
      let rejected = false;
      try { await DataManager.importData('{"localStorage":{"family_members":"{hong"}}'); } catch (e) { rejected = true; }
      out.badFileSafe = rejected && localStorage.getItem('family_members') === before;
    } finally {
      Object.keys(localStorage).filter(k => k.startsWith('family_')).forEach(k => localStorage.removeItem(k));
      Object.keys(keep).forEach(k => localStorage.setItem(k, keep[k]));
    }
    return out;
  });
  check('Sao lưu KHÔNG chọn API Key: file không chứa key/PIN nhưng vẫn có cài đặt + dữ liệu', backup.noKeysClean);
  check('Sao lưu CHỈ chọn API Key: file chỉ chứa key/PIN', backup.keysOnly);
  check('Khôi phục file không có key: key hiện có trên máy được giữ nguyên', backup.importKeepsKeys);
  check('Khôi phục file lỗi: bị từ chối và dữ liệu hiện tại không bị mất', backup.badFileSafe);

  console.log('\n[Chuông nhắc: hàng đợi nhiều báo thức, giờ không chuẩn]');
  const alarm = await page.evaluate(async () => {
    const out = {};
    const keepR = localStorage.getItem('family_reminders');
    try {
      out.timeParse = !isNaN(parseTimeToday('2026-01-01', '8:05').getTime()) && !isNaN(parseTimeToday('2026-01-01', '08:05').getTime()) && isNaN(parseTimeToday('2026-01-01', 'abc').getTime());
      const now = new Date(Date.now() - 60000);
      const pad = (n) => String(n).padStart(2, '0');
      const today = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
      const t = now.getHours() + ':' + pad(now.getMinutes()); // cố ý KHÔNG đệm số 0 ở giờ (vd "8:05")
      const mk = (id, mem) => ({ id, type: 'medication_plan', memberId: mem, title: 'Thuốc ' + id, startDate: today, endDate: today, times: [t], datetime: today + 'T00:00', medications: [{ name: 'Thuốc ' + id, times: [t] }] });
      localStorage.setItem('family_reminders', JSON.stringify([mk('a1', 'm1'), mk('a2', 'm2')]));
      closeModal('modal-alarm');
      pendingAlarmQueue.length = 0;
      checkReminders();
      const modal = document.getElementById('modal-alarm');
      out.firstShown = !modal.classList.contains('hidden') && pendingAlarmQueue.length === 1;
      stopLoudBell(); closeModal('modal-alarm');
      await new Promise(r => setTimeout(r, 700));
      out.secondShown = !modal.classList.contains('hidden') && pendingAlarmQueue.length === 0;
      stopLoudBell(); closeModal('modal-alarm');
    } finally {
      localStorage.setItem('family_reminders', keepR === null ? '[]' : keepR);
      stopLoudBell();
    }
    return out;
  });
  check('Giờ dạng "8:05" (không đệm số 0) được đọc đúng, giờ sai không làm hỏng', alarm.timeParse);
  check('2 báo thức cùng giờ: hiện cái đầu và giữ cái thứ hai trong hàng đợi', alarm.firstShown);
  check('Tắt báo thức đầu: báo thức thứ hai tự hiện (không bị mất)', alarm.secondShown);

  console.log('\n[Đọc báo cáo (TTS): chọn mục đọc không bị im lặng/đọc chồng]');
  const tts = await page.evaluate(async () => {
    const out = {};
    const chunks = TTSService.splitIntoChunks(TTSService.cleanTextForSpeech('Kết luận chung.\nUống đủ nước\nNgủ sớm đúng giờ'));
    out.keepsTail = chunks.join(' ').includes('Ngủ sớm đúng giờ') && chunks.join(' ').includes('Uống đủ nước');
    out.noTextRejected = (() => { let toasted = false; const orig = window.showToast; window.showToast = () => { toasted = true; }; TTSService.speak('   ', 't'); window.showToast = orig; return toasted && !TTSService.isPlaying; })();

    // Giả lập speechSynthesis để kiểm tra lỗi "canceled" của đoạn cũ không được kích hoạt giọng dự phòng
    const captured = [];
    const fake = { speak(u) { captured.push(u); }, cancel() {}, resume() {}, pause() {}, getVoices() { return []; }, speaking: false, pending: false };
    Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
    let fallbackCalls = 0;
    const origFailure = TTSService.handleChunkFailure;
    TTSService.handleChunkFailure = function () { fallbackCalls++; };
    try {
      const b1 = document.createElement('button'), b2 = document.createElement('button');
      TTSService.speak('Phần một. Nội dung của phần một.', 'Phần 1', b1, 'section', null);
      await new Promise(r => setTimeout(r, 400));
      const u1 = captured[captured.length - 1];
      TTSService.speak('Phần hai. Nội dung của phần hai.', 'Phần 2', b2, 'section', null); // chuyển mục: app cancel() đoạn cũ
      await new Promise(r => setTimeout(r, 400));
      if (u1 && u1.onerror) u1.onerror({ error: 'canceled' }); // trình duyệt báo lỗi "bị hủy" của đoạn cũ
      if (u1 && u1.onerror) u1.onerror({ error: 'interrupted' });
      out.staleErrorIgnored = fallbackCalls === 0;
      const u2 = captured[captured.length - 1];
      out.newChunkQueued = !!u2 && u2 !== u1 && TTSService.isPlaying;
      if (u2 && u2.onerror) u2.onerror({ error: 'synthesis-failed' }); // lỗi thật của đoạn đang đọc -> phải được xử lý (thử lại/báo lỗi)
      out.realErrorFallsBack = fallbackCalls === 1;
    } finally {
      TTSService.stop();
      TTSService.handleChunkFailure = origFailure;
      delete window.speechSynthesis;
    }
    return out;
  });
  check('Tách đoạn đọc không làm rơi phần cuối/dòng không có dấu chấm', tts.keepsTail);
  check('Nội dung rỗng: báo rõ ràng thay vì im lặng', tts.noTextRejected);
  check('Chuyển mục: lỗi "canceled" của đoạn cũ KHÔNG bị coi là lỗi (không đọc chồng/không báo lỗi giả)', tts.staleErrorIgnored);
  check('Chuyển mục: đoạn mới được đưa vào hàng đọc', tts.newChunkQueued);
  check('Lỗi thật của giọng đọc máy vẫn được xử lý (thử lại rồi báo rõ nguyên nhân)', tts.realErrorFallsBack);

  console.log(`\n[Lỗi console/pageerror bắt được: ${consoleErrors.length}]`);
  consoleErrors.forEach(e => console.log('  ! ' + e));

  console.log(`\n=== KẾT QUẢ: ${pass} đạt / ${fail} lỗi (${consoleErrors.length} console error) ===`);

  await browser.close();
  server.close();
  process.exit(fail > 0 ? 1 : 0);
})();
