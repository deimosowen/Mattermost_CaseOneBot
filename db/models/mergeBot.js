const { defaults, validate } = require('../../services/mergeBot/rules');
function createStore(db) {
    const decode = row => ({ ...row, rules: validate(JSON.parse(row.rules_json)), rules_json: undefined });
    return {
        async projects() { return (await db.all('SELECT * FROM merge_bot_projects ORDER BY name')).map(decode); },
        async project(id) { const row = await db.get('SELECT * FROM merge_bot_projects WHERE id = ?', [id]); return row ? decode(row) : null; },
        async save(input) {
            const id = Number(input.project_id), name = String(input.name || '').trim();
            if (!Number.isSafeInteger(id) || id <= 0 || !name || name.length > 120 || !['disabled', 'observe', 'active'].includes(input.mode)) throw new Error('Проверьте ID, название и режим репозитория');
            const rules = JSON.stringify(validate(input.rules));
            if (input.id) {
                const result = await db.runAsync(`UPDATE merge_bot_projects SET project_id=?, name=?, mode=?, rules_json=?, revision=revision+1, checked_at=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=? AND revision=?`, [id, name, input.mode, rules, input.id, input.revision]);
                if (!result.changes) throw new Error('Настройки уже изменились. Обновите страницу');
            } else await db.runAsync('INSERT INTO merge_bot_projects (project_id,name,mode,rules_json) VALUES (?,?,?,?)', [id, name, input.mode, rules]);
        },
        async seed() {
            if ((await db.get('SELECT COUNT(*) AS count FROM merge_bot_projects')).count) return;
            for (const [id, name, rules] of [[1108, 'Back', defaults], [1109, 'Front', { ...defaults, repositoryLabel: 'Front-end', featureLabels: ['Not Merge'], numberOfSuccessChecks: 2 }]]) {
                await db.runAsync('INSERT OR IGNORE INTO merge_bot_projects (project_id,name,mode,rules_json) VALUES (?,?,?,?)', [id, name, 'disabled', JSON.stringify(rules)]);
            }
        },
        async pulls(projectId) {
            return (await db.all(`SELECT p.*, COALESCE(c.enabled,1) AS enabled, COALESCE(c.revision,0) AS control_revision
                FROM merge_bot_pulls p LEFT JOIN merge_bot_pull_controls c ON c.project_id=p.project_id AND c.iid=p.iid
                WHERE p.project_id=? AND p.is_open=1 ORDER BY p.iid DESC`, [projectId])).map(row => ({ ...JSON.parse(row.pull_json), ...JSON.parse(row.state_json), trackingEnabled: Boolean(row.enabled), controlRevision: row.control_revision, seenAt: row.seen_at }));
        },
        async tracking(projectId, iid) {
            const row = await db.get('SELECT enabled,revision FROM merge_bot_pull_controls WHERE project_id=? AND iid=?', [projectId,iid]);
            return row ? { enabled: Boolean(row.enabled), revision: row.revision } : { enabled: true, revision: 0 };
        },
        async setTracking({ projectId, iid, enabled, revision, userId }) {
            if (![projectId,iid].every(value => Number.isSafeInteger(value) && value > 0) || !Number.isSafeInteger(revision) || revision < 0 || typeof enabled !== 'boolean' || !userId) throw new Error('Некорректное управление MR');
            // Existence and optimistic revision check are part of the same statement.
            const result = await db.runAsync(`INSERT INTO merge_bot_pull_controls(project_id,iid,enabled,revision,updated_by)
                SELECT p.project_id,p.iid,?,1,? FROM merge_bot_pulls p
                JOIN merge_bot_projects project ON project.project_id=p.project_id
                WHERE p.project_id=? AND p.iid=? AND p.is_open=1
                    AND (?=0 OR EXISTS (SELECT 1 FROM merge_bot_pull_controls c WHERE c.project_id=p.project_id AND c.iid=p.iid))
                ON CONFLICT(project_id,iid) DO UPDATE SET enabled=excluded.enabled,revision=merge_bot_pull_controls.revision+1,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP
                WHERE merge_bot_pull_controls.revision=?`, [enabled ? 1 : 0,userId,projectId,iid,revision,revision]);
            if (!result.changes) throw new Error('MR недоступен или настройки уже изменились. Обновите страницу');
        },
        async discover(projectId, pull, seenAt) {
            const { body, ...snapshot } = pull;
            await db.runAsync(`INSERT INTO merge_bot_pulls(project_id,iid,pull_json,state_json,seen_at,is_open) VALUES (?,?,?,?,?,1)
                ON CONFLICT(project_id,iid) DO UPDATE SET pull_json=excluded.pull_json,seen_at=excluded.seen_at,is_open=1`,
                [projectId,pull.number,JSON.stringify(snapshot),JSON.stringify({ status:'queued',actions:[] }),seenAt]);
        },
        async record(projectId, pull, state, seenAt) {
            const { body, ...snapshot } = pull; // Descriptions may include sensitive Jira context; UI doesn't need them.
            await db.runAsync(`INSERT INTO merge_bot_pulls (project_id,iid,pull_json,state_json,seen_at,is_open) VALUES (?,?,?,?,?,1)
                ON CONFLICT(project_id,iid) DO UPDATE SET pull_json=excluded.pull_json,state_json=excluded.state_json,seen_at=excluded.seen_at,is_open=1`, [projectId, pull.number, JSON.stringify(snapshot), JSON.stringify(state), seenAt]);
        },
        async finish(projectId, seenAt, error = null, revision = null) {
            if (!error) await db.runAsync(`UPDATE merge_bot_pulls SET is_open=0 WHERE project_id=? AND seen_at<>?
                AND (? IS NULL OR EXISTS (SELECT 1 FROM merge_bot_projects p WHERE p.project_id=merge_bot_pulls.project_id AND p.revision=?))`, [projectId, seenAt,revision,revision]);
            await db.runAsync('UPDATE merge_bot_projects SET checked_at=?, error=? WHERE project_id=? AND (? IS NULL OR revision=?)', [seenAt, error, projectId,revision,revision]);
        },
        async acquire(owner, now, duration) { return Boolean((await db.runAsync('UPDATE merge_bot_lease SET owner=?, expires_at=? WHERE id=1 AND (expires_at<? OR owner=?)', [owner, now + duration, now, owner])).changes); },
        async renew(owner, now, duration) { return Boolean((await db.runAsync('UPDATE merge_bot_lease SET expires_at=? WHERE id=1 AND owner=? AND expires_at>?', [now+duration,owner,now])).changes); },
        async release(owner) { await db.runAsync('UPDATE merge_bot_lease SET expires_at=0, owner=NULL WHERE id=1 AND owner=?', [owner]); }
    };
}
module.exports = { createStore, getStore: () => createStore(require('../index')) };
