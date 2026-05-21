import os

# ─────────────────────────────────────────────
# Flask 基本設定
# ─────────────────────────────────────────────
SECRET_KEY = os.environ.get("SECRET_KEY", "CHANGE_ME_IN_PRODUCTION_VERY_LONG_SECRET")

# ─────────────────────────────────────────────
# JWT 設定
# ─────────────────────────────────────────────
JWT_SECRET_KEY = os.environ.get("JWT_SECRET_KEY", "JWT_CHANGE_ME_IN_PRODUCTION_SECRET")
JWT_ACCESS_TOKEN_EXPIRES_HOURS = 8          # Token 有效時間（小時）

# ─────────────────────────────────────────────
# MSSQL 連線設定
# ─────────────────────────────────────────────
DB_HOST     = "172.25.30.172"
DB_NAME     = "MSI"
DB_USER     = "MSI"
DB_PASSWORD = "MSI"
DB_DRIVER   = "ODBC Driver 17 for SQL Server"

CONNECTION_STRING = (
    f"DRIVER={{{DB_DRIVER}}};"
    f"SERVER={DB_HOST};"
    f"DATABASE={DB_NAME};"
    f"UID={DB_USER};"
    f"PWD={DB_PASSWORD};"
    f"TrustServerCertificate=yes;"
)

# ─────────────────────────────────────────────
# 路徑設定
# ─────────────────────────────────────────────
BASE_DIR    = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR  = os.path.join(BASE_DIR, "uploads")
EXPORT_DIR  = os.path.join(BASE_DIR, "exports")
LOG_DIR     = os.path.join(BASE_DIR, "logs")

# ─────────────────────────────────────────────
# 分頁設定
# ─────────────────────────────────────────────
PAGE_SIZE = 20

# ─────────────────────────────────────────────
# 允許的 Role
# ─────────────────────────────────────────────
ROLE_ADMIN = "Admin"
ROLE_FSI   = "FSI"
ROLE_USER  = "User"
