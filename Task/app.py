# ═══════════════════════════════════════════════════════════════
#  Task Management Platform  –  Flask API
#  app.py
# ═══════════════════════════════════════════════════════════════
import os, io, logging
from datetime import datetime, timedelta, timezone

import bcrypt
import pandas as pd
import pyodbc
from flask import Flask, request, jsonify, send_file, render_template
from flask_cors import CORS
from flask_jwt_extended import (
    JWTManager, create_access_token, jwt_required,
    get_jwt_identity, get_jwt,
)

import config

# ──────────────────────────────────────────────
# App 初始化
# ──────────────────────────────────────────────
app = Flask(__name__)
app.config["SECRET_KEY"]              = config.SECRET_KEY
app.config["JWT_SECRET_KEY"]         = config.JWT_SECRET_KEY
app.config["JWT_ACCESS_TOKEN_EXPIRES"] = timedelta(hours=config.JWT_ACCESS_TOKEN_EXPIRES_HOURS)

CORS(app, resources={r"/*": {"origins": "*"}})
jwt = JWTManager(app)

# ──────────────────────────────────────────────
# 目錄初始化
# ──────────────────────────────────────────────
for d in [config.UPLOAD_DIR, config.EXPORT_DIR, config.LOG_DIR]:
    os.makedirs(d, exist_ok=True)

