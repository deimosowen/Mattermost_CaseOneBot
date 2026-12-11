const db = require('../index.js');
const JiraStatusType = require('../../types/jiraStatusTypes');

const getReviewTaskByKey = async (task_key) => {
    try {
        const row = await db.get(`SELECT * FROM review_task WHERE task_key = ?`, [task_key]);
        return row || null;
    } catch (err) {
        throw err;
    }
}

const TRACKED_MR_COLUMNS = `
    rt.id, rt.channel_id, rt.post_id, rt.user_id, rt.task_key, rt.reviewer, rt.status,
    rt.created_at, rt.updated_at,
    rtmr.id AS review_task_merge_request_id,
    rtmr.merge_request_url,
    rtmr.gitlab_merge_request_id,
    gmr.project_id, gmr.mr_iid, gmr.status AS mr_status,
    (SELECT COUNT(*) FROM review_task_merge_requests cnt WHERE cnt.review_task_id = rt.id) AS task_mr_count
`;

/**
 * Все отслеживаемые (не merged/closed) MR задач ревью: одна строка на пару «задача + MR».
 */
const getReviewTaskWithNotClosedMRs = async () => {
    const rows = await db.all(`
        SELECT ${TRACKED_MR_COLUMNS}
        FROM review_task_merge_requests rtmr
        JOIN review_task rt ON rt.id = rtmr.review_task_id
        JOIN gitlab_merge_requests gmr ON gmr.id = rtmr.gitlab_merge_request_id
        WHERE gmr.status NOT IN (?, ?)
        ORDER BY rt.id, rtmr.id
    `, ['merged', 'closed']);
    return rows || [];
}

/**
 * Связи задач ревью с MR по GitLab project_id + iid (одна строка на пару «задача + MR»).
 */
const getReviewTaskMergeRequestsByGitlabMr = async (project_id, mr_iid) => {
    const rows = await db.all(`
        SELECT ${TRACKED_MR_COLUMNS}
        FROM review_task_merge_requests rtmr
        JOIN review_task rt ON rt.id = rtmr.review_task_id
        JOIN gitlab_merge_requests gmr ON gmr.id = rtmr.gitlab_merge_request_id
        WHERE gmr.project_id = ? AND gmr.mr_iid = ?
        ORDER BY rt.id, rtmr.id
    `, [project_id, mr_iid]);
    return rows || [];
}

const getReviewTaskByGitlabMergeRequestId = async (gitlab_merge_request_id) => {
    const row = await db.get(`
        SELECT rt.* FROM review_task rt
        WHERE rt.id IN (SELECT review_task_id FROM review_task_merge_requests WHERE gitlab_merge_request_id = ?)
           OR rt.gitlab_merge_request_id = ?
        ORDER BY rt.id DESC
        LIMIT 1
    `, [gitlab_merge_request_id, gitlab_merge_request_id]);
    return row || null;
}

/**
 * Список MR задачи ревью в порядке добавления.
 */
const getReviewTaskMergeRequests = async (review_task_id) => {
    const rows = await db.all(`
        SELECT rtmr.*, gmr.project_id, gmr.mr_iid, gmr.status AS mr_status
        FROM review_task_merge_requests rtmr
        LEFT JOIN gitlab_merge_requests gmr ON gmr.id = rtmr.gitlab_merge_request_id
        WHERE rtmr.review_task_id = ?
        ORDER BY rtmr.id
    `, [review_task_id]);
    return rows || [];
}

/**
 * MR сразу для нескольких задач ревью: Map<review_task_id, rows[]>.
 */
