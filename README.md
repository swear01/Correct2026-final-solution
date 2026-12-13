# 考試 AI 助手

在「最後 30 分鐘開放網路與 AI」的考試中，用手機拍題目、多家 AI 同時作答並自動比對答案的網頁 App。

- **純靜態網頁，沒有後端**：GitHub Pages 就能跑，可以「加到主畫面」當 App 用（PWA）。
- **自帶 API key**：key 只存在你自己的瀏覽器，請求直接從裝置送到 AI 供應商。
- **核對自己寫的答案**：前兩個小時不能用 AI，答案卷上已經寫了一部分。開放 AI 之後，切到「✍️ 我寫的答案」拍答案卷，App 會逐題比對你寫的和 AI 的答案，可能錯的排最上面，沒寫的直接附上 AI 答案讓你抄。
- **多家 AI 交叉比對**：Claude / GPT / Gemini / DeepSeek（官方或 OpenCode 中轉）可以同時跑，每題自動並排，一致的是綠色、不一致的是黃色。
- **手機拍照、電腦看答案**：Android App 會在手機上開一個只讀的網頁伺服器，電腦連上手機熱點、輸入 PIN 就能看答案。API key 只存在手機裡，不經過任何第三方。
- 全部程式碼就是幾個小檔案（`index.html`、`app.js`、`render.js`、`viewer.*`，加上 Android 外殼），方便自己稽核。

## 使用流程

1. 考前：打開網頁 → ⚙️ 設定 → 填 API key → 每家按「測試連線」。填學號，第 3–7 題的 N、a、b、c、d 會在本機算好。
   - 換裝置（例如從網頁版搬到 Android App）：⚙️ 設定 →「匯入 / 匯出設定」。匯出可以選含不含 key；匯入時檔案裡有 key 就一起寫進來。網頁版存成 .json 檔，App 裡是複製到剪貼簿，到另一邊貼上匯入。含 key 的檔案等於密碼，用完就刪。
2. 開放 AI 的時間一到（例如 11:30）：在「📷 拍照」分頁對每一頁按快門。每拍一張就自動送出作答，不用等全部拍完。
3. 到「📝 答案」分頁抄答案。黃色的題號代表各家 AI 答案不一致，要自己判斷，或用最下面的「追問」重問。
4. 點縮圖可以放大檢查照片清不清楚；拍糊了就重拍，或在放大畫面按「🔁 重新作答」。

### 核對已經寫好的答案（最後 30 分鐘抄不完時）

30 分鐘不夠把 100 多題全部重抄一遍，比較有效率的做法是只改「錯的」和「沒寫的」：

1. 先在「📄 題目卷」模式把題目每一頁拍完，各家 AI 開始作答。
2. 切到「✍️ 我寫的答案」，拍你已經寫了答案的頁面。這種照片只送給一家 AI 做手寫辨識，逐題抄出你寫了什麼。
3. 「📝 答案」分頁會出現核對卡，排序如下，題目卷的答案陸續回來時會自動更新：
   - ❌ 你寫的和 AI 不一樣，最可能要改。
   - ⚠️ 各家 AI 意見分歧，其中有一家和你相同。
   - ⬜ 你沒寫，旁邊直接附 AI 的答案。
   - ✓ 和 AI 一致。
4. 對 ❌⚠️ 的題目，按「🤖 請 AI 重解」，各家 AI 會針對這幾題重新計算，並判斷你對還是 AI 對。電腦上也可以按這個按鈕。

比對時會容忍格式差異（`1/2` = `0.5`、`0.4985` = `0.49850`、全形或半形、`ε`），但不接受位數不夠的答案（`0.5` ≠ `0.4985`）。第 3–7 題的個人參數由程式從學號直接算出，不靠 AI。

### 考場狀況的處理

- 網路斷線、API 過載（429/5xx）：自動重試 3 次，每次間隔 3 秒、6 秒。
- 重試也不會好的錯誤（key 錯、模型在你的方案沒有額度、每日額度用完）：直接顯示錯誤，不重試，免得把免費額度浪費掉。
- 某家 AI 卡住：超過 100 秒沒有任何輸出就中止重送，不會一直轉圈。
- 歪斜、旋轉、陰影、手寫筆跡：prompt 已經要求以印刷的題目為準、忽略手寫。
- 大張的 A3、橫拍：程式會自動切成兩塊重疊的圖片，小字比較清楚。
- 頁面重新整理或不小心關掉：照片和答案都存在這台裝置，不會遺失。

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

## 部署（自動）

每次 push 到 `main`，GitHub Actions（`.github/workflows/release.yml`）會自動：

0. 跑測試，沒過就不部署、也不發 APK：
   - 語法檢查。
   - 用一般的 JVM 跑手機上的 `LocalServer.java`，測 PIN、long-poll、指令轉送和鎖定。
   - 用 Playwright 加假的 AI API 跑整個流程，包括拍題目、比對、429/529 重試、拍答案卷、核對、重解，以及電腦端畫面。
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
- **網頁版只建議練習用**：瀏覽器用「origin」（協定 + 網域）隔離資料，路徑不算。所以 `swear01.github.io` 底下所有 GitHub Pages 專案共用同一份 `localStorage`，彼此讀得到對方存的 key。在 `github.io` 上，網頁版預設**不記住** key（關掉分頁就清掉），設定頁也會顯示警告。
- 頁面設了 Content-Security-Policy，只能連到這幾家 AI 的 API。就算被注入程式碼，也沒辦法把 key 送到別的網站。
- 電腦的瀏覽器擴充功能如果有「讀取所有網站」的權限，也讀得到網頁版存的 key。

## 供應商比較（2026-12 查的資料，模型 ID 可以在設定裡改）

| | 預設模型 | 優點 | 缺點 |
|---|---|---|---|
| **Claude** | `claude-opus-5-5` | 數學推導和證明穩；Fast mode 輸出快約 2.5 倍；可以開 Python 驗算數值題（density evolution、Zech table、有限體） | Fast mode 價格是兩倍 |
| **GPT** | `gpt-6.1-terra` | OpenAI 文件寫它擅長快速的視覺推理；適合當第二意見 | 最難的題目可以改用 `gpt-6.3-astra`，但比較慢 |
| **Gemini** | `gemini-4-neon` | 文件寫它是前沿等級、完成速度快；AI Studio key（`AIza…`）和 Vertex AI key 都能用，設定裡的「端點」預設自動判斷 | 這版程式沒有設定思考深度。AI Studio 的**免費層不能用** `gemini-4-neon`（一定回 429 `limit: 0`），請改 `gemini-4-hydrogen` 或改用 Vertex key。Vertex 沒有 `gemini-flash-latest` 這類別名（會 404），要寫具體版本 |
| **DeepSeek** | `deepseek-flash` | 便宜；V4.1 Flash 支援圖片 | 讀圖和難題的能力可能比較弱，建議只當額外參考 |
| **DeepSeek (OpenCode)** | `deepseek-v4.1-flash` | 用 OpenCode console 的 key，不用官方 DeepSeek 帳號；支援圖片 | **只能在 Android App 用**：OpenCode 沒開 CORS，網頁版瀏覽器會擋。`deepseek-v4-pro` 比較強但不收圖片，`deepseek-v4.1-flash-free` 只限 OpenCode 自己的程式使用 |

**建議設定**：Claude（主力）加一家（GPT 或 Gemini）交叉比對。兩家一致的題目可以直接抄，不一致的才需要花時間看。三家以上會更貴，畫面也比較亂，速度上的好處不大。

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
