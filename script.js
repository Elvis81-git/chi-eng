// 全域狀態
let gameState = {
    isPlaying: false,
    mode: 'zh', // 'zh' 或 'en'
    bookId: '',
    bookName: '',
    rawBookContent: '', // 保留原稿（含縮排）
    bookContent: '', // 實際比對用文章內容 (包含換行 \n)
    totalTime: 300,  // 測驗時間 (秒)
    timeLeft: 300,
    startTimestamp: 0, // 毫秒級開始時間，讓提前結束也能精準計算打字速度
    timerId: null,
    beginnerMode: true,
    showKeyboard: true,
    isComposing: false, // 中文注音/拼音組字中鎖定，避免誤閃紅字
    
    // 即時統計
    totalKeys: 0,    // 總輸入擊數/字數
};

// 網頁載入時初始化
document.addEventListener('DOMContentLoaded', () => {
    const chkBeg = document.getElementById('chk-beginner-mode');
    const chkKb = document.getElementById('chk-show-keyboard');
    if (chkBeg) gameState.beginnerMode = chkBeg.checked;
    if (chkKb) gameState.showKeyboard = chkKb.checked;

    loadBooks();
    loadSelectedBook();
    setupFileInput();
    setupTimeSelect();
    setupKeyboardListeners();
    renderVirtualKeyboard();
    toggleVirtualKeyboard();
    renderProgressSummary();
});

// 載入題庫選單
function loadBooks() {
    const select = document.getElementById('book-select');
    select.innerHTML = '';
    
    // 預設題庫
    for (let key in window.DEFAULT_BOOKS) {
        let book = window.DEFAULT_BOOKS[key];
        let opt = document.createElement('option');
        opt.value = "default_" + key;
        opt.textContent = book.name + " (" + (book.mode === 'zh' ? '中文' : '英文') + ")";
        select.appendChild(opt);
    }
    
    // 從 localStorage 載入自訂題庫
    let customBooks = JSON.parse(localStorage.getItem('custom_books') || '{}');
    for (let key in customBooks) {
        let book = customBooks[key];
        let opt = document.createElement('option');
        opt.value = "custom_" + key;
        opt.textContent = book.name + " (" + (book.mode === 'zh' ? '中文' : '英文') + ") [自訂]";
        select.appendChild(opt);
    }
}

// 選擇題庫並載入
function loadSelectedBook() {
    if (gameState.isPlaying) return;
    
    const select = document.getElementById('book-select');
    const val = select.value;
    if (!val) return;
    
    let book = null;
    if (val.startsWith("default_")) {
        let key = val.replace("default_", "");
        book = window.DEFAULT_BOOKS[key];
        gameState.bookId = key;
    } else {
        let key = val.replace("custom_", "");
        let customBooks = JSON.parse(localStorage.getItem('custom_books') || '{}');
        book = customBooks[key];
        gameState.bookId = key;
    }
    
    if (book) {
        gameState.bookName = book.name;
        
        // 統一規格：將預設 Windows 換行 \r\n 轉為 \n
        gameState.rawBookContent = book.content.replace(/\r\n/g, '\n');
        gameState.bookContent = getEffectiveBookContent(gameState.rawBookContent, book.mode);
        
        // 切換對應的模式（不觸發重複選書）
        setMode(book.mode, false);
        
        // 預覽題庫內容
        renderPreview();
    }
}

// 切換模式 (zh 或 en)
function setMode(mode, autoSwitchBook = true) {
    gameState.mode = mode;
    
    // 按鈕高亮
    const btnZh = document.getElementById('btn-mode-zh');
    const btnEn = document.getElementById('btn-mode-en');
    const punctEl = document.getElementById('punct-cheatsheet');
    
    if (mode === 'zh') {
        btnZh.classList.add('active');
        btnEn.classList.remove('active');
        document.getElementById('speed-label').textContent = "即時速度";
        document.getElementById('stat-speed').textContent = "0 字/分";
        if (punctEl) {
            punctEl.innerHTML = '中文標點：<b>，</b>Ctrl+Alt+, ｜ <b>。</b>Ctrl+Alt+. ｜ <b>、</b>Ctrl+Alt+\' ｜ <b>？</b>Ctrl+Alt+/';
        }
    } else {
        btnZh.classList.remove('active');
        btnEn.classList.add('active');
        document.getElementById('speed-label').textContent = "即時速度 (WPM)";
        document.getElementById('stat-speed').textContent = "0 WPM";
        if (punctEl) {
            punctEl.innerHTML = '英文小秘訣：<b>Shift + 字母</b>打大寫 ｜ <b>大拇指</b>按空白鍵 ｜ 先求準再求快';
        }
    }

    // 手動點擊「中文模式 / 英文模式」按鈕時，自動切換到對應語系的第一本題庫
    if (autoSwitchBook && !gameState.isPlaying) {
        const select = document.getElementById('book-select');
        const currentVal = select.value || '';
        let currentBookMode = null;
        if (currentVal.startsWith('default_')) {
            const b = window.DEFAULT_BOOKS[currentVal.replace('default_', '')];
            if (b) currentBookMode = b.mode;
        } else if (currentVal.startsWith('custom_')) {
            const cb = JSON.parse(localStorage.getItem('custom_books') || '{}');
            const b = cb[currentVal.replace('custom_', '')];
            if (b) currentBookMode = b.mode;
        }

        if (currentBookMode !== mode) {
            for (let key in window.DEFAULT_BOOKS) {
                if (window.DEFAULT_BOOKS[key].mode === mode) {
                    select.value = 'default_' + key;
                    loadSelectedBook();
                    break;
                }
            }
        }
    }
}

