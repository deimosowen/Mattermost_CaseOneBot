jest.mock(require.resolve('axios', { paths: [require('path').resolve(__dirname, '../../../jira/proxy')] }), () => jest.fn());
const axios = require(require.resolve('axios', { paths: [require('path').resolve(__dirname, '../../../jira/proxy')] }));
const express = require('express');
let server;
beforeAll(async () => { server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve)); });
afterAll(async () => { await new Promise(resolve => server.close(resolve)); });
function request() {
    return { post(path) {
        let authorization;
        return {
            auth(username, password) { authorization = 'Basic ' + Buffer.from(username + ':' + password).toString('base64'); return this; },
            async send(data) {
                const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) }, body: JSON.stringify(data)
                });
                const text = await response.text();
                let body; try { body = JSON.parse(text); } catch (_) { body = null; }
                return { status: response.status, text, body };
            }
        };
    } };
}
const auth = require('../../../jira/proxy/middleware/authMiddleware');
const router = require('../../../jira/proxy/routes/jiraRest');
const app = express();
app.use(express.json());
app.use('/proxy/jira', auth, router);
const originalHost = process.env.JIRA_HOST;
beforeEach(() => { jest.clearAllMocks(); process.env.JIRA_HOST = 'jira.example'; });
afterAll(() => { if (originalHost === undefined) delete process.env.JIRA_HOST; else process.env.JIRA_HOST = originalHost; });

test.each(['jira.example', 'https://jira.example/'])('uses proxy JIRA_HOST %s and forwards auth, params and body', async host => {
    process.env.JIRA_HOST = host;
    axios.mockResolvedValue({ status: 200, data: { transitions: [{ id: '1', name: 'Open' }] } });
    const response = await request(app).post('/proxy/jira').auth('bot', 'test').send({ path: '/issue/CASEM-1/transitions', method: 'POST', data: { transition: { id: '1' } }, params: { expand: 'names' }, url: 'https://ignored.example' });
    expect(response.status).toBe(200);
    expect(response.body.transitions[0].name).toBe('Open');
    expect(axios).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://jira.example/rest/api/2/issue/CASEM-1/transitions', method: 'POST', data: { transition: { id: '1' } }, params: { expand: 'names' }, headers: { Authorization: 'Basic ' + Buffer.from('bot:test').toString('base64'), 'Content-Type': 'application/json' }, timeout: 30000, maxRedirects: 0 }));
});
test('requires authentication and refuses arbitrary destinations', async () => {
    expect((await request(app).post('/proxy/jira').send({ path: '/issue/CASEM-1' })).status).toBe(401);
    for (const path of ['https://other.example', '/issue/../serverInfo', '/issue/CASEM-1/../../serverInfo']) {
        expect((await request(app).post('/proxy/jira').auth('bot','test').send({ path })).status).toBe(400);
    }
    expect(axios).not.toHaveBeenCalled();
});
test('preserves upstream status without leaking errors', async () => {
    axios.mockRejectedValue(Object.assign(new Error('secret'), { response: { status: 403, data: 'secret' } }));
    const response = await request(app).post('/proxy/jira').auth('bot','test').send({ path: '/issue/CASEM-1' });
    expect(response.status).toBe(403);
    expect(response.text).not.toContain('secret');
});
