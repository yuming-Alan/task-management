# Task Management Platform — 部署說明

## 一、環境需求

| 項目 | 需求 |
|---|---|
| OS | Windows Server 2016 / 2019 / 2022 |
| Web Server | IIS 10+ |
| Python | 3.11+ |
| MSSQL | SQL Server 2016+ |
| ODBC Driver | ODBC Driver 17 for SQL Server |
| Firewall | TCP 80 (IIS)、TCP 5000 (Flask) |

---

## 二、專案檔案結構

```
C:\Task\
│
├── app.py                  ← Flask 主程式
├── config.py               ← 設定檔（DB連線 / JWT）
├── requirements.txt        ← Python 套件清單
├── web.config              ← IIS 設定
├── start_flask.bat         ← Flask 啟動腳本
├── init_db.sql             ← MSSQL 初始化腳本
│
├── templates\
│   ├── login.html
│   └── task.html
│
├── static\
│   ├── css\
│   │   └── task.css
│   └── js\
│       ├── login.js
│       └── task.js
│
├── uploads\                ← Excel 上傳暫存（自動建立）
├── exports\                ← Excel 匯出暫存（自動建立）
└── logs\                   ← 系統 log（自動建立）
```

---

## 三、MSSQL 初始化

### 步驟 1：執行初始化腳本

```bash
sqlcmd -S 172.25.30.172 -U MSI -P MSI -d MSI -i C:\Task\init_db.sql
```

或開啟 SSMS，連線後執行 `init_db.sql`。

### 步驟 2：確認建立的物件

| 資料表 | 用途 |
|---|---|
| `dbo.MSI_1` | 使用者帳號（帳號 / bcrypt密碼 / Role） |
| `dbo.MSI_2` | 任務資料 |
| `dbo.TaskLog` | 操作紀錄 |

### 預設帳號

| 帳號 | 密碼 | Role |
|---|---|---|
| admin | admin123 | Admin |
| fsi_user | fsi123 | FSI |
| viewer | view123 | User |

> ⚠️ **部署後請立即更改預設密碼**

---

## 四、Python / Flask 部署

### 步驟 1：安裝 Python 3.11+

下載：https://www.python.org/downloads/

安裝時勾選「Add Python to PATH」

### 步驟 2：安裝 ODBC Driver 17

下載：https://learn.microsoft.com/zh-tw/sql/connect/odbc/download-odbc-driver-for-sql-server

### 步驟 3：安裝套件

```bash
cd C:\Task
pip install -r requirements.txt
```

### 步驟 4：確認設定（config.py）

```python
DB_HOST     = "172.25.30.172"   # MSSQL IP
DB_NAME     = "MSI"
DB_USER     = "MSI"
DB_PASSWORD = "MSI"
```

### 步驟 5：啟動 Flask

**手動啟動（測試用）：**
```bash
cd C:\Task
python app.py
```

**正式部署（設定為 Windows 服務）：**

安裝 NSSM（Non-Sucking Service Manager）：
```bash
# 下載 nssm.exe 後執行
nssm install TaskFlaskAPI "C:\Python311\python.exe" "C:\Task\app.py"
nssm set TaskFlaskAPI AppDirectory "C:\Task"
nssm start TaskFlaskAPI
```

確認 Flask 正常執行：
```bash
curl http://localhost:5000/dbstatus
# 應回傳: {"status":"success"}
```

---

## 五、IIS 部署

### 步驟 1：安裝 IIS URL Rewrite Module

下載：https://www.iis.net/downloads/microsoft/url-rewrite

### 步驟 2：建立 IIS 網站

1. 開啟 IIS 管理員
2. 右鍵「網站」→「新增網站」
3. 填入：
   - 網站名稱：`TaskManagement`
   - 實體路徑：`C:\Task\templates`
   - 連接埠：`80`
4. 確認應用程式集區為 .NET CLR 版本「沒有 Managed 程式碼」