const getMergeRequestsForReviewTasks = async (review_task_ids) => {
    const ids = [...new Set((review_task_ids || []).filter(id => id != null))];
    const result = new Map(ids.map(id => [id, []]));
    if (!ids.length) {
        return result;
    }
    const rows = await db.all(`
        SELECT rtmr.*, gmr.project_id, gmr.mr_iid, gmr.status AS mr_status
        FROM review_task_merge_requests rtmr
        LEFT JOIN gitlab_merge_requests gmr ON gmr.id = rtmr.gitlab_merge_request_id
        WHERE rtmr.review_task_id IN (${ids.map(() => '?').join(', ')})
        ORDER BY rtmr.id
    `, ids);
    for (const row of rows || []) {
        if (!result.has(row.review_task_id)) result.set(row.review_task_id, []);
        result.get(row.review_task_id).push(row);
    }
    return result;
}

/**
 * Добавляет MR к задаче ревью (идемпотентно по URL).
 * @returns {Promise<{id: number, created: boolean}>}
 */
const addReviewTaskMergeRequest = async ({ review_task_id, merge_request_url, gitlab_merge_request_id = null }) => {
    const existing = await db.get(
        'SELECT * FROM review_task_merge_requests WHERE review_task_id = ? AND merge_request_url = ?',
        [review_task_id, merge_request_url]
    );
    if (existing) {
        if (gitlab_merge_request_id && !existing.gitlab_merge_request_id) {
            await db.runAsync(
                'UPDATE review_task_merge_requests SET gitlab_merge_request_id = ? WHERE id = ?',
                [gitlab_merge_request_id, existing.id]
            );
        }
        return { id: existing.id, created: false };
    }
    const result = await db.runAsync(
        `INSERT INTO review_task_merge_requests (review_task_id, merge_request_url, gitlab_merge_request_id)
         VALUES (?, ?, ?)`,
        [review_task_id, merge_request_url, gitlab_merge_request_id || null]
    );
    return { id: result.lastID, created: true };
}

const getReviewTaskByPostId = async (post_id) => {
    try {
        const row = await db.get(`SELECT * FROM review_task WHERE post_id = ?`, [post_id]);
        return row || null;
    } catch (err) {
        throw err;
    }
}

const getReviewTasksByStatus = async (status) => {
    try {
        const rows = await db.all(`SELECT * FROM review_task WHERE status = ?`, [status]);
        return rows || [];
    } catch (err) {
        throw err;
    }
}

const getNotClosedReviewTasks = async () => {
    try {
        const rows = await db.all(`SELECT * FROM review_task WHERE status NOT IN (?, ?)`, [JiraStatusType.CLOSED, JiraStatusType.DONE]);
        return rows || [];
    } catch (err) {
        throw err;
    }
}