// 題庫匯入處理
function setupFileInput() {
    document.getElementById('btn-import-trigger').addEventListener('click', () => {
        document.getElementById('file-import').click();
    });

    document.getElementById('file-import').addEventListener('change', (e) => {
        let file = e.target.files[0];
        if (!file) return;
        
        let reader = new FileReader();
        reader.onload = function(evt) {
            let text = evt.target.result.replace(/\r\n/g, '\n');
            // 檢查中文字元比例以判斷模式
            let zhCount = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
            let enCount = (text.match(/[a-zA-Z]/g) || []).length;
            let mode = (zhCount > enCount) ? 'zh' : 'en';
            
            // 依照使用者要求，為自訂匯入的段落加上對應的縮排
            let paragraphs = text.split('\n');
            let indentedParagraphs = paragraphs.map(p => {
                let trimmed = p.trim();
                if (trimmed.length === 0) return "";
                if (mode === 'zh') {
                    // 中文加 2 個全形空格
                    return "　　" + trimmed;
                } else {
                    // 英文加 5 個半形空格
                    return "     " + trimmed;
                }
            });
            text = indentedParagraphs.filter(p => p.length > 0).join('\n');
            
            let bookName = file.name.replace(/\.[^/.]+$/, ""); // 去掉副檔名
            let bookId = "custom_" + Date.now();
            
            let customBooks = JSON.parse(localStorage.getItem('custom_books') || '{}');
            customBooks[bookId] = {
                name: bookName,
                mode: mode,
                content: text
            };
            localStorage.setItem('custom_books', JSON.stringify(customBooks));
            
            loadBooks();
            document.getElementById('book-select').value = "custom_" + bookId;
            loadSelectedBook();
            
            alert("成功匯入題庫: " + bookName + " (" + (mode === 'zh' ? '中文' : '英文') + ")，已自動為段落補上縮排！");
        };
        reader.readAsText(file, 'UTF-8');
    });
}

// 選擇時間處理
function setupTimeSelect() {
    const timeSelect = document.getElementById('time-select');
    const customSection = document.getElementById('custom-time-section');
    
    timeSelect.addEventListener('change', () => {
        if (timeSelect.value === 'custom') {
            customSection.classList.remove('hidden');
        } else {
            customSection.classList.add('hidden');
        }
    });
}

// 渲染文章字元 Spans (中英文共用即時高亮邏輯)
function renderPreview() {
    const displayBox = document.getElementById('text-display');
    displayBox.innerHTML = '';
    
    const text = gameState.bookContent;
    for (let i = 0; i < text.length; i++) {
        let span = document.createElement('span');
        span.className = 'en-char';
        span.id = `char-${i}`;
        
        if (text[i] === '\n') {
            span.classList.add('char-newline');
            span.textContent = '\n';
        } else {
            span.textContent = text[i];
        }
        displayBox.appendChild(span);
    }
}

// 開始測驗
function startGame() {
    if (gameState.isPlaying) return;
    
    // 計算測驗時間
    const timeSelect = document.getElementById('time-select');
    let minutes = 5;
    if (timeSelect.value === 'custom') {
        minutes = parseFloat(document.getElementById('custom-time-input').value) || 1;
    } else {
        minutes = parseInt(timeSelect.value);
    }
    
    gameState.totalTime = minutes * 60;
    gameState.timeLeft = gameState.totalTime;
    gameState.startTimestamp = Date.now();
    
    // 初始化統計
    gameState.isPlaying = true;
    gameState.totalKeys = 0;
    
    // UI 控制
    document.getElementById('settings-section').classList.add('hidden');
    document.getElementById('custom-time-section').classList.add('hidden');
    document.getElementById('status-section').classList.remove('hidden');
    document.getElementById('typing-area').classList.remove('hidden');
    
    // 渲染打字區域
    gameState.bookContent = getEffectiveBookContent(gameState.rawBookContent, gameState.mode);
    renderPreview();
    const firstChar = document.getElementById('char-0');
    if (firstChar) firstChar.classList.add('current');
    updateKeyboardHighlight(gameState.bookContent[0] || '');
    
    // 清空並聚焦大輸入框
    const inputBox = document.getElementById('typing-input-box');
    inputBox.value = '';
    inputBox.focus();
    
    // 更新狀態列顯示
    updateStatusBar();
    
    // 啟動計時器
    gameState.timerId = setInterval(tick, 1000);
}

// 計時器每秒觸發
function tick() {
    gameState.timeLeft--;
    updateStatusBar();
    
    if (gameState.timeLeft <= 0) {
        stopGame(false); // 時間到結束
    }
}

// 結束測驗
function stopGame(userStopped) {
    if (!gameState.isPlaying) return;
    
    clearInterval(gameState.timerId);
    gameState.isPlaying = false;
    
    // 計算成績並彈出 Modal
    calculateAndShowResults();
}

// 重新開始
function restartGame() {
    closeResultModal();
    startGame();
}

// 實時字元打字高亮與比對 (中英文通用)
function handleTyping() {
    const inputBox = document.getElementById('typing-input-box');
    const rawInputVal = inputBox.value;
    const inputVal = normalizeBeginnerInput(rawInputVal);
    const srcVal = gameState.bookContent;
    
    gameState.totalKeys = inputVal.length;
    
    // 遍歷所有原稿 spans
    for (let i = 0; i < srcVal.length; i++) {
        let span = document.getElementById(`char-${i}`);
        if (!span) continue;
        
        if (i < inputVal.length) {
            if (inputVal[i] === srcVal[i]) {
                span.className = span.classList.contains('char-newline') ? 'en-char char-newline correct' : 'en-char correct';
            } else {
                span.className = span.classList.contains('char-newline') ? 'en-char char-newline incorrect' : 'en-char incorrect';
            }
        } else if (i === inputVal.length) {
            span.className = span.classList.contains('char-newline') ? 'en-char char-newline current' : 'en-char current';
            // 滾動使當前游標處置中
            span.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } else {
            span.className = span.classList.contains('char-newline') ? 'en-char char-newline' : 'en-char';
        }
    }

    // 更新互動虛擬鍵盤指法提示
    const nextChar = inputVal.length < srcVal.length ? srcVal[inputVal.length] : '';
    updateKeyboardHighlight(nextChar);
    
    // 若全部打完，自動結束
    if (inputVal.length >= srcVal.length) {
        stopGame(false);
    }
    
    updateStatusBar();
}

