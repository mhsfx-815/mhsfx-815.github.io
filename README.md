# 彌撒安排表

堂區 8:15 主日彌撒的安排表：主禮神父、讀經員、信友禱文、堂區報告及彌撒聖歌。
純靜態網站，由 GitHub Pages 直接發佈，無需建置步驟。

## 版面

| 網址 | 版面 |
| --- | --- |
| `index.html` | 詳細版面（可展開卡片） |
| `simple-view.html` | 表格版面（服務人員／聖歌分頁） |
| `mobile-friendly-view.html` | 手機版面（左右滑動卡片） |

三個版面共用 `assets/app.js`、`assets/styles.css`，只靠 `<body data-view>` 決定呈現方式。

## 目錄

```
data/index.json          月份清單（選單由此產生）
data/YYYY-MM.json        每月安排
data/rotation.json       主禮神父輪值設定
data/people.json         神父／讀經員名單與異體字對照
assets/                  app.js（渲染）、styles.css、hymns.js（聖歌文字解析）、rotation.js
tools/                   驗證、測試、本機預覽、資料遷移
rosters/YYYY-MM.jpg      原始時間表照片存檔（人工核對用）
```

## 資料格式（v2）

```json
{
  "schemaVersion": 2,
  "month": "2026-11",
  "title": "11月份8:15彌撒安排",
  "entries": [
    {
      "date": "2026-11-01",
      "time": "08:15",
      "kind": "sunday",
      "occasion": "常年期第三十一主日（諸聖節）",
      "liturgicalYear": "甲",
      "priest": "鍾神父",
      "priestSource": "roster",
      "reader": "鍾麗娟",
      "prayer_reporter": "周詠恒",
      "hymns": {
        "entrance": { "no": 106, "title": "讚頌天主" },
        "offertory": { "no": 84, "title": "敬獻給你" },
        "communion": { "no": 282, "title": "奇妙救恩" },
        "recessional": { "no": 107, "title": "眾心的太陽" }
      }
    }
  ]
}
```

- `date` 一律 ISO 格式，星期與時間由程式推算，**不要手動輸入星期**。
- `kind`：`sunday`（主日 8:15）、`feast`（平日節慶）、`funeral`（追思）、`yearEnd`（謝主禮）。
- `priestSource`：`roster`（時間表註明）、`rotation`（依輪值推算）、`todo`（待定）、`legacy`（舊資料）。
- 沒有聖歌時 `hymns` 為 `null`，網頁顯示「聖歌待補」。

## 主禮神父輪值

`data/rotation.json` 以 `anchorDate` 為起點，每週交替：

```json
{ "sequence": ["鍾神父", "羅神父"], "anchorDate": "2026-11-01", "anchorIndex": 0 }
```

- 時間表上有寫神父 → 一律以時間表為準（`priestSource: "roster"`）。
- 主日及平日節慶沒有寫 → 依輪值推算，並在寫入時就固定下來。
- 追思及謝主禮**永不自動套用**，未指定即顯示「待定」。

輪值只在寫入月份時計算，日後修改 `rotation.json` 不會改動已發佈的月份。

## 聖歌文字格式

```
11月份彌撒曲
11月1日
常年期第三十一主日
諸聖節
進：106首
讚頌天主
奉：84首
敬獻給你
領：282首
奇妙救恩
禮：107首
眾心的太陽
```

`assets/hymns.js` 會解析成結構化資料；`進／奉／領／禮`（或 `進堂詠：` 等全稱）、全形數字、跨行歌名、`福：` 福音詠都可以處理。

## 指令

```bash
npm test         # 解析器與輪值單元測試
npm run check    # 驗證 data/ 內所有月份檔案
npm run verify   # 兩者一併執行（CI 亦同）
npm run serve    # 本機預覽 http://127.0.0.1:8080/
npm run remind   # 檢查未來兩個月是否已排定
```

## 發佈流程

1. 更新 `data/YYYY-MM.json`（或日後使用 `admin.html`）。
2. 若新增月份，同時更新 `data/index.json` 的 `months`。
3. `npm run verify` 無錯誤後 commit／push 至 `main`，GitHub Pages 約一分鐘後更新。

資料如有更新，以堂區公布為準。
