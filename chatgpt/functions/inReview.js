const { getPost, getUser } = require('../../mattermost/utils');
const reviewCommand = require('../../commands/review');

const inReview = async ({ post_id, task_key, merge_request_url, merge_request_urls, reviewer }) => {
    try {
        const post = await getPost(post_id);
        const user = await getUser(post.user_id);
        const mergeRequests = Array.isArray(merge_request_urls) && merge_request_urls.length
            ? merge_request_urls
            : merge_request_url;

        await reviewCommand({ post_id, user_id: user.id, user_name: `@${user.username}`, args: [task_key, mergeRequests, reviewer] });

        return {
            data: 'Задача успешно переведена в статус In Review',
        };
    } catch (error) {
        return {
            data: 'Ошибка при переводе задачи в статус In Review',
        };
    }
}

module.exports = {
    name: 'inReview',
    description: 'Перевод задачи в статус In Review',
    parameters: {
        type: 'object',
        properties: {
            post_id: { type: 'string' },
            task_key: { type: 'string', description: 'Номер задачи в формате "CASEM-XXXXX"' },
            merge_request_url: { type: 'string', description: 'Ссылка на merge request. Если null, то берутся все ссылки из задачи' },
            merge_request_urls: { type: 'array', items: { type: 'string' }, description: 'Несколько ссылок на merge request, если пользователь указал больше одной' },
            reviewer: { type: 'string', description: 'Ревьювер. Имя пользователя, начиная с @' }
        },
    },
    function: inReview,
};