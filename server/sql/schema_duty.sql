-- ============================================================
-- schema_duty.sql — 值班管理模块数据表（v2.3 扩展）
-- 字符集：SQLite 默认 UTF-8；排序规则：默认 BINARY（大小写敏感），
--   用户名匹配采用精确比较，中文内容无需额外 COLLATE 声明。
-- 幂等：全部 CREATE ... IF NOT EXISTS，可重复执行。
-- ============================================================

-- 值班排班表：一行 = 某人某日某班次
CREATE TABLE IF NOT EXISTS duty_schedules (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    staff_username TEXT NOT NULL
                   REFERENCES users(username) ON DELETE RESTRICT,
    duty_date      TEXT NOT NULL,               -- yyyy-mm-dd（ISO 日期）
    shift          TEXT NOT NULL
                   CHECK (shift IN ('morning','evening','night')),
    location       TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'scheduled'
                   CHECK (status IN ('scheduled','checked_in','completed','missed')),
    check_in_at    REAL,                        -- 签到时间（Unix 秒）
    check_out_at   REAL,                        -- 签退时间（Unix 秒）
    note           TEXT NOT NULL DEFAULT '',
    created_at     REAL NOT NULL,
    UNIQUE (staff_username, duty_date, shift)   -- 同人同日同班次唯一
);

-- 排班查询高频索引：按日期检索、按人员检索
CREATE INDEX IF NOT EXISTS idx_duty_date  ON duty_schedules(duty_date);
CREATE INDEX IF NOT EXISTS idx_duty_staff ON duty_schedules(staff_username);
CREATE INDEX IF NOT EXISTS idx_duty_status ON duty_schedules(status);

-- 交接班记录表：一次交接 = 一条记录（关联到具体班次）
CREATE TABLE IF NOT EXISTS duty_handovers (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    schedule_id INTEGER NOT NULL
                REFERENCES duty_schedules(id) ON DELETE CASCADE,
    from_user   TEXT NOT NULL,                  -- 交班人
    to_user     TEXT NOT NULL,                  -- 接班人
    content     TEXT NOT NULL,                  -- 交接事项说明
    created_at  REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_handover_schedule ON duty_handovers(schedule_id);