const addReviewTask = async (task) => {
    return new Promise((resolve, reject) => {
        db.run(
            `INSERT INTO review_task (channel_id, post_id, user_id, task_key, merge_request_url, reviewer, gitlab_merge_request_id)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [task.channel_id, task.post_id, task.user_id, task.task_key, task.merge_request_url, task.reviewer, task.gitlab_merge_request_id],
            function (err) {
                if (err) reject(err);
                else resolve(this.lastID);
            }
        );
    });
}

const updateReviewTaskStatus = async (task) => {
    return new Promise((resolve, reject) => {
        db.run(
            `UPDATE review_task SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE task_key = ?`,
            [task.status, task.task_key],
            function (err) {
                if (err) reject(err);
                else resolve(this.changes);
            }
        );
    });
}

const updateReviewTaskReviewer = async (task) => {
    return new Promise((resolve, reject) => {
        db.run(
            `UPDATE review_task SET reviewer = ? WHERE task_key = ?`,
            [task.reviewer, task.task_key],
            function (err) {
                if (err) reject(err);
                else resolve(this.changes);
            }
        );
    });
}

const updateReviewTaskMetadata = async (task) => {
    const updates = [];
    const params = [];

    if (task.channel_id !== undefined) {
        updates.push('channel_id = ?');
        params.push(task.channel_id);
    }
    if (task.post_id !== undefined) {
        updates.push('post_id = ?');
        params.push(task.post_id);
    }
    if (task.user_id !== undefined) {
        updates.push('user_id = ?');
        params.push(task.user_id);
    }
    if (task.merge_request_url !== undefined) {
        updates.push('merge_request_url = ?');
        params.push(task.merge_request_url);
    }
    if (task.gitlab_merge_request_id !== undefined) {
        updates.push('gitlab_merge_request_id = ?');
        params.push(task.gitlab_merge_request_id);
    }

    if (!updates.length) {
        return 0;
    }

    updates.push('updated_at = CURRENT_TIMESTAMP');
    params.push(task.task_key);

    const result = await db.runAsync(`
        UPDATE review_task
        SET ${updates.join(', ')}
        WHERE task_key = ?
    `, params);
    return result.changes;
}

const getTaskNotifications = async (review_task_id) => {
    try {
        const rows = await db.all(`SELECT * FROM review_task_notification WHERE review_task_id = ? ORDER BY created_at DESC`, [review_task_id]);
        return rows || [];
    } catch (err) {
        throw err;
    }
}

const addTaskNotification = async (review_task_id) => {
    return new Promise((resolve, reject) => {
        db.run(
            `INSERT INTO review_task_notification (review_task_id) VALUES (?)`,
            [review_task_id],
            function (err) {
                if (err) reject(err);
                else resolve(this.lastID);
            }
        );
    });
}

const deleteTaskReview = async (review_task_id) => {
    await db.runAsync('DELETE FROM review_task_notification WHERE review_task_id = ?', [review_task_id]);
    await db.runAsync('DELETE FROM review_task_merge_requests WHERE review_task_id = ?', [review_task_id]);
    const result = await db.runAsync('DELETE FROM review_task WHERE id = ?', [review_task_id]);
    return result.changes;
};

/**
 * Удаляет MR из всех задач ревью. Задача, у которой это был единственный MR, удаляется целиком;
 * у остальных основной MR переключается на оставшийся.
 */
const deleteReviewTasksByGitlabMergeRequestId = async (gitlab_merge_request_id) => {
    const affected = await db.all(`
        SELECT DISTINCT rt.id FROM review_task rt
        LEFT JOIN review_task_merge_requests rtmr ON rtmr.review_task_id = rt.id
        WHERE rt.gitlab_merge_request_id = ? OR rtmr.gitlab_merge_request_id = ?
    `, [gitlab_merge_request_id, gitlab_merge_request_id]);

    await db.runAsync(
        'DELETE FROM review_task_merge_requests WHERE gitlab_merge_request_id = ?',
        [gitlab_merge_request_id]
    );

    let changes = 0;
    for (const { id } of affected || []) {
        const remaining = await db.get(
            'SELECT * FROM review_task_merge_requests WHERE review_task_id = ? ORDER BY id LIMIT 1',
            [id]
        );
        if (remaining) {
            await db.runAsync(`
                UPDATE review_task SET merge_request_url = ?, gitlab_merge_request_id = ?
                WHERE id = ? AND (gitlab_merge_request_id = ? OR gitlab_merge_request_id IS NULL)
            `, [remaining.merge_request_url, remaining.gitlab_merge_request_id, id, gitlab_merge_request_id]);
        } else {
            changes += await deleteTaskReview(id);
        }
    }
    return changes;
};


module.exports = {
    getReviewTaskByKey,
    getReviewTaskByPostId,
    getReviewTasksByStatus,
    getNotClosedReviewTasks,
    addReviewTask,
    updateReviewTaskStatus,
    updateReviewTaskReviewer,
    updateReviewTaskMetadata,
    getTaskNotifications,
    addTaskNotification,
    deleteTaskReview,
    deleteReviewTasksByGitlabMergeRequestId,
    getReviewTaskByGitlabMergeRequestId,
    getReviewTaskWithNotClosedMRs,
    getReviewTaskMergeRequestsByGitlabMr,
    getReviewTaskMergeRequests,
    getMergeRequestsForReviewTasks,
    addReviewTaskMergeRequest,
}
