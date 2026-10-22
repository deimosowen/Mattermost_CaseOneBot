// Source: caseone/githubmergebot @ 49d45ee31e7e14a3feb935621d523a36fbacf163.
// Preserve case sensitivity where the original uses Enumerable.Contains/Intersect.
const defaults = {
    mergeLabel: 'Merge after build', notMergeLabel: 'Not Merge', withoutChecksLabel: 'Merge without checks',
    withoutReviewLabel: 'Merge without review', conflictsLabel: 'Conflicts',
    numberOfSuccessChecks: 9, ignoreFailedChecks: true, intervalSeconds: 300,
    jiraProject: 'CASEM', skipReopenLabel: 'SkipTaskReopen', bugLabel: 'Bug',
    reopenBuildParts: ['build', 'test', 'schema'],
    buildParts: {
        'CasePro pull requests (build) (Pulls)': 'build',
        'CasePro pull requests (tests) 0 (Pulls)': 'test',
        'CasePro pull requests (tests) 1 (Pulls)': 'test',
        'CasePro pull requests (tests) 2 (Pulls)': 'test',
        'CasePro pull requests (tests) 3 (Pulls)': 'test',
        'continuous-integration/teamcity-schema-update': 'schema'
    },
    featureBranchLabel: 'фичабранч', deployLabel: 'Deploy', siteUrlFormat: 'https://pull{0}.test.case.one/',
    repositoryLabel: 'Back-end', secondaryLabels: ['AQA'], featureLabels: ['Deploy', 'Not Merge'],
    buildLinks: ['[Deploy|https://ci.pravo.tech/viewType.html?buildTypeId=CasePro_Deploy_Pulls&branch_CasePro_Deploy={pullNumber}&tab=buildTypeStatusDiv]'],
    featureStoriesQuery: "project = CASEM AND issuetype = Story AND status not in (Resolved, Closed, Waiting) AND (labels = {labels} OR 'Feature branch' = {labels})",
    ageClosedPullInDays: 3,
    baseRefByBuildType: { CasePro_Develop: 'develop', CasePro_Prerelease: 'prerelease', CasePro_Release: 'master', CasePro_CaseProFstek: 'fstek' }
};
const containsCI = (values, value) => values.some(item => item.toLowerCase() === value.toLowerCase());
function validate(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Правила должны быть объектом');
    // Old saved profiles may contain these keys. They cannot re-enable the removed resolver.
    input = { ...input };
    for (const key of ['enableConflictsResolver', 'resolverBuildType', 'resolveLabel']) delete input[key];
    const rules = { ...defaults, ...input };
    for (const key of Object.keys(input)) if (!Object.hasOwn(defaults, key)) throw new Error('Неизвестное правило: ' + key);
    for (const [key, value] of Object.entries(rules)) {
        const base = defaults[key];
        if (Array.isArray(base)) {
            if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw new Error('Некорректный список: ' + key);
        } else if (typeof base === 'object') {
            if (!value || typeof value !== 'object' || Array.isArray(value) || Object.values(value).some(item => typeof item !== 'string')) throw new Error('Некорректное соответствие: ' + key);
        } else if (typeof base !== typeof value) throw new Error('Некорректный тип: ' + key);
    }
    for (const key of ['numberOfSuccessChecks', 'ageClosedPullInDays']) if (!Number.isInteger(rules[key]) || rules[key] < 0) throw new Error('Некорректное число: ' + key);
    if (!Number.isInteger(rules.intervalSeconds) || rules.intervalSeconds < 10) throw new Error('Интервал должен быть не меньше 10 секунд');
    if (!/^[A-Z][A-Z0-9_]*$/.test(rules.jiraProject)) throw new Error('Некорректный префикс Jira');
    for (const key of ['mergeLabel', 'notMergeLabel', 'withoutChecksLabel', 'withoutReviewLabel']) if (!rules[key].trim()) throw new Error('Пустой лейбл: ' + key);
    return rules;
}
const formKeys = ['mergeLabel','notMergeLabel','withoutReviewLabel','withoutChecksLabel','numberOfSuccessChecks','intervalSeconds','ignoreFailedChecks'];
function fromForm(body) {
    const rules = body.rules ? JSON.parse(body.rules) : {};
    if (Object.hasOwn(body, 'rule_numberOfSuccessChecks')) {
        for (const key of formKeys) {
            const value = body['rule_' + key];
            if (typeof value !== 'string' || !value.trim()) throw new Error('Заполните правило: ' + key);
            if (['numberOfSuccessChecks','intervalSeconds'].includes(key)) {
                if (!/^\d+$/.test(value)) throw new Error('Некорректное число');
                rules[key] = Number(value);
            } else if (key === 'ignoreFailedChecks') {
                if (!['true','false'].includes(value)) throw new Error('Некорректная политика проверок');
                rules[key] = value === 'true';
            } else rules[key] = value;
        }
    }
    return validate(rules);
}
function issues(body, project) {
    if (typeof body !== 'string') throw new TypeError('Pull description is null');
    // Preserve the greedy prefix and lazy repeated group from .NET, including backtracking.
    const url = 'https?://jira\\.parcsis\\.org/browse/(' + project + '-\\d+)';
    const section = new RegExp('.*:ledger:.*?((?:' + url + '.*?)+):fire:', 's').exec(body);
    return section ? [...section[1].matchAll(new RegExp(url, 'g'))].map(match => match[1]) : [];
}
function affectedArea(body) {
    const lines = body.split('\n'); let i = lines.indexOf(':chains: Зона аффекта');
    if (i < 0) return [];
    while (lines[i] === ':chains: Зона аффекта') i++;
    while (lines[i] === '---') i++;
    const result = [];
    while (i < lines.length && !/^:.+?: .+$/.test(lines[i])) result.push(lines[i++]);
    while (result[result.length - 1] === '') result.pop();
    return result;
}
const panel = (title, lines) => ['{panel:title=' + title + '}', ...lines, '{panel}', ''].join('\r\n');
const status = value => value === 'success' ? 'success' : ['failed', 'canceled', 'skipped'].includes(value) ? 'failure' : 'pending';
module.exports = { defaults, validate, fromForm, formKeys, containsCI, issues, affectedArea, panel, status };
