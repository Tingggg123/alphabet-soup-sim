# 網頁 3D 模擬器

在瀏覽器裡操作湯勺：3D 外殼用 `assets/cad/ladle/` 的 STL，螢幕是 240×240 實際像素。按「畫面設定」可以切換兩種螢幕畫面：

- **新畫面預覽**（預設）：bomibobo 在 `art/cereal-letter-preview` 分支做的 `firmware/preview/`（2D 假 3D 脆片字母、顏色、字體、漣漪、句子浮出時其他字母淡出）。模擬器直接把那個預覽頁嵌進來（`cereal.js`），隱藏它自己的圓形螢幕、保留設定面板，攪動、傾斜、舀改由模擬器操作；預覽頁之後的更新會自動出現在模擬器裡。設定會記在瀏覽器裡，和單獨開的預覽頁共用。第一次開（或按預覽面板的「恢復預設參數」）會套用模擬器的預設：牛奶湯色、Arial 圓體、卡通色階、深色外框 0.75，字母顏色 3 為紫色、暗部為藍灰（`cereal.js` 的 `SCREEN_DEFAULTS`，2026-11-17 定）。2026-11-20 預覽頁加了「自訂湯的顏色」選色器（模擬器預設勾選，色碼 `#e5dbbd`，和裝置相同），以及「湯面立體感」滑桿（高光移動量、高光延遲、邊緣陰影、外緣亮邊、光線漸層）；手機感測的傾斜會乘上 `IMU_TILT_GAIN`（2）再交給預覽，和裝置一樣。
- **韌體現況**：`firmware/soup_imu/soup_imu.ino` 的物理與繪圖逐行移植成 JavaScript（`soup.js`），手感和畫面應該和實機一致。另外加了「句子浮出時，其他字母沉下去淡出」的選項（預設開，韌體還沒有）。

⚠️ `firmware/preview/` 目前只在 `art/cereal-letter-preview` 分支上。還沒合併進來前，先把它放進工作目錄（不會 commit）：

```bash
git fetch && git restore --source=origin/art/cereal-letter-preview --worktree -- firmware/preview
```

2D 模式的字型用電腦裡已安裝的字型（Cooper Black 等多是 Windows 字型），沒裝的話按鈕會反灰或改用替代字型；手機上大多沒有這些字型。

## 開啟

要從 **repo 根目錄**開本機伺服器（STL 在 `assets/`，直接雙擊 `index.html` 會載不到）：

```bash
python3 -m http.server 8123
```

然後開 <http://localhost:8123/web/sim/>。Three.js 從 jsDelivr CDN 載入，需要網路。

## 操作

| 動作 | 電腦 | 手機 |
|---|---|---|
| 攪動 | 在湯面上拖曳畫圈 | 按「手機感測」，螢幕朝上平拿，畫小圈；或用手指在湯面畫圈 |
| 傾斜 | 方向鍵或 WASD | 傾斜手機 |
| 舀／散開 | 空白鍵、雙擊湯面、「舀一下」 | 用力抖一下（同韌體，1.3 g） |
| 拆開／組合 | E 鍵或按鈕 | 按鈕 |
| 轉視角、縮放 | 拖曳湯面以外、滾輪 | 單指拖曳、雙指縮放 |

- 手機感測用瀏覽器的 DeviceMotion，**一定要 HTTPS**（本機 `http://` 的網址在手機上不行）。iPhone 會先跳出權限詢問。在電腦上跑 `python3 tools/serve_sim_https.py`，會用自簽憑證開 HTTPS（只開放 `web/sim/`、`assets/cad/ladle/` 與 `firmware/preview/`），並印出手機要開的網址 `https://<電腦 IP>:8443/web/sim/`。手機要連同一個 Wi-Fi，第一次開會出現憑證警告，選「顯示詳細資訊 → 瀏覽此網站」（Safari）或「進階 → 繼續前往」（Chrome）。
- 手機感測開啟時，加速度與陀螺儀資料跑的是韌體 `updateImu()` 的同一套判斷（`ImuReader`），右下角會顯示抖動峰值，可以拿來試「舀」的門檻。
- 震動：Android 的 Chrome 會用 `navigator.vibrate()` 震（120 ms／60 ms，同韌體）；iPhone 不支援，只有畫面抖動。

## 檔案

| 檔案 | 內容 |
|---|---|
| `index.html` | 版面、說明、畫面設定面板 |
| `cereal.js` | 嵌入 `firmware/preview/index.html` 當螢幕畫面：注入輸入（攪動、傾斜、舀），每幀複製它的畫面。用到預覽頁裡的全域變數名稱（`handW`、`tiltX`、`stepPhysics`、`scoop`…），預覽頁改名時要同步改 `BRIDGE` |
| `main.js` | Three.js 場景、外殼零件、輸入（滑鼠、鍵盤、手機感測）、拆開動畫 |
| `soup.js` | 韌體的移植：字母物理、排句子、湯面背景、平面著色 z-buffer 繪圖、六軸手勢判斷 |
| `letters.js` | **產生的檔案**，由 `tools/mesh_header_to_js.py` 從 `firmware/soup_imu/letter_meshes.h` 轉出 |

改了韌體的參數或句子，要同步改 `soup.js` 開頭的常數與 `SENTENCES`（名稱與韌體相同）。新畫面預覽的參數與句子在 `firmware/preview/index.html`，不用另外同步。字母網格更新後重跑：

```bash
python3 tools/mesh_header_to_js.py
```
