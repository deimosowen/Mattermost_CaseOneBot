jest.mock('../../config', () => ({ USE_GITLAB_WEBHOOK: true }));
jest.mock('../../db/models/gitlab', () => ({
    getMergeRequestById: jest.fn(),
    updateMergeRequestStatus: jest.fn(),
}));
jest.mock('../../db/models/featureReady', () => ({
    getFeaturesWithOpenMRs: jest.fn().mockResolvedValue([]),
    getFeatureReadyById: jest.fn(),
    updateMergeRequestConflictMonitoring: jest.fn(),
}));
jest.mock('../../db/models/reviewTask', () => ({
    getReviewTaskMergeRequestsByGitlabMr: jest.fn(),
    getReviewTaskMergeRequests: jest.fn(),
    updateReviewTaskStatus: jest.fn(),
}));
jest.mock('../../mattermost/utils', () => ({
    postMessageInTreed: jest.fn(),
    addReaction: jest.fn(),
}));
jest.mock('../../services/jiraService', () => ({}));
jest.mock('../../logger', () => {
    const mock = { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() };
    mock.child = jest.fn(() => mock);
    return mock;
});

const { getMergeRequestById, updateMergeRequestStatus } = require('../../db/models/gitlab');
const reviewTaskModel = require('../../db/models/reviewTask');
const { postMessageInTreed, addReaction } = require('../../mattermost/utils');
const webhookService = require('../../services/gitlabWebhookService');

const MR1 = 'https://gitlab.example/group/back/-/merge_requests/1';
const MR2 = 'https://gitlab.example/group/front/-/merge_requests/2';

function approvedWebhook(projectId, iid) {
    return {
        object_kind: 'merge_request',
        project: { id: projectId },
        object_attributes: { iid, state: 'opened', approvals_before_merge: 1, draft: false },
    };
}

describe('gitlabWebhookService review notifications with several MRs', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        getMergeRequestById.mockResolvedValue({ id: 11, status: 'new', mr_iid: 1 });
    });

    test('notifies with MR reference, but keeps task status and reaction until every MR is approved', async () => {
        reviewTaskModel.getReviewTaskMergeRequestsByGitlabMr.mockResolvedValue([
            { id: 5, task_key: 'CASEM-1', post_id: 'post-1', gitlab_merge_request_id: 11, merge_request_url: MR1, mr_status: 'new' },
        ]);
        reviewTaskModel.getReviewTaskMergeRequests.mockResolvedValue([
            { gitlab_merge_request_id: 11, merge_request_url: MR1, mr_status: 'new' },
            { gitlab_merge_request_id: 12, merge_request_url: MR2, mr_status: 'new' },
        ]);

        await webhookService.handleWebhook(approvedWebhook(100, 1));

        expect(updateMergeRequestStatus).toHaveBeenCalledWith(11, 'approved');
        expect(postMessageInTreed).toHaveBeenCalledWith('post-1', expect.stringContaining(`[back!1](${MR1})`));
        expect(reviewTaskModel.updateReviewTaskStatus).not.toHaveBeenCalled();
        expect(addReaction).not.toHaveBeenCalled();
    });

    test('adds reaction and syncs task status when the last MR is approved', async () => {
        reviewTaskModel.getReviewTaskMergeRequestsByGitlabMr.mockResolvedValue([
            { id: 5, task_key: 'CASEM-1', post_id: 'post-1', gitlab_merge_request_id: 12, merge_request_url: MR2, mr_status: 'new' },
        ]);
        reviewTaskModel.getReviewTaskMergeRequests.mockResolvedValue([
            { gitlab_merge_request_id: 11, merge_request_url: MR1, mr_status: 'approved' },
            { gitlab_merge_request_id: 12, merge_request_url: MR2, mr_status: 'new' },
        ]);

        await webhookService.handleWebhook(approvedWebhook(200, 2));

        expect(reviewTaskModel.updateReviewTaskStatus).toHaveBeenCalledWith({ status: 'approved', task_key: 'CASEM-1' });
        expect(addReaction).toHaveBeenCalledWith('post-1', 'heavy_check_mark');
    });

    test('does not repeat notification when MR status is unchanged', async () => {
        reviewTaskModel.getReviewTaskMergeRequestsByGitlabMr.mockResolvedValue([
            { id: 5, task_key: 'CASEM-1', post_id: 'post-1', gitlab_merge_request_id: 11, merge_request_url: MR1, mr_status: 'approved' },
        ]);

        await webhookService.handleWebhook(approvedWebhook(100, 1));

        expect(postMessageInTreed).not.toHaveBeenCalled();
    });

    test('single MR keeps the previous message format', async () => {
        reviewTaskModel.getReviewTaskMergeRequestsByGitlabMr.mockResolvedValue([
            { id: 6, task_key: 'CASEM-2', post_id: 'post-2', gitlab_merge_request_id: 11, merge_request_url: MR1, mr_status: 'new' },
        ]);
        reviewTaskModel.getReviewTaskMergeRequests.mockResolvedValue([
            { gitlab_merge_request_id: 11, merge_request_url: MR1, mr_status: 'new' },
        ]);

        await webhookService.handleWebhook(approvedWebhook(100, 1));

        expect(postMessageInTreed).toHaveBeenCalledWith('post-2', ':heavy_check_mark: Merge Request был *аппрувнут*.');
        expect(addReaction).toHaveBeenCalledWith('post-2', 'heavy_check_mark');
    });
});
