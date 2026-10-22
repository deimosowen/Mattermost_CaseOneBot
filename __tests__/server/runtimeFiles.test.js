const fs = require('fs');
const path = require('path');
const check = require('../../scripts/check-runtime-files');
const root = path.resolve(__dirname, '../..');
afterEach(() => jest.restoreAllMocks());
test('complete runtime includes worker lifecycle and authenticated Jira proxy route', () => {
    expect(check(root)).toBeGreaterThan(0);
});
test.each(['db/models/mergeBot.js', 'jira/proxy/routes/jiraRest.js', 'jira/proxy/package-lock.json'])('rejects an incomplete deployment missing %s', file => {
    const exists = fs.existsSync;
    jest.spyOn(fs, 'existsSync').mockImplementation(value => value === path.join(root, file) ? false : exists(value));
    expect(() => check(root)).toThrow(file);
});
test.each(['start', 'stop'])('rejects startup without worker %s hook', method => {
    const read = fs.readFileSync;
    jest.spyOn(fs, 'readFileSync').mockImplementation((file, options) => {
        const text = read(file, options);
        return file === path.join(root, 'index.js') ? text.replace(`require('./services/mergeBot').${method}()`, 'undefined') : text;
    });
    expect(() => check(root)).toThrow(`mergeBot.${method}()`);
});
test('rejects proxy without the authenticated merge-bot endpoint', () => {
    const read = fs.readFileSync;
    jest.spyOn(fs, 'readFileSync').mockImplementation((file, options) => {
        const text = read(file, options);
        return file === path.join(root, 'jira/proxy/app.js') ? text.replace("app.use('/proxy/jira', authMiddleware, require('./routes/jiraRest'))", '') : text;
    });
    expect(() => check(root)).toThrow('/proxy/jira');
});
