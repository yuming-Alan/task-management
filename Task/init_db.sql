/* ═══════════════════════════════════════════════════════════════
   Task Management Platform  –  init_db.sql  (最終修正版)
   前提：dbo.MSI_1 / dbo.MSI_2 / dbo.MSI_3 已存在（空白表格）
   執行方式：
     sqlcmd -S 172.25.30.172 -U MSI -P MSI -d MSI -i init_db.sql
═══════════════════════════════════════════════════════════════ */

USE MSI;
GO

/* ══════════════════════════════════════════
   1. dbo.MSI_1  使用者表
      欄位：Username / Password / Role
══════════════════════════════════════════ */
PRINT '=== dbo.MSI_1 新增欄位 ===';

ALTER TABLE dbo.MSI_1
ADD Username NVARCHAR(50) NOT NULL DEFAULT '';
PRINT '  + Username';

ALTER TABLE dbo.MSI_1
ADD Password NVARCHAR(255) NOT NULL DEFAULT '';
PRINT '  + Password';

ALTER TABLE dbo.MSI_1
ADD Role NVARCHAR(20) NOT NULL DEFAULT 'User';
PRINT '  + Role';

/* 設定 Primary Key */
ALTER TABLE dbo.MSI_1
ADD CONSTRAINT PK_MSI_1 PRIMARY KEY (Username);
PRINT '  + PK_MSI_1 (Username)';
GO

/* ══════════════════════════════════════════
   2. dbo.MSI_2  任務表
      欄位：ID / Factory / Team / TaskItem /
            Owner / StartDate / DueDate /
            Progress / UpdateTime /
            EditLock / LockUser / LockTime
══════════════════════════════════════════ */
PRINT '=== dbo.MSI_2 新增欄位 ===';

ALTER TABLE dbo.MSI_2
ADD ID INT IDENTITY(1,1) NOT NULL;
PRINT '  + ID';

ALTER TABLE dbo.MSI_2
ADD CONSTRAINT PK_MSI_2 PRIMARY KEY (ID);
PRINT '  + PK_MSI_2 (ID)';

ALTER TABLE dbo.MSI_2
ADD Factory NVARCHAR(100);
PRINT '  + Factory';

ALTER TABLE dbo.MSI_2
ADD Team NVARCHAR(100);
PRINT '  + Team';

ALTER TABLE dbo.MSI_2
ADD TaskItem NVARCHAR(500);
PRINT '  + TaskItem';

ALTER TABLE dbo.MSI_2
ADD Owner NVARCHAR(100);
PRINT '  + Owner';

ALTER TABLE dbo.MSI_2
ADD StartDate DATE;
PRINT '  + StartDate';

ALTER TABLE dbo.MSI_2
ADD DueDate DATE;
PRINT '  + DueDate';

ALTER TABLE dbo.MSI_2
ADD Progress NVARCHAR(50);
PRINT '  + Progress';

ALTER TABLE dbo.MSI_2
ADD UpdateTime DATETIME DEFAULT GETDATE();
PRINT '  + UpdateTime';

ALTER TABLE dbo.MSI_2
ADD EditLock BIT DEFAULT 0;
PRINT '  + EditLock';

ALTER TABLE dbo.MSI_2
ADD LockUser NVARCHAR(50);
PRINT '  + LockUser';

ALTER TABLE dbo.MSI_2
ADD LockTime DATETIME;
PRINT '  + LockTime';
GO

/* ══════════════════════════════════════════
   3. dbo.MSI_3  操作 Log 表
      欄位：ID / Username / ActionType /
            TaskID / ActionTime / IPAddress
══════════════════════════════════════════ */
PRINT '=== dbo.MSI_3 新增欄位 ===';

ALTER TABLE dbo.MSI_3
ADD ID INT IDENTITY(1,1) NOT NULL;
PRINT '  + ID';

ALTER TABLE dbo.MSI_3
ADD CONSTRAINT PK_MSI_3 PRIMARY KEY (ID);
PRINT '  + PK_MSI_3 (ID)';

ALTER TABLE dbo.MSI_3
ADD Username NVARCHAR(50);
PRINT '  + Username';

ALTER TABLE dbo.MSI_3
ADD ActionType NVARCHAR(50);
PRINT '  + ActionType';

ALTER TABLE dbo.MSI_3
ADD TaskID INT;
PRINT '  + TaskID';

ALTER TABLE dbo.MSI_3
ADD ActionTime DATETIME DEFAULT GETDATE();
PRINT '  + ActionTime';

ALTER TABLE dbo.MSI_3
ADD IPAddress NVARCHAR(100);
PRINT '  + IPAddress';
GO

IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = 'dbo'
      AND TABLE_NAME   = 'MSI_3'
      AND COLUMN_NAME  = 'Detail'
)
BEGIN
    ALTER TABLE dbo.MSI_3
    ADD Detail NVARCHAR(500);
    PRINT '  + Detail';
END
ELSE
    PRINT '  - Column Detail already exists. Skipped.';
GO

/* ══════════════════════════════════════════
   4. 建立索引
══════════════════════════════════════════ */
PRINT '=== 建立索引 ===';

CREATE INDEX IX_MSI_2_DueDate   ON dbo.MSI_2 (DueDate);
PRINT '  + IX_MSI_2_DueDate';

CREATE INDEX IX_MSI_2_Progress  ON dbo.MSI_2 (Progress);
PRINT '  + IX_MSI_2_Progress';

CREATE INDEX IX_MSI_3_ActionTime ON dbo.MSI_3 (ActionTime DESC);
PRINT '  + IX_MSI_3_ActionTime';
GO

/* ══════════════════════════════════════════
   5. 新增預設 Admin 帳號
   帳號：admin  密碼：admin123
   ⚠️ 上線後請立即更改密碼
══════════════════════════════════════════ */
PRINT '=== 新增預設帳號 ===';

INSERT INTO dbo.MSI_1 (Username, Password, Role)
VALUES (
    'admin',
    '$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/LewdBPj4J/HS4aTh2',
    'Admin'
);
PRINT '  + admin (Admin)  密碼: admin123';
GO

/* ══════════════════════════════════════════
   6. 驗證結果
══════════════════════════════════════════ */
PRINT '';
PRINT '=== 欄位驗證 ===';

SELECT
    TABLE_NAME     AS [表格],
    COLUMN_NAME    AS [欄位],
    DATA_TYPE      AS [型態],
    IS_NULLABLE    AS [允許NULL],
    COLUMN_DEFAULT AS [預設值]
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = 'dbo'
  AND TABLE_NAME IN ('MSI_1','MSI_2','MSI_3')
ORDER BY TABLE_NAME, ORDINAL_POSITION;

PRINT '';
PRINT '✅ 初始化完成  帳號: admin  密碼: admin123';
GO
