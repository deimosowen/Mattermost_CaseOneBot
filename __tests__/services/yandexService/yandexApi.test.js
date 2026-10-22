const YandexApi = require('../../../services/yandexService/api');

describe('YandexApi', () => {
    test('calendar query sends DAV property tags rather than name/namespace elements', async () => {
        const http = require('http');
        let body = '';
        const server = http.createServer((req,res) => {
            req.on('data', chunk => { body += chunk; });
            req.on('end', () => { res.writeHead(207, {'Content-Type':'application/xml'}); res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"/>'); });
        });
        await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
        try {
            const api = new YandexApi('test','test');
            api.client = {fetchCalendars:async()=>[{url:`http://127.0.0.1:${server.address().port}/calendar`}],calendarQuery:require('tsdav').calendarQuery};
            expect(await api.listEvents('20261012T070000Z','20261012T071000Z')).toEqual([]);
            expect(body).toContain('<d:getetag/>');
            expect(body).toContain('<c:calendar-data/>');
            expect(body).toContain('start="20261012T070000Z"');
            expect(body).not.toContain('<c:name>');
        } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    });
    describe('normalizeEventUrl', () => {
        test('keeps absolute CalDAV URLs unchanged', () => {
            const url = 'https://caldav.yandex.ru/calendars/user%40example.com/events-123/';

            expect(YandexApi.normalizeEventUrl(url)).toBe(url);
        });

        test('resolves relative event URLs against CalDAV base URL', () => {
            expect(YandexApi.normalizeEventUrl('/calendars/user%40example.com/events-123/event.ics'))
                .toBe('https://caldav.yandex.ru/calendars/user%40example.com/events-123/event.ics');
        });
    });
});
