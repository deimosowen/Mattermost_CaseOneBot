'use strict';
exports.up = db => db.runSql(`
CREATE TABLE IF NOT EXISTS merge_bot_projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL UNIQUE,
    name TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'disabled',
    rules_json TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    checked_at TEXT,
    error TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS merge_bot_pulls (
    project_id INTEGER NOT NULL,
    iid INTEGER NOT NULL,
    pull_json TEXT NOT NULL,
    state_json TEXT NOT NULL,
    seen_at TEXT NOT NULL,
    is_open INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (project_id, iid)
);
CREATE TABLE IF NOT EXISTS merge_bot_lease (
    id INTEGER PRIMARY KEY CHECK (id = 1), owner TEXT, expires_at INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO merge_bot_lease (id, expires_at) VALUES (1, 0);
`);
exports.down = db => db.runSql('DROP TABLE IF EXISTS merge_bot_pulls; DROP TABLE IF EXISTS merge_bot_projects; DROP TABLE IF EXISTS merge_bot_lease;');
exports._meta = { version: 1 };
