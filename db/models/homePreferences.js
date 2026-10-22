function createRepository(db) {
    return {
        async getLayout(userId) {
            const row = await db.get('SELECT blocks_json FROM home_layout_preferences WHERE user_id = ?', [userId]);
            return row ? JSON.parse(row.blocks_json) : null;
        },
        async saveLayout(userId, blocks) {
            await db.runAsync(`INSERT INTO home_layout_preferences (user_id, blocks_json) VALUES (?, ?)
                ON CONFLICT(user_id) DO UPDATE SET blocks_json = excluded.blocks_json,
                updated_at = CURRENT_TIMESTAMP`, [userId, JSON.stringify(blocks)]);
        },
        async get(userId) {
            const row = await db.get('SELECT shortcuts_json FROM home_preferences WHERE user_id = ?', [userId]);
            if (!row) return null;
            const value = JSON.parse(row.shortcuts_json);
            return Array.isArray(value) ? value : null;
        },
        async save(userId, shortcuts) {
            await db.runAsync(`INSERT INTO home_preferences (user_id, shortcuts_json) VALUES (?, ?)
                ON CONFLICT(user_id) DO UPDATE SET shortcuts_json = excluded.shortcuts_json,
                updated_at = CURRENT_TIMESTAMP`, [userId, JSON.stringify(shortcuts)]);
        }
    };
}
module.exports = { createRepository,
    getLayout: (...args) => createRepository(require('../index')).getLayout(...args),
    saveLayout: (...args) => createRepository(require('../index')).saveLayout(...args),
    get: (...args) => createRepository(require('../index')).get(...args),
    save: (...args) => createRepository(require('../index')).save(...args)
};
