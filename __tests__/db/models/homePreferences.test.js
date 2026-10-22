const sqlite3 = require('sqlite3');
const util = require('util');
const migration = require('../../../db/migrations/20260920120000-home-preferences');
const { createRepository } = require('../../../db/models/homePreferences');
let db, repository;
beforeEach(async () => {
    db = new sqlite3.Database(':memory:');
    db.get = util.promisify(db.get).bind(db);
    db.runAsync = (sql, params = []) => new Promise((resolve, reject) => db.run(sql, params, error => error ? reject(error) : resolve()));
    await migration.up({ runSql: sql => db.runAsync(sql) });
    await require('../../../db/migrations/20260920130000-home-layout').up({ runSql: sql => db.runAsync(sql) });
    repository = createRepository(db);
});
afterEach(() => new Promise(resolve => db.close(resolve)));
test('layout is per user and independent of saved shortcuts, including all hidden', async () => {
    expect(await repository.getLayout('first')).toBeNull();
    await repository.save('first', ['review']);
    await repository.saveLayout('first', ['duties', 'reviews']);
    await repository.saveLayout('second', []);
    expect(await repository.getLayout('first')).toEqual(['duties', 'reviews']);
    expect(await repository.getLayout('second')).toEqual([]);
    expect(await repository.get('first')).toEqual(['review']);
});
test('persists order per user, distinguishes no preferences from intentionally empty', async () => {
    expect(await repository.get('first')).toBeNull();
    await repository.save('first', ['reminders', 'review']);
    await repository.save('second', ['duty_list']);
    expect(await repository.get('first')).toEqual(['reminders', 'review']);
    await repository.save('first', []);
    expect(await repository.get('first')).toEqual([]);
    expect(await repository.get('second')).toEqual(['duty_list']);
});
test('migration is repeatable without removing preferences', async () => {
    await repository.save('first', ['review']);
    await migration.up({ runSql: sql => db.runAsync(sql) });
    expect(await repository.get('first')).toEqual(['review']);
});
