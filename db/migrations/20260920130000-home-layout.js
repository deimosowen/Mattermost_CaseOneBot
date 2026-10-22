'use strict';
exports.up = db => db.runSql(`CREATE TABLE IF NOT EXISTS home_layout_preferences (
    user_id TEXT PRIMARY KEY,
    blocks_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)`);
exports.down = db => db.runSql('DROP TABLE IF EXISTS home_layout_preferences');
exports._meta = { version: 1 };
