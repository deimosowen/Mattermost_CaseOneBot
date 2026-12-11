const BaseCronService = require('./baseCronService');
const { getReviewTaskWithNotClosedMRs, getReviewTaskMergeRequests } = require('../db/models/reviewTask');
const { formatMergeRequestReference } = require('../services/gitlabService/gitlabHelper');
const { postMessageInTreed, addReaction } = require('../mattermost/utils');
const GitlabService = require('../services/gitlabService');
const reviewDistributionService = require('../services/reviewDistributionService');
const config = require('../config');
const logger = require('../logger').child('review');

class ReviewCronService extends BaseCronService {
    constructor() {
        super('ReviewCron');
        this.gitlab = GitlabService;
        this.statuses = GitlabService.STATUSES;
        this.reaction = 'heavy_check_mark';
        this.autoAssignment = false;
        // Fallback: каждые 30 минут если webhook включен, каждую минуту если отключен
        this.shedule = config.USE_GITLAB_WEBHOOK ? '*/30 * * * *' : '* * * * *';
    }

    async loadJobsFromDb() {
        this.createJob('review_polling', this.shedule, async () => {
            const reviewTasks = await getReviewTaskWithNotClosedMRs();
            if (!reviewTasks.length) {
                return;
            }

            for (const reviewTask of reviewTasks) {
                try {
                    const mr = await this.gitlab.getMergeRequestStatus(reviewTask.project_id, reviewTask.mr_iid);
                    if (!mr) continue;

                    if (mr.status !== reviewTask.mr_status) {
                        await this.gitlab.updateReviewTaskStatus(reviewTask.gitlab_merge_request_id, mr.status);

                        let message = this._formatStatusMessage(mr.status);
                        if (Number(reviewTask.task_mr_count) > 1) {
                            message += `\n${formatMergeRequestReference(reviewTask.merge_request_url)}`;
                        }
                        await postMessageInTreed(reviewTask.post_id, message);

                        if (mr.status === this.statuses.APPROVED && await this._allMergeRequestsApproved(reviewTask.id)) {
                            await addReaction(reviewTask.post_id, this.reaction);
                        }
                    }
                } catch (error) {
                    logger.error(`[GitlabCron] Ошибка polling MR ${reviewTask.mr_iid}: ${error.message}`);
                }
            }
        });

        // Добавляем задачу для автоматического распределения ревьюеров
        if (this.autoAssignment) {
            this.createJob('review_auto_assignment', this.shedule, async () => {
                await this._processAutoReviewAssignment();
            });
        }
    }

    /**
     * Все MR задачи аппрувнуты или уже влиты (для одного MR — то же, что «этот MR аппрувнут»).
     */
    async _allMergeRequestsApproved(reviewTaskId) {
        const links = await getReviewTaskMergeRequests(reviewTaskId);
        // mr_status == null — строка MR удалена; такие связи не учитываем
        const tracked = links.filter(link => link.gitlab_merge_request_id && link.mr_status != null
            && link.mr_status !== this.statuses.CLOSED);
        return tracked.length > 0
            && tracked.every(link => [this.statuses.APPROVED, this.statuses.MERGED].includes(link.mr_status));
    }

    /**
     * Обрабатывает автоматическое назначение ревьюеров для задач без назначенного ревьюера
     */
    async _processAutoReviewAssignment() {
        try {
            const rows = await getReviewTaskWithNotClosedMRs();
            // Одна строка на каждый MR — оставляем по одной на задачу
            const reviewTasks = [...new Map(rows.map(row => [row.id, row])).values()];

            for (const reviewTask of reviewTasks) {
                // Проверяем, есть ли уже назначенный ревьюер
                if (reviewTask.reviewer) {
                    continue;
                }

                // Получаем настройки канала
                const channelSettings = await reviewDistributionService.getChannelSettings(reviewTask.channel_id);

                if (!channelSettings || !channelSettings.is_enabled) {
                    continue;
                }

                // Автоматически назначаем ревьюера
                const assignedReviewer = await reviewDistributionService.assignReviewerForTask(
                    reviewTask.channel_id,
                    reviewTask.task_key
                );

                if (assignedReviewer) {
                    logger.debug(`[ReviewCron] Автоматически назначен ревьюер ${assignedReviewer.user_name} для задачи ${reviewTask.task_key}`);
                }
            }
        } catch (error) {
            logger.error(`[ReviewCron] Ошибка автоматического назначения ревьюеров: ${error.message}`);
        }
    }

    _formatStatusMessage(mrStatus) {
        switch (mrStatus) {
            case this.statuses.APPROVED:
                return `:heavy_check_mark: Merge Request был *аппрувнут*.`;
            case this.statuses.REJECTED:
                return `❌ Merge Request *отклонён*.`;
            case this.statuses.COMMENTED:
                return `💬 В Merge Request добавлены новые комментарии.`;
            case this.statuses.MERGED:
                return `🎉 Merge Request был *влит*!`;
            case this.statuses.CLOSED:
                return `🛑 Merge Request был закрыт без merge.`;
            case this.statuses.DRAFT:
                return `📝 Merge Request переведён в *draft*.`;
            default:
                return `ℹ️ Статус Merge Request изменился: ${mrStatus}`;
        }
    }
}

module.exports = ReviewCronService;
