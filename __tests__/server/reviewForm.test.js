const fs = require('fs');
const path = require('path');
const vm = require('vm');
const source = fs.readFileSync(path.join(__dirname, '../../server/views/review.ejs'), 'utf8');

function fixture(response) {
    const elements = new Map();
    const get = id => {
        if (!elements.has(id)) elements.set(id, { value: '', checked: false, hidden: false, style: { setProperty(key, value) { this[key] = value; }, removeProperty(key) { delete this[key]; } }, classList: { add() {}, remove() {} } });
        return elements.get(id);
    };
    get('channelId').value = 'channel';
    get('reviewTypeNormal').checked = true;
    const context = vm.createContext({ document: { getElementById: get, querySelector: () => ({ value: get('reviewTypeArch').checked ? 'arch' : 'normal' }) },
        refreshReviewSummary: jest.fn(), fetchJsonWithTimeout: jest.fn(async () => response) });
    const start = source.indexOf('let channelArchSettings =');
    const end = source.indexOf('// Загрузка пользователей канала и настроек при выборе канала', start);
    vm.runInContext(source.slice(start, end), context);
    return { context, get };
}

test('architecture selection is available when channel settings allow it', async () => {
    const { context, get } = fixture({ allow_arch_review: true, arch_review_tag: '@arch-team' });
    await context.loadChannelSettings('channel');
    expect(get('reviewTypeBlock').style.display).toBe('block');
    expect(get('archReviewTag').value).toBe('@arch-team');
    context.toggleReviewTypeBlocks('arch');
    expect(get('reviewersBlock').style.display).toBe('none');
    expect(get('archReviewTagBlock').style.display).toBe('block');
    expect(get('contentTypeBlock').hidden).toBe(true);
    expect(get('contentTypePR').checked).toBe(true);
    context.toggleReviewTypeBlocks('normal');
    expect(get('reviewersBlock').style.display).toBe('block');
    expect(get('contentTypeBlock').hidden).toBe(false);
});

test('architecture disabled by channel settings stays unavailable', async () => {
    const { context, get } = fixture({ allow_arch_review: false });
    await context.loadChannelSettings('channel');
    expect(get('reviewTypeBlock').style.display).toBe('none');
    expect(get('reviewTypeNormal').checked).toBe(true);
});

test('settings failure is visible and a retry restores architecture selection', async () => {
    const { context, get } = fixture({ allow_arch_review: true });
    context.fetchJsonWithTimeout.mockRejectedValueOnce(new Error('offline'));
    await context.loadChannelSettings('channel');
    expect(get('channelSettingsStatus').hidden).toBe(false);
    expect(get('retryChannelSettings').hidden).toBe(false);
    await context.loadChannelSettings('channel');
    expect(get('reviewTypeBlock').style.display).toBe('block');
    expect(get('retryChannelSettings').hidden).toBe(true);
});

test('reviewer payload preserves existing optional selection, without assignment modes', () => {
    const values = { channelId: 'channel', taskKey: 'CASEM-1', mergeRequest: '', messageText: '', archReviewTag: '@arch' };
    const context = vm.createContext({ tasksSelect: null, mrSelect: null, reviewersSelect: { items: ['@one', '@two'] },
        selectedMergeRequests: () => ['https://g/a/-/merge_requests/1', 'https://g/b/-/merge_requests/2'],
        document: { getElementById: id => ({ value: values[id] }), querySelector: selector => ({ value: selector.includes('reviewType') ? 'normal' : 'pr' }) } });
    const start = source.indexOf('function reviewPayload()');
    vm.runInContext(source.slice(start, source.indexOf('function showReviewResult', start)), context);
    expect(context.reviewPayload().reviewer).toBe('@one, @two');
    expect(context.reviewPayload().mergeRequests).toEqual(['https://g/a/-/merge_requests/1', 'https://g/b/-/merge_requests/2']);
    context.reviewersSelect.items = [];
    expect(context.reviewPayload().reviewer).toBeNull();
    expect(source).not.toContain('assignmentMode');
});
