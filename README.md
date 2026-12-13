# 考試 AI 助手

在「最後 30 分鐘開放網路與 AI」的考試中，用手機拍題目、AI 作答、核對自己寫好的答案的網頁 App。

- **純靜態網頁，沒有後端**：GitHub Pages 就能跑；考試建議用 Android App。
- **自帶 API key**：key 只存在你的裝置，請求直接從裝置送到 AI 供應商。
- **不用選模式**：題目卷、答案卷直接拍，每張照片先由 AI 判斷是哪一種。
- **全卷共用資訊**：判斷卷別時順便讀出定義、記號、學號參數規則，附在之後每一頁的請求裡。
- **學號參數**：不管規則長怎樣（乘法、mod、數字和、查表…），AI 把規則寫成一小段程式，在手機上的沙盒精確執行，不靠 AI 心算；考卷有附範例就順便驗算。
- **程式驗算**：Claude、Gemini、GPT 用各自的雲端程式執行（GPT 走 Responses API，推理和工具可以同時開）；OpenCode 呼叫手機上的沙盒算數值。沙盒拿不到 key、不能連網，跑太久會被中止。
- **表格、矩陣、圖**：表格題用 Markdown 表格顯示；矩陣、分數用 LaTeX（KaTeX 轉成 MathML，不用網路）；畫圖題列出邊，再附一張 SVG 圖，點一下全螢幕。
- **一張總表**：答案依題號排好，拍幾張、拍幾次都合併在一起。看不清楚的題目會標「看不清楚」，再拍一張就好。
- **核對自己寫的答案**：拍到答案卷時，逐題比對你寫的和 AI 的答案（❌ 可能錯、⬜ 沒寫、✓ 一致）；錯的和沒寫的會自動照答案卷的格子與換行排好，可以直接照抄。
- **多把 key 輪流用**：勾選的 AI 輪流處理照片，某家失敗（額度用完、key 錯、過載）自動換下一家。
- **手機拍照、電腦看答案**：Android App 在手機上開一個只讀的網頁伺服器，電腦連手機熱點、輸入 PIN 就能看同一張總表。

## 使用流程

1. 考前：⚙️ 設定 → 填 API key → 按「測試連線」。在「📝 答案」填學號。
   - 換裝置：⚙️ 設定 →「匯入 / 匯出 / 清除」。匯出可以選含不含 key；匯入時檔案裡有 key 就一起寫進來。網頁版存成 .json 檔，App 裡是複製到剪貼簿。含 key 的檔案等於密碼，用完就刪。
2. 開放 AI 後：在「📷 拍照」對每一頁按快門，題目卷、答案卷都一樣拍。**先拍第 1 頁**（通常有學號參數規則和共用定義）。縮圖上會標 📄（題目卷）或 ✍️（答案卷）；判斷錯了就點縮圖改。
3. 到「📝 答案」照題號抄。拍過答案卷的話，❌ 和 ⬜ 那幾題旁邊就是照答案卷格式排好的答案；按「🤖 重算」可以讓 AI 針對 ❌ 的題目重新算一次，判斷誰對。
4. 想問別的就用最下面的「追問」。

比對時會容忍格式差異（`1/2` = `0.5`、`0.4985` = `0.49850`、全形或半形、`ε`），但不接受位數不夠的答案（`0.5` ≠ `0.4985`）。

### 考場狀況的處理

- 網路斷線、API 過載（429/5xx）：自動重試 3 次，每次間隔 3 秒、6 秒；還是不行就換下一家 AI。
- 重試也不會好的錯誤（key 錯、沒有額度）：不重試，直接換下一家，免得浪費額度。
- 某家 AI 卡住：超過 100 秒沒有任何輸出就中止重送。
- 歪斜、陰影、手寫筆跡：以印刷的題目為準；看不清楚就標「看不清楚」，多拍一張。
- 頁面重新整理或不小心關掉：照片和答案都存在這台裝置。

