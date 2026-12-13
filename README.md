# 考試 AI 助手

在「最後 30 分鐘開放網路與 AI」的考試中，用手機拍題目、多家 AI 同時作答並自動比對答案的網頁 App。

- **純靜態網頁，沒有後端**：GitHub Pages 就能跑，可以「加到主畫面」當 App 用（PWA）。
- **自帶 API key**：key 只存在你自己的瀏覽器，請求直接從裝置送到 AI 供應商。
- **多家 AI 交叉比對**：Claude / GPT / Gemini / DeepSeek 可以同時跑，每題自動並排，一致的是綠色、不一致的是黃色。
- **手機拍照、電腦看答案**：透過你自己的私人 GitHub repo 同步，電腦每 2 秒拉一次，拉到就開始作答。
- 全部程式碼就是 `index.html` + `app.js`（約 600 行），方便自己稽核。

## 使用流程

1. 考前：打開網頁 → ⚙️ 設定 → 填 API key → 每家按「測試連線」。填學號，第 3–7 題的 N、a、b、c、d 會在本機算好。
2. 開放 AI 的時間一到（例如 11:30）：在「📷 拍照」分頁對每一頁按快門。每拍一張就自動送出作答，不用等全部拍完。
3. 到「📝 答案」分頁抄答案。黃色的題號代表各家 AI 答案不一致，要自己判斷，或用最下面的「追問」重問。
4. 點縮圖可以放大檢查照片清不清楚；拍糊了就重拍，或在放大畫面按「🔁 重新作答」。

### 考場狀況的處理

- 網路斷線、API 過載（429/5xx）：自動重試 3 次，每次間隔 3 秒、6 秒。
- 某家 AI 卡住：超過 100 秒沒有任何輸出就中止重送，不會一直轉圈。
- 歪斜、旋轉、陰影、手寫筆跡：prompt 已經要求以印刷的題目為準、忽略手寫。
- 大張的 A3、橫拍：程式會自動切成兩塊重疊的圖片，小字比較清楚。
- 頁面重新整理或不小心關掉：照片和答案都存在這台裝置，不會遺失。

> ⚠️ 開放時間之前不要用手機拍照或連網，規則只允許在最後 30 分鐘使用這些裝置。

### 手機拍照、電腦看答案（選用）

1. 在 GitHub 建一個 **私人** repo（例如 `exam-sync`，裡面放什麼都不重要）。
2. 建一個 [fine-grained token](https://github.com/settings/personal-access-tokens/new)：只選這個 repo，權限只開 *Contents: Read and write*，期限設 7 天。
3. 兩台裝置都到 ⚙️ 填一樣的 repo、房間名稱、token，勾「啟用同步」，按「測試同步」。如果 repo 是公開的，這一步會警告你。
4. 電腦勾「這台裝置負責作答」，手機不勾。手機拍照後會上傳，電腦收到就開始作答。

## 部署（自動）

每次 push 到 `main`，GitHub Actions（`.github/workflows/release.yml`）會自動：

1. 把網頁部署到 GitHub Pages：`https://swear01.github.io/Correct2026-final-solution/`
2. 建一個簽好章的 APK，發成 GitHub Release（`v1.<編號>`），可以用 [Obtainium](https://github.com/ImranR98/Obtainium) 自動更新。

第一次要手動設定一次：

- **Pages**：Settings → Pages → Source 選 **GitHub Actions**。
- **APK 簽章**：Settings → Secrets and variables → Actions，新增 `KEYSTORE_B64`（keystore 檔的 base64）和 `KEYSTORE_PASSWORD`。沒設的話會跳過 APK，網頁照常部署。每次都要用同一把金鑰，Android 才會接受更新，所以請備份 keystore。
- 設定好後到 Actions → Deploy & Release → Run workflow 重跑一次。

**Obtainium**：Add App → 貼上這個 repo 的網址 → 存檔。之後有新版本就會自動提示更新。

## API key 怎麼保護

瀏覽器用「origin」（協定 + 網域 + 埠號）隔離資料，路徑不算。所以 `swear01.github.io/A/` 和 `swear01.github.io/B/` 是**同一個 origin**，共用 `localStorage`：你在 `swear01.github.io` 底下的任何其他 Pages 專案，它的 JavaScript 都讀得到這裡存的 key。

依安全程度由高到低：

1. **手機用 APK**：資料存在 App 自己的沙盒，其他 App 和網站都讀不到。最安全，也不用等網頁載入。
2. **網頁放在獨立的 origin**：例如開一個只放這個專案的 GitHub 組織（`xxx.github.io`），或綁自訂網域。
3. **在同一個 origin，但那裡沒有其他網頁**：目前就是這種情況。風險不大，但以後如果在 `swear01.github.io` 放了別的東西，就要注意。
4. **關掉「記住 keys」**：key 只存在這個分頁，關掉就清掉。每次都要重新貼。

不論哪一種都建議：

- 每家開一把考試專用的 key，在後台設**花費上限**，考完就撤銷。
- 電腦的瀏覽器擴充功能如果有「讀取所有網站」的權限，也讀得到 key。考試用的瀏覽器設定檔不要裝來路不明的擴充功能。
- 頁面設了 Content-Security-Policy，只能連到這幾家 API 和 GitHub。就算被注入程式碼，也沒辦法把 key 送到別的網站。

## 供應商比較（2026-12 查的資料，模型 ID 可以在設定裡改）

| | 預設模型 | 優點 | 缺點 |
|---|---|---|---|
| **Claude** | `claude-opus-5-5` | 數學推導和證明穩；Fast mode 輸出快約 2.5 倍；可以開 Python 驗算數值題（density evolution、Zech table、有限體） | Fast mode 價格是兩倍 |
| **GPT** | `gpt-6.1-terra` | OpenAI 文件寫它擅長快速的視覺推理；適合當第二意見 | 最難的題目可以改用 `gpt-6.3-astra`，但比較慢 |
| **Gemini** | `gemini-4-neon` | 文件寫它是前沿等級、完成速度快 | 這版程式沒有設定思考深度 |
| **DeepSeek** | `deepseek-flash` | 便宜；V4.1 Flash 支援圖片 | 讀圖和難題的能力可能比較弱，建議只當額外參考 |

**建議設定**：Claude（主力）加一家（GPT 或 Gemini）交叉比對。兩家一致的題目可以直接抄，不一致的才需要花時間看。三家以上會更貴，畫面也比較亂，速度上的好處不大。

## 考試規則對照（以 1213 模擬考的規則為準）

- ✅ 最後 30 分鐘可以用網路與 AI（手機、平板、筆電）。
- ✅ 用自己的 API key，沒有共用帳號，對話紀錄別人看不到。
- ✅ 同步用的是你自己的私人 repo，只在你自己的裝置之間傳照片，不經過其他人。如果對這點有疑慮，請先問老師或助教；不開同步也能只用手機完成全部流程。
- ❌ 不要把網址連同 key 傳給同學；每個人的 key 只存在自己的瀏覽器。

## Android APK

`android/` 是一個很小的 WebView 外殼，用的是同一份網頁檔案。CI 會自動建置；要在本機建置就執行 `android/build-apk.sh`，不需要 Gradle。

## 授權

見 LICENSE
