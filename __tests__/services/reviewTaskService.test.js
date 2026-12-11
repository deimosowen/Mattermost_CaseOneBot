jest.mock('../../services/jiraService', () => ({
    changeTaskStatus: jest.fn(),
}));
jest.mock('../../services/gitlabService', () => ({}));
jest.mock('../../services/reviewDistributionService', () => ({}));
jest.mock('../../mattermost/utils', () => ({
    getUserByEmail: jest.fn(),
    getUserByUsername: jest.fn(),
}));
jest.mock('../../services/gitlabService/gitlabHelper', () => ({
    ...jest.requireActual('../../services/gitlabService/gitlabHelper'),
    parseGitlabMrUrl: jest.fn(),
}));
jest.mock('../../services/jiraService/jiraHelper', () => ({
    isToDoStatus: jest.fn(),
    isInProgressStatus: jest.fn(),
}));
jest.mock('../../db/models/reviewTask', () => ({
    getReviewTaskByKey: jest.fn(),
    addReviewTask: jest.fn(),
    updateReviewTaskStatus: jest.fn(),
    updateReviewTaskReviewer: jest.fn(),
    updateReviewTaskMetadata: jest.fn(),
    addTaskNotification: jest.fn(),
    getReviewTaskMergeRequests: jest.fn(),
    addReviewTaskMergeRequest: jest.fn(),
}));
jest.mock('../../logger', () => ({
    warn: jest.fn(),
    error: jest.fn(),
}));

const domainEventBus = require('../../services/domainEventBus');
const reviewTaskModel = require('../../db/models/reviewTask');
const reviewTaskService = require('../../services/reviewTaskService');

