'use strict';
exports.up = db => db.runSql(`CREATE TABLE IF NOT EXISTS merge_bot_pull_controls (
    project_id INTEGER NOT NULL,
    iid INTEGER NOT NULL,
    enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
    revision INTEGER NOT NULL DEFAULT 1,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(project_id,iid)
)`);
exports.down = db => db.runSql('DROP TABLE IF EXISTS merge_bot_pull_controls');
exports._meta = { version: 1 };
