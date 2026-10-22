const fs = require('fs');
const path = require('path');

function checkRuntimeFiles(root) {
    const required = [
        'index.js', 'jira/proxy/app.js', 'jira/proxy/server.js',
        'jira/proxy/routes/jiraRest.js', 'jira/proxy/package-lock.json',
        'services/mergeBot/index.js', 'services/mergeBot/rules.js',
        'services/mergeBot/engine.js', 'services/mergeBot/adapters.js',
        'db/models/mergeBot.js',
        'db/migrations/20261010120000-merge-bot.js',
        'db/migrations/20261010130000-merge-bot-pull-controls.js',
        'server/controllers/mergeBotController.js',
        'server/utils/mergeBotList.js', 'server/utils/mergeBotSchedule.js',
        'server/views/mergeBot.ejs', 'server/views/mergeBotSettings.ejs',
        'public/css/merge-bot.css', 'public/js/merge-bot.js',
        'services/yandexService/diagnostics.js', 'package-lock.json'
    ];
    const missing = required.filter(file => !fs.existsSync(path.join(root, file)));
    if (missing.length) throw new Error('Неполная поставка приложения. Отсутствуют:\n' + missing.join('\n'));
    const startup = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
    for (const method of ['start', 'stop']) {
        if (!startup.includes(`require('./services/mergeBot').${method}()`)) {
            throw new Error(`index.js не вызывает mergeBot.${method}()`);
        }
    }
    const proxy = fs.readFileSync(path.join(root, 'jira/proxy/app.js'), 'utf8');
    if (!proxy.includes("app.use('/proxy/jira', authMiddleware, require('./routes/jiraRest'))")) {
        throw new Error('Jira-прокси не подключает защищённый маршрут /proxy/jira');
    }
    return required.length;
}

if (require.main === module) {
    try {
        const count = checkRuntimeFiles(path.resolve(process.argv[2] || path.join(__dirname, '..')));
        console.log(`Проверено обязательных файлов: ${count}`);
    } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = checkRuntimeFiles;
