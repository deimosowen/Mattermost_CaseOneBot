'use strict';

/**
 * Несколько Merge Request на одну задачу ревью.
 * review_task.merge_request_url / gitlab_merge_request_id остаются «основным» MR
 * для обратной совместимости, полный список хранится в review_task_merge_requests.
 */
exports.up = async function (db) {
    await db.runSql(`CREATE TABLE IF NOT EXISTS review_task_merge_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        review_task_id INTEGER NOT NULL REFERENCES review_task(id) ON DELETE CASCADE,
        gitlab_merge_request_id INTEGER REFERENCES gitlab_merge_requests(id) ON DELETE SET NULL,
        merge_request_url TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(review_task_id, merge_request_url)
    )`);
    await db.runSql(`CREATE INDEX IF NOT EXISTS idx_review_task_merge_requests_gitlab
        ON review_task_merge_requests(gitlab_merge_request_id)`);
    await db.runSql(`INSERT OR IGNORE INTO review_task_merge_requests (review_task_id, gitlab_merge_request_id, merge_request_url)
        SELECT id, gitlab_merge_request_id, merge_request_url
        FROM review_task
        WHERE merge_request_url IS NOT NULL AND TRIM(merge_request_url) <> ''`);
};

exports.down = function (db) {
    return db.runSql('DROP TABLE IF EXISTS review_task_merge_requests');
};

exports._meta = { version: 1 };
