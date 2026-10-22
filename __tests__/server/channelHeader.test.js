const render = require('../../server/utils/channelHeader');
test('renders the requested Jira title, emphasis and newlines', () => {
    const html = render('**Заголовок канала**\nФича-чат [USE-4617/2024 | Продвинутое управление](https://jira.parcsis.org/browse/BOXES-738)');
    expect(html).toContain('<strong>Заголовок канала</strong>\n');
    expect(html).toContain('href="https://jira.parcsis.org/browse/BOXES-738"');
    expect(html).toContain('>USE-4617/2024 | Продвинутое управление</a>');
});
test('links plain URLs with punctuation and balanced parentheses', () => {
    expect(render('https://example.com/a_(b).')).toContain('href="https://example.com/a_(b)"');
    expect(render('[Doc](https://example.com/a_(b))')).toContain('>Doc</a>');
    expect(render('https://example.com/?a=1&b=2')).toContain('?a=1&amp;b=2');
});
test('escapes HTML and attributes and rejects executable protocols', () => {
    const html = render('<img src=x onerror=alert(1)> [bad](javascript:alert(1)) [data](data:text/html,test) [quote](https://example.com/"onclick="x)');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('href="data:');
    expect(html).toContain('&quot;onclick=&quot;');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(render(null)).toBe('');
});