> ⚠️ 開放時間之前不要用手機拍照或連網，規則只允許在最後 30 分鐘使用這些裝置。

### 推薦用法：手機拍照、電腦看答案（Android App）

```
[手機 App] key 只存在這裡 ── 拍照、直接呼叫各家 AI
   └─ 手機熱點 ── [電腦瀏覽器] http://<手機 IP>:8080 + 6 位數 PIN → 只看答案
```

1. 考前：裝好 App（Releases 下載，或用 Obtainium），填 key 和學號。在電腦上先連一次手機熱點，存好密碼。
2. 11:30 開放後：開手機熱點，電腦會自動連上。
3. 在電腦打開 App「📝 答案」分頁最上面顯示的網址，輸入 PIN。
4. 用手機拍題目，答案會即時出現在電腦上。電腦上也可以按 🔁 重送，或在下面輸入追問，都會交給手機執行。

- 電腦拿不到任何 key，只拿得到答案。PIN 錯 10 次會鎖 60 秒。
- 一定要和手機在同一個網路。最穩的是手機熱點：不受學校 Wi-Fi 限制，學校 Wi-Fi 常常禁止裝置互連。熱點不行的話，可以用 USB 線接電腦、開「USB 網路共用」，網址一樣看 App 上顯示的。
- 熱點連不上時，手機本身也能顯示所有答案。
- 為什麼是 8080 不是 80：Android 一般 App 不能開 1024 以下的 port（要 root），所以用 8080。
- App 會在網址旁邊標「熱點 / Wi-Fi / USB」。電腦要連的是**標「熱點」的那個**。標「Wi-Fi」的是手機在學校 Wi-Fi 上的 IP，電腦連學校 Wi-Fi 通常連不到（學校網路會擋裝置互連）。
- 電腦出現 `ERR_NETWORK_CHANGED`：代表電腦的網路在載入途中切換了，例如剛換到手機熱點、Wi-Fi 在熱點和學校網路之間跳、或開著 VPN。關掉 VPN、在電腦上把學校 Wi-Fi 設成「不要自動連線」，只留手機熱點，再重新整理。

## 部署（自動）

每次 push 到 `main`，GitHub Actions（`.github/workflows/release.yml`）會自動：

0. 跑測試，沒過就不部署、也不發 APK：
   - 語法檢查。
   - 用一般的 JVM 跑手機上的 `LocalServer.java`，測 PIN、long-poll、指令轉送和鎖定。
   - 用 Playwright 加假的 AI API 跑整個流程，包括自動判斷卷別、學號參數、429/529 重試與換家、拍答案卷、核對、照答案卷格式整理、重算，以及電腦端畫面。
   - 用拋棄式金鑰編一次 APK。
