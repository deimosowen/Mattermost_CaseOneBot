// Интеграционный тест модели и миграции на реальной in-memory SQLite
jest.mock('../../db/index.js', () => {
    const sqlite3 = require('sqlite3');
    const util = require('util');
    const db = new sqlite3.Database(':memory:');
    db.all = util.promisify(db.all);
    db.get = util.promisify(db.get);
    db.runAsync = (sql, params = []) => new Promise((resolve, reject) => {
        db.run(sql, params, function (err) { err ? reject(err) : resolve({ lastID: this.lastID, changes: this.changes }); });
    });
    return db;
});
jest.mock('../../services/gitlabService', () => ({
    getProjectByName: jest.fn(async () => ({ project_id: 10 })),
    addMergeRequest: jest.fn(),
    STATUSES: { NEW: 'new' },
}));
jest.mock('../../services/jiraService', () => ({}));
jest.mock('../../services/reviewDistributionService', () => ({}));
jest.mock('../../mattermost/utils', () => ({}));
jest.mock('../../logger', () => {
    const mock = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
    mock.child = jest.fn(() => mock);
    return mock;
});

const db = require('../../db/index.js');
const GitlabService = require('../../services/gitlabService');
const migration = require('../../db/migrations/20261211120000-review-task-merge-requests');
const model = require('../../db/models/reviewTask');
const { deleteMergeRequestIfUnused } = require('../../db/models/gitlab');
const reviewTaskService = require('../../services/reviewTaskService');

const MR = n => `https://gitlab.example/group/proj/-/merge_requests/${n}`;

beforeAll(async () => {
    await db.runAsync(`CREATE TABLE review_task (id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id TEXT, post_id TEXT,
        user_id TEXT, task_key TEXT, merge_request_url TEXT, reviewer TEXT, status TEXT DEFAULT 'In Review',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, gitlab_merge_request_id INT)`);
    await db.runAsync('CREATE TABLE review_task_notification (id INTEGER PRIMARY KEY AUTOINCREMENT, review_task_id INT, created_at TEXT)');
    await db.runAsync('CREATE TABLE gitlab_merge_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INT, mr_iid INT, status TEXT)');
    await db.runAsync('CREATE TABLE feature_merge_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, feature_id INT, merge_request_id INT, role TEXT)');
    await db.runAsync(`INSERT INTO gitlab_merge_requests (id, project_id, mr_iid, status) VALUES
        (1, 10, 1, 'new'), (2, 10, 2, 'approved'), (3, 10, 3, 'new')`);
    // Легаси-задача: ссылка сохранена с хвостом /diffs
    await db.runAsync(`INSERT INTO review_task (id, task_key, post_id, merge_request_url, gitlab_merge_request_id)
        VALUES (1, 'CASEM-1', 'p1', ?, 1)`, [`${MR(1)}/diffs`]);
    await migration.up({ runSql: sql => db.runAsync(sql) });
    await migration.up({ runSql: sql => db.runAsync(sql) });
});

afterAll(done => { db.close(done); });

test('migration backfills legacy links once', async () => {
    const links = await model.getReviewTaskMergeRequests(1);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ merge_request_url: `${MR(1)}/diffs`, gitlab_merge_request_id: 1, mr_status: 'new' });
});

test('re-review adds only new MRs; legacy suffix URL and existing GitLab row are reused', async () => {
    // Строка MR !2 уже существует (например, её завела Feature Ready) — addMergeRequest вернёт объект
    GitlabService.addMergeRequest.mockImplementation(async ({ mr_iid }) => (mr_iid === 2 ? { id: 2, mr_iid: 2 } : 3));
    const reviewTask = await model.getReviewTaskByKey('CASEM-1');

    const { added, links } = await reviewTaskService.attachMergeRequestsToReviewTask(reviewTask, [MR(1), MR(2), MR(3)]);

    expect(added).toEqual([MR(2), MR(3)]);
    expect(links.map(l => [l.gitlab_merge_request_id, l.mr_status])).toEqual([[1, 'new'], [2, 'approved'], [3, 'new']]);
    const tracked = await model.getReviewTaskWithNotClosedMRs();
    expect(tracked.map(r => r.mr_iid)).toEqual([1, 2, 3]);
    expect(tracked.every(r => r.task_mr_count === 3)).toBe(true);

    const again = await reviewTaskService.attachMergeRequestsToReviewTask(reviewTask, [MR(1), MR(2), MR(3)]);
    expect(again.added).toEqual([]);
    expect(again.links).toHaveLength(3);
});

test('shared GitLab rows survive deletion while still referenced', async () => {
    await db.runAsync("INSERT INTO feature_merge_requests (feature_id, merge_request_id, role) VALUES (1, 2, '@c1-back')");
    await model.deleteTaskReview(1);
    expect(await deleteMergeRequestIfUnused(2)).toBe(0);
    expect(await deleteMergeRequestIfUnused(3)).toBe(1);
});

test('removing a feature MR re-points the primary MR of a task with other MRs', async () => {
    const id = await model.addReviewTask({ task_key: 'CASEM-9', post_id: 'p9', merge_request_url: MR(1), gitlab_merge_request_id: 1 });
    await model.addReviewTaskMergeRequest({ review_task_id: id, merge_request_url: MR(1), gitlab_merge_request_id: 1 });
    await model.addReviewTaskMergeRequest({ review_task_id: id, merge_request_url: MR(2), gitlab_merge_request_id: 2 });

    expect(await model.deleteReviewTasksByGitlabMergeRequestId(1)).toBe(0);
    expect(await model.getReviewTaskByKey('CASEM-9')).toMatchObject({ merge_request_url: MR(2), gitlab_merge_request_id: 2 });

    expect(await model.deleteReviewTasksByGitlabMergeRequestId(2)).toBe(1);
    expect(await model.getReviewTaskByKey('CASEM-9')).toBeNull();
});