### 步驟 3：設定靜態檔案路徑

IIS 需能存取 `C:\Task\static`，設定虛擬目錄：

1. 在網站下點選「新增虛擬目錄」
2. 別名：`static`
3. 實體路徑：`C:\Task\static`

### 步驟 4：複製 web.config

確認 `web.config` 位於 `C:\Task\templates\` 目錄下：
```bash
copy C:\Task\web.config C:\Task\templates\web.config
```

### 步驟 5：開放防火牆

```powershell
# 開放 Flask Port
netsh advfirewall firewall add rule `
    name="Task Flask API" `
    dir=in action=allow `
    protocol=TCP localport=5000

# 確認 IIS Port 80 已開放
netsh advfirewall firewall add rule `
    name="Task IIS HTTP" `
    dir=in action=allow `
    protocol=TCP localport=80
```

---

## 六、前端 API URL 設定

`task.js` 與 `login.html` 內的 API_URL 設定：

```javascript
// task.js 第 9 行
const API_URL = `http://${location.hostname}:5000`;
```

此設定會自動取用當前瀏覽器連線的 hostname，
若前後端不同 IP，請改為：

```javascript
const API_URL = "http://172.25.30.172:5000";
```

同樣修改 `login.html` 內的 API_URL 變數。

---

## 七、部署驗證清單

```
□ MSSQL 連線正常（dbstatus API 回傳 success）
□ 預設 admin 帳號可登入
□ 任務新增/編輯/刪除 正常
□ EditLock 多人測試正常
□ Excel 匯出下載正常
□ Excel 匯入預覽與寫入正常
□ FullCalendar 行事曆顯示正常
□ Chart.js 圓餅圖顯示正常
□ Log 紀錄寫入正常（Admin 可查看）
□ 使用者管理（Admin 新增/刪除帳號）
□ FSI / User 角色權限限制正常
□ IIS 靜態檔案（CSS/JS）載入正常
□ 防火牆 Port 80 / 5000 開放
```

---

## 八、常見問題排除

### Q1: Flask 啟動失敗 — pyodbc 連線錯誤

確認 ODBC Driver 17 已安裝：
```python
import pyodbc
print(pyodbc.drivers())
# 應出現: ODBC Driver 17 for SQL Server
```

### Q2: 前端 CORS 錯誤

確認 `app.py` 的 CORS 設定包含前端 origin，
或暫時設為 `*`（開發環境）：
```python
CORS(app, resources={r"/*": {"origins": "*"}})
```

### Q3: JWT Token 過期

預設 8 小時過期，可調整 `config.py`：
```python
JWT_ACCESS_TOKEN_EXPIRES_HOURS = 8
```

### Q4: EditLock 卡死（無法編輯）

Admin 可透過 API 手動解鎖：
```bash
curl -X POST http://SERVER:5000/unlock_task/123 \
     -H "Authorization: Bearer ADMIN_TOKEN"
```

或直接 SQL 解鎖：
```sql
UPDATE dbo.MSI_2
SET EditLock=0, LockUser=NULL, LockTime=NULL
WHERE ID=123;
```

### Q5: IIS 顯示 404

確認 URL Rewrite Module 已安裝，
且 `web.config` 位於 templates 目錄。

---

## 九、安全建議（正式上線前）

1. **修改 JWT Secret Key**（`config.py`）
   ```python
   SECRET_KEY    = "your_strong_random_secret_here"
   JWT_SECRET_KEY = "your_strong_jwt_secret_here"
   ```

2. **修改預設帳號密碼**（透過系統使用者管理）

3. **MSSQL 權限最小化**（MSI 帳號只給 MSI Database 的讀寫權限）

4. **Flask 關閉 Debug 模式**（`app.py` 已設 `debug=False`）

5. **HTTPS 部署**（IIS 安裝 SSL 憑證，Flask 可加 ProxyFix）

6. **定期備份 MSSQL**（至少每日備份 MSI Database）