// 狀態列更新
function updateStatusBar() {
    // 剩餘時間
    const m = Math.floor(gameState.timeLeft / 60);
    const s = Math.floor(gameState.timeLeft % 60);
    document.getElementById('stat-time').textContent = `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    
    // 實際經過時間 (分鐘，使用毫秒級計時避免剛開始或提前結束計算失準)
    let elapsedSec = gameState.startTimestamp
        ? Math.max(1, (Date.now() - gameState.startTimestamp) / 1000)
        : Math.max(1, gameState.totalTime - gameState.timeLeft);
    let timeElapsedMin = elapsedSec / 60;
    
    const inputBox = document.getElementById('typing-input-box');
    const inputVal = normalizeBeginnerInput(inputBox.value);
    const srcVal = gameState.bookContent;
    
    // 即時計算正確字數
    let correctCount = 0;
    let minLen = Math.min(inputVal.length, srcVal.length);
    for (let i = 0; i < minLen; i++) {
        if (inputVal[i] === srcVal[i]) correctCount++;
    }
    
    document.getElementById('stat-keys').textContent = inputVal.length;
    
    if (gameState.mode === 'zh') {
        // 中文即時速度 = 輸入字數 / 時間
        let speed = Math.round(inputVal.length / timeElapsedMin);
        document.getElementById('stat-speed').textContent = `${speed} 字/分`;
        
        // 估算錯誤次數 (錯打字數 + 多打字數)
        let rawErrors = 0;
        for (let i = 0; i < minLen; i++) {
            if (inputVal[i] !== srcVal[i]) rawErrors++;
        }
        if (inputVal.length > srcVal.length) {
            rawErrors += (inputVal.length - srcVal.length);
        }
        document.getElementById('stat-errors').textContent = rawErrors;
    } else {
        // 英文即時速度 (WPM)
        // WPM = (總字元 - 錯字*50) / 5 / 分鐘
        let rawErrors = 0;
        for (let i = 0; i < minLen; i++) {
            if (inputVal[i] !== srcVal[i]) rawErrors++;
        }
        if (inputVal.length > srcVal.length) {
            rawErrors += (inputVal.length - srcVal.length);
        }
        
        // 英文即時速度 (WPM)：新手模式每錯扣 5 擊 (1 單字)，檢定模式維持 TQC 每錯扣 50 擊
        let penaltyPerErr = gameState.beginnerMode ? 5 : 50;
        let wpm = Math.round(((inputVal.length - rawErrors * penaltyPerErr) / 5) / timeElapsedMin);
        if (wpm < 0) wpm = 0;
        
        document.getElementById('stat-speed').textContent = `${wpm} WPM`;
        document.getElementById('stat-errors').textContent = Math.round(rawErrors / 5);
    }
    
    // 進度
    let progress = 0;
    if (srcVal.length > 0) {
        progress = Math.min(100, Math.round((inputVal.length / srcVal.length) * 100));
    }
    document.getElementById('stat-progress').style.width = `${progress}%`;
}

// 鍵盤監聽設定
function setupKeyboardListeners() {
    const inputBox = document.getElementById('typing-input-box');
    
    inputBox.addEventListener('keydown', function(e) {
        if (!gameState.isPlaying) return;
        
        // 阻擋 Tab 鍵，改為插入縮排空格
        if (e.key === 'Tab') {
            e.preventDefault();
            let start = this.selectionStart;
            let end = this.selectionEnd;
            let val = this.value;
            
            let spaces = "";
            if (gameState.mode === 'zh') {
                spaces = "　　"; // 中文: 2個全形空格
            } else {
                spaces = "     "; // 英文: 5個半形空格
            }
            
            this.value = val.substring(0, start) + spaces + val.substring(end);
            this.selectionStart = this.selectionEnd = start + spaces.length;
            handleTyping();
        }
    });
    
    inputBox.addEventListener('compositionstart', () => {
        gameState.isComposing = true;
    });

    inputBox.addEventListener('compositionend', () => {
        gameState.isComposing = false;
        if (!gameState.isPlaying) return;
        handleTyping();
    });

    inputBox.addEventListener('input', () => {
        if (!gameState.isPlaying) return;
        // 中文注音/拼音組字過程中暫緩紅字判定，避免初學者畫面狂閃紅字
        if (gameState.isComposing) return;
        handleTyping();
    });
}

// 安全地 escape HTML 特殊字元
function escapeHtml(text) {
    if (!text) return "";
    return text
         .replace(/&/g, "&amp;")
         .replace(/</g, "&lt;")
         .replace(/>/g, "&gt;")
         .replace(/"/g, "&quot;")
         .replace(/'/g, "&#039;");
}

/* ==========================================
   Damerau-Levenshtein 鄰字交換演算法 (中文全局)
   ========================================== */
function alignChineseGlobal(source, input) {
    let M = source.length;
    let N = input.length;
    
    // 建立 DP 矩陣
    let dp = Array(M + 1).fill(null).map(() => Array(N + 1).fill(0));
    for (let i = 0; i <= M; i++) dp[i][0] = i;
    for (let j = 0; j <= N; j++) dp[0][j] = j;
    
    for (let i = 1; i <= M; i++) {
        for (let j = 1; j <= N; j++) {
            let cost = (source[i-1] === input[j-1]) ? 0 : 1;
            dp[i][j] = Math.min(
                dp[i-1][j] + 1,       // Deletion (漏打)
                dp[i][j-1] + 1,       // Insertion (多打)
                dp[i-1][j-1] + cost   // Substitution (錯打)
            );
            
            // Transposition (相鄰交換/顛倒)
            if (i > 1 && j > 1 && source[i-1] === input[j-2] && source[i-2] === input[j-1]) {
                dp[i][j] = Math.min(dp[i][j], dp[i-2][j-2] + 1);
            }
        }
    }
    
    // 半全局前綴對齊 (Semi-Global Prefix Alignment)：
    // 提前結束時，後方尚未輸入的原稿不應計為漏打錯誤；尋找令 dp[i][N] 最小的最短原稿前綴 bestI
    let bestI = 0;
    let bestScore = Infinity;
    for (let k = 0; k <= M; k++) {
        if (dp[k][N] < bestScore) {
            bestScore = dp[k][N];
            bestI = k;
        }
    }

    // 從 (bestI, N) 回溯重建實際已打區段的最佳對齊路徑
    let i = bestI, j = N;
    let path = [];
    
    while (i > 0 || j > 0) {
        let score = dp[i][j];

        // 精準比對：必須同時滿足字元相同且符合 DP 最佳路徑，避免誤跳到錯誤位置
        if (i > 0 && j > 0 && source[i-1] === input[j-1] && score === dp[i-1][j-1]) {
            path.push({ type: 'match', srcChar: source[i-1], inpChar: input[j-1] });
            i--;
            j--;
            continue;
        }

        // 顛倒字
        if (i > 1 && j > 1 && source[i-1] === input[j-2] && source[i-2] === input[j-1] && score === dp[i-2][j-2] + 1) {
            path.push({ type: 'trans', srcChar: source[i-2] + source[i-1], inpChar: input[j-2] + input[j-1] });
            i -= 2;
            j -= 2;
            continue;
        }

        // 錯打字 (Substitution)
        if (i > 0 && j > 0 && score === dp[i-1][j-1] + 1) {
            path.push({ type: 'sub', srcChar: source[i-1], inpChar: input[j-1] });
            i--;
            j--;
            continue;
        }

        // 漏打字 (Deletion)
        if (i > 0 && score === dp[i-1][j] + 1) {
            path.push({ type: 'del', srcChar: source[i-1], inpChar: "" });
            i--;
            continue;
        }

        // 多打字 (Insertion)
        if (j > 0 && score === dp[i][j-1] + 1) {
            path.push({ type: 'ins', srcChar: "", inpChar: input[j-1] });
            j--;
            continue;
        }

        // Fallback
        if (i > 0) {
            path.push({ type: 'del', srcChar: source[i-1], inpChar: "" });
            i--;
        } else if (j > 0) {
            path.push({ type: 'ins', srcChar: "", inpChar: input[j-1] });
            j--;
        }
    }
    
    path.reverse();

    // 將末端連續未輸入的 del 轉為 untyped，並把 bestI 之後剩餘未打到的原稿全部標為 untyped
    let k = path.length - 1;
    while (k >= 0 && path[k].type === 'del') {
        path[k].type = 'untyped';
        k--;
    }
    for (let rem = bestI; rem < M; rem++) {
        path.push({ type: 'untyped', srcChar: source[rem], inpChar: "" });
    }
    
    return path;
}

/* ==========================================
   LCS 單字級對齊演算法 (英文)
   ========================================== */
function alignEnglishWords(sourceText, inputText) {
    let sourceWords = sourceText.match(/\S+\s*/g) || [];
    let inputWords = inputText.match(/\S+\s*/g) || [];
    
    let M = sourceWords.length;
    let N = inputWords.length;
    
    let dp = Array(M + 1).fill(null).map(() => Array(N + 1).fill(0));
    for (let i = 0; i <= M; i++) dp[i][0] = i;
    for (let j = 0; j <= N; j++) dp[0][j] = j;
    
    for (let i = 1; i <= M; i++) {
        for (let j = 1; j <= N; j++) {
            let cost = (sourceWords[i-1].trim() === inputWords[j-1].trim()) ? 0 : 1;
            dp[i][j] = Math.min(
                dp[i-1][j] + 1,       // Deletion
                dp[i][j-1] + 1,       // Insertion
                dp[i-1][j-1] + cost   // Substitution
            );
        }
    }
    
    // 半全局前綴對齊：尋找令 dp[i][N] 最小的最短原稿單字前綴 bestI，避免提前結束被誤判大量漏字
    let bestI = 0;
    let bestScore = Infinity;
    for (let k = 0; k <= M; k++) {
        if (dp[k][N] < bestScore) {
            bestScore = dp[k][N];
            bestI = k;
        }
    }

    let i = bestI, j = N;
    let path = [];
    
    while (i > 0 || j > 0) {
        let score = dp[i][j];
        if (i > 0 && j > 0 && sourceWords[i-1].trim() === inputWords[j-1].trim() && score === dp[i-1][j-1]) {
            path.push({ type: 'match', word: sourceWords[i-1] });
            i--;
            j--;
        } else if (i > 0 && j > 0 && score === dp[i-1][j-1] + 1) {
            path.push({ type: 'sub', orig: sourceWords[i-1], input: inputWords[j-1] });
            i--;
            j--;
        } else if (i > 0 && score === dp[i-1][j] + 1) {
            path.push({ type: 'del', word: sourceWords[i-1] });
            i--;
        } else if (j > 0 && score === dp[i][j-1] + 1) {
            path.push({ type: 'ins', word: inputWords[j-1] });
            j--;
        } else {
            if (i > 0) {
                path.push({ type: 'del', word: sourceWords[i-1] });
                i--;
            } else if (j > 0) {
                path.push({ type: 'ins', word: inputWords[j-1] });
                j--;
            }
        }
    }
    
    path.reverse();
    
    // 將末端連續未輸入的 del 標記為 untyped，並補上 bestI 之後未輸入的原稿單字
    let k = path.length - 1;
    while (k >= 0 && path[k].type === 'del') {
        path[k].type = 'untyped';
        k--;
    }
    for (let rem = bestI; rem < M; rem++) {
        path.push({ type: 'untyped', word: sourceWords[rem] });
    }
    
    let errors = 0;
    let alignedHtml = "";
    path.forEach(item => {
        if (item.type === 'match') {
            alignedHtml += `<span class="char-match">${escapeHtml(item.word)}</span>`;
        } else if (item.type === 'sub') {
            alignedHtml += `<span class="char-sub" title="原稿: ${escapeHtml(item.orig)}">${escapeHtml(item.input)}</span>`;
            errors++;
        } else if (item.type === 'ins') {
            alignedHtml += `<span class="char-ins">${escapeHtml(item.word)}</span>`;
            errors++;
        } else if (item.type === 'del') {
            alignedHtml += `<span class="char-del">${escapeHtml(item.word)}</span>`;
            errors++;
        } else if (item.type === 'untyped') {
            alignedHtml += `<span class="char-untyped">${escapeHtml(item.word)}</span>`;
        }
    });
    
    return {
        errors: errors,
        alignedHtml: alignedHtml
    };
}

/* ==========================================
   計算成績並顯示結果 Modal
   ========================================== */
function calculateAndShowResults() {
    // 隱藏打字區與狀態列，回到初始
    document.getElementById('typing-area').classList.add('hidden');
    document.getElementById('status-section').classList.add('hidden');
    document.getElementById('settings-section').classList.remove('hidden');
    
    // 計算測驗實際時間 (毫秒級，確保提前結束也能精準計算每分鐘打字速度)
    let timeElapsedSec = gameState.startTimestamp
        ? Math.min(gameState.totalTime, (Date.now() - gameState.startTimestamp) / 1000)
        : (gameState.totalTime - gameState.timeLeft);
    if (timeElapsedSec < 1) timeElapsedSec = 1;
    let timeElapsedMin = timeElapsedSec / 60;
    
    document.getElementById('res-duration').textContent = `${timeElapsedMin.toFixed(2)} 分鐘（實際 ${Math.round(timeElapsedSec)} 秒）`;
    document.getElementById('res-book-name').textContent = gameState.bookName;
    
    const compareBox = document.getElementById('compare-result-box');
    compareBox.innerHTML = '';
    
    const inputBox = document.getElementById('typing-input-box');
    let finalInputText = normalizeBeginnerInput(inputBox.value);
    
    if (gameState.mode === 'zh') {
        // 中文結算
        document.getElementById('result-zh').classList.remove('hidden');
        document.getElementById('result-en').classList.add('hidden');
        
        // 1. 全局對齊比對
        let globalPath = alignChineseGlobal(gameState.bookContent, finalInputText);
        
        // 2. 依照原稿每一列 (\n) 將對齊路徑切分成各列的統計
        let sourceLines = gameState.bookContent.split('\n');
        
        // 統計各列結果的容器
        let linesResults = [];
        let currentLinePath = [];
        let lineIdx = 0;
        
        globalPath.forEach(node => {
            currentLinePath.push(node);
            
            if (node.srcChar.includes('\n')) {
                linesResults.push(analyzeLinePath(currentLinePath, sourceLines[lineIdx] ? sourceLines[lineIdx].length : 0));
                currentLinePath = [];
                lineIdx++;
            }
        });
        
        if (currentLinePath.length > 0 || linesResults.length === 0) {
            linesResults.push(analyzeLinePath(currentLinePath, sourceLines[lineIdx] ? sourceLines[lineIdx].length : 0));
        }
        
        // 3. 匯總各列結果
        let totalOrigChars = 0;
        let totalTestedChars = 0;
        let totalMatched = 0;
        let totalErrors = 0;
        let totalSub = 0;
        let totalIns = 0;
        let totalDel = 0;
        let totalTrans = 0;
        let sumNetChars = 0; // 淨字數之總和
        let combinedHtml = "";
        
        linesResults.forEach((res, idx) => {
            let net = Math.max(0, res.matched - res.errors * 0.5);
            sumNetChars += net;
            
            totalOrigChars += res.sourceLength;
            totalTestedChars += res.testedSourceChars;
            totalMatched += res.matched;
            totalErrors += res.errors;
            totalSub += res.sub;
            totalIns += res.ins;
            totalDel += res.del;
            totalTrans += res.trans;
            
            combinedHtml += `<div class="zh-aligned-line">[列 ${idx+1}] ${res.alignedHtml}</div>`;
        });
        
        compareBox.innerHTML = combinedHtml;
        
        // 錯誤率 = 總錯誤次數 ÷ 學生時限內實際涵蓋應打字數 (而非全文章字數)
        let pureTestedCharsLength = totalTestedChars;
        if (pureTestedCharsLength === 0) pureTestedCharsLength = 1;
        
        let errRate = totalErrors / pureTestedCharsLength;
        let isPass = (totalTestedChars > 0) && (errRate < 0.1); // 錯誤率 < 10% 且至少有輸入字數
        
        // 每分鐘平均字數 = 每列淨字數之總和 ÷ 測驗時間 (分鐘)
        let avgSpeed = sumNetChars / timeElapsedMin;
        if (isNaN(avgSpeed) || !isFinite(avgSpeed)) {
            avgSpeed = 0.0;
        }
        
        // 渲染統計結果
        document.getElementById('res-zh-speed').textContent = avgSpeed.toFixed(1);
        document.getElementById('res-zh-err-rate').textContent = (errRate * 100).toFixed(1) + "%";
        
        const statusEl = document.getElementById('res-zh-status');
        if (isPass) {
            statusEl.textContent = "合格";
            statusEl.className = "card-unit badge-success";
        } else {
            statusEl.textContent = (totalTestedChars === 0) ? "未開始打字" : "不予計算 (錯誤率 ≧ 10%)";
            statusEl.className = "card-unit badge-fail";
        }
        
        document.getElementById('res-zh-chars').textContent = `${totalTestedChars} / ${totalMatched}`;
        document.getElementById('res-zh-errors').textContent = `${totalErrors} (${(totalErrors * 0.5).toFixed(1)})`;
        
        // 錯誤類型細項
        document.getElementById('break-sub').textContent = totalSub;
        document.getElementById('break-ins').textContent = totalIns;
        document.getElementById('break-del').textContent = totalDel;
        document.getElementById('break-trans').textContent = totalTrans;

        saveProgressHistory('zh', Number(avgSpeed.toFixed(1)), Number((errRate * 100).toFixed(1)), gameState.bookName);
        
    } else {
        // 英文結算
        document.getElementById('result-zh').classList.add('hidden');
        document.getElementById('result-en').classList.remove('hidden');
        
        let res = alignEnglishWords(gameState.bookContent, finalInputText);
        compareBox.innerHTML = res.alignedHtml;
        
        let totalKeys = finalInputText.length;
        // 新手模式每錯扣 5 擊 (1 單字)，避免提前結束或只錯 1 字就把 WPM 扣到 0；關閉新手模式時維持 TQC 每錯扣 50 擊
        let penaltyPerErr = gameState.beginnerMode ? 5 : 50;
        let penalty = res.errors * penaltyPerErr;
        
        // WPM = (總擊數 - 扣除擊數) / 5 / 測驗時間
        let wpm = ((totalKeys - penalty) / 5) / timeElapsedMin;
        if (isNaN(wpm) || !isFinite(wpm) || wpm < 0) {
            wpm = 0.0;
        }
        
        document.getElementById('res-en-wpm').textContent = wpm.toFixed(1);
        document.getElementById('res-en-keys').textContent = totalKeys;
        document.getElementById('res-en-errors').textContent = res.errors;
        document.getElementById('res-en-penalty').textContent = `${penalty} (${gameState.beginnerMode ? '新手×5' : '檢定×50'})`;

        saveProgressHistory('en', Number(wpm.toFixed(1)), res.errors, gameState.bookName);
    }
    
    // 顯示 Modal
    document.getElementById('result-modal').classList.remove('hidden');
}

// 輔助函數：分析單列的對齊路徑，計算該列的統計指標與生成高亮 HTML
function analyzeLinePath(linePath, sourceLength) {
    let matched = 0;
    let sub = 0;
    let ins = 0;
    let del = 0;
    let trans = 0;
    let untyped = 0;
    let alignedHtml = "";
    
    linePath.forEach(node => {
        // 忽略單獨的 \n 節點以求精確字數統計
        let isSrcNewline = node.srcChar === '\n';
        let isInpNewline = node.inpChar === '\n';
        
        if (node.type === 'match') {
            if (!isSrcNewline) {
                alignedHtml += `<span class="char-match">${escapeHtml(node.srcChar)}</span>`;
                matched++;
            } else {
                alignedHtml += `<span class="char-match char-newline">\n</span>`;
            }
        } else if (node.type === 'sub') {
            if (!isSrcNewline && !isInpNewline) {
                alignedHtml += `<span class="char-sub" title="原稿: ${escapeHtml(node.srcChar)}">${escapeHtml(node.inpChar)}</span>`;
                sub++;
            } else if (isSrcNewline) {
                alignedHtml += `<span class="char-sub char-newline" title="原稿: 換行">${escapeHtml(node.inpChar)}</span>`;
                sub++;
            } else {
                alignedHtml += `<span class="char-sub" title="原稿: ${escapeHtml(node.srcChar)}">↵</span>`;
                sub++;
            }
        } else if (node.type === 'ins') {
            if (!isInpNewline) {
                alignedHtml += `<span class="char-ins">${escapeHtml(node.inpChar)}</span>`;
                ins++;
            } else {
                alignedHtml += `<span class="char-ins">↵</span>`;
                ins++;
            }
        } else if (node.type === 'del') {
            if (!isSrcNewline) {
                alignedHtml += `<span class="char-del">${escapeHtml(node.srcChar)}</span>`;
                del++;
            } else {
                alignedHtml += `<span class="char-del char-newline">\n</span>`;
                del++; // 漏打換行符也計入漏打字
            }
        } else if (node.type === 'trans') {
            alignedHtml += `<span class="char-trans">${escapeHtml(node.inpChar)}</span>`;
            trans++;
            matched += 2; // 這兩個字都對，只是顛倒，算正確字 2 個
        } else if (node.type === 'untyped') {
            if (!isSrcNewline) {
                alignedHtml += `<span class="char-untyped">${escapeHtml(node.srcChar)}</span>`;
                untyped++;
            } else {
                alignedHtml += `<span class="char-untyped char-newline">\n</span>`;
            }
        }
    });
    
    let errors = sub + ins + del + trans;
    let testedSourceChars = matched + sub + del + (trans * 2);
    
    return {
        sourceLength: sourceLength,
        testedSourceChars: testedSourceChars,
        errors: errors,
        matched: matched,
        sub: sub,
        ins: ins,
        del: del,
        trans: trans,
        untyped: untyped,
        alignedHtml: alignedHtml
    };
}

// 關閉結算 Modal
function closeResultModal() {
    document.getElementById('result-modal').classList.add('hidden');
    renderPreview(); // 重置顯示區
}

/* ==========================================
   零基礎新手友善輔助：免縮排、寬容標點、虛擬鍵盤指法、歷史紀錄
   ========================================== */
function getEffectiveBookContent(rawText, mode) {
    if (!rawText) return '';
    if (!gameState.beginnerMode) return rawText;
    // 新手模式：自動移除每一行開頭的全形/半形縮排空白，避免初學者因為沒按 Tab 卡死第一字
    return rawText
        .split('\n')
        .map(line => line.replace(/^[ \u3000]+/, ''))
        .join('\n');
}

function normalizeBeginnerInput(text) {
    if (!gameState.beginnerMode || gameState.mode !== 'zh' || !text) return text;
    // 中文新手模式：允許半形標點自動對應常見全形標點，降低標點挫折感
    const map = {
        ',': '，',
        '.': '。',
        '?': '？',
        '!': '！',
        ':': '：',
        ';': '；',
        '(': '（',
        ')': '）'
    };
    return text.replace(/[,.\?!:;\(\)]/g, ch => map[ch] || ch);
}

function onBeginnerToggle() {
    const chk = document.getElementById('chk-beginner-mode');
    gameState.beginnerMode = chk ? chk.checked : true;
    if (!gameState.isPlaying) {
        gameState.bookContent = getEffectiveBookContent(gameState.rawBookContent, gameState.mode);
        renderPreview();
    }
}

function toggleVirtualKeyboard() {
    const chk = document.getElementById('chk-show-keyboard');
    const helper = document.getElementById('keyboard-helper');
    gameState.showKeyboard = chk ? chk.checked : true;
    if (helper) {
        helper.classList.toggle('hidden', !gameState.showKeyboard);
    }
}

const KB_ROWS = [
    [
        { k: '1', b: 'ㄅ', f: 'f-lp', fn: '左手小指' },
        { k: '2', b: 'ㄉ', f: 'f-lr', fn: '左手無名指' },
        { k: '3', b: 'ˇ', f: 'f-lm', fn: '左手中指' },
        { k: '4', b: 'ˋ', f: 'f-li', fn: '左手食指' },
        { k: '5', b: 'ㄓ', f: 'f-li', fn: '左手食指' },
        { k: '6', b: 'ˊ', f: 'f-ri', fn: '右手食指' },
        { k: '7', b: '˙', f: 'f-ri', fn: '右手食指' },
        { k: '8', b: 'ㄚ', f: 'f-rm', fn: '右手中指' },
        { k: '9', b: 'ㄞ', f: 'f-rr', fn: '右手無名指' },
        { k: '0', b: 'ㄢ', f: 'f-rp', fn: '右手小指' },
        { k: '-', b: 'ㄦ', f: 'f-rp', fn: '右手小指' }
    ],
    [
        { k: 'q', b: 'ㄆ', f: 'f-lp', fn: '左手小指' },
        { k: 'w', b: 'ㄊ', f: 'f-lr', fn: '左手無名指' },
        { k: 'e', b: 'ㄍ', f: 'f-lm', fn: '左手中指' },
        { k: 'r', b: 'ㄐ', f: 'f-li', fn: '左手食指' },
        { k: 't', b: 'ㄔ', f: 'f-li', fn: '左手食指' },
        { k: 'y', b: 'ㄗ', f: 'f-ri', fn: '右手食指' },
        { k: 'u', b: 'ㄧ', f: 'f-ri', fn: '右手食指' },
        { k: 'i', b: 'ㄛ', f: 'f-rm', fn: '右手中指' },
        { k: 'o', b: 'ㄟ', f: 'f-rr', fn: '右手無名指' },
        { k: 'p', b: 'ㄣ', f: 'f-rp', fn: '右手小指' }
    ],
    [
        { k: 'a', b: 'ㄇ', f: 'f-lp', fn: '左手小指' },
        { k: 's', b: 'ㄋ', f: 'f-lr', fn: '左手無名指' },
        { k: 'd', b: 'ㄎ', f: 'f-lm', fn: '左手中指' },
        { k: 'f', b: 'ㄑ', f: 'f-li', fn: '左手食指(定位鍵)', home: true },
        { k: 'g', b: 'ㄕ', f: 'f-li', fn: '左手食指' },
        { k: 'h', b: 'ㄘ', f: 'f-ri', fn: '右手食指' },
        { k: 'j', b: 'ㄨ', f: 'f-ri', fn: '右手食指(定位鍵)', home: true },
        { k: 'k', b: 'ㄜ', f: 'f-rm', fn: '右手中指' },
        { k: 'l', b: 'ㄠ', f: 'f-rr', fn: '右手無名指' },
        { k: ';', b: 'ㄤ', f: 'f-rp', fn: '右手小指' },
        { k: "'", b: '、', f: 'f-rp', fn: '右手小指' }
    ],
    [
        { k: 'z', b: 'ㄈ', f: 'f-lp', fn: '左手小指' },
        { k: 'x', b: 'ㄌ', f: 'f-lr', fn: '左手無名指' },
        { k: 'c', b: 'ㄏ', f: 'f-lm', fn: '左手中指' },
        { k: 'v', b: 'ㄒ', f: 'f-li', fn: '左手食指' },
        { k: 'b', b: 'ㄖ', f: 'f-li', fn: '左手食指' },
        { k: 'n', b: 'ㄙ', f: 'f-ri', fn: '右手食指' },
        { k: 'm', b: 'ㄩ', f: 'f-ri', fn: '右手食指' },
        { k: ',', b: 'ㄝ', f: 'f-rm', fn: '右手中指' },
        { k: '.', b: 'ㄡ', f: 'f-rr', fn: '右手無名指' },
        { k: '/', b: 'ㄥ', f: 'f-rp', fn: '右手小指' }
    ],
    [
        { k: ' ', b: '空白鍵 / 一聲', f: '', fn: '雙手大拇指', space: true },
        { k: '\n', b: 'Enter 換行', f: 'f-rp', fn: '右手小指' }
    ]
];

const KB_LOOKUP = {};
KB_ROWS.forEach(row => row.forEach(item => { KB_LOOKUP[item.k] = item; }));

function renderVirtualKeyboard() {
    const container = document.getElementById('virtual-keyboard');
    if (!container) return;
    container.innerHTML = '';

    KB_ROWS.forEach(row => {
        const rowDiv = document.createElement('div');
        rowDiv.className = 'kb-row';
        row.forEach(item => {
            const keyEl = document.createElement('div');
            keyEl.className = 'kb-key' + (item.f ? ' ' + item.f : '') + (item.home ? ' kb-home' : '') + (item.space ? ' kb-space' : '');
            keyEl.dataset.key = item.k;
            const mainLabel = item.k === ' ' ? 'SPACE' : (item.k === '\n' ? '↵' : item.k.toUpperCase());
            keyEl.innerHTML = `<span>${mainLabel}</span><small>${item.b}</small>`;
            rowDiv.appendChild(keyEl);
        });
        container.appendChild(rowDiv);
    });
}

function updateKeyboardHighlight(nextChar) {
    const hintEl = document.getElementById('finger-hint');
    document.querySelectorAll('#virtual-keyboard .kb-target').forEach(el => el.classList.remove('kb-target'));

    if (!nextChar) {
        if (hintEl) hintEl.innerHTML = '🎉 已抵達文章結尾！做得太棒了！';
        return;
    }

    // 對應中文標點鍵位提示
    const zhPunctKeyMap = {
        '，': { key: ',', tip: '按 Ctrl+Alt+,（新手模式直接打半形 , 也可過關！）' },
        '。': { key: '.', tip: '按 Ctrl+Alt+.（新手模式直接打半形 . 也可過關！）' },
        '、': { key: "'", tip: "按 Ctrl+Alt+' 打出頓號「、」" },
        '？': { key: '/', tip: '按 Ctrl+Alt+/（新手模式直接打 ? 也可過關！）' },
        '！': { key: '1', tip: '按 Shift+1 或用中文標點（新手模式直接打 ! 也可過關！）' },
        '：': { key: ';', tip: '按 Shift+;（新手模式直接打 : 也可過關！）' },
        '；': { key: ';', tip: '按 Ctrl+Alt+;（新手模式直接打 ; 也可過關！）' }
    };

    let targetKey = nextChar.toLowerCase();
    let extraTip = '';

    if (nextChar === '\n') {
        targetKey = '\n';
        extraTip = '請用【右手小指】按 <b>Enter ↵</b> 換行';
    } else if (nextChar === ' ' || nextChar === '\u3000') {
        targetKey = ' ';
        extraTip = nextChar === '\u3000'
            ? '這是段落全形縮排，請按 <b>Tab</b> 鍵一次補齊！'
            : '請用【大拇指】按 <b>空白鍵 SPACE</b>';
    } else if (zhPunctKeyMap[nextChar]) {
        targetKey = zhPunctKeyMap[nextChar].key;
        extraTip = `下一個符號是「<b>${nextChar}</b>」：${zhPunctKeyMap[nextChar].tip}`;
    } else if (gameState.mode === 'en') {
        const isUpper = nextChar >= 'A' && nextChar <= 'Z';
        const shiftMap = { '!': '1', '?': '/', ':': ';', '"': "'", '(': '9', ')': '0' };
        if (shiftMap[nextChar]) targetKey = shiftMap[nextChar];
        const info = KB_LOOKUP[targetKey];
        if (info) {
            extraTip = `下一個字元「<b>${escapeHtml(nextChar)}</b>」：用【<b>${info.fn}</b>】按 <b>${targetKey.toUpperCase()}</b>${isUpper ? '（另一手按住 Shift）' : ''}`;
        }
    } else {
        extraTip = `下一個中文字：「<b>${escapeHtml(nextChar)}</b>」— 請照注音鍵盤上方對照輸入（組字完成按 Enter 送出）`;
    }

    const keyNode = Array.from(document.querySelectorAll('#virtual-keyboard .kb-key')).find(el => el.dataset.key === targetKey);
    if (keyNode) keyNode.classList.add('kb-target');
    if (hintEl && extraTip) hintEl.innerHTML = '👆 ' + extraTip;
}

function saveProgressHistory(mode, speed, errMetric, bookName) {
    try {
        const list = JSON.parse(localStorage.getItem('typequest_history') || '[]');
        list.unshift({
            mode,
            speed,
            errMetric,
            bookName,
            at: new Date().toLocaleDateString('zh-TW')
        });
        localStorage.setItem('typequest_history', JSON.stringify(list.slice(0, 20)));
        renderProgressSummary();
    } catch (e) {
        // 忽略無痕模式 localStorage 寫入限制
    }
}

function renderProgressSummary() {
    const el = document.getElementById('history-summary');
    if (!el) return;
    try {
        const list = JSON.parse(localStorage.getItem('typequest_history') || '[]');
        if (!list.length) {
            el.textContent = '📈 最近練習紀錄：尚無紀錄（完成一次即自動記錄進步）';
            return;
        }
        const last = list[0];
        const bestSameMode = list.filter(x => x.mode === last.mode).reduce((m, x) => Math.max(m, x.speed), 0);
        const unit = last.mode === 'zh' ? '字/分' : 'WPM';
        el.textContent = `📈 上次：${last.speed} ${unit} ｜ 歷史最佳：${bestSameMode} ${unit}（共練 ${list.length} 次）`;
    } catch (e) {
        el.textContent = '📈 練習紀錄功能就緒';
    }
}
