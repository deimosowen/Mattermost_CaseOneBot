const { containsCI: has, issues, affectedArea, panel } = require('./rules');
const protectedBranches = ['develop', 'prerelease', 'master', 'master_rshb_35', 'master_t+'];
class MergeEngine {
    constructor({ git, jira, rules, mode = 'observe', report = () => {}, beforeWrite = async () => {}, trace = () => {} }) {
        Object.assign(this, { git, jira, rules, mode, report, beforeWrite, trace });
    }
    async process(pull, open) {
        const actions = [];
        const state = { status: 'checking', actions, checkedAt: new Date().toISOString() };
        // Each adapter's mutating call uses this gate, including GetReviews' reviewer update.
        this.effect = async (name, args, fn, simulated) => {
            const action = { name, args, state: this.mode === 'active' ? 'started' : 'planned' };
            this.trace('action.' + action.state, { action: name });
            actions.push(action); await this.report(pull, state);
            if (this.mode !== 'active') return simulated;
            try { await this.beforeWrite(); const result = await fn(); action.state = result === false ? 'rejected' : 'done'; this.trace('action.' + action.state, { action: name }); return result; }
            catch (error) { action.state = 'error'; this.trace('action.error', { action: name }); throw error; }
        };
        try {
            await this.addBugLabel(pull);
            await this.conflicts(pull);
            await this.checkAndMerge(pull, open, state);
        } catch (error) {
            state.status = state.merged ? 'merged_error' : 'error';
            // Do not persist upstream response bodies, request configs or credentials.
            state.error = error.publicMessage || 'Ошибка проверки или действия. Проверьте доступность интеграций и журнал действий.';
            state.httpStatus = error.response?.status || null;
        }
        await this.report(pull, state);
        return state;
    }
    async write(name, args, fn, simulated) { return this.effect(name, args, fn, simulated); }
    async addBugLabel(pull) {
        const r = this.rules;
        if (has(pull.labels, r.bugLabel)) return;
        for (const key of issues(pull.body, r.jiraProject)) {
            const issue = await this.jira.getIssue(key);
            if (['Bug', 'Sub Bug'].includes(issue.type)) {
                await this.write('add-label', [pull.number, r.bugLabel], () => this.git.addLabels(pull.number, [r.bugLabel]));
                break; // Original does NOT update the local label snapshot here.
            }
        }
    }
    async conflicts(pull) {
        const r = this.rules;
        if (pull.mergeable == null || !r.conflictsLabel.trim()) return;
        if (pull.mergeable) {
            if (!pull.hasConflicts && pull.labels.includes(r.conflictsLabel)) await this.write('remove-label', [pull.number, r.conflictsLabel], () => this.git.removeLabel(pull.number, r.conflictsLabel));
            return;
        }
        if (has(protectedBranches, pull.head)) return;
        if (pull.hasConflicts && !pull.labels.includes(r.conflictsLabel)) await this.write('add-label', [pull.number, r.conflictsLabel], () => this.git.addLabels(pull.number, [r.conflictsLabel]));
    }

