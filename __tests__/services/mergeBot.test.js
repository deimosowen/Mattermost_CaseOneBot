const Engine = require('../../services/mergeBot/engine');
const { defaults, validate, issues, affectedArea, status } = require('../../services/mergeBot/rules');
function fixture(overrides = {}, ruleOverrides = {}, mode = 'active') {
    const git = Object.fromEntries(['addLabels', 'removeLabel', 'reviewers', 'comment', 'approve', 'deleteBranch'].map(name => [name, jest.fn(async () => undefined)]));
    Object.assign(git, {
        reviews: jest.fn(async () => [{ id: 5, login: 'ann', commit: 'sha', state: 'active' }]),
        commits: jest.fn(async () => [{ sha: 'sha', message: 'Feature', date: '2026-10-10T00:00:00Z' }]),
        build: jest.fn(async () => ({ overall: 'success', statuses: { '11': 'success', '12': 'success' } })),
        merge: jest.fn(async () => true), changeBase: jest.fn(async () => ({ base: 'develop', sha: 'new' }))
    });
    const jira = { getIssue: jest.fn(async key => ({ key, type: 'Story', status: 'In Review', labels: [] })), transition: jest.fn(), comment: jest.fn(), comments: jest.fn(async () => []) };
    const teamcity = { queue: jest.fn(async () => []), run: jest.fn(async () => true) };
    const pull = { number: 1, title: 'Title', body: '', url: 'https://gitlab.example/p/1', labels: ['Merge after build'], sha: 'sha', head: 'feature/a', base: 'develop', mergeable: true, hasConflicts: false, ...overrides };
    const engine = new Engine({ git, jira, teamcity, rules: { ...defaults, numberOfSuccessChecks: 2, ...ruleOverrides }, mode });
    return { engine, git, jira, teamcity, pull, run: open => engine.process(pull, open || [pull]) };
}
test.each(['Not Merge', 'not merge', 'NOT MERGE'])('veto %s overrides all merge labels', async label => {
    const f = fixture({ labels: [label, 'Merge without checks', 'Merge without review', 'Merge after build'] });
    expect((await f.run()).status).toBe('blocked_label'); expect(f.git.reviews).not.toHaveBeenCalled(); expect(f.git.merge).not.toHaveBeenCalled();
});
test('no label never merges; non-mergeable never approves', async () => {
    const a = fixture({ labels: [] }); expect((await a.run()).status).toBe('no_label');
    const b = fixture({ mergeable: false }); expect((await b.run()).status).toBe('not_mergeable'); expect(b.git.reviews).not.toHaveBeenCalled();
});
test('zero checks still requires approval and never reads builds in merge path', async () => {
    const f = fixture({}, { numberOfSuccessChecks: 0 }); f.git.reviews.mockResolvedValue([]);
    expect((await f.run()).status).toBe('approval'); expect(f.git.build).not.toHaveBeenCalled(); expect(f.git.approve).not.toHaveBeenCalled();
    f.git.reviews.mockResolvedValue([{ id: 5, login: 'ann', commit: 'sha', state: 'active' }]);
    expect((await f.run()).status).toBe('merged'); expect(f.git.build).not.toHaveBeenCalled();
});
test.each(['Merge without checks', 'MERGE WITHOUT CHECKS'])('%s skips checks and autoapproves', async label => {
    const f = fixture({ labels: [label] }); f.git.reviews.mockResolvedValue([]);
    await f.run(); expect(f.git.build).not.toHaveBeenCalled(); expect(f.git.approve).toHaveBeenCalledWith(1);
    expect(f.git.merge).toHaveBeenCalledWith(1, 'sha');
});
test('without review still requires checks; autoapprove happens after passing them', async () => {
    const f = fixture({ labels: ['Merge without review'] }); f.git.reviews.mockResolvedValue([]);
    f.git.build.mockResolvedValue({ overall: 'failure', statuses: { x: 'success' } });
    expect((await f.run()).status).toBe('checks'); expect(f.git.approve).not.toHaveBeenCalled();
    f.git.build.mockResolvedValue({ overall: 'failure', statuses: { x: 'success', y: 'success', z: 'failure' } });
    expect((await f.run()).status).toBe('merged'); expect(f.git.approve).toHaveBeenCalled();
});
test('ignore failed checks never bypasses minimum count; false requires successful overall status', async () => {
    const f = fixture({}, { ignoreFailedChecks: false, reopenBuildParts: [] });
    f.git.build.mockResolvedValue({ overall: 'pending', statuses: { x: 'success', y: 'success' } });
    expect((await f.run()).status).toBe('checks');
});
test('no pipeline is an error for ignoreFailedChecks=true, preserving source null-status behavior', async () => {
    const f = fixture(); f.git.build.mockResolvedValue({ overall: 'pending', statuses: null });
    expect((await f.run()).status).toBe('error'); expect(f.git.merge).not.toHaveBeenCalled();
});
test.each(['Merge branch develop into feature/a', 'Autoupdate schemas', 'Autoresolve conflicts from develop into feature/a'])('skips technical commit %s when evaluating approve', async message => {
    const f = fixture(); f.git.commits.mockResolvedValue([{ sha: 'new', message, date: '2026-10-11' }, { sha: 'sha', message: 'Feature', date: '2026-10-10' }]);
    expect((await f.run()).status).toBe('merged');
});
test('a new ordinary commit dismisses by comment, without resetting approvals', async () => {
    const f = fixture(); f.git.commits.mockResolvedValue([{ sha: 'new', message: 'Fix', date: '2026-10-11' }, { sha: 'sha', message: 'Feature', date: '2026-10-10' }]);
    expect((await f.run()).status).toBe('approval'); expect(f.git.comment).toHaveBeenCalledWith(1, 'Заапрувлен не последний коммит');
});
test('latest non-commented review per user controls changes requested', async () => {
    const f = fixture(); f.git.reviews.mockResolvedValue([{ id: 1, login: 'ann', commit: 'sha', state: 'active' }, { id: 2, login: 'bob', commit: 'sha', state: 'CHANGES_REQUESTED' }, { id: 3, login: 'bob', commit: 'sha', state: 'COMMENTED' }]);
    expect((await f.run()).status).toBe('approval'); expect(f.git.comment).not.toHaveBeenCalled();
});
test('conflict labels precede veto but never launch a resolver', async () => {
    const f = fixture({ mergeable: false, hasConflicts: true, labels: ['Not Merge', 'Merge after build'] });
    await f.run(); expect(f.git.addLabels).toHaveBeenCalledWith(1, ['Conflicts']); expect(f.teamcity.run).not.toHaveBeenCalled(); expect(f.git.merge).not.toHaveBeenCalled();
    const lower = fixture({ mergeable: false, hasConflicts: true, labels: ['merge after build'] }); await lower.run(); expect(lower.teamcity.run).not.toHaveBeenCalled();
});
test('without-review alone does not trigger resolver, protected heads skip conflict handling, queued builds are not duplicated', async () => {
    const a = fixture({ mergeable: false, hasConflicts: true, labels: ['Merge without review'] }); await a.run(); expect(a.teamcity.queue).not.toHaveBeenCalled();
    const b = fixture({ mergeable: false, hasConflicts: true, head: 'DEVELOP' }); await b.run(); expect(b.git.addLabels).not.toHaveBeenCalled(); expect(b.teamcity.queue).not.toHaveBeenCalled();
    const c = fixture({ mergeable: false, hasConflicts: true }); c.teamcity.queue.mockResolvedValue(['1']); await c.run(); expect(c.teamcity.run).not.toHaveBeenCalled();
});
test('cleared conflicts remove only exact configured label', async () => {
    const f = fixture({ labels: ['Conflicts'] }); await f.run(); expect(f.git.removeLabel).toHaveBeenCalledWith(1, 'Conflicts');
});
test('legacy resolver settings cannot restart conflict resolution', async () => {
    const f=fixture({mergeable:false,hasConflicts:true,labels:['Autoresolve conflicts','Merge after build']}, {enableConflictsResolver:true});
    await f.run(); expect(f.teamcity.run).not.toHaveBeenCalled(); expect(f.teamcity.queue).not.toHaveBeenCalled();
    expect(validate({enableConflictsResolver:true,resolverBuildType:'old',resolveLabel:'old'})).not.toHaveProperty('enableConflictsResolver');
});
test('merge uses captured SHA then retargets dependents before deleting branch', async () => {
    const f = fixture(); const dependent = { ...f.pull, number: 2, base: f.pull.head };
    await f.run([f.pull, dependent]); expect(f.git.merge).toHaveBeenCalledWith(1, 'sha'); expect(dependent.base).toBe('develop'); expect(dependent.sha).toBe('new');
    expect(f.git.changeBase.mock.invocationCallOrder[0]).toBeLessThan(f.git.deleteBranch.mock.invocationCallOrder[0]);
});
test('failed merge never deletes branches or updates Jira; post-merge errors are distinguished', async () => {
    const f = fixture(); f.git.merge.mockResolvedValue(false); expect((await f.run()).status).toBe('merge_rejected'); expect(f.git.deleteBranch).not.toHaveBeenCalled();
    f.git.merge.mockResolvedValue(true); f.git.deleteBranch.mockRejectedValue(new Error('network'));
    expect((await f.run()).status).toBe('merged_error');
});
test('observation performs no writes, including reviewer changes and conflict builds', async () => {
    const f = fixture({ labels: ['Merge without checks'] }, {}, 'observe'); f.git.reviews.mockResolvedValue([]);
    const result = await f.run(); expect(result.status).toBe('ready'); expect(result.actions.map(a => a.name)).toEqual(['reviewers', 'approve', 'merge']);
    for (const name of ['reviewers', 'approve', 'merge', 'deleteBranch']) expect(f.git[name]).not.toHaveBeenCalled();
    const c = fixture({ mergeable: false, hasConflicts: true }, {}, 'observe'); await c.run(); expect(c.teamcity.run).not.toHaveBeenCalled(); expect(c.git.addLabels).not.toHaveBeenCalled();
});
test.each([['Bug', 'CASEM', 'Ready for testing'], ['Sub bug', 'CASEM', 'Ready for testing'], ['Sub task', 'CASEM', 'Closed'], ['Sub task', 'BOXES', 'Close']])('Jira %s/%s uses exact transition %s', async (type, project, action) => {
    const key = project + '-1'; const f = fixture({ body: `:ledger: https://jira.parcsis.org/browse/${key} :fire:\n:chains: Зона аффекта\n---\nAPI\n\n:speech_balloon: Комментарии` }, { jiraProject: project });
    f.jira.getIssue.mockResolvedValue({ key, type, status: 'In Review', labels: [] });
    await f.run(); expect(f.jira.transition).toHaveBeenCalledWith(key, action); expect(f.jira.comment).toHaveBeenCalledWith(key, '{panel:title=Зона аффекта}\r\nAPI\r\n{panel}\r\n');
});
test('reopen is independent of merge label and uses status IDs / exact skip label', async () => {
    const f = fixture({ labels: ['Not Merge'], body: ':ledger: https://jira.parcsis.org/browse/CASEM-1 :fire:' }, { ignoreFailedChecks: false, buildParts: { '11': 'test' } });
    f.git.build.mockResolvedValue({ overall: 'failure', statuses: { '11': 'failure' } });
    await f.run(); expect(f.jira.transition).toHaveBeenCalledWith('CASEM-1', 'Open', expect.stringContaining('Упавшие проверки:'));
    f.pull.labels.push('SkipTaskReopen'); f.jira.transition.mockClear(); await f.run(); expect(f.jira.transition).not.toHaveBeenCalled();
});
test('feature links use parent, deploy and secondary labels without duplicating existing URLs', async () => {
    const f = fixture({ body: ':ledger: https://jira.parcsis.org/browse/CASEM-1 :fire:' });
    f.jira.getIssue.mockImplementation(async key => key === 'CASEM-1' ? { key, status: 'In Review', type: 'Sub task', parent: 'CASEM-2', labels: [] } : { key, labels: ['feature/epic'] });
    const feature = { ...f.pull, number: 3, url: 'https://gitlab.example/p/3', head: 'feature/epic', labels: ['Deploy', 'AQA'] };
    f.jira.comments.mockResolvedValue(['already https://gitlab.example/p/3']);
    await f.run([f.pull, feature]); expect(f.jira.comment).toHaveBeenCalledTimes(1); expect(f.jira.comment).toHaveBeenCalledWith('CASEM-2', expect.stringContaining('{panel:title=[AQA] Сайт}'));
});
test('rules validate types and retain zero; source parsers keep duplicates and require section markers', () => {
    expect(validate({ numberOfSuccessChecks: 0 }).numberOfSuccessChecks).toBe(0);
    expect(() => validate({ ignoreFailedChecks: 'false' })).toThrow(); expect(() => validate({ intervalSeconds: 0 })).toThrow();
    expect(issues(':ledger: https://jira.parcsis.org/browse/CASEM-1 https://jira.parcsis.org/browse/CASEM-1 :fire:', 'CASEM')).toEqual(['CASEM-1', 'CASEM-1']);
    expect(issues('https://jira.parcsis.org/browse/CASEM-1', 'CASEM')).toEqual([]);
    expect(affectedArea(':chains: Зона аффекта\n---\nAPI\n\n:fire: Test')).toEqual(['API']);
    expect(status('skipped')).toBe('failure'); expect(status('manual')).toBe('pending');
});