# ──────────────────────────────────────────────
# Logger
# ──────────────────────────────────────────────
logging.basicConfig(
    filename=os.path.join(config.LOG_DIR, "app.log"),
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger(__name__)


# ══════════════════════════════════════════════
#  DB 工具
# ══════════════════════════════════════════════
def get_conn():
    return pyodbc.connect(config.CONNECTION_STRING)


def write_log(username: str, action: str, task_id, ip: str, detail: str = ""):
    """寫入 dbo.MSI_3"""
    try:
        with get_conn() as conn:
            conn.execute(
                """INSERT INTO dbo.MSI_3
                   (Username, ActionType, TaskID, ActionTime, IPAddress, Detail)
                   VALUES (?, ?, ?, GETDATE(), ?, ?)""",
                username, action, task_id, ip, detail,
            )
            conn.commit()
    except Exception as e:
        logger.error(f"write_log error: {e}")


def client_ip():
    return request.headers.get("X-Forwarded-For", request.remote_addr)


# ══════════════════════════════════════════════
#  頁面路由
# ══════════════════════════════════════════════
@app.route("/")
def index():
    return render_template("login.html")


@app.route("/task")
def task_page():
    return render_template("task.html")


# ══════════════════════════════════════════════
#  [API] DB Status
# ══════════════════════════════════════════════
@app.route("/dbstatus", methods=["GET"])
def db_status():
    try:
        with get_conn() as conn:
            conn.execute("SELECT 1")
        return jsonify({"status": "success"})
    except Exception as e:
        return jsonify({"status": "error", "msg": str(e)}), 500


# ══════════════════════════════════════════════
#  [API] Login
# ══════════════════════════════════════════════
@app.route("/login", methods=["POST"])
def login():
    data     = request.get_json(force=True)
    username = (data.get("username") or "").strip()
    password = (data.get("password") or "").strip()

    if not username or not password:
        return jsonify({"msg": "Username / Password 不得為空"}), 400

    try:
        with get_conn() as conn:
            row = conn.execute(
                "SELECT Username, Password, Role FROM dbo.MSI_1 WHERE Username = ?",
                username,
            ).fetchone()
    except Exception as e:
        logger.error(f"Login DB error: {e}")
        return jsonify({"msg": "資料庫連線失敗"}), 500

    if not row:
        return jsonify({"msg": "帳號或密碼錯誤"}), 401

    stored_hash = row.Password
    # 相容純文字密碼（舊資料）與 bcrypt hash
    try:
        pw_ok = bcrypt.checkpw(password.encode(), stored_hash.encode())
    except Exception:
        pw_ok = (password == stored_hash)

    if not pw_ok:
        return jsonify({"msg": "帳號或密碼錯誤"}), 401

    token = create_access_token(
        identity=username,
        additional_claims={"role": row.Role},
    )
    logger.info(f"Login success: {username} role={row.Role}")
    return jsonify({"access_token": token, "role": row.Role, "username": username})


# ══════════════════════════════════════════════
#  [API] Tasks  GET /tasks
# ══════════════════════════════════════════════
@app.route("/tasks", methods=["GET"])
@jwt_required()
def get_tasks():
    page     = int(request.args.get("page", 1))
    factory  = request.args.get("factory", "").strip()
    team     = request.args.get("team", "").strip()
    owner    = request.args.get("owner", "").strip()
    progress = request.args.get("progress", "").strip()
    keyword  = request.args.get("keyword", "").strip()
    sort_col = request.args.get("sort", "ID")
    sort_dir = request.args.get("dir", "ASC").upper()

    allowed_cols = {"ID", "Factory", "Team", "TaskItem", "Owner",
                    "StartDate", "DueDate", "Progress", "UpdateTime"}
    if sort_col not in allowed_cols:
        sort_col = "ID"
    if sort_dir not in ("ASC", "DESC"):
        sort_dir = "ASC"

    conditions = []
    params     = []

    if factory:
        conditions.append("Factory LIKE ?")
        params.append(f"%{factory}%")
    if team:
        conditions.append("Team LIKE ?")
        params.append(f"%{team}%")
    if owner:
        conditions.append("Owner LIKE ?")
        params.append(f"%{owner}%")
    if progress:
        conditions.append("Progress = ?")
        params.append(progress)
    if keyword:
        conditions.append("(TaskItem LIKE ? OR Owner LIKE ? OR Factory LIKE ? OR Team LIKE ?)")
        params.extend([f"%{keyword}%"] * 4)

    where = ("WHERE " + " AND ".join(conditions)) if conditions else ""

    offset = (page - 1) * config.PAGE_SIZE

    sql_count = f"SELECT COUNT(*) FROM dbo.MSI_2 {where}"
    sql_data  = f"""
        SELECT ID, Factory, Team, TaskItem, Owner,
               StartDate, DueDate, Progress, UpdateTime,
               EditLock, LockUser
        FROM dbo.MSI_2
        {where}
        ORDER BY {sort_col} {sort_dir}
        OFFSET {offset} ROWS FETCH NEXT {config.PAGE_SIZE} ROWS ONLY
    """

    try:
        with get_conn() as conn:
            total = conn.execute(sql_count, *params).fetchval()
            rows  = conn.execute(sql_data,  *params).fetchall()
    except Exception as e:
        logger.error(f"get_tasks error: {e}")
        return jsonify({"msg": f"查詢失敗: {e}"}), 500

    def fmt_date(v):
        if v is None:
            return None
        if isinstance(v, (datetime,)):
            return v.strftime("%Y-%m-%d")
        return str(v)[:10]

    tasks = [
        {
            "id":         r.ID,
            "factory":    r.Factory,
            "team":       r.Team,
            "taskItem":   r.TaskItem,
            "owner":      r.Owner,
            "startDate":  fmt_date(r.StartDate),
            "dueDate":    fmt_date(r.DueDate),
            "progress":   r.Progress,
            "remark":     r.Remark if hasattr(r, 'Remark') and r.Remark else "",
            "updateTime": fmt_date(r.UpdateTime),
            "editLock":   bool(r.EditLock),
            "lockUser":   r.LockUser,
        }
        for r in rows
    ]

    return jsonify({
        "tasks":      tasks,
        "total":      total,
        "page":       page,
        "page_size":  config.PAGE_SIZE,
        "total_pages": (total + config.PAGE_SIZE - 1) // config.PAGE_SIZE,
    })


# ══════════════════════════════════════════════
#  [API] Add Task  POST /tasks
# ══════════════════════════════════════════════
@app.route("/tasks", methods=["POST"])
@jwt_required()
def add_task():
    claims = get_jwt()
    role   = claims.get("role", "")
    if role not in (config.ROLE_ADMIN, config.ROLE_FSI):
        return jsonify({"msg": "權限不足"}), 403

    data = request.get_json(force=True)
    required = ["factory", "team", "taskItem", "owner", "startDate", "dueDate", "progress"]
    for f in required:
        if not data.get(f):
            return jsonify({"msg": f"欄位 {f} 不得為空"}), 400

    try:
        with get_conn() as conn:
            conn.execute(
                """INSERT INTO dbo.MSI_2
                   (Factory, Team, TaskItem, Owner, StartDate, DueDate, Progress, Remark, UpdateTime, EditLock)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, GETDATE(), 0)""",
                data["factory"], data["team"], data["taskItem"],
                data["owner"], data["startDate"], data["dueDate"], data["progress"],
                data.get("remark", ""),
            )
            conn.commit()
            new_id = conn.execute("SELECT @@IDENTITY").fetchval()
    except Exception as e:
        logger.error(f"add_task error: {e}")
        return jsonify({"msg": f"新增失敗: {e}"}), 500

    task_item = data.get("taskItem", "")
    write_log(get_jwt_identity(), "ADD", new_id, client_ip(),
              detail=f"新增任務：{task_item}")
    return jsonify({"msg": "新增成功", "id": new_id}), 201


# ══════════════════════════════════════════════
#  [API] Update Task  PUT /tasks/<id>
# ══════════════════════════════════════════════
@app.route("/tasks/<int:task_id>", methods=["PUT"])
@jwt_required()
def update_task(task_id):
    claims   = get_jwt()
    role     = claims.get("role", "")
    username = get_jwt_identity()

    if role not in (config.ROLE_ADMIN, config.ROLE_FSI):
        return jsonify({"msg": "權限不足"}), 403

    data = request.get_json(force=True)

    try:
        with get_conn() as conn:
            row = conn.execute(
                "SELECT EditLock, LockUser FROM dbo.MSI_2 WHERE ID = ?", task_id
            ).fetchone()
            if not row:
                return jsonify({"msg": "任務不存在"}), 404
            if row.EditLock and row.LockUser != username:
                return jsonify({"msg": f"Task is editing by {row.LockUser}"}), 409

            conn.execute(
                """UPDATE dbo.MSI_2
                   SET Factory=?, Team=?, TaskItem=?, Owner=?,
                       StartDate=?, DueDate=?, Progress=?, Remark=?,
                       UpdateTime=GETDATE(), EditLock=0, LockUser=NULL, LockTime=NULL
                   WHERE ID=?""",
                data.get("factory"), data.get("team"), data.get("taskItem"),
                data.get("owner"), data.get("startDate"), data.get("dueDate"),
                data.get("progress"), data.get("remark", ""), task_id,
            )
            conn.commit()
    except Exception as e:
        logger.error(f"update_task error: {e}")
        return jsonify({"msg": f"更新失敗: {e}"}), 500

    # 產生變更 Log（記錄任務名稱）
    task_name = data.get("taskItem") or str(task_id)
    remark_info = f"，備註：{data.get('remark')}" if data.get("remark") else ""
    detail = f"修改任務：{task_name}，Progress：{data.get('progress','')}{remark_info}"
    write_log(username, "UPDATE", task_id, client_ip(), detail=detail)
    return jsonify({"msg": "更新成功"})


# ══════════════════════════════════════════════
#  [API] Delete Task  DELETE /tasks/<id>
# ══════════════════════════════════════════════
@app.route("/tasks/<int:task_id>", methods=["DELETE"])
@jwt_required()
def delete_task(task_id):
    claims   = get_jwt()
    role     = claims.get("role", "")
    username = get_jwt_identity()

    if role not in (config.ROLE_ADMIN, config.ROLE_FSI):
        return jsonify({"msg": "權限不足"}), 403

    try:
        with get_conn() as conn:
            row = conn.execute("SELECT ID FROM dbo.MSI_2 WHERE ID=?", task_id).fetchone()
            if not row:
                return jsonify({"msg": "任務不存在"}), 404
            conn.execute("DELETE FROM dbo.MSI_2 WHERE ID=?", task_id)
            conn.commit()
    except Exception as e:
        logger.error(f"delete_task error: {e}")
        return jsonify({"msg": f"刪除失敗: {e}"}), 500

    write_log(username, "DELETE", task_id, client_ip(),
              detail=f"刪除任務 ID：{task_id}")
    return jsonify({"msg": "刪除成功"})


# ══════════════════════════════════════════════
#  [API] EditLock  POST /lock_task/<id>
# ══════════════════════════════════════════════
@app.route("/lock_task/<int:task_id>", methods=["POST"])
@jwt_required()
def lock_task(task_id):
    username = get_jwt_identity()

    try:
        with get_conn() as conn:
            row = conn.execute(
                "SELECT EditLock, LockUser FROM dbo.MSI_2 WHERE ID=?", task_id
            ).fetchone()
            if not row:
                return jsonify({"msg": "任務不存在"}), 404

            if row.EditLock and row.LockUser != username:
                return jsonify({"msg": f"Task is editing by {row.LockUser}", "locked": True}), 409

            conn.execute(
                """UPDATE dbo.MSI_2
                   SET EditLock=1, LockUser=?, LockTime=GETDATE()
                   WHERE ID=?""",
                username, task_id,
            )
            conn.commit()
    except Exception as e:
        logger.error(f"lock_task error: {e}")
        return jsonify({"msg": f"Lock 失敗: {e}"}), 500

    return jsonify({"msg": "Lock 成功", "locked": False})


# ══════════════════════════════════════════════
#  [API] Unlock  POST /unlock_task/<id>
# ══════════════════════════════════════════════
@app.route("/unlock_task/<int:task_id>", methods=["POST"])
@jwt_required()
def unlock_task(task_id):
    username = get_jwt_identity()
    claims   = get_jwt()
    role     = claims.get("role", "")

    try:
        with get_conn() as conn:
            row = conn.execute(
                "SELECT EditLock, LockUser FROM dbo.MSI_2 WHERE ID=?", task_id
            ).fetchone()
            if not row:
                return jsonify({"msg": "任務不存在"}), 404
            # 只有本人或 Admin 可解鎖
            if row.LockUser != username and role != config.ROLE_ADMIN:
                return jsonify({"msg": "無法解除他人的鎖定"}), 403

            conn.execute(
                "UPDATE dbo.MSI_2 SET EditLock=0, LockUser=NULL, LockTime=NULL WHERE ID=?",
                task_id,
            )
            conn.commit()
    except Exception as e:
        return jsonify({"msg": f"Unlock 失敗: {e}"}), 500

    return jsonify({"msg": "Unlock 成功"})


# ══════════════════════════════════════════════
#  [API] Get All Tasks (for Calendar/Chart, no paging)
# ══════════════════════════════════════════════
@app.route("/tasks/all", methods=["GET"])
@jwt_required()
def get_all_tasks():
    try:
        with get_conn() as conn:
            rows = conn.execute(
                """SELECT ID, Factory, Team, TaskItem, Owner,
                          StartDate, DueDate, Progress, Remark
                   FROM dbo.MSI_2
                   ORDER BY ID"""
            ).fetchall()
    except Exception as e:
        return jsonify({"msg": str(e)}), 500

    def fd(v):
        if v is None:
            return None
        return str(v)[:10]

    tasks = [
        {
            "id":        r.ID,
            "factory":   r.Factory,
            "team":      r.Team,
            "taskItem":  r.TaskItem,
            "owner":     r.Owner,
            "startDate": fd(r.StartDate),
            "dueDate":   fd(r.DueDate),
            "progress":  r.Progress,
            "remark":    r.Remark if hasattr(r, 'Remark') and r.Remark else "",
        }
        for r in rows
    ]
    return jsonify({"tasks": tasks})


# ══════════════════════════════════════════════
#  [API] Export Excel  GET /export
# ══════════════════════════════════════════════
@app.route("/export", methods=["GET"])
@jwt_required()
def export_excel():
    claims = get_jwt()
    role   = claims.get("role", "")
    if role not in (config.ROLE_ADMIN, config.ROLE_FSI):
        return jsonify({"msg": "權限不足"}), 403

    try:
        with get_conn() as conn:
            rows = conn.execute(
                """SELECT ID, Factory, Team, TaskItem, Owner,
                          StartDate, DueDate, Progress, UpdateTime
                   FROM dbo.MSI_2 ORDER BY ID"""
            ).fetchall()
    except Exception as e:
        return jsonify({"msg": str(e)}), 500

    records = [
        {
            "ID":         r.ID,
            "廠別":       r.Factory,
            "組別":       r.Team,
            "任務項目":   r.TaskItem,
            "Owner":      r.Owner,
            "開始日期":   str(r.StartDate)[:10] if r.StartDate else "",
            "完成日期":   str(r.DueDate)[:10]   if r.DueDate   else "",
            "Progress":   r.Progress,
            "更新時間":   str(r.UpdateTime)[:19] if r.UpdateTime else "",
        }
        for r in rows
    ]

    df  = pd.DataFrame(records)
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as writer:
        df.to_excel(writer, index=False, sheet_name="Tasks")
    buf.seek(0)

    fname = f"tasks_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
    return send_file(
        buf,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment=True,
        download_name=fname,
    )


# ══════════════════════════════════════════════
#  [API] Import Excel  POST /import
# ══════════════════════════════════════════════
IMPORT_COLUMNS = {"廠別": "factory", "組別": "team", "任務項目": "taskItem",
                  "Owner": "owner", "開始日期": "startDate",
                  "完成日期": "dueDate", "Progress": "progress"}

@app.route("/import", methods=["POST"])
@jwt_required()
def import_excel():
    claims = get_jwt()
    role   = claims.get("role", "")
    if role != config.ROLE_ADMIN:
        return jsonify({"msg": "只有 Admin 可匯入"}), 403

    if "file" not in request.files:
        return jsonify({"msg": "請選擇檔案"}), 400

    f    = request.files["file"]
    mode = request.form.get("mode", "preview")   # preview | commit

    try:
        df = pd.read_excel(f, engine="openpyxl")
    except Exception as e:
        return jsonify({"msg": f"讀取 Excel 失敗: {e}"}), 400

    # 驗證欄位
    missing = [c for c in IMPORT_COLUMNS if c not in df.columns]
    if missing:
        return jsonify({"msg": f"缺少欄位: {missing}"}), 400

    # 清理資料
    df = df.fillna("")
    errors = []
    records = []
    progress_valid = {"On Track", "Under Control", "Finish", "Overdue"}

    for idx, row in df.iterrows():
        r_no = idx + 2
        prog = str(row.get("Progress", "")).strip()
        if prog not in progress_valid:
            errors.append(f"第 {r_no} 列 Progress 值不合法: {prog}")
            continue
        records.append({
            "factory":   str(row["廠別"]).strip(),
            "team":      str(row["組別"]).strip(),
            "taskItem":  str(row["任務項目"]).strip(),
            "owner":     str(row["Owner"]).strip(),
            "startDate": str(row["開始日期"]).strip()[:10],
            "dueDate":   str(row["完成日期"]).strip()[:10],
            "progress":  prog,
        })

    if mode == "preview":
        return jsonify({"records": records, "errors": errors, "total": len(records)})

    # commit
    if errors:
        return jsonify({"msg": f"有 {len(errors)} 筆資料格式錯誤，請修正後再匯入", "errors": errors}), 400

    try:
        with get_conn() as conn:
            for rec in records:
                conn.execute(
                    """INSERT INTO dbo.MSI_2
                       (Factory, Team, TaskItem, Owner, StartDate, DueDate, Progress, UpdateTime, EditLock)
                       VALUES (?,?,?,?,?,?,?,GETDATE(),0)""",
                    rec["factory"], rec["team"], rec["taskItem"],
                    rec["owner"], rec["startDate"], rec["dueDate"], rec["progress"],
                )
            conn.commit()
    except Exception as e:
        logger.error(f"import_excel commit error: {e}")
        return jsonify({"msg": f"寫入失敗: {e}"}), 500

    write_log(get_jwt_identity(), "IMPORT", None, client_ip())
    return jsonify({"msg": f"成功匯入 {len(records)} 筆"})



# ══════════════════════════════════════════════
#  [API] Task History  GET /task_history/<id>
# ══════════════════════════════════════════════
@app.route("/task_history/<int:task_id>", methods=["GET"])
@jwt_required()
def task_history(task_id):
    try:
        with get_conn() as conn:
            rows = conn.execute(
                """SELECT Username, ActionType, ActionTime, Detail
                   FROM dbo.MSI_3
                   WHERE TaskID = ?
                   ORDER BY ActionTime DESC""",
                task_id,
            ).fetchall()
    except Exception as e:
        return jsonify({"msg": str(e)}), 500

    logs = [
        {
            "username":   r.Username,
            "actionType": r.ActionType,
            "actionTime": str(r.ActionTime)[:19] if r.ActionTime else "",
            "detail":     r.Detail if r.Detail else "",
        }
        for r in rows
    ]
    return jsonify({"logs": logs})


# ══════════════════════════════════════════════
#  [API] Logs  GET /logs  (Admin only)
# ══════════════════════════════════════════════
@app.route("/logs", methods=["GET"])
@jwt_required()
def get_logs():
    claims = get_jwt()
    role   = claims.get("role", "")
    if role != config.ROLE_ADMIN:
        return jsonify({"msg": "只有 Admin 可查看 Log"}), 403

    page   = int(request.args.get("page", 1))
    offset = (page - 1) * config.PAGE_SIZE

    try:
        with get_conn() as conn:
            total = conn.execute("SELECT COUNT(*) FROM dbo.MSI_3").fetchval()
            rows  = conn.execute(
                """SELECT ID, Username, ActionType, TaskID, ActionTime, IPAddress, Detail
                   FROM dbo.MSI_3
                   ORDER BY ActionTime DESC
                   OFFSET ? ROWS FETCH NEXT ? ROWS ONLY""",
                offset, config.PAGE_SIZE,
            ).fetchall()
    except Exception as e:
        return jsonify({"msg": str(e)}), 500

    logs = [
        {
            "id":         r.ID,
            "username":   r.Username,
            "actionType": r.ActionType,
            "taskId":     r.TaskID,
            "actionTime": str(r.ActionTime)[:19] if r.ActionTime else "",
            "detail":     r.Detail if hasattr(r, 'Detail') and r.Detail else "",
            "ip":         r.IPAddress,
        }
        for r in rows
    ]
    return jsonify({
        "logs":        logs,
        "total":       total,
        "page":        page,
        "total_pages": (total + config.PAGE_SIZE - 1) // config.PAGE_SIZE,
    })


# ══════════════════════════════════════════════
#  [API] User Management  (Admin only)
# ══════════════════════════════════════════════
@app.route("/users", methods=["GET"])
@jwt_required()
def get_users():
    claims = get_jwt()
    if claims.get("role") != config.ROLE_ADMIN:
        return jsonify({"msg": "權限不足"}), 403
    try:
        with get_conn() as conn:
            rows = conn.execute(
                "SELECT Username, Role FROM dbo.MSI_1 ORDER BY Username"
            ).fetchall()
    except Exception as e:
        return jsonify({"msg": str(e)}), 500
    return jsonify({"users": [{"username": r.Username, "role": r.Role} for r in rows]})


@app.route("/users", methods=["POST"])
@jwt_required()
def add_user():
    claims = get_jwt()
    if claims.get("role") != config.ROLE_ADMIN:
        return jsonify({"msg": "權限不足"}), 403

    data     = request.get_json(force=True)
    username = data.get("username", "").strip()
    password = data.get("password", "").strip()
    role     = data.get("role", "User").strip()

    if not username or not password:
        return jsonify({"msg": "帳號/密碼不得為空"}), 400
    if role not in (config.ROLE_ADMIN, config.ROLE_FSI, config.ROLE_USER):
        return jsonify({"msg": "Role 不合法"}), 400

    hashed = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()

    try:
        with get_conn() as conn:
            exists = conn.execute(
                "SELECT 1 FROM dbo.MSI_1 WHERE Username=?", username
            ).fetchone()
            if exists:
                return jsonify({"msg": "帳號已存在"}), 409
            conn.execute(
                "INSERT INTO dbo.MSI_1 (Username, Password, Role) VALUES (?,?,?)",
                username, hashed, role,
            )
            conn.commit()
    except Exception as e:
        return jsonify({"msg": str(e)}), 500

    return jsonify({"msg": "使用者建立成功"}), 201


@app.route("/users/<username>", methods=["DELETE"])
@jwt_required()
def delete_user(username):
    claims = get_jwt()
    if claims.get("role") != config.ROLE_ADMIN:
        return jsonify({"msg": "權限不足"}), 403
    try:
        with get_conn() as conn:
            conn.execute("DELETE FROM dbo.MSI_1 WHERE Username=?", username)
            conn.commit()
    except Exception as e:
        return jsonify({"msg": str(e)}), 500
    return jsonify({"msg": "使用者已刪除"})


# ══════════════════════════════════════════════
#  Main
# ══════════════════════════════════════════════
if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=False)
