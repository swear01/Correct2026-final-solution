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

> ⚠️ 開放時間之前不要用手機拍照或連網，規則只允許在最後 30 分鐘使用這些裝置。

### 手機拍照、電腦看答案（選用）

1. 在 GitHub 建一個 **私人** repo（例如 `exam-sync`，裡面放什麼都不重要）。
2. 建一個 [fine-grained token](https://github.com/settings/personal-access-tokens/new)：只選這個 repo，權限只開 *Contents: Read and write*，期限設 7 天。
3. 兩台裝置都到 ⚙️ 填一樣的 repo、房間名稱、token，勾「啟用同步」，按「測試同步」。如果 repo 是公開的，這一步會警告你。
4. 電腦勾「這台裝置負責作答」，手機不勾。手機拍照後會上傳，電腦收到就開始作答。

## 部署

這個 repo 推上 GitHub 後：Settings → Pages → Deploy from branch → `main` / root，就會得到 `https://<你>.github.io/<repo>/`。
用手機 Chrome 打開，選單 →「加到主畫面」，就會像 App 一樣全螢幕開啟。

## API key 存在哪裡、安全嗎？

- 存在瀏覽器的 `localStorage`，只有同一個網域（origin）的網頁讀得到。不會上傳到任何伺服器；GitHub Pages 只提供靜態檔案。
- 頁面設了 Content-Security-Policy：只允許載入自己的程式碼，只允許連線到 `api.anthropic.com`、`api.openai.com`、`generativelanguage.googleapis.com`、`api.deepseek.com`、`api.github.com`。就算被注入程式碼，也沒辦法把 key 送到別的地方。
- **注意**：`<你>.github.io` 底下的所有 GitHub Pages 專案共用同一個 origin，所以你在那個網域放的其他網頁也讀得到這些 key。如果你在那裡還放了別的專案，可以改用自訂網域，或關掉「記住 keys」（關掉的話，關閉分頁 key 就清掉）。
- 建議：每家都開一把考試專用 key 並設花費上限，考完就撤銷。不要跟任何人共用 key（考試規則也禁止共用 AI 帳號）。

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

## Android APK（選用）

`android/` 是一個很小的 WebView 外殼，用的是同一份網頁檔案。執行 `android/build-apk.sh` 可以在沒有 Gradle 的情況下建出 APK。大部分情況直接用 PWA 就夠了。

## 授權

見 LICENSE