1. 把網頁部署到 GitHub Pages：`https://swear01.github.io/Correct2026-final-solution/`
2. 建一個簽好章的 APK，發成 GitHub Release（`v1.<編號>`），可以用 [Obtainium](https://github.com/ImranR98/Obtainium) 自動更新。

第一次要手動設定一次：

- **Pages**：Settings → Pages → Source 選 **GitHub Actions**。
- **APK 簽章**：Settings → Secrets and variables → Actions，新增 `KEYSTORE_B64`（keystore 檔的 base64）和 `KEYSTORE_PASSWORD`。也可以在自己的電腦上用指令設定，執行後貼上值：`gh secret set KEYSTORE_B64 -R swear01/Correct2026-final-solution`。沒設的話會跳過 APK，網頁照常部署。每次都要用同一把金鑰，Android 才會接受更新，所以請備份 keystore。
- 設定好後到 Actions → Deploy & Release → Run workflow 重跑一次。

**Obtainium**：Add App → 貼上這個 repo 的網址 → 存檔。之後有新版本就會自動提示更新。

## API key 怎麼保護

- **考試請用 Android App**：key 存在 App 自己的沙盒，其他 App 和網站都讀不到；電腦端只拿得到答案。
- **網頁版只建議練習用**：瀏覽器用「origin」（協定 + 網域）隔離資料，路徑不算。所以 `swear01.github.io` 底下所有 GitHub Pages 專案共用同一份 `localStorage`，彼此讀得到對方存的 key。在 `github.io` 上設定頁會顯示警告。
- 頁面設了 Content-Security-Policy，只能連到這幾家 AI 的 API。就算被注入程式碼，也沒辦法把 key 送到別的網站。
- 電腦的瀏覽器擴充功能如果有「讀取所有網站」的權限，也讀得到網頁版存的 key。

## 供應商比較（2026-12 查的資料，模型 ID 可以在設定裡改）

| | 預設模型 | 優點 | 缺點 |
|---|---|---|---|
| **Claude** | `claude-opus-5-5` | 數學推導和證明穩；可以開 Python 驗算數值題（density evolution、Zech table、有限體） | — |
| **GPT** | `gpt-6.1-terra` | OpenAI 文件寫它擅長快速的視覺推理；適合當第二意見 | 最難的題目可以改用 `gpt-6.3-astra`，但比較慢 |
| **Gemini** | `gemini-4-neon` | 前沿等級；AI Studio key（`AIza…`）和 Vertex AI key 都能用，設定裡的「端點」預設自動判斷 | 這版程式沒有設定思考深度。AI Studio 的**免費層不能用** `gemini-4-neon`（一定回 429 `limit: 0`），請改 `gemini-4-hydrogen` 或改用 Vertex key。Vertex 沒有 `gemini-flash-latest` 這類別名（會 404），要寫具體版本 |
| **OpenCode** | `hy4-flash` | 用 OpenCode Go 訂閱的 key；`hy4-flash` 會讀圖、5 秒左右、單價最低（每百萬 token $0.07），Go 每月額度最高的一級。`deepseek-v4.1-flash` 也會讀圖（較慢） | **只能在 Android App 用**：OpenCode 沒開 CORS，網頁版瀏覽器會擋。OpenCode 文件寫 Go 是為 coding agent 設計、流量會監控濫用 |

**建議設定**：勾兩家以上，照片會輪流分給它們，一家額度用完或掛掉也不會停。

## 考試規則對照（以 1213 模擬考的規則為準）

- ✅ 最後 30 分鐘可以用網路與 AI（手機、平板、筆電）。
- ✅ 用自己的 API key，沒有共用帳號，對話紀錄別人看不到。
- ✅ 手機和電腦之間是你自己的熱點直連，不經過任何人或第三方服務。
- ❌ 不要把網址連同 key 傳給同學；每個人的 key 只存在自己的瀏覽器。

## Android APK

`android/` 是一個很小的 WebView 外殼（加上給電腦看答案用的 `LocalServer.java`），用的是同一份網頁檔案。整個 APK 大約 35 KB：沒有 androidx、沒有 Gradle 依賴，相機用系統的，介面就是網頁。CI 會自動建置；要在本機建置就執行 `android/build-apk.sh`。

## 測試

```bash
node tests/e2e.js                      # 假 API 的完整流程（需要 playwright）
javac --release 17 -d /tmp/jt $(find tests/java -name '*.java') android/app/src/main/java/tw/ecc/examai/LocalServer.java && java -cp /tmp/jt ServerTest .
```

**真模型讀圖測試**：先用模擬考 PDF 做出「考場照片」，然後用真的 API 跑一次完整流程。

- 照片模擬：A4 印刷偏移、光線不均、手的陰影、透視歪斜、模糊和手震，加上已經寫了一部分答案（故意寫錯幾題）的學生，以及題目卷上的鉛筆草稿。
- 報告內容：手寫辨識的正確率、AI 答案和參考答案的比對，以及故意寫錯的題目有沒有被抓出來。

```bash
python3 tests/sim/gen.py exam.pdf sim-out 1,4,5,6,9
ANTHROPIC_API_KEY=... node tests/readtest.js sim-out hard
```

## 授權

見 LICENSE