describe('reviewTaskService', () => {
    beforeEach(() => {
        jest.resetAllMocks();
        reviewTaskModel.getReviewTaskMergeRequests.mockResolvedValue([]);
        reviewTaskModel.addReviewTaskMergeRequest.mockResolvedValue({ id: 1, created: true });
        domainEventBus.removeAllListeners('review.thread_ready');
    });

    afterEach(() => {
        domainEventBus.removeAllListeners('review.thread_ready');
    });

    test('emits review.thread_ready when review task is created', async () => {
        const listener = jest.fn();
        domainEventBus.on('review.thread_ready', listener);
        reviewTaskModel.getReviewTaskByKey.mockResolvedValue(null);
        reviewTaskModel.addReviewTask.mockResolvedValue(42);

        const id = await reviewTaskService.createOrUpdateReviewTask({
            taskKey: 'CASEM-1',
            channelId: 'channel-1',
            postId: 'post-1',
            userId: 'user-1',
            mergeRequestUrl: 'https://gitlab.example/group/project/-/merge_requests/1',
            reviewer: '@reviewer',
            gitlabMergeRequestId: 7,
        });

        expect(id).toBe(42);
        expect(reviewTaskModel.updateReviewTaskMetadata).not.toHaveBeenCalled();
        expect(listener).toHaveBeenCalledWith({
            reviewTaskId: 42,
            taskKey: 'CASEM-1',
            postId: 'post-1',
            channelId: 'channel-1',
            userId: 'user-1',
            mergeRequestUrl: 'https://gitlab.example/group/project/-/merge_requests/1',
            gitlabMergeRequestId: 7,
            mergeRequests: [{ url: 'https://gitlab.example/group/project/-/merge_requests/1', gitlabMergeRequestId: 7 }],
        });
        expect(reviewTaskModel.addReviewTaskMergeRequest).toHaveBeenCalledWith({
            review_task_id: 42,
            merge_request_url: 'https://gitlab.example/group/project/-/merge_requests/1',
            gitlab_merge_request_id: 7,
        });
    });

    test('updates existing review task metadata before emitting review.thread_ready', async () => {
        const listener = jest.fn();
        domainEventBus.on('review.thread_ready', listener);
        reviewTaskModel.getReviewTaskByKey.mockResolvedValue({
            id: 43,
            task_key: 'CASEM-2',
            channel_id: 'old-channel',
            post_id: 'old-post',
            user_id: 'old-user',
            merge_request_url: null,
            gitlab_merge_request_id: null,
        });
        reviewTaskModel.getReviewTaskMergeRequests
            .mockResolvedValueOnce([])
            .mockResolvedValue([{ merge_request_url: 'https://gitlab.example/group/project/-/merge_requests/2', gitlab_merge_request_id: 8 }]);

        const id = await reviewTaskService.createOrUpdateReviewTask({
            taskKey: 'CASEM-2',
            channelId: 'new-channel',
            postId: 'new-post',
            userId: 'new-user',
            mergeRequestUrl: 'https://gitlab.example/group/project/-/merge_requests/2',
            reviewer: null,
            gitlabMergeRequestId: 8,
        });

        expect(id).toBe(43);
        expect(reviewTaskModel.updateReviewTaskMetadata).toHaveBeenCalledWith({
            task_key: 'CASEM-2',
            channel_id: 'new-channel',
            post_id: 'new-post',
            user_id: 'new-user',
            merge_request_url: 'https://gitlab.example/group/project/-/merge_requests/2',
            gitlab_merge_request_id: 8,
        });
        expect(listener).toHaveBeenCalledWith({
            reviewTaskId: 43,
            taskKey: 'CASEM-2',
            postId: 'new-post',
            channelId: 'new-channel',
            userId: 'new-user',
            mergeRequestUrl: 'https://gitlab.example/group/project/-/merge_requests/2',
            gitlabMergeRequestId: 8,
            mergeRequests: [{ url: 'https://gitlab.example/group/project/-/merge_requests/2', gitlabMergeRequestId: 8 }],
        });
    });

    test('adds new merge requests to an existing review task without duplicating tracked ones', async () => {
        const mr1 = 'https://gitlab.example/group/project/-/merge_requests/1';
        const mr2 = 'https://gitlab.example/group/project/-/merge_requests/2';
        reviewTaskModel.getReviewTaskByKey.mockResolvedValue({
            id: 44, task_key: 'CASEM-3', channel_id: 'c', post_id: 'p', user_id: 'u',
            merge_request_url: mr1, gitlab_merge_request_id: 5,
        });
        reviewTaskModel.getReviewTaskMergeRequests
            .mockResolvedValueOnce([{ merge_request_url: mr1, gitlab_merge_request_id: 5 }])
            .mockResolvedValue([
                { merge_request_url: mr1, gitlab_merge_request_id: 5 },
                { merge_request_url: mr2, gitlab_merge_request_id: 9 },
            ]);

        await reviewTaskService.createOrUpdateReviewTask({
            taskKey: 'CASEM-3',
            channelId: 'c',
            postId: 'p',
            userId: 'u',
            mergeRequestUrls: [mr1, `${mr2}/diffs`],
            gitlabMergeRequestId: null,
        });

        expect(reviewTaskModel.addReviewTaskMergeRequest).toHaveBeenCalledTimes(1);
        expect(reviewTaskModel.addReviewTaskMergeRequest).toHaveBeenCalledWith({
            review_task_id: 44, merge_request_url: mr2, gitlab_merge_request_id: null,
        });
        expect(reviewTaskModel.updateReviewTaskMetadata).toHaveBeenCalledWith(expect.objectContaining({
            merge_request_url: mr1, gitlab_merge_request_id: 5,
        }));
    });

    test('getMergeRequestUrls returns every Jira MR, explicit links take precedence', () => {
        const task = { pullRequests: [{ url: 'https://g/a/-/merge_requests/1' }, { url: 'https://g/b/-/merge_requests/2' }] };
        expect(reviewTaskService.getMergeRequestUrls(task, null)).toEqual([
            'https://g/a/-/merge_requests/1', 'https://g/b/-/merge_requests/2',
        ]);
        expect(reviewTaskService.getMergeRequestUrls(task, 'https://g/c/-/merge_requests/3, https://g/c/-/merge_requests/4 https://g/c/-/merge_requests/3')).toEqual([
            'https://g/c/-/merge_requests/3', 'https://g/c/-/merge_requests/4',
        ]);
        expect(reviewTaskService.getMergeRequestUrl(task, null)).toBe('https://g/a/-/merge_requests/1');
    });
});