    async approved(pull, dismiss) {
        const reviews = (await this.git.reviews(pull.number)).filter(review => review.state !== 'COMMENTED');
        await this.write('reviewers', [pull.number, reviews.map(review => review.id)], () => this.git.reviewers(pull.number, reviews.map(review => review.id)));
        const latest = new Map(); reviews.forEach(review => latest.set(review.login, review.state === 'CHANGES_REQUESTED'));
        const commits = (await this.git.commits(pull.number)).sort((a, b) => new Date(b.date) - new Date(a.date));
        let approved = false;
        for (const commit of commits) {
            if (reviews.some(review => review.commit.toLowerCase() === commit.sha.toLowerCase() && review.state === 'active')) { approved = true; break; }
            const skipped = (commit.message.includes('Merge') && commit.message.includes('branch') && commit.message.includes(pull.base))
                || commit.message === 'Autoupdate schemas' || commit.message === `Autoresolve conflicts from ${pull.base} into ${pull.head}`;
            if (!skipped) break;
        }
        if (!approved && dismiss) for (const review of reviews.filter(review => review.state === 'active')) {
            // Source GitLab adapter only comments; it does NOT reset approvals.
            await this.write('dismiss-comment', [pull.number, review.id], () => this.git.comment(pull.number, 'Заапрувлен не последний коммит'));
        }
        return approved && ![...latest.values()].some(Boolean);
    }
    async checkAndMerge(pull, open, state) {
        const r = this.rules; let build = null, attempted = false;
        if (has(pull.labels, r.notMergeLabel)) state.status = 'blocked_label';
        else if (![r.mergeLabel, r.withoutReviewLabel, r.withoutChecksLabel].some(label => has(pull.labels, label))) state.status = 'no_label';
        else if (pull.mergeable !== true) state.status = pull.hasConflicts ? 'conflicts' : 'not_mergeable';
        else {
            const auto = has(pull.labels, r.withoutReviewLabel) || has(pull.labels, r.withoutChecksLabel);
            state.approved = await this.approved(pull, !auto && has(pull.labels, r.mergeLabel));
            if (!state.approved && !auto) state.status = 'approval';
            else {
                const skip = r.numberOfSuccessChecks === 0 || has(pull.labels, r.withoutChecksLabel);
                build = skip ? { overall: 'success', statuses: {} } : await this.git.build(pull.number);
                state.build = build; state.checksSkipped = skip;
                const success = skip || ((build.overall === 'success' || r.ignoreFailedChecks)
                    && Object.values(build.statuses).filter(status => status === 'success').length >= r.numberOfSuccessChecks);
                if (!success) state.status = 'checks';
                else {
                    if (!state.approved && auto) await this.write('approve', [pull.number], () => this.git.approve(pull.number));
                    const merged = await this.write('merge', [pull.number, pull.sha], () => this.git.merge(pull.number, pull.sha), false);
                    attempted = true;
                    state.merged = merged;
                    state.status = this.mode !== 'active' ? 'ready' : merged ? 'merged' : 'merge_rejected';
                    if (merged) {
                        for (const dependent of open.filter(other => other.base === pull.head)) {
                            const updated = await this.write('change-base', [dependent.number, pull.base], () => this.git.changeBase(dependent.number, pull.base));
                            dependent.base = updated.base; dependent.sha = updated.sha;
                        }
                        await this.write('delete-branch', [pull.head], () => this.git.deleteBranch(pull.head));
                        await this.updateJira(pull, open);
                    }
                }
            }
        }
        // Original skips reopen even when Merge() returns false after an attempted merge.
        if (!attempted) await this.reopen(pull, build);
    }
    async reopen(pull, build) {
        const r = this.rules;
        if (r.ignoreFailedChecks || pull.labels.includes(r.skipReopenLabel) || !r.reopenBuildParts.length) return;
        const keys = [];
        for (const key of issues(pull.body, r.jiraProject)) if (has(['In Review', 'Closed'], (await this.jira.getIssue(key)).status)) keys.push(key);
        if (!keys.length) return;
        build = build || await this.git.build(pull.number);
        if (!['error', 'failure'].includes(build.overall)) return;
        const failed = Object.entries(build.statuses).filter(([, status]) => ['error', 'failure'].includes(status)).map(([key]) => key);
        if (!failed.some(key => Object.hasOwn(r.buildParts, key) && r.reopenBuildParts.includes(r.buildParts[key]))) return;
        const comment = panel('Упали проверки в пулл реквесте', [`Пулл реквест:${pull.title} ${pull.url}`, 'Упавшие проверки:', ...failed]);
        for (const key of keys) await this.write('jira-transition', [key, 'Open'], () => this.jira.transition(key, 'Open', comment));
    }
    async updateJira(pull, open) {
        for (const key of issues(pull.body, this.rules.jiraProject)) {
            const issue = await this.jira.getIssue(key);
            if (issue.status !== 'In Review' || !has(['Bug', 'Sub bug', 'Sub task'], issue.type)) continue;
            const action = has(['Bug', 'Sub bug'], issue.type) ? 'Ready for testing' : key.startsWith('BOXES-') ? 'Close' : 'Closed';
            await this.write('jira-transition', [key, action], () => this.jira.transition(key, action));
            const area = affectedArea(pull.body);
            if (area.length) await this.write('jira-comment', [key, 'affected-area'], () => this.jira.comment(key, panel('Зона аффекта', area)));
            const parent = issue.parent ? await this.jira.getIssue(issue.parent) : null;
            await this.featureLinks(parent || issue, open);
        }
    }
    async featureLinks(issue, open) {
        const r = this.rules;
        const branch = issue.featureBranch || issue.labels.find(label => /feature\/.+/.test(label)) || (issue.labels.includes(r.featureBranchLabel) ? 'feature/' + issue.key : null);
        if (!branch) return;
        const pulls = open.filter(pull => pull.head === branch).sort((a, b) => a.number - b.number);
        if (!pulls.length) return;
        const comments = await this.jira.comments(issue.key);
        for (const pull of pulls) {
            const labels = pull.labels.filter(label => r.secondaryLabels.includes(label));
            const prefix = labels.length ? '[' + labels.join('][') + '] ' : '';
            if (pull.labels.includes(r.deployLabel)) {
                const url = r.siteUrlFormat.replaceAll('{0}', String(pull.number));
                if (!comments.some(comment => comment.includes(url))) await this.write('jira-comment', [issue.key, 'site'], () => this.jira.comment(issue.key, panel(prefix + 'Сайт', [url])));
            }
            const lines = [pull.url];
            if (r.buildLinks.length) lines.push('', 'ссылки на TeamCity:', ...r.buildLinks.map(url => '- ' + url.replaceAll('{pullNumber}', String(pull.number))));
            if (!comments.some(comment => comment.includes(pull.url))) await this.write('jira-comment', [issue.key, 'feature-pull'], () => this.jira.comment(issue.key, panel(prefix + r.repositoryLabel + ' пул', lines)));
        }
    }
}
module.exports = MergeEngine;
