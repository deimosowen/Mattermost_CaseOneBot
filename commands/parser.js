function parseStandardCommand(message) {
    return message.split(';').map(part => part.trim());
}

function parseSpaceFirstSeparatedCommand(message) {
    //разделить сообщение по первому пробелу
    const parts = message.split(/\s+/);
    const command = parts.shift();
    const rest = parts.join(' ');
    return [command, rest];
}

function parseMeetCommand(message) {
    const parts = message.split(/\s+/);
    const command = parts.shift();
    const durationIndex = parts.findIndex(p => /^\d+(m|h)$/.test(p));
    const duration = durationIndex !== -1 ? parts.splice(durationIndex, 1)[0] : '15m';

    const userParts = parts.filter(p => p.startsWith('@'));
    const userString = userParts.join(', ');

    const remainingParts = parts.filter(p => !p.startsWith('@'));
    const summary = remainingParts.join(' ');

    return [command, userString, summary, duration];
}

function parseReviewCommand(message) {
    const parts = message.trim().split(/\s+/);
    const command = parts.shift();

    const codePrefixes = ['CASEM', 'REN'];
    const codePattern = new RegExp(`^(?:${codePrefixes.join('|')})-\\d+$`, 'i');

    // 1) Код задачи
    let taskCode = null;
    const codeIndex = parts.findIndex(p => codePattern.test(p));
    if (codeIndex !== -1) {
        taskCode = parts[codeIndex].toUpperCase();
        parts.splice(codeIndex, 1); // удаляем только если нашли
    }

    // 2) PR/URL: поддерживается несколько ссылок (через пробел или запятую)
    const prLinks = [];
    for (let i = parts.length - 1; i >= 0; i--) {
        if (!/https?:\/\//i.test(parts[i])) continue;
        const pieces = parts[i].split(',').map(p => p.trim().replace(/^<|>$/g, '')).filter(Boolean);
        const links = pieces.filter(p => /^https?:\/\/\S+/i.test(p));
        const rest = pieces.filter(p => !/^https?:\/\/\S+/i.test(p));
        prLinks.unshift(...links);
        // ссылки исключаем из дальнейшего разбора, остальное (например, @reviewer) оставляем
        parts.splice(i, 1, ...rest);
    }
    const prLink = prLinks.length > 1 ? prLinks : (prLinks[0] || null);

    // 3) Ревьюверы: поддержка нескольких упоминаний и разделения запятыми
    const tokens = parts
        .flatMap(p => p.split(','))
        .map(t => t.trim())
        .filter(Boolean);

    const reviewers = Array.from(new Set(
        tokens.filter(t => /^@[\w.\-]+$/i.test(t))
    ));

    const reviewer = reviewers.length ? reviewers.join(' ') : null;

    return [command, taskCode, prLink, reviewer];
}

function parseReviewSettingsCommand(message) {
    // Разделяем по пробелам, сохраняя все аргументы
    const parts = message.trim().split(/\s+/);
    return parts;
}

const commandParsers = {
    '!meet': parseMeetCommand,
    '!reop': parseSpaceFirstSeparatedCommand,
    '!flaky-check': parseSpaceFirstSeparatedCommand,
    '!review': parseReviewCommand,
    '!review-settings': parseReviewSettingsCommand
};

function parseCommand(message) {
    const command = message.split(/\s+/, 1)[0];
    const parser = commandParsers[command] || parseStandardCommand;
    return parser(message);
}

module.exports = {
    parseCommand
};
