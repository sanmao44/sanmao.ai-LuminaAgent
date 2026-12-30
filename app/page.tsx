// @ts-nocheck
'use client';
/* __next_internal_client_entry_do_not_use__ default auto */ import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { Fragment, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '@/components/WorkspaceIcon';
import { createClientId as uid } from '@/lib/client-id';
import WorkspaceEmptyArt from '@/components/WorkspaceEmptyArt';
import AngleConsole from '@/components/AngleConsole';
import ModelPicker from '@/components/ModelPicker';
import AgentReasoningControl from '@/components/AgentReasoningControl';
import AgentProjectAccessControl from '@/components/AgentProjectAccessControl';
import AgentTerminalPanel, { type AgentTerminalPanelHandle } from '@/components/AgentTerminalPanel';
import AgentComposerMoreMenu from '@/components/AgentComposerMoreMenu';
import { confirmAgentFullAccess, type AgentApprovalPolicy } from '@/components/agent-approval-policy';
import AgentComposerModelPicker from '@/components/AgentComposerModelPicker';
import { useAgentProjectAccess } from '@/components/useAgentProjectAccess';
import { selectDirectLocalProjectCheck } from '@/packages/agent-core/local-project-check';
import { defaultWritableProjectForAgentWork } from '@/packages/agent-core/software-project-request';
import { reasoningEffortForModel, type AgentReasoningEffort } from '@/packages/contracts/agent-reasoning';
import { sanitizeAgentFollowUps } from '@/packages/contracts/agent';
import { isAgentProjectDirectory } from '@/packages/contracts/project-command';
import { hasProjectCommandExit, readCommandSteps } from '@/lib/agent/command-step-history';
import { projectTaskContinuationPrompt } from '@/lib/conversation/project-task-continuation';
import ModelLibraryProviderPicker from '@/components/ModelLibraryProviderPicker';
import { modelLibraryEmptyStateCopy } from '@/components/model-library-empty-state';
import { isModelLibraryGroupExpanded, resetModelLibraryGroupExpansion, toggleModelLibraryGroupExpansion } from '@/components/model-library-group-expansion';
import UpdateNotice from '@/components/UpdateNotice';
import { useImageStudioDraft } from '@/components/creation/useImageStudioDraft';
import RuntimeServiceControl from '@/components/RuntimeServiceControl';
import SettingsWorkspace from '@/components/settings/SettingsWorkspace';
import AgentCapabilitiesSettings from '@/components/settings/AgentCapabilitiesSettings';
import ImageStorageSettings from '@/components/settings/ImageStorageSettings';
import { saveImagesToDirectory } from '@/lib/browser-image-directory';
import { defaultResponsesPath, getProviderPreset, normalizeResponsesPath, providerPresets } from '@/lib/provider-presets';
import { agnesBillingLabel } from '@/lib/agnes';
import AgnesConnectionGuide from '@/components/AgnesConnectionGuide';
import { loadImageDirectoryHandle, saveImageDirectoryHandle, clearImageDirectoryHandle, type ChatFile, type ChatHistoryMessage } from '@/lib/client-history';
import { appendAgentRunGuidanceMessage, createAgentGuidanceSubmissionTracker, mergeAcceptedAgentRunGuidanceHistory, mergeAgentRunGuidanceMessages } from '@/lib/conversation/agent-guidance-history';
import { assetRepository } from '@/lib/repositories/asset-repository';
import Link from 'next/link';
import LocalEditEditor from '@/components/MaskEditor';
import VideoStudio from '@/components/VideoStudio';
import CangyuanMediaStudio from '@/components/CangyuanMediaStudio';
import AgentTranscriptionModelControl, { resolveAgentTranscriptionModelSelection, useAgentTranscriptionModelSelection } from '@/components/audio/AgentTranscriptionModelControl';
import { audioTranscriptionSelectionForChoice } from '@/packages/contracts/audio-transcription';
import SelectMenu from '@/components/SelectMenu';
import JimengProviderCard from '@/components/JimengProviderCard';
import JimengAccountSummary from '@/components/JimengAccountSummary';
import UpscaleConnectionGuide from '@/components/UpscaleConnectionGuide';
import VideoRecordCard from '@/components/VideoRecordCard';
import { GenerationLogAudioPlayer, GenerationLogAudioWorks } from '@/components/GenerationLogAudio';
import GenerationLogRestoreAction from '@/components/GenerationLogRestoreAction';
import { getFavoriteModelIds, getLastModelCall, getRecentModelIds, recordModelCall, setModelFavorite, subscribeModelPreferences } from '@/lib/model-preferences';
import { selectAutomaticModel } from '@/lib/model-selection';
import { filterModelsByActiveProviders, isProviderModelLibraryEnabled } from '@/lib/provider-availability';
import { isIntentClassifierModel, isInternalIntentModel } from '@/lib/intent-classifier';
import { galleryReferences, normalizeReferenceRecords, referenceCount } from '@/lib/reference-images';
import { createShareConversationPreview } from '@/lib/share-conversation-workflow';
import { buildShareConversationGroups, flattenSelectedShareMessages } from '@/lib/share-conversation-selection';
import { downloadCanvasShareImage } from '@/lib/canvas/share';
import { buildContinuationPrompt, fallbackAgentFollowUps, isImageContinuationRequest, retainGithubInstallContext, latestAssistantImage } from '@/lib/agent-web';
import { classifyAgentDeliverable, resolveCreativeRoute } from '@/lib/agent-intent';
import { isImageDeliverable } from '@/packages/tool-runtime/image-turn-policy';
import { selectSpreadsheetDelivery } from '@/packages/agent-core/spreadsheet-delivery';
import { conversationImage, conversationMessageText } from '@/lib/agent-context';
import { isImageResultRecoveryRequest, planImageResultRecovery, resolveImageResultRecovery } from '@/lib/conversation/image-result-recovery';
import { agentGeneratedChatFiles, controlAssistantRun, pollAgentProgress, requestAgent, sendAssistantRunGuidance, shouldAcceptAssistantRunStatus, waitForAssistantRun } from '@/lib/agent-client';
import AgentRunPauseButton from '@/components/AgentRunPauseButton';
import AgentPlanProposalMessage from '@/components/AgentPlanProposalMessage';
import AgentPlanModeMenuItem from '@/components/AgentPlanModeMenuItem';
import Ps2AeMenuItem from '@/components/ps2ae/Ps2AeMenuItem';
import { usePs2AeFiles } from '@/components/ps2ae/Ps2AeFiles';
import Ps2AeTaskMessage from '@/components/ps2ae/Ps2AeTaskMessage';
import { updatePs2AeTaskMessage } from '@/lib/ps2ae/chat-task';
import { PHOTOSHOP_ACCEPT, isPhotoshopFile } from '@/packages/contracts/photoshop';
import { editConversationMemory, prepareConversationMemory, selectRelevantConversationMessages, validConversationMemory } from '@/lib/agent-memory';
import AgentMemoryEditor from '@/components/AgentMemoryEditor';
import AgentPersonaEditor from '@/components/AgentPersonaEditor';
import SkillManager from '@/components/SkillManager';
import SkillIcon from '@/components/SkillIcon';
import McpManager from '@/components/McpManager';
import McpIcon from '@/components/McpIcon';
import AgentSkillMenu from '@/components/AgentSkillMenu';
import AgentLongTextPasteCard from '@/components/AgentLongTextPasteCard';
import AgentLongTextMessage from '@/components/AgentLongTextMessage';
import { appendAgentLongPaste, composeAgentDraft, isLongAgentMessage, isLongAgentPaste, normalizeAgentPastedText } from '@/lib/agent/long-paste';
import { editAgentQueue, enqueueAgentTurn, firstQueuedAgentTurn, normalizeAgentQueuedTurns, removeQueuedAgentTurn } from '@/lib/agent/turn-queue';
import AgentOrb from '@/components/AgentOrb';
import SkillInlineText from '@/components/SkillInlineText';
import { filterSkills, groupSkillsForPicker, skillMessageValue, skillSlashQuery, skillTriggerText, type SkillPickerEntry } from '@/lib/skill-picker';
import { normalizeConversationPersona, personaBadgeLabel } from '@/lib/agent-persona';
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock';
import { IMAGE_QUALITY_OPTIONS } from '@/lib/creation/settings';
import { requestPromptOptimization } from '@/lib/creation/agent';
import { acceptedGenerationGalleryItemId, acceptedGenerationTaskIdsForAutoCheck, inspectAcceptedGenerationLogs, isGenerateRetryBlocked, isProviderAcceptanceResponse, projectAcceptedGenerationRecovery } from '@/lib/creation/generation-recovery';
import { cleanupGenerationLogs, getGenerationLog, listGenerationLogs, previewGenerationLogCleanup } from '@/lib/generation-log-client';
import { createTaskResultObserver, type TaskResultRecord } from '@/lib/task-result-sound';
import { readCangyuanTaskResults, readCloneTaskResults, readVideoTaskResults, watchTaskResultSources } from '@/lib/task-result-sources';
import { setTaskResultSoundEnabled, taskResultSoundEnabled, taskResultSoundPlayer } from '@/lib/task-result-audio';
import { deleteVideoTask as deleteVideoTaskRequest, listVideoTasksPage, patchVideoTask as patchVideoTaskRequest, saveVideoTaskLocally as saveVideoTaskLocallyRequest } from '@/lib/video-task-client';
import { videoTaskStatus } from '@/lib/video-task-output';
import { createManualStorageSnapshot, loadStorageMaintenance, restoreLocalStorageSnapshot } from '@/lib/storage-maintenance-client';
import { formatStorageBytes } from '@/lib/storage-presentation';
import { completeHistoryColumnCount, completeHistoryGridPageSizes, completeHistoryPageSize, historyGridColumnCapacity } from '@/lib/creation/history-layout';
import {
    chatHistoryGroupLabel,
    editorRatio,
    exactRatioFromDimensions,
    formatTime,
    generationLogIsLlm,
    generationLogSourceLabel,
    generationLogTitle,
    generationLogComposerDraft,
    generationLogParameterRows,
    filterAudioGenerationLogs,
    gallerySourceLabel,
    generationMediaKind,
    generationMediaLabel,
    logAspectRatioLabel,
    logDurationTone,
    logOutputSizeLabel,
    logResolutionLabel,
    presetDimensions,
    ratioDescriptions,
    ratioFromDimensions,
    ratioLabel,
    ratios,
    resolutionFromDimensions,
    sizeTierFromDimensions,
    sizeTiers,
    outputDimensions,
} from '@/lib/generation-log-presentation';
import { compressReferenceDataUrl } from '@/lib/canvas/api';
import { loadImageDimensions, upscaleTargetDimensions } from '@/lib/canvas/upscale';
import { startWorkspaceSync } from '@/lib/workspace';
import { AgentWorkspaceNotice, agentWorkspaceFeedback, agentSendHold } from '@/components/AgentWorkspaceNotice';
import { projectWorkspaceHistory } from '@/components/workspace-history-projection';
import { isAgentEntry } from '@/components/lan-share-entry';
import { workspaceRepository } from '@/lib/repositories/workspace-repository';
import { conversationRepository } from '@/lib/repositories/conversation-repository';
import { requestAdminSession } from '@/lib/admin-session';
import { readWorkspaceContext } from '@/lib/workspace-context';
import { persistGenerateTasks } from '@/lib/generate-tasks-storage';
import ReferenceMentionEditor from '@/components/ReferenceMentionEditor';
import OneTakeDurationPicker from '@/components/OneTakeDurationPicker';
import { appendTextReferenceContext, creativeReferenceUrl, normalizeCreativeReference, normalizeCreativeReferences, referenceMentionOptions, referencePreviewText, referenceTextBadge, reorderCreativeReferences, replaceNaturalReferenceLabels, selectCreativeReferences, type CreativeReference } from '@/lib/creative-references';
import { buildOneTakeVideoRequest, normalizeOneTakeDuration, ONE_TAKE_DEFAULT_DURATION } from '@/lib/one-take-video-duration';
import { applyTheme, readStoredTheme, saveTheme, subscribeToThemeChanges } from '@/lib/theme';
import AgentApprovalCard from '@/components/AgentApprovalCard';
import { applyApprovalOutcomeToSession, mergeResolvedApprovalOutcomes, queueSessionMutation } from '@/lib/agent/approval-session';
import WelcomeExperience, { WELCOME_SEEN_STORAGE_KEY } from '@/components/WelcomeExperience';
import WorkspaceShell from '@/components/WorkspaceShell';
import MainColumn from '@/components/MainColumn';
import WorkspaceTopbar from '@/components/WorkspaceTopbar';
import SidebarFooterActions from '@/components/SidebarFooterActions';
import SidebarChatHistory from '@/components/SidebarChatHistory';
import { toggleChatHistorySelectionScope } from '@/components/sidebar-chat-history-model';
import AgentContextDock from '@/components/AgentContextDock';
import AgentConversationSources from '@/components/AgentConversationSources';
import AgentWelcome from '@/components/AgentWelcome';
import AgentMessageSelectionBar from '@/components/AgentMessageSelectionBar';
import AgentFollowUpCard from '@/components/AgentFollowUpCard';
import AgentIntentClarifyCard from '@/components/AgentIntentClarifyCard';
import AgentOrbStatus from '@/components/AgentOrbStatus';
import AgentMcpDetailDock from '@/components/AgentMcpDetailDock';
import AgentWebModeControl from '@/components/AgentWebModeControl';
import AgentInteractionModeControl from '@/components/AgentInteractionModeControl';
import AgentQuickActions from '@/components/AgentQuickActions';
import AgentSendButton from '@/components/AgentSendButton';
import AgentTurnQueue from '@/components/AgentTurnQueue';
import { useAgentInputAutosize } from '@/components/useAgentInputAutosize';
import AgentMessageAvatar from '@/components/AgentMessageAvatar';
import AgentMessageVersionSwitch from '@/components/AgentMessageVersionSwitch';
import AgentMessageError from '@/components/AgentMessageError';
import AgentMessageReferences from '@/components/AgentMessageReferences';
import AgentMessageTools from '@/components/AgentMessageTools';
import AgentMessagePending from '@/components/AgentMessagePending';
import AgentProgressSummary from '@/components/AgentProgressSummary';
import AgentImageReview from '@/components/AgentImageReview';
import AgentMessageLabel from '@/components/AgentMessageLabel';
import AgentIntentPreview from '@/components/AgentIntentPreview';
import AgentDeliveryBadge from '@/components/AgentDeliveryBadge';
import AgentChatFileList from '@/components/AgentChatFileList';
import AgentApprovalResult from '@/components/AgentApprovalResult';
import AgentMessageImages from '@/components/AgentMessageImages';
import AgentSelectionPush from '@/components/AgentSelectionPush';
import SidebarNavigation from '@/components/SidebarNavigation';
import { useScheduleUnreadCount } from '@/components/AgentScheduleInbox';
import SidebarBrandHeader from '@/components/SidebarBrandHeader';
import SidebarNewSessionButton from '@/components/SidebarNewSessionButton';
import ManualModelDialog from '@/components/ManualModelDialog';
import AdminLogin from '@/components/AdminLogin';
import ProviderList from '@/components/ProviderList';
import ProviderPlatformPicker from '@/components/ProviderPlatformPicker';
import ProviderListToolbar from '@/components/ProviderListToolbar';
import ProviderPresetSummary from '@/components/ProviderPresetSummary';
import ProviderConnectionFields, { ProviderConnectionResult } from '@/components/ProviderConnectionFields';
import ConfirmDialog from '@/components/ConfirmDialog';
import SupportModal from '@/components/SupportModal';
import SharePreviewModal from '@/components/SharePreviewModal';
import MessageReferencePreviewModal from '@/components/MessageReferencePreviewModal';
import ChatFilePreviewDialog from '@/components/ChatFilePreviewDialog';
import CompareViewer from '@/components/CompareViewer';
import AssistantMarkdown from '@/components/AssistantMarkdown';
import AgentImageLoadingCard from '@/components/AgentImageLoadingCard';
import CreativeReferenceStrip from '@/components/CreativeReferenceStrip';
import ImageCard from '@/components/ImageCard';
import ImageLayerWorkbench from '@/components/ImageLayerWorkbench';
import { centeredOutpaintLayout, defaultOutpaintLayout, fitOutpaintLayoutToRule, outpaintRuleForModel, validateOutpaintLayout } from '@/lib/image-editor/outpaint-layout';
import { renderOutpaintWhiteCanvas } from '@/lib/image-editor/outpaint-renderer';
import { cloudUpscaleFormatOptions, isCloudUpscaleModel, qualityOptions, upscaleScales } from '@/lib/image-editor/editor-options';
import { editorModelSelectionPatch, upscaleEditorSettingsPatch } from '@/lib/image-editor/editor-form';
import { buildEditorRequest } from '@/lib/image-editor/editor-request';
import { buildEditorTaskDraft, editorTaskAction, editorTaskGalleryItemId, findEditorTaskSource, isEditorImageTask, restoreEditorTaskState } from '@/lib/image-editor/editor-task';
import { buildEditorModelCallInput, buildEditorHistoryMeta, editorCompletionInfo, requireEditorImages } from '@/lib/image-editor/editor-result';
import { waitForEditorTaskLog } from '@/lib/image-editor/editor-task-recovery';
import { cropSourceRect } from '@/lib/image-editor/local-image-layout';
import { renderLocalImage } from '@/lib/image-editor/local-image-renderer';
import { isManualModelProvider, modelKindLabel, providerPlatformLabel, providerTypeLabel } from '@/lib/provider-presentation';
import { modelClassificationHint, modelClassificationLabel, modelLibraryCategoryLabel, modelMatchesLibraryCategory } from '@/lib/model-library-categories';
import { buildChatFilePreviewContent, chatFilePreviewKindLabel, chatFileTypeLabel, formatFileSize, getChatFilePreviewContent, isHtmlChatFile, isOfficeArtifactChatFile, isPdfChatFile, isPreviewableChatFile, isVideoChatFile, loadHtmlArtifactPreview } from '@/lib/chat-file-preview';
import { buildGalleryItems } from '@/lib/creation/gallery-items';
import { storeImages } from '@/lib/image-storage-client';
import { applyMessageVersion, messageVersionIndex, messageVersionsFor, normalizeAgentModelId, normalizeAssistantImageSources, normalizeChatSession } from '@/lib/conversation/session-normalization';
import { interruptedAssistantStatus, managedAssistantRunOutcome, retainInterruptedAssistantRun, settleManagedAssistantRunMessage } from '@/lib/conversation/assistant-run-lifecycle';
import { agentPlanMessageState } from '@/lib/conversation/agent-plan-message';
import { agentModelIdForSessionWrite, reasoningEffortForSessionWrite, saveSessionAgentModel } from '@/lib/conversation/session-model';
import { agentProjectForSessionWrite, saveSessionAgentProject } from '@/lib/conversation/session-agent-project';
import { prepareAgentReferences } from '@/lib/agent/reference-preparation';
import { historyArtifactFiles, officePdfSourcesForHistory } from '@/lib/agent/artifact-references';
import { parseHyperframesRequest } from '@/packages/agent-core/hyperframes-request';
import { selectSanmaoDocsRequest } from '@/packages/agent-core/sanmao-docs-request';
import { selectPs2AeRequest } from '@/packages/agent-core/ps2ae-request';
import { parseOfficePdfRequest } from '@/packages/agent-core/office-pdf';
import { selectLocalDeviceRequest } from '@/packages/agent-core/local-device-request';
import { selectLocalProjectCommand } from '@/lib/agent-routing';
import { chatFileToCreativeReference, createCreativeReferenceFromFile, readAgentChatFile } from '@/lib/agent/attachment-client';
import { makeWhiteBackgroundTransparent } from '@/lib/image-editor/transparent-background';
import { downloadChatFile } from '@/lib/agent/chat-file-download';
import { downloadImage } from '@/lib/image-download';
const NAV_NOTICE_STORAGE_KEY = 'sanmao-nav-notices-v1';
const LAST_SECTION_STORAGE_KEY = 'sanmao-last-section';
const rememberedSections = [
    'agent',
    'video',
    'generate',
    'history',
    'logs',
    'models',
    'providers',
    'settings'
];
function isRememberedSection(value) {
    return value !== null && rememberedSections.includes(value);
}
const emptyState = {
    providers: [],
    models: [],
    agentHealth: [],
    upscaleConnections: [],
    upscaleModels: [],
    settings: {
        agentModelId: null,
        defaultImageModelId: null,
        defaultVideoModelId: null,
        defaultProviderId: null,
        mcpApprovalPolicy: 'trusted'
    }
};
const examples = [
    '把一个简单想法变成专业生图提示词',
    '这个主题还能怎么玩？给我 3 个视觉方向',
    '让这个创意看起来更高级、更有质感',
    '我只说目标，创意、模型和出图都交给你'
];
const HISTORY_PAGE_SIZE_OPTIONS = [
    12,
    24,
    48,
    96
];
const DEFAULT_HISTORY_PAGE_SIZE = 12;
const TASK_STATUS_REFRESH_INTERVAL_MS = 10_000;
const HISTORY_PAGE_SIZE_STORAGE_KEY = 'sanmao-history-page-size';
const HISTORY_PAGE_SIZE_MODE_STORAGE_KEY = 'sanmao-history-page-size-mode';
const PROVIDER_SETUP_DISMISSED_STORAGE_KEY = 'sanmao-provider-setup-dismissed';
const pageSizeOptions = [
    { value: 'auto', label: '自适应' },
    ...HISTORY_PAGE_SIZE_OPTIONS.map((value)=>({
        value: String(value),
        label: `每页 ${value} 项`
    }))
];
const generationLogPageSize = 16;
function emptyProviderForm() {
    const preset = getProviderPreset('custom');
    return {
        name: preset.short,
        type: preset.type,
        platform: preset.value,
        baseUrl: preset.baseUrl,
        apiKey: '',
        modelsPath: '/models',
        chatPath: '/chat/completions',
        imageGenerationPath: '/images/generations',
        imageEditPath: '/images/edits',
        imageUpscalePath: '/images/edits',
        imageUpscaleStatusPath: '',
        responsesPath: '/responses',
        creativeTaskProtocol: '',
        videoTransport: '',
        videoBaseUrl: '',
        videoTaskPath: '/v1/tasks',
        videoTaskStatusPath: '/v1/tasks/{id}',
        videoGenerationPath: '/v1/videos',
        videoModelsPath: '/v1/models',
        videoPricingPath: '/v1/pricing',
        videoApiKey: '',
        jimengCliPath: '',
        authHeader: 'Authorization',
        authPrefix: 'Bearer '
    };
}
function followUpsForMessage(value, sourceMessageId) {
    if (!Array.isArray(value)) return null;
    return sanitizeAgentFollowUps(value).map((followUp) => ({
        ...followUp,
        sourceMessageId: followUp.sourceMessageId || sourceMessageId
    }));
}
function followUpForMessage(message, label) {
    const source = String(message?.content || '').trim();
    if (!source) return undefined;
    const match = Array.isArray(message?.followUps)
        ? sanitizeAgentFollowUps(message.followUps).find((followUp) => followUp.label === label || followUp.prompt === label)
        : undefined;
    return { messageId: match?.sourceMessageId || message.id, role: message.role, content: source };
}
function followUpPromptForMessage(message, label) {
    if (!Array.isArray(message?.followUps)) return label;
    const match = sanitizeAgentFollowUps(message.followUps).find((followUp) => followUp.label === label || followUp.prompt === label);
    return match?.prompt || label;
}
function directionsForMessage(message, kind) {
    const hasImage = kind === 'image' && Array.isArray(message?.images) && message.images.length > 0;
    if (!message || message.role !== 'assistant' || message.pending || message.interrupted || message.retrying || message.agentError || message.needsInput || message.approval || message.approvalResult || (!String(message.content || '').trim() && !hasImage)) return [];
    return fallbackAgentFollowUps(message, kind);
}
function clampNumber(value, min, max) {
    return Math.max(min, Math.min(max, value));
}
function focusContentEditableToEnd(element) {
    if (!element) return;
    element.focus();
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
}
function clipboardImageFiles(data) {
    return Array.from(data.items || []).filter((item)=>item.kind === 'file' && item.type.startsWith('image/')).map((item)=>item.getAsFile()).filter((file)=>Boolean(file));
}
async function downloadShareImage(item) {
    const references = galleryReferences(item).filter((reference) => reference.kind === 'image' && reference.url);
    return downloadCanvasShareImage({
        id: item.id,
        url: item.url,
        name: item.name,
        prompt: item.prompt,
        modelName: item.modelName,
        createdAt: item.createdAt,
        references,
    });
}
function Dropdown({ value, options, onChange, placeholder = '请选择', className = '', menuClassName = '' }) {
    return /*#__PURE__*/ _jsx(SelectMenu, {
        value,
        options: options.map((item)=>({
                value: item.value,
                label: item.label,
                description: item.meta,
                disabled: item.disabled
            })),
        onChange,
        ariaLabel: placeholder,
        menuClassName,
        className: `custom-dropdown ${className}`
    });
}
function EditorModal({ editor, editModelOptions, upscaleModelOptions, defaultUpscaleModel, defaultProviderId, defaultProviderName, defaultImageModelId, upscaleSourceSize, upscaleTargetPreview, onChange, onClose, onLocalEdit, onOpenProviders, onSubmit }) {
    const ratio = editorRatio(editor);
    const selectedUpscaleOption = editor.mode === 'upscale' ? editor.modelId === 'auto' ? defaultUpscaleModel : upscaleModelOptions.find((model)=>model.id === editor.modelId) || defaultUpscaleModel : null;
    const selectedUpscaleIsCloud = isCloudUpscaleModel(selectedUpscaleOption);
    const dimensions = editor.sizeMode === 'custom' ? {
        width: editor.customWidth,
        height: editor.customHeight
    } : presetDimensions(ratio === '自动' ? '1:1' : ratio, editor.sizeTier);
    const update = (patch)=>onChange({
            ...editor,
            ...patch
        });
    return /*#__PURE__*/ _jsx("div", {
        className: "editor-modal-backdrop",
        onClick: onClose,
        children: /*#__PURE__*/ _jsxs("form", {
            className: "editor-modal",
            onClick: (event)=>event.stopPropagation(),
            onSubmit: (event)=>{
                event.preventDefault();
                event.stopPropagation();
                onSubmit(event);
            },
            children: [
                /*#__PURE__*/ _jsxs("header", {
                    className: "editor-modal-head",
                    children: [
                        /*#__PURE__*/ _jsxs("div", {
                            children: [
                                /*#__PURE__*/ _jsx("span", {
                                    children: editor.mode === 'upscale' ? '基于原图清晰化' : '基于原图继续'
                                }),
                                /*#__PURE__*/ _jsx("h2", {
                                    children: editor.mode === 'upscale' ? '图片超分' : '修改图片'
                                }),
                                /*#__PURE__*/ _jsx("p", {
                                    children: editor.mode === 'upscale' ? '提升原图清晰度，并控制目标尺寸与缩放算法。' : '描述修改内容，并像生图工作台一样调整输出参数。'
                                })
                            ]
                        }),
                        /*#__PURE__*/ _jsx("button", {
                            type: "button",
                            className: "icon-button",
                            onClick: onClose,
                            "aria-label": "关闭",
                            children: /*#__PURE__*/ _jsx(Icon, {
                                name: "close",
                                size: 16
                            })
                        })
                    ]
                }),
                /*#__PURE__*/ _jsxs("div", {
                    className: "editor-modal-body",
                    children: [
                        /*#__PURE__*/ _jsxs("aside", {
                            className: "editor-source-panel",
                            children: [
                                /*#__PURE__*/ _jsx("div", {
                                    className: "editor-source-stage",
                                    children: /*#__PURE__*/ _jsx("img", {
                                        src: editor.item.url,
                                        alt: "原图"
                                    })
                                }),
                                /*#__PURE__*/ _jsxs("div", {
                                    className: "editor-source-copy",
                                    children: [
                                        /*#__PURE__*/ _jsx("small", {
                                            children: "原图"
                                        }),
                                        /*#__PURE__*/ _jsx("strong", {
                                            children: editor.item.prompt
                                        }),
                                        /*#__PURE__*/ _jsxs("span", {
                                            children: [
                                                editor.item.outputSize || '尺寸未记录',
                                                " \xb7 ",
                                                editor.item.aspectRatio || ratio
                                                             ]
                                                         })
                                                     ]
                                                 }),
                                                 /*#__PURE__*/ _jsxs("div", {
                                    className: "editor-size-summary",
                                    children: [
                                        /*#__PURE__*/ _jsx("span", {
                                            children: "当前输出"
                                        }),
                                        /*#__PURE__*/ _jsx("strong", {
                                            children: editor.mode === 'upscale' && upscaleTargetPreview ? `${upscaleTargetPreview.width}×${upscaleTargetPreview.height}` : `${dimensions.width}×${dimensions.height}`
                                        }),
                                        /*#__PURE__*/ _jsx("small", {
                                            children: editor.mode === 'upscale' ? `${editor.scale}× 超分目标` : `${ratio} · ${editor.sizeMode === 'custom' ? '自定义尺寸' : editor.sizeTier.toUpperCase()}`
                                        })
                                    ]
                                })
                            ]
                        }),
                        /*#__PURE__*/ _jsxs("section", {
                            className: "editor-settings-panel",
                            children: [
                                editor.mode === 'edit' && /*#__PURE__*/ _jsxs("div", {
                                    className: `editor-mask-control ${editor.mask ? 'active' : ''}`,
                                    children: [
                                        /*#__PURE__*/ _jsxs("div", {
                                            children: [
                                                /*#__PURE__*/ _jsx("strong", {
                                                    children: editor.mask ? '局部编辑范围已设置' : '局部编辑'
                                                }),
                                                /*#__PURE__*/ _jsx("small", {
                                                    children: editor.mask ? '编辑范围内会生成新内容' : '指定范围后，只重新生成局部区域'
                                                })
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("div", {
                                            className: "editor-mask-actions",
                                                             children: [
                                                             /*#__PURE__*/ _jsx("button", {
                                                    type: "button",
                                                    className: "ghost-button",
                                                    onClick: onLocalEdit,
                                                    children: editor.mask ? '查看局部编辑' : '局部编辑'
                                                }),
                                                editor.mask && /*#__PURE__*/ _jsx("button", {
                                                    type: "button",
                                                    className: "mask-clear",
                                                    onClick: ()=>update({
                                                            mask: null
                                                        }),
                                                    children: "移除"
                                                })
                                            ]
                                        })
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("label", {
                                    className: "field-block editor-prompt-field",
                                    children: [
                                        /*#__PURE__*/ _jsx("span", {
                                            children: editor.mode === 'upscale' ? '可选说明' : '你想怎么修改？'
                                        }),
                                        /*#__PURE__*/ _jsx("textarea", {
                                            autoFocus: editor.mode === 'edit',
                                            value: editor.prompt,
                                            onChange: (event)=>update({
                                                    prompt: event.target.value
                                                }),
                                            placeholder: editor.mode === 'upscale' ? 'SeedVR2 超分不会根据提示词修改画面…' : '例如：保留人物和构图，把背景改成夜晚的东京街头…'
                                        })
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("div", {
                                    className: "editor-settings-grid",
                                    children: [
                                        /*#__PURE__*/ _jsxs("div", {
                                            className: "field-block",
                                            children: [
                                                /*#__PURE__*/ _jsx("span", {
                                                    children: "图片模型"
                                                }),
                                                /*#__PURE__*/ _jsx(ModelPicker, {
                                                    models: editor.mode === 'upscale' ? upscaleModelOptions : editModelOptions,
                                                    value: editor.modelId,
                                                    capability: editor.mode === 'upscale' ? 'upscale' : 'edit',
                                                    defaultProviderId: defaultProviderId,
                                                    defaultProviderName: defaultProviderName,
                                                    defaultModelId: defaultImageModelId,
                                                    onChange: (value)=>{
                                                        update(editorModelSelectionPatch(editor.mode, value, editor.scale, editor.upscaleOutputFormat, upscaleModelOptions, upscaleScales));
                                                    }
                                                })
                                            ]
                                        }),
                                        editor.mode === 'edit' ? /*#__PURE__*/ _jsxs("div", {
                                            className: "field-block",
                                            children: [
                                                /*#__PURE__*/ _jsx("span", {
                                                    children: "质量"
                                                }),
                                             /*#__PURE__*/ _jsx(Dropdown, {
                                                    value: editor.quality,
                                                    options: qualityOptions,
                                                    onChange: (value)=>update({
                                                            quality: value
                                                        })
                                                })
                                            ]
                                        }) : /*#__PURE__*/ _jsxs("div", {
                                            className: "field-block",
                                            children: [
                                                /*#__PURE__*/ _jsx("span", {
                                                    children: "放大倍率"
                                                }),
                                                /*#__PURE__*/ _jsx(Dropdown, {
                                                    value: String(editor.scale),
                                                    options: (selectedUpscaleOption?.scales || upscaleScales).map((scale)=>({
                                                            value: String(scale),
                                                            label: `${scale}×`
                                                        })),
                                                    onChange: (value)=>update({
                                                            scale: Number(value),
                                                            targetSize: 'auto'
                                                        })
                                                })
                                            ]
                                        })
                                    ]
                                }),
                                editor.mode === 'upscale' && selectedUpscaleOption && /*#__PURE__*/ _jsxs("div", {
                                    className: "upscale-model-note",
                                    children: [
                                        /*#__PURE__*/ _jsxs("div", {
                                            children: [
                                                /*#__PURE__*/ _jsx("strong", {
                                                    children: selectedUpscaleOption.description || '提升分辨率和清晰度'
                                                }),
                                                /*#__PURE__*/ _jsx("small", {
                                                    children: selectedUpscaleOption.detail || selectedUpscaleOption.providerName
                                                })
                                            ]
                                        }),
                                        !selectedUpscaleOption.connected && /*#__PURE__*/ _jsx("button", {
                                            type: "button",
                                            className: "ghost-button",
                                            onClick: onOpenProviders,
                                            children: "立即接入"
                                        }),
                                        selectedUpscaleOption.generative && /*#__PURE__*/ _jsx("small", {
                                            className: "warning",
                                            children: "生成式增强可能改变部分细节，不建议用于 Logo、文字、证件或精确商品细节。"
                                        })
                                    ]
                                }),
                                editor.mode === 'edit' ? /*#__PURE__*/ _jsxs("div", {
                                    className: "editor-parameter-card",
                                    children: [
                                        /*#__PURE__*/ _jsxs("div", {
                                            className: "editor-parameter-head",
                                            children: [
                                                /*#__PURE__*/ _jsx("strong", {
                                                    children: "尺寸与分辨率"
                                                }),
                                                /*#__PURE__*/ _jsxs("small", {
                                                    children: [
                                                        ratio,
                                                        " \xb7 ",
                                                        editor.sizeMode === 'custom' ? `${editor.customWidth}×${editor.customHeight}` : editor.sizeTier.toUpperCase()
                                                    ]
                                                })
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("div", {
                                            className: "editor-parameter-block",
                                            children: [
                                                /*#__PURE__*/ _jsx("span", {
                                                    children: "输出比例"
                                                }),
                                                /*#__PURE__*/ _jsx("div", {
                                                    className: "ratio-grid editor-ratios",
                                                    children: ratios.filter((item)=>item !== '自定义').map((item)=>/*#__PURE__*/ _jsx("button", {
                                                            type: "button",
                                                            className: editor.ratio === item ? 'active' : '',
                                                            onClick: ()=>update({
                                                                    ratio: item,
                                                                    sizeMode: 'system'
                                                                }),
                                                            children: item === '自动' && ratio !== '自动' ? `自动 · ${ratio}` : item
                                                        }, item))
                                                })
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("div", {
                                            className: "editor-parameter-block",
                                            children: [
                                                /*#__PURE__*/ _jsx("span", {
                                                    children: "分辨率"
                                                }),
                                                /*#__PURE__*/ _jsx("div", {
                                                    className: "resolution-tiers editor-resolution-tiers",
                                                    children: sizeTiers.map((tier)=>{
                                                        const preset = presetDimensions(ratio === '自动' ? '1:1' : ratio, tier.value);
                                                        return /*#__PURE__*/ _jsxs("button", {
                                                            type: "button",
                                                            className: editor.sizeMode === 'system' && editor.sizeTier === tier.value ? 'active' : '',
                                                            onClick: ()=>update({
                                                                    sizeMode: 'system',
                                                                    sizeTier: tier.value
                                                                }),
                                                            children: [
                                                                /*#__PURE__*/ _jsx("strong", {
                                                                    children: tier.label
                                                                }),
                                                                /*#__PURE__*/ _jsxs("small", {
                                                                    children: [
                                                                        preset.width,
                                                                        "\xd7",
                                                                        preset.height
                                                                    ]
                                                                })
                                                            ]
                                                        }, tier.value);
                                                    })
                                                }),
                                                /*#__PURE__*/ _jsxs("div", {
                                                    className: "custom-size-card editor-custom-size",
                                                    children: [
                                                        /*#__PURE__*/ _jsxs("div", {
                                                            className: "custom-size-row",
                                                            children: [
                                                                /*#__PURE__*/ _jsxs("label", {
                                                                    children: [
                                                                        /*#__PURE__*/ _jsx("span", {
                                                                            children: "宽度（px）"
                                                                        }),
                                                                        /*#__PURE__*/ _jsx("input", {
                                                                            type: "number",
                                                                            min: "1",
                                                                            value: editor.customWidth,
                                                                            onChange: (event)=>update({
                                                                                    customWidth: Number(event.target.value) || 0,
                                                                                    sizeMode: 'custom'
                                                                                })
                                                                        })
                                                                    ]
                                                                }),
                                                                /*#__PURE__*/ _jsx("b", {
                                                                    children: "\xd7"
                                                                }),
                                                                /*#__PURE__*/ _jsxs("label", {
                                                                    children: [
                                                                        /*#__PURE__*/ _jsx("span", {
                                                                            children: "高度（px）"
                                                                        }),
                                                                        /*#__PURE__*/ _jsx("input", {
                                                                            type: "number",
                                                                            min: "1",
                                                                            value: editor.customHeight,
                                                                            onChange: (event)=>update({
                                                                                    customHeight: Number(event.target.value) || 0,
                                                                                    sizeMode: 'custom'
                                                                                })
                                                                        })
                                                                    ]
                                                             })
                                                         ]
                                                     }),
                                                     /*#__PURE__*/ _jsx("small", {
                                                            children: "输入自定义尺寸后自动切换为自定义模式。"
                                                        })
                                                    ]
                                                })
                                            ]
                                        })
                                    ]
                                }) : /*#__PURE__*/ _jsxs("div", {
                                    className: "editor-upscale-details",
                                    children: [
                                        /*#__PURE__*/ _jsxs("div", {
                                            className: "upscale-target-readout editor-target-card",
                                            children: [
                                                /*#__PURE__*/ _jsxs("small", {
                                                    children: [
                                                        /*#__PURE__*/ _jsx("i", {
                                                            children: "原图"
                                                        }),
                                                        /*#__PURE__*/ _jsx("b", {
                                                            children: upscaleSourceSize ? `${upscaleSourceSize.width}×${upscaleSourceSize.height}` : '读取中…'
                                                        })
                                                    ]
                                                }),
                                                /*#__PURE__*/ _jsx("em", {
                                                    children: /*#__PURE__*/ _jsx(Icon, { name: "rightArrow", size: 16 })
                                                }),
                                                /*#__PURE__*/ _jsxs("strong", {
                                                    children: [
                                                        /*#__PURE__*/ _jsx("i", {
                                                            children: "目标尺寸"
                                                        }),
                                                        /*#__PURE__*/ _jsx("b", {
                                                            children: upscaleTargetPreview ? `${upscaleTargetPreview.width}×${upscaleTargetPreview.height}` : '计算中…'
                                                        })
                                                    ]
                                                })
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("div", {
                                            className: "editor-settings-grid",
                                            children: [
                                                !selectedUpscaleIsCloud && /*#__PURE__*/ _jsxs("label", {
                                                    className: "field-block",
                                                    children: [
                                                        /*#__PURE__*/ _jsx("span", {
                                                            children: "随机种子"
                                                        }),
                                                        /*#__PURE__*/ _jsx("input", {
                                                            className: "editor-seed-input",
                                                            type: "number",
                                                            min: "0",
                                                            max: "2147483647",
                                                            value: editor.seed,
                                                            onChange: (event)=>update({
                                                                    seed: Math.max(0, Number(event.target.value) || 0)
                                                                })
                                                        })
                                                    ]
                                                }),
                                                !selectedUpscaleIsCloud && /*#__PURE__*/ _jsxs("div", {
                                                    className: "field-block",
                                                    children: [
                                                        /*#__PURE__*/ _jsx("span", {
                                                            children: "缩放算法"
                                                        }),
                                                        /*#__PURE__*/ _jsx(Dropdown, {
                                                            value: editor.algorithm,
                                                            options: [
                                                                {
                                                                    value: 'lanczos',
                                                                    label: 'lanczos · 锐利'
                                                                },
                                                                {
                                                                    value: 'bicubic',
                                                                    label: 'bicubic · 平滑'
                                                                },
                                                                {
                                                                    value: 'nearest',
                                                                    label: 'nearest · 像素'
                                                                }
                                                            ],
                                                            onChange: (value)=>update({
                                                                    algorithm: value
                                                                })
                                                        })
                                                    ]
                                                }),
                                                selectedUpscaleOption?.outputFormats && /*#__PURE__*/ _jsxs("div", {
                                                    className: "field-block",
                                                    children: [
                                                        /*#__PURE__*/ _jsx("span", {
                                                            children: "输出格式"
                                                        }),
                                                        /*#__PURE__*/ _jsx(Dropdown, {
                                                            value: editor.upscaleOutputFormat,
                                                            options: cloudUpscaleFormatOptions.filter((option)=>selectedUpscaleOption.outputFormats.includes(option.value)),
                                                            onChange: (value)=>update({
                                                                upscaleOutputFormat: value
                                                            })
                                                        })
                                                    ]
                                                }),
                                                selectedUpscaleOption?.outputQuality && editor.upscaleOutputFormat === 'jpg' && /*#__PURE__*/ _jsxs("label", {
                                                    className: "field-block",
                                                    children: [
                                                        /*#__PURE__*/ _jsx("span", {
                                                            children: "JPG 质量"
                                                        }),
                                                        /*#__PURE__*/ _jsx("input", {
                                                            type: "number",
                                                            min: selectedUpscaleOption.outputQuality.min,
                                                            max: selectedUpscaleOption.outputQuality.max,
                                                            step: "1",
                                                            value: editor.upscaleOutputQuality,
                                                            onChange: (event)=>update({
                                                                upscaleOutputQuality: Math.max(selectedUpscaleOption.outputQuality.min, Math.min(selectedUpscaleOption.outputQuality.max, Number(event.target.value) || selectedUpscaleOption.outputQuality.default))
                                                            })
                                                        })
                                                    ]
                                                })
                                            ]
                                        })
                                    ]
                                }),
                                editor.mode === 'edit' && /*#__PURE__*/ _jsxs("div", {
                                    className: "fidelity-row",
                                    children: [
                                        /*#__PURE__*/ _jsxs("div", {
                                            children: [
                                                /*#__PURE__*/ _jsx("strong", {
                                                    children: "参考图一致性"
                                                }),
                                                /*#__PURE__*/ _jsx("small", {
                                                    children: "高：尽量保持主体；低：允许更大变化"
                                                })
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("div", {
                                            className: "segmented mini",
                                            children: [
                                                /*#__PURE__*/ _jsx("button", {
                                                    type: "button",
                                                    className: editor.fidelity === 'high' ? 'active' : '',
                                                    onClick: ()=>update({
                                                            fidelity: 'high'
                                                        }),
                                                    children: "高"
                                                }),
                                                /*#__PURE__*/ _jsx("button", {
                                                    type: "button",
                                                    className: editor.fidelity === 'low' ? 'active' : '',
                                                    onClick: ()=>update({
                                                            fidelity: 'low'
                                                        }),
                                                    children: "低"
                                                })
                                            ]
                                        })
                                    ]
                                })
                            ]
                        })
                    ]
                }),
                /*#__PURE__*/ _jsxs("footer", {
                    className: "editor-modal-footer",
                    children: [
                        /*#__PURE__*/ _jsx("small", {
                            children: "提交后任务会在后台处理，完成后自动进入创作记录。"
                        }),
                        /*#__PURE__*/ _jsxs("div", {
                            children: [
                                /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    className: "secondary-action",
                                    onClick: onClose,
                                    children: "取消"
                                }),
                                /*#__PURE__*/ _jsx("button", {
                                    className: "primary-action",
                                    type: "submit",
                                    disabled: editor.mode === 'edit' && (!editor.prompt.trim() || editor.sizeMode === 'custom' && (editor.customWidth < 1 || editor.customHeight < 1)),
                                    children: editor.mode === 'upscale' ? `提交后台 ${editor.scale}× 超分` : '提交后台修改'
                                })
                            ]
                        })
                    ]
                })
            ]
        })
    });
}
// 引用区可选的文件类型；助手输入框额外允许 Word/Excel/PPT/PDF。
const referenceAccept = "image/png,image/jpeg,image/webp,video/mp4,video/webm,.txt,.md,.markdown,.json,.csv,.tsv,.html,.htm,.css,.js,.jsx,.ts,.tsx,.py,.java,.sql,.xml,.svg,.yaml,.yml,.sh,.ps1";
const agentAudioAccept = "audio/*,.mp3,.wav,.m4a,.mp4,.aac,.flac,.ogg,.oga,.opus,.webm";
const agentReferenceAccept = `${referenceAccept},.docx,.xlsx,.pptx,.pdf,${PHOTOSHOP_ACCEPT}`;
const agentUploadAccept = `${agentReferenceAccept},${agentAudioAccept}`;
const agentAudioExtensions = new Set(['mp3', 'wav', 'm4a', 'mp4', 'aac', 'flac', 'ogg', 'oga', 'opus', 'webm']);
function isAgentAudioAttachment(file) {
    const mimeType = String(file?.mimeType || '').split(';', 1)[0].trim().toLowerCase();
    const extension = String(file?.name || '').split('.').pop()?.toLowerCase() || '';
    return mimeType.startsWith('audio/') || agentAudioExtensions.has(extension) && !mimeType.startsWith('video/');
}
function isAgentAudioFileInput(file) {
    const mimeType = String(file?.type || '').split(';', 1)[0].trim().toLowerCase();
    const extension = String(file?.name || '').split('.').pop()?.toLowerCase() || '';
    return mimeType.startsWith('audio/') || agentAudioExtensions.has(extension) && !mimeType.startsWith('video/');
}
function OutpaintEditor({ item, model, onClose, onApply, onApplyLocal, onNotify }) {
    const stageRef = useRef(null);
    const [tool, setTool] = useState('outpaint');
    const [layout, setLayout] = useState(null);
    const [stageSize, setStageSize] = useState({
        width: 900,
        height: 520
    });
    const [drag, setDrag] = useState(null);
    const [zoom, setZoom] = useState(1);
    const [applying, setApplying] = useState(false);
    const [localMode, setLocalMode] = useState('crop');
    const [localRatio, setLocalRatio] = useState('原图');
    const [localBackground, setLocalBackground] = useState('transparent');
    const [localFlipX, setLocalFlipX] = useState(false);
    const [localRotation, setLocalRotation] = useState(0);
    const [localApplying, setLocalApplying] = useState(false);
    const [cropRect, setCropRect] = useState(null);
    const [cropDrag, setCropDrag] = useState(null);
    const rule = outpaintRuleForModel(model);
    const validation = layout ? validateOutpaintLayout(layout, rule) : null;
    const fitPadding = 192;
    const fitScale = layout ? Math.max(0.04, Math.min(1, Math.max(80, Math.max(280, stageSize.width) - fitPadding) / layout.canvasWidth, Math.max(80, Math.max(220, stageSize.height) - fitPadding) / layout.canvasHeight)) : 1;
    const displayScale = layout ? Math.max(0.03, Math.min(8, fitScale * zoom)) : 1;
    const pads = layout ? {
        left: layout.offsetX,
        right: layout.canvasWidth - layout.offsetX - layout.sourceWidth,
        top: layout.offsetY,
        bottom: layout.canvasHeight - layout.offsetY - layout.sourceHeight
    } : {
        left: 0,
        right: 0,
        top: 0,
        bottom: 0
    };
    const localRatios = [
        '原图',
        '自由',
        '1:1',
        '4:5',
        '16:9',
        '9:16',
        '4:3',
        '3:4'
    ];
    const localBackgrounds = [
        {
            value: 'transparent',
            label: '透明'
        },
        {
            value: 'white',
            label: '白色'
        },
        {
            value: 'black',
            label: '黑色'
        },
        {
            value: 'blur',
            label: '模糊'
        }
    ];
    const [ratioWidth, ratioHeight] = localRatio === '原图' ? [
        layout?.sourceWidth || 1,
        layout?.sourceHeight || 1
    ] : localRatio.split(':').map(Number);
    const localPreviewStyle = {
        aspectRatio: `${ratioWidth} / ${ratioHeight}`,
        ...localBackground === 'blur' ? {
            backgroundImage: `url("${item.url}")`
        } : {}
    };
    const localPreviewScale = Math.max(0.05, Math.min((Math.max(280, stageSize.width) - 144) / ratioWidth, (Math.max(220, stageSize.height) - 112) / ratioHeight));
    const localPreviewWidth = Math.max(1, Math.round(ratioWidth * localPreviewScale));
    const localPreviewHeight = Math.max(1, Math.round(ratioHeight * localPreviewScale));
    const fullCropRect = {
        x: 0,
        y: 0,
        width: layout?.sourceWidth || 1,
        height: layout?.sourceHeight || 1
    };
    const activeCropRect = cropRect || fullCropRect;
    const cropDisplayScale = Math.max(0.05, Math.min((Math.max(280, stageSize.width) - 144) / fullCropRect.width, (Math.max(220, stageSize.height) - 112) / fullCropRect.height));
    const cropDisplayWidth = Math.max(1, Math.round(fullCropRect.width * cropDisplayScale));
    const cropDisplayHeight = Math.max(1, Math.round(fullCropRect.height * cropDisplayScale));
    const cropFrameStyle = {
        left: activeCropRect.x * cropDisplayScale,
        top: activeCropRect.y * cropDisplayScale,
        width: activeCropRect.width * cropDisplayScale,
        height: activeCropRect.height * cropDisplayScale
    };
    const localImageStyle = {
        transform: `scaleX(${localFlipX ? -1 : 1}) rotate(${localRotation}deg)`,
        objectFit: localMode === 'canvas' ? 'contain' : 'cover'
    };
    const localOperations = [
        localRatio !== '原图' ? `${localMode === 'canvas' ? '补边' : '裁剪'} ${localRatio}` : '',
        localMode === 'canvas' && localRatio !== '原图' && localBackground !== 'transparent' ? `背景 ${localBackgrounds.find((option)=>option.value === localBackground)?.label}` : '',
        localFlipX ? '水平镜像' : '',
        localRotation ? `旋转 ${localRotation}°` : ''
    ].filter(Boolean);
    useEffect(()=>{
        const target = stageRef.current;
        if (!target) return;
        let frame = 0;
        const update = ()=>{
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(()=>{
                const rect = target.getBoundingClientRect();
                const next = {
                    width: Math.round(rect.width) || 900,
                    height: Math.round(rect.height) || 520
                };
                setStageSize((old)=>Math.abs(old.width - next.width) < 2 && Math.abs(old.height - next.height) < 2 ? old : next);
            });
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(target);
        return ()=>{
            cancelAnimationFrame(frame);
            observer.disconnect();
        };
    }, []);
    useEffect(()=>{
        if (!drag) return;
        const move = (event)=>{
            const dx = Math.round((event.clientX - drag.startX) / drag.scale);
            const dy = Math.round((event.clientY - drag.startY) / drag.scale);
            const start = drag.layout;
            let left = start.offsetX;
            let right = start.canvasWidth - start.offsetX - start.sourceWidth;
            let top = start.offsetY;
            let bottom = start.canvasHeight - start.offsetY - start.sourceHeight;
            if (drag.handle.includes('left')) left -= dx;
            if (drag.handle.includes('right')) right += dx;
            if (drag.handle.includes('top')) top -= dy;
            if (drag.handle.includes('bottom')) bottom += dy;
            setLayoutFromPads(start, left, right, top, bottom);
        };
        const end = ()=>setDrag(null);
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', end, {
            once: true
        });
        window.addEventListener('pointercancel', end, {
            once: true
        });
        return ()=>{
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', end);
            window.removeEventListener('pointercancel', end);
        };
    }, [
        drag
    ]);
    useEffect(()=>{
        if (!cropDrag) return;
        const move = (event)=>{
            const dx = (event.clientX - cropDrag.startX) / cropDrag.scale;
            const dy = (event.clientY - cropDrag.startY) / cropDrag.scale;
            const start = cropDrag.rect;
            const sourceWidth = fullCropRect.width;
            const sourceHeight = fullCropRect.height;
            const minimum = Math.min(64, Math.max(16, Math.min(sourceWidth, sourceHeight) / 2));
            if (cropDrag.handle === 'move') {
                setCropRect({
                    ...start,
                    x: clampNumber(start.x + dx, 0, sourceWidth - start.width),
                    y: clampNumber(start.y + dy, 0, sourceHeight - start.height)
                });
                return;
            }
            const isFree = localRatio === '自由' || localRatio === '原图';
            if (isFree) {
                const right = start.x + start.width;
                const bottom = start.y + start.height;
                let left = start.x;
                let top = start.y;
                let nextRight = right;
                let nextBottom = bottom;
                if (cropDrag.handle.includes('left')) left = clampNumber(start.x + dx, 0, right - minimum);
                if (cropDrag.handle.includes('right')) nextRight = clampNumber(right + dx, left + minimum, sourceWidth);
                if (cropDrag.handle.includes('top')) top = clampNumber(start.y + dy, 0, bottom - minimum);
                if (cropDrag.handle.includes('bottom')) nextBottom = clampNumber(bottom + dy, top + minimum, sourceHeight);
                setCropRect({
                    x: left,
                    y: top,
                    width: nextRight - left,
                    height: nextBottom - top
                });
                if (localRatio === '原图') setLocalRatio('自由');
                return;
            }
            const [rawRatioWidth, rawRatioHeight] = localRatio.split(':').map(Number);
            const targetRatio = rawRatioWidth / rawRatioHeight;
            const horizontal = cropDrag.handle.includes('left') || cropDrag.handle.includes('right');
            const vertical = cropDrag.handle.includes('top') || cropDrag.handle.includes('bottom');
            const anchorX = cropDrag.handle.includes('left') ? start.x + start.width : start.x;
            const anchorY = cropDrag.handle.includes('top') ? start.y + start.height : start.y;
            const maxWidth = cropDrag.handle.includes('left') ? anchorX : sourceWidth - anchorX;
            const maxHeight = cropDrag.handle.includes('top') ? anchorY : sourceHeight - anchorY;
            const widthFromX = cropDrag.handle.includes('left') ? start.width - dx : start.width + dx;
            const heightFromY = cropDrag.handle.includes('top') ? start.height - dy : start.height + dy;
            let nextWidth = horizontal && vertical ? Math.max(widthFromX, heightFromY * targetRatio) : horizontal ? widthFromX : heightFromY * targetRatio;
            nextWidth = clampNumber(nextWidth, minimum, Math.min(maxWidth, maxHeight * targetRatio));
            const nextHeight = nextWidth / targetRatio;
            const nextX = cropDrag.handle.includes('left') ? anchorX - nextWidth : anchorX;
            const nextY = cropDrag.handle.includes('top') ? anchorY - nextHeight : anchorY;
            setCropRect({
                x: nextX,
                y: nextY,
                width: nextWidth,
                height: nextHeight
            });
        };
        const end = ()=>setCropDrag(null);
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', end, {
            once: true
        });
        window.addEventListener('pointercancel', end, {
            once: true
        });
        return ()=>{
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', end);
            window.removeEventListener('pointercancel', end);
        };
    }, [
        cropDrag,
        fullCropRect.height,
        fullCropRect.width,
        localRatio
    ]);
    function setLayoutFromPads(base, rawLeft, rawRight, rawTop, rawBottom) {
        const left = Math.round(Math.max(0, rawLeft));
        const right = Math.round(Math.max(0, rawRight));
        const top = Math.round(Math.max(0, rawTop));
        const bottom = Math.round(Math.max(0, rawBottom));
        setLayout({
            ...base,
            canvasWidth: base.sourceWidth + left + right,
            canvasHeight: base.sourceHeight + top + bottom,
            offsetX: left,
            offsetY: top
        });
    }
    function adjustPadding(side, amount) {
        if (!layout) return;
        setLayoutFromPads(layout, pads.left + (side === 'left' ? amount : 0), pads.right + (side === 'right' ? amount : 0), pads.top + (side === 'top' ? amount : 0), pads.bottom + (side === 'bottom' ? amount : 0));
    }
    function applyRatio(target) {
        if (!layout) return;
        const [rawWidth, rawHeight] = target.split(':').map(Number);
        const targetRatio = rawWidth / rawHeight;
        let canvasWidth = layout.sourceWidth;
        let canvasHeight = layout.sourceHeight;
        if (layout.sourceWidth / layout.sourceHeight > targetRatio) canvasHeight = Math.max(layout.sourceHeight, Math.round(layout.sourceWidth / targetRatio));
        else canvasWidth = Math.max(layout.sourceWidth, Math.round(layout.sourceHeight * targetRatio));
        setLayout(centeredOutpaintLayout(layout.sourceWidth, layout.sourceHeight, canvasWidth, canvasHeight));
    }
    function resetLayout() {
        if (!layout) return;
        setLayout(defaultOutpaintLayout(layout.sourceWidth, layout.sourceHeight));
        setZoom(1);
    }
    function resetLocal() {
        setLocalMode('crop');
        setLocalRatio('原图');
        setLocalBackground('transparent');
        setLocalFlipX(false);
        setLocalRotation(0);
        setCropRect(fullCropRect);
    }
    function selectLocalMode(nextMode) {
        setLocalMode(nextMode);
        if (nextMode === 'canvas' && localRatio === '自由') {
            setLocalRatio('原图');
            setCropRect(fullCropRect);
        }
    }
    function selectLocalRatio(nextRatio) {
        setLocalRatio(nextRatio);
        if (nextRatio === '自由') return;
        if (!layout) return;
        setCropRect(cropSourceRect(layout.sourceWidth, layout.sourceHeight, nextRatio));
    }
    function fitToRule() {
        if (!layout || rule.family === 'unknown') return;
        setLayout(fitOutpaintLayoutToRule(layout, rule));
        setZoom(1);
    }
    function handleStageWheel(event) {
        if (!layout || tool !== 'outpaint') return;
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
        setZoom((value)=>Math.max(0.18, Math.min(5, Math.round(value * factor * 100) / 100)));
    }
    async function applyOutpaint() {
        if (!layout) return;
        const currentValidation = validateOutpaintLayout(layout, rule);
        if (!currentValidation.valid) {
            onNotify(currentValidation.messages[0] || '当前画布尺寸不适合所选模型');
            return;
        }
        setApplying(true);
        try {
            const rendered = await renderOutpaintWhiteCanvas(item.url, layout);
            await onApply(rendered);
        } catch (error) {
            onNotify(error instanceof Error ? error.message : '扩图处理失败');
        } finally{
            setApplying(false);
        }
    }
    async function applyLocal() {
        setLocalApplying(true);
        try {
            const rendered = await renderLocalImage(item.url, localMode, localRatio, localBackground, localFlipX, localRotation, localMode === 'crop' ? activeCropRect : undefined);
            await onApplyLocal(rendered, localOperations);
        } catch (error) {
            onNotify(error instanceof Error ? error.message : '本地图片处理失败');
        } finally{
            setLocalApplying(false);
        }
    }
    const rotateLocal = (step)=>setLocalRotation((value)=>(value + step + 360) % 360);
    const startCropResize = (handle, event)=>{
        if (!layout) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        setCropDrag({
            handle,
            startX: event.clientX,
            startY: event.clientY,
            scale: cropDisplayScale,
            rect: activeCropRect
        });
    };
    const startResize = (handle, event)=>{
        if (!layout) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({
            handle,
            startX: event.clientX,
            startY: event.clientY,
            scale: displayScale,
            layout
        });
    };
    return /*#__PURE__*/ _jsx("div", {
        className: "outpaint-editor-backdrop",
        onClick: onClose,
        children: /*#__PURE__*/ _jsxs("section", {
            className: "outpaint-editor surface",
            onClick: (event)=>event.stopPropagation(),
            children: [
                /*#__PURE__*/ _jsxs("header", {
                    className: "outpaint-editor-head",
                    children: [
                        /*#__PURE__*/ _jsxs("div", {
                            children: [
                                /*#__PURE__*/ _jsx("span", {
                                    children: "图像编辑"
                                }),
                                /*#__PURE__*/ _jsx("h2", {
                                    children: tool === 'outpaint' ? 'AI 扩图 / 填充' : '裁剪 / 补边 / 变换'
                                }),
                                /*#__PURE__*/ _jsx("small", {
                                    children: tool === 'outpaint' ? '原图默认居中，拖动边框扩出白边；滚轮只缩放视图，不改变输出尺寸。' : '裁剪和补边均在本机完成，不消耗模型额度；原图会保留。'
                                })
                            ]
                        }),
                        /*#__PURE__*/ _jsx("button", {
                            type: "button",
                            className: "icon-button",
                            onClick: onClose,
                            children: /*#__PURE__*/ _jsx(Icon, {
                                name: "close"
                            })
                        })
                    ]
                }),
                /*#__PURE__*/ _jsxs("div", {
                    className: "outpaint-toolbar",
                    children: [
                        /*#__PURE__*/ _jsxs("div", {
                            className: "image-editor-tabs",
                            children: [
                                /*#__PURE__*/ _jsxs("button", {
                                    type: "button",
                                    className: tool === 'outpaint' ? 'active' : '',
                                    onClick: ()=>setTool('outpaint'),
                                    children: [
                                        /*#__PURE__*/ _jsx(Icon, {
                                            name: "full",
                                            size: 15
                                        }),
                                        "AI 扩图"
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("button", {
                                    type: "button",
                                    className: tool === 'local' ? 'active' : '',
                                    onClick: ()=>setTool('local'),
                                    children: [
                                        /*#__PURE__*/ _jsx(Icon, {
                                            name: "adjust",
                                            size: 15
                                        }),
                                        "裁剪与变换"
                                    ]
                                })
                            ]
                        }),
                        tool === 'outpaint' ? /*#__PURE__*/ _jsxs("div", {
                            className: "outpaint-tool-options",
                            children: [
                                [
                                    '1:1',
                                    '4:5',
                                    '16:9',
                                    '9:16',
                                    '21:9',
                                    '4:1',
                                    '1:4',
                                    '8:1',
                                    '1:8'
                                ].map((itemRatio)=>/*#__PURE__*/ _jsx("button", {
                                        type: "button",
                                        onClick: ()=>applyRatio(itemRatio),
                                        children: itemRatio
                                    }, itemRatio)),
                                /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    onClick: resetLayout,
                                    children: "还原居中"
                                }),
                                rule.family !== 'unknown' && /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    onClick: fitToRule,
                                    children: "适配模型限制"
                                }),
                                /*#__PURE__*/ _jsx("span", {
                                    className: `outpaint-model-hint ${validation && !validation.valid ? 'invalid' : ''}`,
                                    children: validation && !validation.valid ? validation.messages[0] : `${rule.label} · ${rule.hint}`
                                })
                            ]
                        }) : /*#__PURE__*/ _jsxs("div", {
                            className: "local-tool-options",
                            children: [
                                /*#__PURE__*/ _jsxs("div", {
                                    className: "local-tool-group",
                                    children: [
                                        /*#__PURE__*/ _jsx("span", {
                                            children: "方式"
                                        }),
                                        /*#__PURE__*/ _jsx("button", {
                                            type: "button",
                                            className: localMode === 'crop' ? 'active' : '',
                                            onClick: ()=>selectLocalMode('crop'),
                                            children: "裁剪"
                                        }),
                                        /*#__PURE__*/ _jsx("button", {
                                            type: "button",
                                            className: localMode === 'canvas' ? 'active' : '',
                                            onClick: ()=>selectLocalMode('canvas'),
                                            children: "补边"
                                        })
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("div", {
                                    className: "local-tool-group",
                                    children: [
                                        /*#__PURE__*/ _jsx("span", {
                                            children: "比例"
                                        }),
                                        localRatios.filter((ratio)=>localMode === 'crop' || ratio !== '自由').map((ratio)=>/*#__PURE__*/ _jsx("button", {
                                                type: "button",
                                                className: localRatio === ratio ? 'active' : '',
                                                onClick: ()=>selectLocalRatio(ratio),
                                                children: ratio
                                            }, ratio))
                                    ]
                                }),
                                localMode === 'canvas' && /*#__PURE__*/ _jsxs("div", {
                                    className: "local-tool-group",
                                    children: [
                                        /*#__PURE__*/ _jsx("span", {
                                            children: "背景"
                                        }),
                                        localBackgrounds.map((option)=>/*#__PURE__*/ _jsx("button", {
                                                type: "button",
                                                className: localBackground === option.value ? `active bg-${option.value}` : `bg-${option.value}`,
                                                onClick: ()=>setLocalBackground(option.value),
                                                children: option.label
                                            }, option.value))
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("div", {
                                    className: "local-tool-group local-transform-tools",
                                    children: [
                                        /*#__PURE__*/ _jsx("span", {
                                            children: "变换"
                                        }),
                                        /*#__PURE__*/ _jsxs("button", {
                                            type: "button",
                                            className: localFlipX ? 'active' : '',
                                            onClick: ()=>setLocalFlipX((value)=>!value),
                                            children: [
                                                /*#__PURE__*/ _jsx(Icon, {
                                                    name: "flip",
                                                    size: 14
                                                }),
                                                "镜像"
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("button", {
                                            type: "button",
                                            onClick: ()=>rotateLocal(-90),
                                            children: [
                                                /*#__PURE__*/ _jsx(Icon, {
                                                    name: "rotate",
                                                    size: 14
                                                }),
                                                "左转"
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("button", {
                                            type: "button",
                                            onClick: ()=>rotateLocal(90),
                                            children: [
                                                /*#__PURE__*/ _jsx(Icon, {
                                                    name: "rotate",
                                                    size: 14
                                                }),
                                                "右转"
                                            ]
                                        })
                                    ]
                                })
                            ]
                        })
                    ]
                }),
                /*#__PURE__*/ _jsxs("div", {
                    className: `outpaint-stage ${tool === 'local' ? 'local-editor-stage' : ''}`,
                    ref: stageRef,
                    onWheel: handleStageWheel,
                    children: [
                        /*#__PURE__*/ _jsx("img", {
                            className: "outpaint-loader",
                            src: item.url,
                            alt: "",
                            onLoad: (event)=>{
                                if (layout) return;
                                const width = event.currentTarget.naturalWidth;
                                const height = event.currentTarget.naturalHeight;
                                setLayout(defaultOutpaintLayout(width, height));
                                setCropRect({
                                    x: 0,
                                    y: 0,
                                    width,
                                    height
                                });
                            }
                        }),
                        tool === 'outpaint' ? layout ? /*#__PURE__*/ _jsx("div", {
                            className: "outpaint-stage-inner",
                            children: /*#__PURE__*/ _jsxs("div", {
                                className: `outpaint-workspace ${validation && !validation.valid ? 'invalid' : ''}`,
                                style: {
                                    width: layout.canvasWidth * displayScale,
                                    height: layout.canvasHeight * displayScale
                                },
                                children: [
                                    /*#__PURE__*/ _jsx("img", {
                                        className: "outpaint-image",
                                        src: item.url,
                                        alt: item.prompt,
                                        style: {
                                            left: layout.offsetX * displayScale,
                                            top: layout.offsetY * displayScale,
                                            width: layout.sourceWidth * displayScale,
                                            height: layout.sourceHeight * displayScale
                                        }
                                    }),
                                    /*#__PURE__*/ _jsxs("span", {
                                        className: `outpaint-size-badge ${validation && !validation.valid ? 'invalid' : ''}`,
                                        children: [
                                            layout.canvasWidth,
                                            " \xd7 ",
                                            layout.canvasHeight
                                        ]
                                    }),
                                    [
                                        'left',
                                        'right',
                                        'top',
                                        'bottom',
                                        'top-left',
                                        'top-right',
                                        'bottom-left',
                                        'bottom-right'
                                    ].map((handle)=>/*#__PURE__*/ _jsx("button", {
                                            type: "button",
                                            "aria-label": `拖动 ${handle}`,
                                            className: `outpaint-handle ${handle}`,
                                            onPointerDown: (event)=>startResize(handle, event)
                                        }, handle))
                                ]
                            })
                        }) : /*#__PURE__*/ _jsxs("div", {
                            className: "outpaint-loading",
                            children: [
                                /*#__PURE__*/ _jsx("span", {
                                    className: "mini-loader"
                                }),
                                "读取图片尺寸…"
                            ]
                        }) : localMode === 'crop' && layout ? /*#__PURE__*/ _jsx("div", {
                            className: "crop-editor-stage-inner",
                            children: /*#__PURE__*/ _jsxs("div", {
                                className: "crop-source-frame",
                                style: {
                                    width: cropDisplayWidth,
                                    height: cropDisplayHeight
                                },
                                children: [
                                    /*#__PURE__*/ _jsx("img", {
                                        className: "crop-source-image",
                                        src: item.url,
                                        alt: item.prompt || '图片预览'
                                    }),
                                    /*#__PURE__*/ _jsx("span", {
                                        className: "crop-dim-mask",
                                        style: {
                                            left: 0,
                                            top: 0,
                                            width: '100%',
                                            height: activeCropRect.y * cropDisplayScale
                                        }
                                    }),
                                    /*#__PURE__*/ _jsx("span", {
                                        className: "crop-dim-mask",
                                        style: {
                                            left: 0,
                                            top: (activeCropRect.y + activeCropRect.height) * cropDisplayScale,
                                            width: '100%',
                                            height: Math.max(0, (fullCropRect.height - activeCropRect.y - activeCropRect.height) * cropDisplayScale)
                                        }
                                    }),
                                    /*#__PURE__*/ _jsx("span", {
                                        className: "crop-dim-mask",
                                        style: {
                                            left: 0,
                                            top: activeCropRect.y * cropDisplayScale,
                                            width: activeCropRect.x * cropDisplayScale,
                                            height: activeCropRect.height * cropDisplayScale
                                        }
                                    }),
                                    /*#__PURE__*/ _jsx("span", {
                                        className: "crop-dim-mask",
                                        style: {
                                            left: (activeCropRect.x + activeCropRect.width) * cropDisplayScale,
                                            top: activeCropRect.y * cropDisplayScale,
                                            width: Math.max(0, (fullCropRect.width - activeCropRect.x - activeCropRect.width) * cropDisplayScale),
                                            height: activeCropRect.height * cropDisplayScale
                                        }
                                    }),
                                    /*#__PURE__*/ _jsxs("div", {
                                        className: "crop-selection",
                                        style: cropFrameStyle,
                                        children: [
                                            /*#__PURE__*/ _jsx("button", {
                                                type: "button",
                                                className: "crop-move-zone",
                                                "aria-label": "拖动裁剪框",
                                                onPointerDown: (event)=>startCropResize('move', event)
                                            }),
                                            /*#__PURE__*/ _jsx("span", {
                                                className: "crop-grid"
                                            }),
                                            /*#__PURE__*/ _jsxs("span", {
                                                className: "crop-size-badge",
                                                children: [
                                                    Math.round(activeCropRect.width),
                                                    " \xd7 ",
                                                    Math.round(activeCropRect.height)
                                                ]
                                            }),
                                            [
                                                'left',
                                                'right',
                                                'top',
                                                'bottom',
                                                'top-left',
                                                'top-right',
                                                'bottom-left',
                                                'bottom-right'
                                            ].map((handle)=>/*#__PURE__*/ _jsx("button", {
                                                    type: "button",
                                                    "aria-label": `拖动裁剪框 ${handle}`,
                                                    className: `outpaint-handle crop-handle ${handle}`,
                                                    onPointerDown: (event)=>startCropResize(handle, event)
                                                }, handle))
                                        ]
                                    })
                                ]
                            })
                        }) : /*#__PURE__*/ _jsx("div", {
                            className: "local-editor-stage-inner",
                            children: /*#__PURE__*/ _jsxs("div", {
                                className: `local-editor-workspace ${localMode} bg-${localBackground}`,
                                style: {
                                    ...localPreviewStyle,
                                    width: localPreviewWidth,
                                    height: localPreviewHeight
                                },
                                children: [
                                    /*#__PURE__*/ _jsx("img", {
                                        src: item.url,
                                        alt: item.prompt || '图片预览',
                                        style: localImageStyle
                                    }),
                                    /*#__PURE__*/ _jsxs("span", {
                                        className: "local-editor-size-badge",
                                        children: [
                                            "完整保留 \xb7 ",
                                            localRatio
                                        ]
                                    })
                                ]
                            })
                        })
                    ]
                }),
                /*#__PURE__*/ _jsxs("div", {
                    className: "outpaint-controls",
                    children: [
                        tool === 'outpaint' ? /*#__PURE__*/ _jsxs("div", {
                            className: "outpaint-pad-controls",
                            children: [
                                /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    onClick: ()=>layout && setLayoutFromPads(layout, pads.left + 160, pads.right + 160, pads.top + 160, pads.bottom + 160),
                                    children: "四周 +160"
                                }),
                                /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    onClick: ()=>adjustPadding('left', 160),
                                    children: "左 +160"
                                }),
                                /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    onClick: ()=>adjustPadding('right', 160),
                                    children: "右 +160"
                                }),
                                /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    onClick: ()=>adjustPadding('top', 160),
                                    children: "上 +160"
                                }),
                                /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    onClick: ()=>adjustPadding('bottom', 160),
                                    children: "下 +160"
                                })
                            ]
                        }) : /*#__PURE__*/ _jsxs("div", {
                            className: "local-editor-summary",
                            children: [
                                /*#__PURE__*/ _jsx("span", {
                                    children: localOperations.length ? localOperations.join('、') : '保持原图尺寸和方向'
                                }),
                                /*#__PURE__*/ _jsx("small", {
                                    children: "本机处理 \xb7 不调用模型"
                                })
                            ]
                        }),
                        /*#__PURE__*/ _jsxs("div", {
                            className: "outpaint-actions",
                            children: [
                                tool === 'outpaint' ? /*#__PURE__*/ _jsxs(_Fragment, {
                                    children: [
                                        /*#__PURE__*/ _jsxs("span", {
                                            className: "outpaint-zoom-readout",
                                            children: [
                                                "视图 ",
                                                Math.round(zoom * 100),
                                                "%"
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsx("button", {
                                            type: "button",
                                            className: "secondary-action compact",
                                            onClick: ()=>setZoom(1),
                                            children: "适合窗口"
                                        })
                                    ]
                                }) : /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    className: "secondary-action compact",
                                    onClick: resetLocal,
                                    children: "重置变换"
                                }),
                                /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    className: "secondary-action",
                                    onClick: onClose,
                                    children: "取消"
                                }),
                                tool === 'outpaint' ? /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    className: "primary-action compact",
                                    disabled: !layout || applying || Boolean(validation && !validation.valid),
                                    onClick: ()=>void applyOutpaint(),
                                    children: applying ? /*#__PURE__*/ _jsxs(_Fragment, {
                                        children: [
                                            /*#__PURE__*/ _jsx("span", {
                                                className: "mini-loader"
                                            }),
                                            "处理中…"
                                        ]
                                    }) : '发布到生图'
                                }) : /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    className: "primary-action compact",
                                    disabled: localApplying,
                                    onClick: ()=>void applyLocal(),
                                    children: localApplying ? /*#__PURE__*/ _jsxs(_Fragment, {
                                        children: [
                                            /*#__PURE__*/ _jsx("span", {
                                                className: "mini-loader"
                                            }),
                                            "处理中…"
                                        ]
                                    }) : '保存处理版本'
                                })
                            ]
                        })
                    ]
                })
            ]
        })
    });
}
/**
 * 生图等待卡片：从发起请求一直显示到出图，中途的阶段进度不再把它换掉。
 * 正文开始流式输出（activity 被清空或 imageFlow 被撤销）时立刻让位给正文。
 */
function showAgentImageLoadingCard(message) {
    if (!message || (!message.pending && !message.retrying)) return false;
    const activity = message.activity || {};
    if (String(activity.stage).startsWith('html_')) return false;
    if (activity.imageFlow === true) return true;
    return /^(?:image|caption)/.test(String(activity.stage || ''));
}
/*
 * 流式 token 不需要逐个触发 React 重渲染。保留最新文本，按一个短窗口
 * 合并提交，既能保持实时感，也能避免 Markdown 解析、布局和滚动互相打架。
 */
function createStreamUpdateScheduler(apply, delay = 32) {
    let timer = 0;
    let pending = null;
    const flush = ()=>{
        if (timer) {
            window.clearTimeout(timer);
            timer = 0;
        }
        if (pending === null) return;
        const next = pending;
        pending = null;
        apply(next);
    };
    const schedule = (value)=>{
        pending = value;
        if (timer) return;
        timer = window.setTimeout(()=>{
            timer = 0;
            if (pending === null) return;
            const next = pending;
            pending = null;
            apply(next);
        }, delay);
    };
    const cancel = ()=>{
        if (timer) window.clearTimeout(timer);
        timer = 0;
        pending = null;
    };
    return { schedule, flush, cancel };
}
export default function Page() {
    // 'boot'：还不知道本次安装是否看过开屏；'welcome'：首次进入展示开屏；'workspace'：直接进工作区。
    const [welcomeStage, setWelcomeStage] = useState('boot');
    const [directAgent] = useState(()=>typeof window !== 'undefined' && isAgentEntry(window.location.search));
    const [section, setSectionState] = useState('agent');
    const projectAccess = useAgentProjectAccess(section === 'agent' && welcomeStage === 'workspace');
    const [managementNavOpen, setManagementNavOpen] = useState(false);
    const sectionRef = useRef('agent');
    const lastNonAngleSectionRef = useRef('agent');
    function setSection(next) {
        const previousSection = sectionRef.current;
        sectionRef.current = next;
        if (previousSection === 'agent' && next !== 'agent') setSidebarOpen(false);
        if (next === 'models' || next === 'providers' || next === 'settings') setManagementNavOpen(true);
        if (next !== 'angle') {
            lastNonAngleSectionRef.current = next;
            try {
                localStorage.setItem(LAST_SECTION_STORAGE_KEY, next);
            } catch  {}
        }
        setSectionState(next);
        if (next === 'agent' && previousSection !== 'agent') requestChatScrollAfterCommit();
    }
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [supportOpen, setSupportOpen] = useState(false);
    const [supportTab, setSupportTab] = useState('community');
    useEffect(()=>{
        if (!supportOpen) return;
        const closeOnEscape = (event)=>{
            if (event.key === 'Escape') setSupportOpen(false);
        };
        window.addEventListener('keydown', closeOnEscape);
        return ()=>window.removeEventListener('keydown', closeOnEscape);
    }, [
        supportOpen
    ]);
    const [theme, setTheme] = useState('light');
    const [taskSoundEnabled, setTaskSoundEnabled] = useState(true);
    const generationLogsHydratedRef = useRef(false);
    const taskResultObserverRef = useRef<ReturnType<typeof createTaskResultObserver> | null>(null);
    const [state, setState] = useState(emptyState);
    const [loadingState, setLoadingState] = useState(true);
    const [workspaceFeedback, setWorkspaceFeedback] = useState<ReturnType<typeof agentWorkspaceFeedback>>({ status: 'idle', checking: false });
    const sendHold = agentSendHold(workspaceFeedback);
    const workspaceSyncRef = useRef<ReturnType<typeof startWorkspaceSync> | null>(null);
    const [toast, setToast] = useState('');
    const toastTimerRef = useRef(null);
    const [confirmState, setConfirmState] = useState(null);
    useEffect(()=>{
        if (directAgent) {
            // One visit only: leave the installation's welcome flag and previous section untouched.
            setWelcomeStage('workspace');
            const url = new URL(window.location.href);
            url.searchParams.delete('section');
            window.history.replaceState(window.history.state, '', url);
            return;
        }
        let active = true;
        const controller = new AbortController();
        const timeoutId = window.setTimeout(()=>controller.abort(), 2500);
        void (async ()=>{
            let seen = false;
            try {
                seen = localStorage.getItem(WELCOME_SEEN_STORAGE_KEY) === '1';
            } catch  {}
            try {
                // 以「本次安装」的服务端标记为准：新用户换浏览器、重新解压一份包都能看到开屏。
                const res = await fetch('/api/onboarding', {
                    cache: 'no-store',
                    signal: controller.signal
                });
                if (res.ok) {
                    const data = await res.json();
                    if (typeof data?.seen === 'boolean') seen = data.seen;
                }
            } catch  {}
            window.clearTimeout(timeoutId);
            if (active) setWelcomeStage(seen ? 'workspace' : 'welcome');
        })();
        return ()=>{
            active = false;
            window.clearTimeout(timeoutId);
            controller.abort();
        };
    }, []);
    function enterWelcome() {
        setWelcomeStage('workspace');
        // 记到本次安装，之后换浏览器也不会重复开屏；写入失败时仍以本机标记兜底。
        void fetch('/api/onboarding', { method: 'POST' }).catch(()=>undefined);
    }
    // Keep the feedback global so every send/generate entry point gets the same
    // lightweight celebration without touching its existing submit handler.
    useEffect(()=>{
        const motionQuery = typeof window.matchMedia === 'function'
            ? window.matchMedia('(prefers-reduced-motion: reduce)')
            : { matches: false };
        const celebrationLabels = /^(发送|提交后台|按当前机位生成|开始生成|开始\d+×超分|基于参考图生成|测试并连接|测试并保存|发布到生图|保存处理版本|应用局部编辑|重试|重新生成|用此参数再生成)/;
        const isCelebrationButton = (button)=>{
            if (button.matches('.send-button, .angle-submit .primary-action, .generate-submit-sticky .primary-action')) return true;
            const label = button.textContent?.replace(/\s+/g, '').trim() || '';
            return celebrationLabels.test(label);
        };
        const handleClick = (event)=>{
            const target = event.target;
            if (!(target instanceof Element)) return;
            const button = target.closest('button');
            if (!(button instanceof HTMLButtonElement) || button.disabled || !isCelebrationButton(button)) return;
            const reducedMotion = motionQuery.matches && document.documentElement.dataset.motion !== 'on';
            button.classList.remove('celebration-button-active');
            void button.offsetWidth;
            button.classList.add('celebration-button-active');
            window.setTimeout(()=>button.classList.remove('celebration-button-active'), 560);
            const rect = button.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const burst = document.createElement('span');
            burst.className = `celebration-burst ${reducedMotion ? 'celebration-burst-reduced' : ''}`;
            burst.setAttribute('aria-hidden', 'true');
            burst.style.left = `${rect.left + rect.width / 2}px`;
            burst.style.top = `${rect.top + rect.height / 2}px`;
            const colors = [
                '#ffcc66',
                '#ff8f70',
                '#78d8ff',
                '#9ee6b8',
                '#d8a5ff',
                '#ffffff'
            ];
            const particleCount = reducedMotion ? 0 : 24;
            for(let index = 0; index < particleCount; index += 1){
                const particle = document.createElement('i');
                const angle = Math.PI * 2 * index / particleCount + (Math.random() - 0.5) * 0.32;
                const distance = 28 + Math.random() * 46;
                particle.className = `celebration-particle ${index % 4 === 0 ? 'spark' : index % 4 === 1 ? 'dot' : 'ribbon'}`;
                particle.style.setProperty('--burst-x', `${Math.cos(angle) * distance}px`);
                particle.style.setProperty('--burst-y', `${Math.sin(angle) * distance - 6}px`);
                particle.style.setProperty('--burst-rotate', `${Math.round(angle * 180 / Math.PI + 90)}deg`);
                particle.style.setProperty('--burst-delay', `${Math.round(Math.random() * 100)}ms`);
                particle.style.setProperty('--burst-color', colors[index % colors.length]);
                particle.style.setProperty('--burst-scale', `${0.72 + Math.random() * 0.72}`);
                burst.appendChild(particle);
            }
            document.body.appendChild(burst);
            window.setTimeout(()=>burst.remove(), reducedMotion ? 720 : 1100);
        };
        document.addEventListener('click', handleClick, true);
        return ()=>document.removeEventListener('click', handleClick, true);
    }, []);
    const [adminRequired, setAdminRequired] = useState(false);
    const [isAdmin, setIsAdmin] = useState(false);
    const [adminPassword, setAdminPassword] = useState('');
    const [adminBusy, setAdminBusy] = useState(false);
    const [providerEditor, setProviderEditor] = useState(false);
    const [providerEditId, setProviderEditId] = useState(null);
    const [providerSearch, setProviderSearch] = useState('');
    const [providerBusy, setProviderBusy] = useState(false);
    const [providerTestBusy, setProviderTestBusy] = useState(false);
    const [providerTestResult, setProviderTestResult] = useState('');
    const [providerTestSucceeded, setProviderTestSucceeded] = useState(false);
    const providerConnectionRequestRef = useRef(0);
    const [providerSetupDismissed, setProviderSetupDismissed] = useState(false);
    const providerTestResultRef = useRef(null);
    useEffect(()=>{
        if (!providerTestResult) return;
        const frame = window.requestAnimationFrame(()=>{
            const result = providerTestResultRef.current;
            if (!result) return;
            const reducedMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches && document.documentElement.dataset.motion !== 'on';
            result.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center', inline: 'nearest' });
        });
        return ()=>window.cancelAnimationFrame(frame);
    }, [providerTestResult]);
    useEffect(()=>{
        if (!providerSetupDismissed) return;
        localStorage.setItem(PROVIDER_SETUP_DISMISSED_STORAGE_KEY, '1');
    }, [providerSetupDismissed]);
    const [jimengLogin, setJimengLogin] = useState({ status: 'idle', installed: false, version: '', verificationUri: '', userCode: '', deviceCode: '', message: '', error: '', account: null, accountCheckedAt: '', accountError: '' });
    const [syncingId, setSyncingId] = useState(null);
    const providerSyncRequestRef = useRef(0);
    const [providerForm, setProviderFormState] = useState(emptyProviderForm);
    const [manualModelProvider, setManualModelProvider] = useState(null);
    const [manualModelForm, setManualModelForm] = useState({ rawId: '', displayName: '', kind: 'auto', audioTask: '' });
    const [manualModelBusy, setManualModelBusy] = useState(false);
    const selectedProviderPreset = getProviderPreset(providerForm.platform);
    const providerModalOpen = providerEditor || !state.providers.length && !providerSetupDismissed;
    const manageableProviders = useMemo(()=>state.providers.filter((provider)=>provider.platform !== 'jimeng-cli' && provider.videoTransport !== 'jimeng-cli'), [
        state.providers
    ]);
    const visibleProviders = useMemo(()=>{
        const query = providerSearch.trim().toLowerCase();
        if (!query) return manageableProviders;
        return manageableProviders.filter((provider)=>`${provider.name || ''} ${providerPlatformLabel(provider.platform)} ${provider.baseUrl || ''} ${provider.type || ''}`.toLowerCase().includes(query));
    }, [
        manageableProviders,
        providerSearch
    ]);
    const [modelSearch, setModelSearch] = useState('');
    const [modelProviderFilter, setModelProviderFilter] = useState('all');
    const [modelKindFilter, setModelKindFilter] = useState('all');
    const [modelQuickFilter, setModelQuickFilter] = useState('all');
    const [bulkModelBusy, setBulkModelBusy] = useState(false);
    const [expandedModelProviders, setExpandedModelProviders] = useState(new Set());
    const [modelProviderGroupExpansion, setModelProviderGroupExpansion] = useState({ filterKey: '', overrides: new Map() });
    const modelGroupFilters = { search: modelSearch, provider: modelProviderFilter, kind: modelKindFilter, quick: modelQuickFilter };
    useEffect(()=>{
        setModelProviderGroupExpansion((current)=>resetModelLibraryGroupExpansion(current, modelGroupFilters));
    }, [modelSearch, modelProviderFilter, modelKindFilter, modelQuickFilter]);
    const modelKindBusyRef = useRef(new Set());
    const [modelKindBusy, setModelKindBusy] = useState(new Set());
    const [modelFavorites, setModelFavorites] = useState([]);
    const [modelRecent, setModelRecent] = useState([]);
    const [messages, setMessages] = useState([]);
    const [activeMcpMessageId, setActiveMcpMessageId] = useState(null);
    const activeMcpMessage = messages.find((message)=>message.id === activeMcpMessageId && message.role === 'assistant' && !message.pending && message.mcpTools?.length) || null;
    const [chatSessions, setChatSessions] = useState([]);
    const [renamingChatId, setRenamingChatId] = useState(null);
    const [renamingChatTitle, setRenamingChatTitle] = useState('');
    const [activeChatId, setActiveChatId] = useState(null);
    const [agentPersonaDraft, setAgentPersonaDraft] = useState('');
    const agentPersonaRef = useRef('');
    const [agentInput, setAgentInput] = useState('');
    const [agentLongPaste, setAgentLongPaste] = useState('');
    const agentDraftValue = composeAgentDraft(agentInput, agentLongPaste);
    const [promptOptimizing, setPromptOptimizing] = useState(false);
    const [agentInputBeforeOptimization, setAgentInputBeforeOptimization] = useState(null);
    const [busyChatIds, setBusyChatIds] = useState([]);
    const [queuedTurnCounts, setQueuedTurnCounts] = useState({});
    const [agentRefs, setAgentRefs] = useState([]);
    const [messageReferencePreview, setMessageReferencePreview] = useState(null);
    const [chatFilePreview, setChatFilePreview] = useState(null);
    const [sharePreview, setSharePreview] = useState(null);
    const [shareBusy, setShareBusy] = useState(false);
    const [shareSelectionMode, setShareSelectionMode] = useState(false);
    const [selectedShareGroups, setSelectedShareGroups] = useState(new Set());
    const [agentFiles, setAgentFiles] = useState([]);
    const [agentAudioUpload, setAgentAudioUpload] = useState(null);
    const [draftAgentModelId, setDraftAgentModelId] = useState('auto');
    const [draftAgentProject, setDraftAgentProject] = useState<string | null>(null);
    const [pendingAgentProjects, setPendingAgentProjects] = useState(new Map<string, { directory: string | null }>());
    const [draftAgentReasoningEffort, setDraftAgentReasoningEffort] = useState<AgentReasoningEffort>('auto');
    const agentDraftProjectScope = useRef(0);
    const [pendingAgentModelChanges, setPendingAgentModelChanges] = useState(new Map());
    const [agentImageModelId, setAgentImageModelId] = useState('auto');
    const [agentWebMode, setAgentWebMode] = useState('auto');
    const [agentInteractionMode, setAgentInteractionMode] = useState<'auto' | 'conversation' | 'work'>('auto');
    const [agentApprovalPolicyBusy, setAgentApprovalPolicyBusy] = useState(false);
    const agentTerminalPanelRef = useRef<AgentTerminalPanelHandle>(null);
    const [agentTerminalSessionActive, setAgentTerminalSessionActive] = useState(false);
    const [webSearchApiProvider, setWebSearchApiProvider] = useState('baidu-qianfan');
    const [webSearchProviderMenuOpen, setWebSearchProviderMenuOpen] = useState(false);
    const [webSearchApiKey, setWebSearchApiKey] = useState('');
    const [webSearchApiBusy, setWebSearchApiBusy] = useState(false);
    const [webSearchApiResult, setWebSearchApiResult] = useState('');
    const [webSearchApiResultOk, setWebSearchApiResultOk] = useState(false);
    const webSearchProviderMenuRef = useRef(null);
    const webSearchAnySearchSelected = webSearchApiProvider === 'anysearch';
    const webSearchAnySearchKeyConfigured = Boolean(state.settings.webSearchAnySearchConfigured);
    const webSearchQianfanKeyConfigured = Boolean(state.settings.webSearchQianfanConfigured);
    const selectedWebSearchConfigured = webSearchAnySearchSelected ? webSearchAnySearchKeyConfigured : webSearchQianfanKeyConfigured;
    const selectedWebSearchStoredConfigured = webSearchAnySearchSelected
        ? Boolean(state.settings.webSearchAnySearchStoredConfigured)
        : Boolean(state.settings.webSearchQianfanStoredConfigured);
    const webSearchApiKeyUrl = webSearchAnySearchSelected
        ? 'https://www.anysearch.com/console/api-keys'
        : 'https://console.bce.baidu.com/qianfan/ais/console/apiKey';
    const webSearchApiKeyGuide = webSearchAnySearchSelected
        ? '没有 AnySearch Key？注册或登录后，在 API Keys 页面创建。'
        : '没有百度千帆 Key？登录控制台后，在 API Key 页面创建。';
    useEffect(()=>{
        if (!webSearchProviderMenuOpen) return;
        const closeMenu = (event)=>{
            if (!webSearchProviderMenuRef.current?.contains(event.target)) setWebSearchProviderMenuOpen(false);
        };
        document.addEventListener('pointerdown', closeMenu);
        return ()=>document.removeEventListener('pointerdown', closeMenu);
    }, [webSearchProviderMenuOpen]);
    const [chatHistorySearch, setChatHistorySearch] = useState('');
    const [chatPersonaOnly, setChatPersonaOnly] = useState(false);
    const [agentFollowUp, setAgentFollowUp] = useState(null);
    const [agentMessageSelectionMode, setAgentMessageSelectionMode] = useState(false);
    const [selectedAgentMessages, setSelectedAgentMessages] = useState(new Set());
    const [chatSelectionMode, setChatSelectionMode] = useState(false);
    const [selectedChatSessions, setSelectedChatSessions] = useState(new Set());
    const [selectionPush, setSelectionPush] = useState(null);
    const [videoPromptPrefill, setVideoPromptPrefill] = useState(null);
    const [videoTaskPrefill, setVideoTaskPrefill] = useState(null);
    const [videoDurationPrefill, setVideoDurationPrefill] = useState(null);
    const [oneTakeDurationOpen, setOneTakeDurationOpen] = useState(false);
    const [videoReferenceQueue, setVideoReferenceQueue] = useState([]);
    const [videoMediaPrefill, setVideoMediaPrefill] = useState(null);
    const [videoMediaPrefillToken, setVideoMediaPrefillToken] = useState(0);
    const [chatNearBottom, setChatNearBottom] = useState(true);
    const chatEndRef = useRef(null);
    const agentComposerRef = useRef(null);
    const agentInputRef = useRef(null);
    const [agentSkillMenuOpen, setAgentSkillMenuOpen] = useState(false);
    const [agentSkillQuery, setAgentSkillQuery] = useState('');
    const [agentSkillActive, setAgentSkillActive] = useState(0);
    const [agentSkills, setAgentSkills] = useState<SkillPickerEntry[]>([]);
    const [agentSkillId, setAgentSkillId] = useState('');
    const ps2AeFiles = usePs2AeFiles(activeChatId, agentDraftValue, agentSkillId, agentFiles, (used)=>{
        const ids = new Set(used.map((file)=>file.id));
        setAgentFiles((old)=>old.filter((file)=>!ids.has(file.id)));
        setAgentRefs((old)=>old.filter((ref)=>!ids.has(ref.id)));
        setAgentSkillId('');
        setAgentInput('');
    }, recordPs2AeTask, false);
    const agentSkillMenuFromSlashRef = useRef(false);
    const chatAutoFollowRef = useRef(false);
    const chatScrollAfterCommitRef = useRef(false);
    const chatScrollFrameRef = useRef(0);
    const [conversationNavHoverId, setConversationNavHoverId] = useState(null);
    const [conversationNavActiveId, setConversationNavActiveId] = useState(null);
    const conversationNavigatorRef = useRef(null);
    const conversationNavPreviewRef = useRef(null);
    const conversationNavPointerRatioRef = useRef(null);
    const conversationNavCloseTimerRef = useRef(0);
    const conversationNavCloseAfterClickRef = useRef(false);
    const activeChatIdRef = useRef(null);
    const chatMemoryRef = useRef(new Map());
    const busyChatIdsRef = useRef(new Set());
    const pendingChatMessagesRef = useRef(new Map());
    const ps2AeTaskSessionsRef = useRef(new Map());
    const agentRequestsRef = useRef(new Map());
    const queuedTurnsBySessionRef = useRef(new Map());
    const queuedDrainRef = useRef(new Set());
    const queueGuidanceRef = useRef(new Set());
    const queuedGuidanceSubmissionRef = useRef(createAgentGuidanceSubmissionTracker());
    const queuedAgentSenderRef = useRef<typeof sendAgent | null>(null);
    const chatSaveQueuesRef = useRef(new Map());
    function recordPs2AeTask(task, proposedSessionId) {
        let sessionId = ps2AeTaskSessionsRef.current.get(task.taskId);
        const firstUpdate = !sessionId;
        if (!sessionId) {
            sessionId = proposedSessionId || uid('chat');
            ps2AeTaskSessionsRef.current.set(task.taskId, sessionId);
        }
        const storedSession = chatSessions.find((session)=>session.id === sessionId);
        const current = pendingChatMessagesRef.current.get(sessionId)
            || (activeChatIdRef.current === sessionId ? messages : storedSession?.messages)
            || [];
        const userMessage = firstUpdate ? {
            id: uid('msg'),
            role: 'user',
            content: '整理 Photoshop 图层（本机任务）',
            createdAt: task.startedAt,
        } : undefined;
        const updated = updatePs2AeTaskMessage(current, task, userMessage);
        pendingChatMessagesRef.current.set(sessionId, updated);
        if (firstUpdate && !storedSession && !proposedSessionId) {
            activeChatIdRef.current = sessionId;
            setActiveChatId(sessionId);
            setMessages(updated);
            setSection('agent');
            requestChatScrollAfterCommit();
        } else if (activeChatIdRef.current === sessionId) {
            setMessages(updated);
        }
        void persistAgentSession(sessionId, updated).catch(()=>notify('PS2AE 结果已显示，但对话记录保存失败；请稍后检查。'));
        return sessionId;
    }
    useEffect(()=>{
        if (!messageReferencePreview) return;
        const onKeyDown = (event)=>{
            if (event.key === 'Escape') setMessageReferencePreview(null);
        };
        window.addEventListener('keydown', onKeyDown);
        return ()=>window.removeEventListener('keydown', onKeyDown);
    }, [
        messageReferencePreview
    ]);
    useEffect(()=>{
        if (!chatFilePreview) return;
        const onKeyDown = (event)=>{
            if (event.key === 'Escape') setChatFilePreview(null);
        };
        window.addEventListener('keydown', onKeyDown);
        return ()=>window.removeEventListener('keydown', onKeyDown);
    }, [chatFilePreview]);
    useEffect(()=>{
        if (!sharePreview) return;
        const onKeyDown = (event)=>{
            if (event.key === 'Escape') setSharePreview(null);
        };
        window.addEventListener('keydown', onKeyDown);
        return ()=>{
            window.removeEventListener('keydown', onKeyDown);
            URL.revokeObjectURL(sharePreview.url);
        };
    }, [sharePreview]);
    const [generatePromptOptimizing, setGeneratePromptOptimizing] = useState(false);
    const [generatePromptBeforeOptimization, setGeneratePromptBeforeOptimization] = useState(null);
    const generatePromptRef = useRef(null);
    const [generateModelId, setGenerateModelId] = useState('auto');
    const [generateUpscaleModelId, setGenerateUpscaleModelId] = useState('auto');
    const [ratio, setRatio] = useState('1:1');
    const [customRatioWidth, setCustomRatioWidth] = useState(16);
    const [customRatioHeight, setCustomRatioHeight] = useState(9);
    const [sizeMode, setSizeMode] = useState('system');
    const [sizeDrawer, setSizeDrawer] = useState(null);
    const [sizeMenuStyle, setSizeMenuStyle] = useState({});
    const sizeTabsRef = useRef(null);
    useEffect(()=>{
        if (!sizeDrawer) return;
        const closeOnOutsidePointer = (event)=>{
            const target = event.target;
            if (target instanceof Node && sizeTabsRef.current?.contains(target)) return;
            if (target instanceof Element && target.closest('.size-drawer')) return;
            setSizeDrawer(null);
        };
        document.addEventListener('pointerdown', closeOnOutsidePointer);
        return ()=>document.removeEventListener('pointerdown', closeOnOutsidePointer);
    }, [
        sizeDrawer
    ]);
    const [sizeTier, setSizeTier] = useState('1k');
    const [count, setCount] = useState(1);
    const [quality, setQuality] = useState('自动');
    const [generateAdvancedOpen, setGenerateAdvancedOpen] = useState(false);
    const [customWidth, setCustomWidth] = useState(1024);
    const [customHeight, setCustomHeight] = useState(1024);
    const [generateRefs, setGenerateRefs] = useState([]);
    const [generateAutoReferenceSize, setGenerateAutoReferenceSize] = useState(null);
    const [generateUpscaleScale, setGenerateUpscaleScale] = useState(2);
    const [generateUpscaleTarget, setGenerateUpscaleTarget] = useState('auto');
    const [generateUpscaleSeed, setGenerateUpscaleSeed] = useState(42);
    const [generateUpscaleColorCorrection, setGenerateUpscaleColorCorrection] = useState('wavelet');
    const [generateUpscaleAlgorithm, setGenerateUpscaleAlgorithm] = useState('lanczos');
    const [generateUpscaleOutputFormat, setGenerateUpscaleOutputFormat] = useState('png');
    const [generateUpscaleOutputQuality, setGenerateUpscaleOutputQuality] = useState(95);
    const [generateUpscaleSourceSize, setGenerateUpscaleSourceSize] = useState(null);
    const [generateMask, setGenerateMask] = useState(null);
    const [maskEditorOpen, setMaskEditorOpen] = useState(false);
    const [editorMaskOpen, setEditorMaskOpen] = useState(false);
    const [outputFormat, setOutputFormat] = useState('png');
    const [backgroundMode, setBackgroundMode] = useState('auto');
    const [generateSettingsReady, setGenerateSettingsReady] = useState(false);
    const {
        prompt: generatePrompt,
        setPrompt: setGeneratePrompt,
        workflow: generateWorkflow,
        setWorkflow: setGenerateWorkflow,
        status: generateDraftStatus,
        referencesNoticeVisible: generateDraftReferencesNoticeVisible,
        markInteraction: markGenerateDraftInteraction,
        dismissReferencesNotice: dismissGenerateDraftReferencesNotice
    } = useImageStudioDraft({
        ready: generateSettingsReady,
        hasUnpersistedReferences: generateRefs.length > 0 || Boolean(generateMask)
    });
    const modelPreferencesRestoredRef = useRef(false);
    const [generateTasks, setGenerateTasks] = useState([]);
    const generateTasksRef = useRef(generateTasks);
    const [generateTaskView, setGenerateTaskView] = useState('current');
    const upscaleRecoveryRef = useRef(new Set());
    const acceptedGenerationRecoveryRef = useRef(new Set());
    const automaticAcceptedGenerationCheckRef = useRef(new Set<string>());
    const automaticAcceptedGenerationTimersRef = useRef(new Map<string, number>());
    const editorRecoveryRef = useRef(new Map());
    const [generateTasksReady, setGenerateTasksReady] = useState(false);
    const [generateClock, setGenerateClock] = useState(Date.now());
    const [resultItems, setResultItems] = useState([]);
    const [lastGenerateInfo, setLastGenerateInfo] = useState('');
    const [angleReference, setAngleReference] = useState(null);
    const [angleCameraSeed, setAngleCameraSeed] = useState(null);
    const [angleNoteSeed, setAngleNoteSeed] = useState(undefined);
    const [angleCameraStartSeed, setAngleCameraStartSeed] = useState(null);
    const [angleResults, setAngleResults] = useState([]);
    const [angleBusy, setAngleBusy] = useState(false);
    const [angleOpenBusy, setAngleOpenBusy] = useState(false);
    const angleOpenRequestRef = useRef('');
    const [angleResultToast, setAngleResultToast] = useState(null);
    const [angleResultOpenRequest, setAngleResultOpenRequest] = useState(null);
    const [angleSuppressAutoOpenId, setAngleSuppressAutoOpenId] = useState(null);
    const [gallery, setGallery] = useState([]);
    const [videoTasks, setVideoTasks] = useState([]);
    const [generationLogs, setGenerationLogs] = useState([]);
    const generationLogsRefreshRef = useRef<Promise<void> | null>(null);
    const videoTasksRefreshRef = useRef<{ key: string; promise: Promise<void> } | null>(null);
    const videoTasksRequestIdRef = useRef(0);
    const [historyNotice, setHistoryNotice] = useState(false);
    const scheduleUnreadCount = useScheduleUnreadCount();
    const [logErrorNotice, setLogErrorNotice] = useState(false);
    const navNoticeSeenRef = useRef({
        historySeenAt: 0,
        logErrorSeenAt: 0
    });
    const navNoticeStateReadyRef = useRef(false);
    const [logImageSpecs, setLogImageSpecs] = useState({});
    const [logFilter, setLogFilter] = useState('all');
    const [logSearch, setLogSearch] = useState('');
    const [logFailureFirst, setLogFailureFirst] = useState(false);
    const [logPage, setLogPage] = useState(1);
    const [selectedLog, setSelectedLog] = useState(null);
    const localDirectoryHandleRef = useRef(null);
    const [localDirectoryName, setLocalDirectoryName] = useState('');
    const [storagePath, setStoragePath] = useState('');
    const [storageUsage, setStorageUsage] = useState(null);
    const [localSnapshots, setLocalSnapshots] = useState([]);
    const [storageBusy, setStorageBusy] = useState(false);
    const [cleanupBusy, setCleanupBusy] = useState(false);
    const [backupBusy, setBackupBusy] = useState(false);
    const backupInputRef = useRef(null);
    const [historySearch, setHistorySearch] = useState('');
    const [historyFilter, setHistoryFilter] = useState('all');
    const [historyMediaFilter, setHistoryMediaFilter] = useState('all');
    const [recordTab, setRecordTab] = useState('works');
    const [pageSize, setPageSize] = useState(DEFAULT_HISTORY_PAGE_SIZE);
    const [videoPageSize, setVideoPageSize] = useState(DEFAULT_HISTORY_PAGE_SIZE);
    const [pageSizeMode, setPageSizeMode] = useState('auto');
    const historyGridRef = useRef(null);
    const videoGridRef = useRef(null);
    const [historyGridColumnCount, setHistoryGridColumnCount] = useState(null);
    const [videoGridColumnCount, setVideoGridColumnCount] = useState(null);
    const [page, setPage] = useState(1);
    const [videoPage, setVideoPage] = useState(1);
    const [videoTotal, setVideoTotal] = useState(0);
    const effectiveVideoPageSize = pageSizeMode === 'auto' ? videoPageSize : pageSize;
    const [selectionMode, setSelectionMode] = useState(false);
    const [selectedHistory, setSelectedHistory] = useState(new Set());
    const [viewerId, setViewerId] = useState(null);
    const [imageLayerWorkbenchItem, setImageLayerWorkbenchItem] = useState(null);
    const [viewerExpanded, setViewerExpanded] = useState(false);
    const [viewerZoom, setViewerZoom] = useState(1);
    const [viewerPan, setViewerPan] = useState({
        x: 0,
        y: 0
    });
    const [viewerImageSize, setViewerImageSize] = useState({
        width: 0,
        height: 0
    });
    const [viewerStageSize, setViewerStageSize] = useState({
        width: 0,
        height: 0
    });
    const viewerStageRef = useRef(null);
    const viewerDragRef = useRef({
        active: false,
        x: 0,
        y: 0,
        panX: 0,
        panY: 0
    });
    const [viewerDragging, setViewerDragging] = useState(false);
    const [compareState, setCompareState] = useState(null);
    const [editor, setEditor] = useState(null);
    const [upscaleSourceSize, setUpscaleSourceSize] = useState(null);
    const [outpaintEditor, setOutpaintEditor] = useState(null);
    useEffect(()=>{
        const initial = readStoredTheme();
        setTheme(initial);
        applyTheme(initial);
        return subscribeToThemeChanges(setTheme);
    }, []);
    useEffect(()=>{
        if (!providerModalOpen) return;
        const closeOnEscape = (event)=>{
            if (event.key !== 'Escape') return;
            closeProviderEditor();
        };
        window.addEventListener('keydown', closeOnEscape);
        return ()=>window.removeEventListener('keydown', closeOnEscape);
    }, [
        providerModalOpen
    ]);
    useEffect(()=>{
        if (!manualModelProvider) return;
        const closeOnEscape = (event)=>{
            if (event.key === 'Escape') setManualModelProvider(null);
        };
        window.addEventListener('keydown', closeOnEscape);
        return ()=>window.removeEventListener('keydown', closeOnEscape);
    }, [manualModelProvider]);
    useBodyScrollLock(Boolean(supportOpen || confirmState || manualModelProvider || messageReferencePreview || chatFilePreview || sharePreview || sizeDrawer || maskEditorOpen || editorMaskOpen || selectedLog || viewerId || compareState || editor || outpaintEditor || section === 'providers' && (!adminRequired || isAdmin) && providerModalOpen));
    const activeProviderModels = useMemo(()=>filterModelsByActiveProviders(state.models, state.providers), [
        state.models,
        state.providers
    ]);
    const modelLibraryEmptyState = modelLibraryEmptyStateCopy({ modelCount: state.models.length, providerCount: state.providers.length });
    const availableChatModels = useMemo(()=>activeProviderModels.filter((m)=>!isInternalIntentModel(m) && m.enabled && m.published && m.kind === 'chat' && !m.capabilities.includes('generate') && !m.capabilities.includes('upscale')), [
        activeProviderModels
    ]);
    const agentAudioFile = agentFiles.find((file)=>isAgentAudioAttachment(file));
    const agentAudioFileKey = agentAudioFile ? `${agentAudioFile.id}:${agentAudioFile.artifactId || ''}` : '';
    const agentTranscriptionSelection = useAgentTranscriptionModelSelection(state, agentAudioFileKey, agentInput);
    const availableIntentClassifiers = useMemo(()=>activeProviderModels.filter((m)=>isIntentClassifierModel(m) && m.enabled && m.published && m.kind === 'chat'), [
        activeProviderModels
    ]);
    const intentClassifierModel = state.settings.intentClassifierModelId
        ? availableIntentClassifiers.find((model)=>model.id === state.settings.intentClassifierModelId)
        : availableIntentClassifiers[0];
    const availableImageModels = useMemo(()=>activeProviderModels.filter((m)=>m.enabled && m.published && (m.kind === 'image' || m.capabilities.includes('generate') || m.capabilities.includes('upscale'))), [
        activeProviderModels
    ]);
    const availableVideoModels = useMemo(()=>activeProviderModels.filter((m)=>m.enabled && m.published && (m.kind === 'video' || m.capabilities.some((capability)=>capability.startsWith('video-')))), [
        activeProviderModels
    ]);
    const availableGenerationModels = useMemo(()=>availableImageModels.filter((m)=>m.capabilities.includes('generate')), [
        availableImageModels
    ]);
    const availableReferenceGenerationModels = useMemo(()=>availableGenerationModels.filter((m)=>m.capabilities.includes('reference')), [
        availableGenerationModels
    ]);
    const availableEditModels = useMemo(()=>availableImageModels.filter((m)=>m.capabilities.includes('edit')), [
        availableImageModels
    ]);
    const availableUpscaleModels = useMemo(()=>[
        ...availableImageModels.filter((m)=>m.capabilities.includes('upscale')),
        ...(state.upscaleModels || [])
    ], [
        availableImageModels,
        state.upscaleModels
    ]);
    const agentModel = availableChatModels.find((m)=>m.id === state.settings.agentModelId) || availableChatModels[0];
    const defaultImageModel = selectAutomaticModel(availableGenerationModels, state.settings.defaultProviderId, state.settings.defaultImageModelId);
    const defaultUpscaleModel = (state.upscaleModels || []).find((model)=>model.connected && model.id === 'tencent-super-resolution') || (state.upscaleModels || []).find((model)=>model.connected && model.id === 'aliyun-standard-super-resolution') || selectAutomaticModel(availableUpscaleModels.filter((model)=>!model.provider || !['tencent-ci', 'aliyun-viapi'].includes(model.provider) || model.connected), state.settings.defaultProviderId);
    const defaultProvider = state.providers.find((provider)=>provider.id === state.settings.defaultProviderId && isProviderModelLibraryEnabled(provider));
    const selectedGenerateModel = generateModelId !== 'auto' ? activeProviderModels.find((m)=>m.id === generateModelId) : defaultImageModel;
    const selectedUpscaleModel = generateUpscaleModelId !== 'auto' ? availableUpscaleModels.find((m)=>m.id === generateUpscaleModelId) : defaultUpscaleModel;
    const selectedUpscaleOption = selectedUpscaleModel;
    const selectedUpscaleIsCloud = isCloudUpscaleModel(selectedUpscaleModel);
    function handleUpscaleModelChange(value) {
        setGenerateUpscaleModelId(value);
        const nextModel = value === 'auto' ? defaultUpscaleModel : availableUpscaleModels.find((model)=>model.id === value);
        const settings = upscaleEditorSettingsPatch(generateUpscaleScale, generateUpscaleOutputFormat, nextModel, upscaleScales);
        if (settings.scale !== generateUpscaleScale) setGenerateUpscaleScale(settings.scale);
        if (nextModel?.outputFormats && settings.upscaleOutputFormat !== generateUpscaleOutputFormat) setGenerateUpscaleOutputFormat(settings.upscaleOutputFormat);
    }
    const generateUpscaleMode = generateWorkflow === 'upscale';
    const activeChatSession = chatSessions.find((session)=>session.id === activeChatId);
    const projectSelectionDraftScope = agentDraftProjectScope.current;
    const savedAgentProject = activeChatSession ? activeChatSession.projectDirectory : draftAgentProject;
    const pendingAgentProject = pendingAgentProjects.get(activeChatId);
    const agentProjectDirectory = pendingAgentProject ? pendingAgentProject.directory : isAgentProjectDirectory(savedAgentProject) ? savedAgentProject : null;
    const agentTerminalProjectReady = Boolean(projectAccess.access?.available && agentProjectDirectory && projectAccess.access.projects.includes(agentProjectDirectory));
    const pendingAgentModel = pendingAgentModelChanges.get(activeChatId);
    const agentModelId = normalizeAgentModelId(pendingAgentModel?.modelId ?? (activeChatSession ? activeChatSession.agentModelId : draftAgentModelId));
    const activeAgentModelId = agentModelId !== 'auto' && availableChatModels.some((model)=>model.id === agentModelId) ? agentModelId : 'auto';
    const activeAgentChatModel = activeAgentModelId === 'auto' ? agentModel : availableChatModels.find((model)=>model.id === activeAgentModelId);
    const agentReasoningEffort = reasoningEffortForModel(activeAgentModelId, availableChatModels,
        pendingAgentModel?.reasoningEffort ?? (activeChatSession ? activeChatSession.reasoningEffort : draftAgentReasoningEffort));
    const matchingModels = useMemo(()=>activeProviderModels.filter((model)=>(modelProviderFilter === 'all' || model.providerId === modelProviderFilter) && (!modelSearch.trim() || `${model.displayName} ${model.rawId}`.toLowerCase().includes(modelSearch.trim().toLowerCase()))), [
        activeProviderModels,
        modelProviderFilter,
        modelSearch
    ]);
    const quickFilteredModels = useMemo(()=>matchingModels.filter((model)=>{
            if (modelQuickFilter === 'enabled') return model.enabled && model.published;
            if (modelQuickFilter === 'favorite') return modelFavorites.includes(model.id);
            if (modelQuickFilter === 'recent') return modelRecent.includes(model.id);
            return true;
        }), [
        matchingModels,
        modelQuickFilter,
        modelFavorites,
        modelRecent
    ]);
    const visibleModels = useMemo(()=>quickFilteredModels.filter((model)=>modelMatchesLibraryCategory(model, modelKindFilter)), [
        quickFilteredModels,
        modelKindFilter
    ]);
    const bulkModelCounts = useMemo(()=>({
        enabled: visibleModels.filter((model)=>model.kind !== 'unknown' && !(model.enabled && model.published)).length,
        disabled: visibleModels.filter((model)=>model.kind !== 'unknown' && model.enabled && model.published).length,
        unclassified: visibleModels.filter((model)=>model.kind === 'unknown').length
    }), [visibleModels]);
    const modelQuickCounts = useMemo(()=>({
            all: matchingModels.length,
            enabled: matchingModels.filter((model)=>model.enabled && model.published).length,
            favorite: matchingModels.filter((model)=>modelFavorites.includes(model.id)).length,
            recent: matchingModels.filter((model)=>modelRecent.includes(model.id)).length
        }), [
        matchingModels,
        modelFavorites,
        modelRecent
    ]);
    const modelKindCounts = useMemo(()=>({
            all: quickFilteredModels.length,
            chat: quickFilteredModels.filter((model)=>model.kind === 'chat').length,
            image: quickFilteredModels.filter((model)=>model.kind === 'image').length,
            video: quickFilteredModels.filter((model)=>model.kind === 'video').length,
            speech: quickFilteredModels.filter((model)=>modelMatchesLibraryCategory(model, 'speech')).length,
            music: quickFilteredModels.filter((model)=>modelMatchesLibraryCategory(model, 'music')).length,
            'sound-effect': quickFilteredModels.filter((model)=>modelMatchesLibraryCategory(model, 'sound-effect')).length,
            transcription: quickFilteredModels.filter((model)=>modelMatchesLibraryCategory(model, 'transcription')).length,
            conversation: quickFilteredModels.filter((model)=>modelMatchesLibraryCategory(model, 'conversation')).length,
            '3d': quickFilteredModels.filter((model)=>model.kind === '3d').length,
            unknown: quickFilteredModels.filter((model)=>model.kind === 'unknown').length
        }), [
        quickFilteredModels
    ]);
    const modelProviderGroups = useMemo(()=>{
        const groups = new Map();
        for (const model of visibleModels)groups.set(model.providerId, [
            ...groups.get(model.providerId) || [],
            model
        ]);
        return [
            ...groups.entries()
        ].sort(([, left], [, right])=>left[0].providerName.localeCompare(right[0].providerName, 'zh-CN'));
    }, [
        visibleModels
    ]);
    useEffect(()=>{
        const sync = ()=>{
            setModelFavorites(getFavoriteModelIds());
            setModelRecent(getRecentModelIds());
        };
        sync();
        return subscribeModelPreferences(sync);
    }, []);
    const filteredGallery = useMemo(()=>gallery.filter((item)=>{
            const q = historySearch.trim().toLowerCase();
            const matchSearch = !q || item.prompt.toLowerCase().includes(q) || (item.modelName || '').toLowerCase().includes(q);
            const matchMedia = historyMediaFilter === 'all' || historyMediaFilter === 'image';
            const matchFilter = historyFilter === 'all' || (historyFilter === 'favorite' ? item.favorite : item.source === historyFilter);
            return matchSearch && matchMedia && matchFilter;
        }), [
        gallery,
        historySearch,
        historyFilter,
        historyMediaFilter
    ]);
    const visibleVideoTasks = useMemo(()=>videoTasks.filter((task)=>{
            const q = historySearch.trim().toLowerCase();
            const matchSearch = !q || `${task.input?.prompt || ''} ${task.modelName || ''}`.toLowerCase().includes(q);
            const matchMedia = historyMediaFilter === 'all' || historyMediaFilter === 'video';
            const matchSource = historyFilter === 'all'
                ? true
                : historyFilter === 'canvas'
                    ? task.source === 'canvas'
                    : historyFilter === 'generate'
                        ? !task.source || task.source === 'workspace'
                        : historyFilter === 'agent'
                            ? task.source === 'agent'
                            : false;
            return matchSearch && matchMedia && matchSource;
        }), [
        videoTasks,
        historySearch,
        historyMediaFilter,
        historyFilter
    ]);
    const visibleAudioLogs = useMemo(()=>filterAudioGenerationLogs(generationLogs, {
        query: historySearch,
        source: historyFilter,
        media: historyMediaFilter,
    }), [generationLogs, historySearch, historyFilter, historyMediaFilter]);
    const hasVisibleVideoWorks = historyMediaFilter !== 'image' && historyMediaFilter !== 'audio' && videoTotal > 0;
    const hasCreativeRecords = filteredGallery.length > 0 || hasVisibleVideoWorks || visibleAudioLogs.length > 0;
    const logSummary = useMemo(()=>{
        const completed = generationLogs.filter((log)=>log.status !== 'pending');
        const success = generationLogs.filter((log)=>log.status === 'success').length;
        const durations = completed.map((log)=>log.durationMs).filter((value)=>typeof value === 'number' && value > 0);
        return {
            total: generationLogs.length,
            pending: generationLogs.filter((log)=>log.status === 'pending').length,
            success,
            error: generationLogs.filter((log)=>log.status === 'error').length,
            successRate: completed.length ? Math.round(success / completed.length * 100) : 0,
            averageDuration: durations.length ? `${(durations.reduce((sum, value)=>sum + value, 0) / durations.length / 1000).toFixed(1)}s` : '—'
        };
    }, [
        generationLogs
    ]);
    const workspaceTaskSummary = useMemo(() => ({
        total: generationLogs.length,
        pending: generationLogs.filter((log) => log.status === 'pending').length,
        error: generationLogs.filter((log) => log.status === 'error').length,
    }), [generationLogs]);
    const recentAgentDraft = useMemo(() => {
        const candidate = [...gallery]
            .filter((item) => (item.source === 'generate' || item.source === 'agent') && String(item.prompt || '').trim())
            .sort((left, right) => (right.createdAt || 0) - (left.createdAt || 0))[0];
        if (!candidate) return null;
        const prompt = String(candidate.prompt).trim();
        const title = prompt.replace(/\s+/g, ' ').slice(0, 44);
        return { title: title || '最近的创作', prompt };
    }, [gallery]);
    const filteredGenerationLogs = useMemo(()=>{
        const query = logSearch.trim().toLowerCase();
        const filtered = generationLogs.filter((log)=>{
            const matchesStatus = logFilter === 'all' || log.status === logFilter;
            const matchesMedia = historyMediaFilter === 'all' || generationMediaKind(log) === historyMediaFilter;
            const matchesQuery = !query || `${log.prompt || ''} ${log.modelName || ''} ${log.providerName || ''} ${generationLogSourceLabel(log)}`.toLowerCase().includes(query);
            return matchesStatus && matchesMedia && matchesQuery;
        });
        if (!logFailureFirst) return filtered;
        return [...filtered].sort((left, right)=>Number(right.status === 'error') - Number(left.status === 'error'));
    }, [
        generationLogs,
        logFilter,
        logSearch,
        historyMediaFilter,
        logFailureFirst
    ]);
    const logTotalPages = Math.max(1, Math.ceil(filteredGenerationLogs.length / generationLogPageSize));
    const pagedGenerationLogs = useMemo(()=>filteredGenerationLogs.slice((Math.min(logPage, logTotalPages) - 1) * generationLogPageSize, Math.min(logPage, logTotalPages) * generationLogPageSize), [
        filteredGenerationLogs,
        logPage,
        logTotalPages
    ]);
    const conversationItems = useMemo(()=>messages.filter((message)=>message.role === 'user').map((message, index)=>({
                id: message.id,
                index: index + 1,
                text: message.content.replace(/\s+/g, ' ').trim() || '空消息'
            })), [
        messages
    ]);
    useEffect(()=>{
        if (conversationItems.length > 0) return;
        if (conversationNavCloseTimerRef.current) window.clearTimeout(conversationNavCloseTimerRef.current);
        conversationNavCloseTimerRef.current = 0;
        conversationNavCloseAfterClickRef.current = false;
        setConversationNavHoverId(null);
        setConversationNavActiveId(null);
        conversationNavPointerRatioRef.current = null;
    }, [
        conversationItems.length
    ]);
    useEffect(()=>{
        if (section !== 'agent' || conversationItems.length === 0) {
            setConversationNavActiveId(null);
            return;
        }
        let frame = 0;
        const updateActiveConversation = ()=>{
            if (frame) return;
            frame = window.requestAnimationFrame(()=>{
                frame = 0;
                const targetY = Math.min(180, window.innerHeight * 0.28);
                let closestId = conversationItems[0]?.id ?? null;
                let closestDistance = Infinity;
                for (const item of conversationItems){
                    const element = document.getElementById(`message-${item.id}`);
                    if (!element) continue;
                    const distance = Math.abs(element.getBoundingClientRect().top - targetY);
                    if (distance < closestDistance) {
                        closestDistance = distance;
                        closestId = item.id;
                    }
                }
                setConversationNavActiveId((currentId)=>currentId === closestId ? currentId : closestId);
            });
        };
        updateActiveConversation();
        window.addEventListener('scroll', updateActiveConversation, { passive: true });
        window.addEventListener('resize', updateActiveConversation);
        return ()=>{
            window.removeEventListener('scroll', updateActiveConversation);
            window.removeEventListener('resize', updateActiveConversation);
            if (frame) window.cancelAnimationFrame(frame);
        };
    }, [conversationItems, section]);
    const conversationNavHeight = Math.min(300, Math.max(64, Math.max(0, conversationItems.length - 1) * 18 + 20));
    const shareGroups = useMemo(()=>buildShareConversationGroups(messages), [
        messages
    ]);
    const shareGroupByMessageId = useMemo(()=>new Map(shareGroups.flatMap((group)=>group.messageIds.map((id)=>[
                id,
                group
            ]))), [
        shareGroups
    ]);
    const selectableShareGroups = useMemo(()=>shareGroups.filter((group)=>group.selectable), [
        shareGroups
    ]);
    const selectedShareMessages = useMemo(()=>flattenSelectedShareMessages(shareGroups, selectedShareGroups), [
        shareGroups,
        selectedShareGroups
    ]);
    const allShareGroupsSelected = selectableShareGroups.length > 0 && selectableShareGroups.every((group)=>selectedShareGroups.has(group.id));
    const personaChatCount = useMemo(()=>chatSessions.filter((session)=>normalizeConversationPersona(session.persona)).length, [
        chatSessions
    ]);
    const filteredChatSessions = useMemo(()=>{
        const query = chatHistorySearch.trim().toLowerCase();
        return chatSessions.filter((session)=>{
        const persona = normalizeConversationPersona(session.persona);
        if (chatPersonaOnly && !persona) return false;
        if (!query) return true;
        return `${session.title} ${persona} ${session.messages.map((message)=>message.content).join(' ')}`.toLowerCase().includes(query);
        });
    }, [
        chatSessions,
        chatHistorySearch,
        chatPersonaOnly
    ]);
    const activeAgentBusy = activeChatId ? busyChatIds.includes(activeChatId) : false;
    const [activeAssistantRunStatus, setActiveAssistantRunStatus] = useState(null);
    const waitingAssistantRunStatus = activeAssistantRunStatus?.state === 'waiting_for_input' ? activeAssistantRunStatus : null;
    const planRequestForMessage = (message) => agentPlanMessageState(message, activeAssistantRunStatus);
    const agentMessageSelectionActive = agentMessageSelectionMode || shareSelectionMode;
    /* 助手光球相位：欢迎页主视觉、输入区状态条、消息头像共用同一份判断。 */
    const agentOrbStatus = useMemo(()=>{
        if (promptOptimizing) return {
            phase: 'thinking',
            title: '正在润色提示词',
            detail: '润色完成后即可发送。'
        };
        if (activeAgentBusy) {
            const pendingMessage = messages.find((message)=>message.pending && message.role === 'assistant');
            if (!pendingMessage) return {
                phase: 'connecting',
                title: '正在连接模型',
                detail: '正在准备引用和对话上下文…'
            };
            const activity = pendingMessage.activity || {};
            if (pendingMessage.content && pendingMessage.content !== activity.message) return {
                phase: 'speaking',
                title: '正在回答',
                detail: '内容正在实时输出，可随时停止。'
            };
            if (activity.stage === 'preparing') return {
                phase: 'connecting',
                title: '正在准备上下文',
                detail: activity.message || '正在准备引用和对话上下文…'
            };
            const imageGenerating = activity.stage === 'image' || activity.stage === 'image_generating';
            const imaging = activity.imageFlow === true || imageGenerating || activity.stage === 'image_planning';
            return {
                phase: 'thinking',
                title: imageGenerating ? '正在生成图片' : imaging ? '正在构思画面' : '正在思考',
                detail: activity.message || '模型正在组织答案…'
            };
        }
        const lastMessage = messages[messages.length - 1];
        if (lastMessage && lastMessage.role === 'assistant' && lastMessage.agentError) return {
            phase: 'error',
            title: '上一轮没有成功',
            detail: '可以重新发送，或在下方换一个模型重试。'
        };
        return {
            phase: 'idle',
            title: '',
            detail: ''
        };
    }, [
        activeAgentBusy,
        messages,
        promptOptimizing
    ]);
    const liveAgentIntent = useMemo(()=>classifyAgentDeliverable(agentDraftValue, {
        messages,
        hasReferences: agentRefs.length > 0,
        hasFiles: agentFiles.length > 0
    }), [
        agentDraftValue,
        messages,
        agentRefs.length,
        agentFiles.length
    ]);
    const activeAgentIntent = liveAgentIntent;
    const liveCreativeRoute = useMemo(() => resolveCreativeRoute(agentDraftValue, {
        messages,
        hasReferences: agentRefs.length > 0,
        hasFiles: agentFiles.length > 0,
    }, liveAgentIntent), [agentDraftValue, agentFiles.length, agentRefs.length, liveAgentIntent, messages]);
    const agentCreativeCapability = liveCreativeRoute.operation === 'edit' ? 'edit' : 'generate';
    const availableAgentImageModels = agentCreativeCapability === 'edit' ? availableEditModels : availableGenerationModels;
    const activeAgentImageModelId = agentImageModelId !== 'auto' && availableAgentImageModels.some((model)=>model.id === agentImageModelId)
        ? agentImageModelId
        : 'auto';
    useEffect(()=>{
        if (agentImageModelId !== 'auto' && !availableAgentImageModels.some((model)=>model.id === agentImageModelId)) setAgentImageModelId('auto');
    }, [agentImageModelId, availableAgentImageModels]);
    const totalPages = Math.max(1, Math.ceil(filteredGallery.length / pageSize));
    const videoTotalPages = Math.max(1, Math.ceil(videoTotal / effectiveVideoPageSize));
    const visibleVideoPage = Math.min(videoPage, videoTotalPages);
    const pagedGallery = useMemo(()=>filteredGallery.slice((Math.min(page, totalPages) - 1) * pageSize, Math.min(page, totalPages) * pageSize), [
        filteredGallery,
        page,
        totalPages,
        pageSize
    ]);
    const viewerItems = section === 'history' ? pagedGallery : resultItems.length ? resultItems : gallery;
    const viewerIndex = viewerId ? viewerItems.findIndex((item)=>item.id === viewerId) : -1;
    const viewerItem = viewerIndex >= 0 ? viewerItems[viewerIndex] : null;
    const viewerReferences = viewerItem ? galleryReferences(viewerItem) : [];
    const viewerComparisonSource = viewerItem ? getComparisonSource(viewerItem) : null;
    const viewerParentItem = viewerComparisonSource?.item || null;
    const effectiveAutoRatio = ratio === '自动' && generateRefs.length === 1 && generateAutoReferenceSize ? exactRatioFromDimensions(generateAutoReferenceSize.width, generateAutoReferenceSize.height) : '自动';
    const selectedRatioLabel = ratioLabel(ratio === '自动' && effectiveAutoRatio !== '自动' ? effectiveAutoRatio : ratio, customRatioWidth, customRatioHeight);
    const selectedPresetSize = useMemo(()=>presetDimensions(ratio === '自动' ? effectiveAutoRatio : ratio, sizeTier, customRatioWidth, customRatioHeight), [
        ratio,
        effectiveAutoRatio,
        sizeTier,
        customRatioWidth,
        customRatioHeight
    ]);
    const generateUpscaleTargetPreview = useMemo(()=>generateUpscaleSourceSize ? upscaleTargetDimensions(generateUpscaleSourceSize, generateUpscaleScale, selectedUpscaleModel, generateUpscaleTarget) : null, [
        generateUpscaleSourceSize,
        generateUpscaleScale,
        generateUpscaleTarget,
        selectedUpscaleModel
    ]);
    const viewerDisplaySize = useMemo(()=>{
        if (!viewerImageSize.width || !viewerImageSize.height || !viewerStageSize.width || !viewerStageSize.height) return {
            width: 0,
            height: 0
        };
        const fit = Math.min((viewerStageSize.width - 40) / viewerImageSize.width, (viewerStageSize.height - 40) / viewerImageSize.height, 1);
        return {
            width: Math.max(1, Math.round(viewerImageSize.width * fit * viewerZoom)),
            height: Math.max(1, Math.round(viewerImageSize.height * fit * viewerZoom))
        };
    }, [
        viewerImageSize,
        viewerStageSize,
        viewerZoom
    ]);
    const editorDisplayRatio = editor ? editorRatio(editor) : '1:1';
    const editorDisplaySize = editor ? editor.sizeMode === 'custom' ? {
        width: editor.customWidth,
        height: editor.customHeight
    } : presetDimensions(editorDisplayRatio, editor.sizeTier) : {
        width: 0,
        height: 0
    };
    const upscaleTargetPreview = useMemo(()=>editor?.mode === 'upscale' && upscaleSourceSize ? upscaleTargetDimensions(upscaleSourceSize, editor.scale, availableUpscaleModels.find((model)=>model.id === editor.modelId) || defaultUpscaleModel, editor.targetSize) : null, [
        editor?.mode,
        editor?.scale,
        editor?.targetSize,
        editor?.modelId,
        upscaleSourceSize,
        availableUpscaleModels,
        defaultUpscaleModel
    ]);
    const activeGenerateTasks = useMemo(()=>generateTasks.filter((task)=>task.status === 'pending'), [
        generateTasks
    ]);
    const visibleGenerateTasks = useMemo(()=>generateTaskView === 'all'
        ? generateTasks
        : activeGenerateTasks.length
            ? activeGenerateTasks
            : generateTasks.slice(0, 1), [
        generateTasks,
        activeGenerateTasks,
        generateTaskView
    ]);
    const generateBusy = activeGenerateTasks.length > 0;
    const agentWebSearchAvailable = Boolean(state.settings.webSearchConfigured) || Boolean(activeAgentChatModel?.capabilities.includes('web-search'));
    const nativeWebSearchModelActive = Boolean(activeAgentChatModel?.capabilities.includes('web-search'));
    const showRestoredHistory = useEffectEvent(({ chatSessions: restored, gallery })=>{
        const history = projectWorkspaceHistory(restored, readWorkspaceContext().creativeProjectId, {
            sessions: chatSessions, activeId: activeChatIdRef.current,
            busyIds: new Set([...busyChatIdsRef.current, ...agentRequestsRef.current.keys(), ...pendingChatMessagesRef.current.keys(),
                ...chatSaveQueuesRef.current.keys(), ...queuedDrainRef.current, ...queueGuidanceRef.current]),
            memories: chatMemoryRef.current, queues: queuedTurnsBySessionRef.current
        });
        displayWorkspaceHistory(history);
        setGallery(gallery);
        syncHistoryNotice(gallery);
        if (history.active) {
            agentPersonaRef.current = history.active.persona || '';
            displayAgentSession(history.active.id, history.active.messages);
        } else if (history.removed) {
            activeChatIdRef.current = null;
            agentPersonaRef.current = '';
            setActiveChatId(null);
            setAgentPersonaDraft('');
            setMessages([]);
            setActiveAssistantRunStatus(null);
            setAgentFollowUp(null);
            resetMessageSelection();
            resetShareSelection();
            notify('其他设备已删除当前对话。输入框内容已保留，可在新对话中发送。');
        }
    });
    useEffect(()=>{
        let cancelled = false;
        const start = async ()=>{
            initializeNavNoticeState();
            try {
            const savedSection = directAgent ? null : localStorage.getItem(LAST_SECTION_STORAGE_KEY);
            if (isRememberedSection(savedSection)) {
                if (savedSection === 'logs') setRecordTab('tasks');
                if (savedSection === 'models' || savedSection === 'providers' || savedSection === 'settings') setManagementNavOpen(true);
                lastNonAngleSectionRef.current = savedSection;
                sectionRef.current = savedSection;
                setSectionState(savedSection);
            }
            // Task-result sounds are enabled for new installs. Keep an explicit
            // user opt-out from the existing preference key.
            setTaskSoundEnabled(taskResultSoundEnabled());
            setProviderSetupDismissed(localStorage.getItem(PROVIDER_SETUP_DISMISSED_STORAGE_KEY) === '1');
            const savedInteractionMode = localStorage.getItem('sanmao-agent-interaction-mode');
            if (savedInteractionMode === 'conversation' || savedInteractionMode === 'plan' || savedInteractionMode === 'work' || savedInteractionMode === 'auto') setAgentInteractionMode(savedInteractionMode);
            const savedWebMode = localStorage.getItem('sanmao-agent-web-mode');
            const savedWebSearch = localStorage.getItem('sanmao-agent-web-search');
            if (savedWebMode === 'auto' || savedWebMode === 'always' || savedWebMode === 'off') setAgentWebMode(savedWebMode);
            else if (savedWebSearch !== null) setAgentWebMode(savedWebSearch === '0' ? 'off' : 'auto');
            const savedSize = Number(localStorage.getItem(HISTORY_PAGE_SIZE_STORAGE_KEY) || DEFAULT_HISTORY_PAGE_SIZE);
            const savedPageSizeMode = localStorage.getItem(HISTORY_PAGE_SIZE_MODE_STORAGE_KEY);
            const useManualPageSize = savedPageSizeMode === 'manual' || (!savedPageSizeMode && savedSize !== DEFAULT_HISTORY_PAGE_SIZE);
            if (useManualPageSize && HISTORY_PAGE_SIZE_OPTIONS.includes(savedSize)) {
                setPageSizeMode('manual');
                setPageSize(savedSize);
            }
            const savedGeneration = JSON.parse(localStorage.getItem('sanmao-generate-settings') || 'null');
            if (savedGeneration) {
                // 模型选择由提交后的统一偏好记录恢复；不能因为旧版参数缓存而覆盖“自动”模式。
                if (typeof savedGeneration.upscaleModelId === 'string') setGenerateUpscaleModelId(savedGeneration.upscaleModelId);
                if (typeof savedGeneration.ratio === 'string' && ratios.includes(savedGeneration.ratio)) setRatio(savedGeneration.ratio);
                if (typeof savedGeneration.customRatioWidth === 'number' && savedGeneration.customRatioWidth > 0) setCustomRatioWidth(Math.round(savedGeneration.customRatioWidth));
                if (typeof savedGeneration.customRatioHeight === 'number' && savedGeneration.customRatioHeight > 0) setCustomRatioHeight(Math.round(savedGeneration.customRatioHeight));
                if (savedGeneration.sizeMode === 'system' || savedGeneration.sizeMode === 'custom') setSizeMode(savedGeneration.sizeMode);
                if (sizeTiers.some((item)=>item.value === savedGeneration.sizeTier)) setSizeTier(savedGeneration.sizeTier);
                if (typeof savedGeneration.count === 'number' && savedGeneration.count >= 1 && savedGeneration.count <= 8) setCount(Math.round(savedGeneration.count));
                if (typeof savedGeneration.quality === 'string') setQuality(savedGeneration.quality);
                if (typeof savedGeneration.customWidth === 'number' && savedGeneration.customWidth > 0) setCustomWidth(Math.round(savedGeneration.customWidth));
                if (typeof savedGeneration.customHeight === 'number' && savedGeneration.customHeight > 0) setCustomHeight(Math.round(savedGeneration.customHeight));
                if (savedGeneration.outputFormat === 'png' || savedGeneration.outputFormat === 'jpeg' || savedGeneration.outputFormat === 'webp') setOutputFormat(savedGeneration.outputFormat);
                if (savedGeneration.backgroundMode === 'auto' || savedGeneration.backgroundMode === 'api-transparent' || savedGeneration.backgroundMode === 'local-transparent' || savedGeneration.backgroundMode === 'opaque') setBackgroundMode(savedGeneration.backgroundMode);
                if ([
                    1,
                    2,
                    3,
                    4
                ].includes(savedGeneration.upscaleScale)) setGenerateUpscaleScale(savedGeneration.upscaleScale);
                if (savedGeneration.upscaleTarget === 'auto' || savedGeneration.upscaleTarget === '1K' || savedGeneration.upscaleTarget === '2K' || savedGeneration.upscaleTarget === '4K') setGenerateUpscaleTarget(savedGeneration.upscaleTarget);
                if (typeof savedGeneration.upscaleSeed === 'number') setGenerateUpscaleSeed(Math.round(savedGeneration.upscaleSeed));
                if (savedGeneration.upscaleColorCorrection === 'wavelet' || savedGeneration.upscaleColorCorrection === 'none') setGenerateUpscaleColorCorrection(savedGeneration.upscaleColorCorrection);
                if (savedGeneration.upscaleAlgorithm === 'lanczos' || savedGeneration.upscaleAlgorithm === 'bicubic' || savedGeneration.upscaleAlgorithm === 'nearest') setGenerateUpscaleAlgorithm(savedGeneration.upscaleAlgorithm);
                if (savedGeneration.upscaleOutputFormat === 'png' || savedGeneration.upscaleOutputFormat === 'jpg' || savedGeneration.upscaleOutputFormat === 'bmp') setGenerateUpscaleOutputFormat(savedGeneration.upscaleOutputFormat);
                if (typeof savedGeneration.upscaleOutputQuality === 'number' && savedGeneration.upscaleOutputQuality >= 30 && savedGeneration.upscaleOutputQuality <= 100) setGenerateUpscaleOutputQuality(Math.round(savedGeneration.upscaleOutputQuality));
            }
            const savedTasks = JSON.parse(localStorage.getItem('sanmao-generate-tasks') || 'null');
            if (Array.isArray(savedTasks)) {
                const restoredAt = Date.now();
                const tasks = savedTasks.filter((task)=>typeof task?.id === 'string' && typeof task?.prompt === 'string').slice(0, 12).map((task)=>{
                    const pending = task.status === 'pending';
                    const resumableEditor = isEditorImageTask(task);
                    const interrupted = pending && !resumableEditor;
                    return {
                        id: task.id,
                        status: pending && resumableEditor ? 'pending' : pending ? 'error' : task.status === 'success' ? 'success' : 'error',
                        mode: task.mode === 'edit' || task.mode === 'upscale' ? task.mode : 'generate',
                        prompt: task.prompt,
                        expectedCount: Math.max(1, Number(task.expectedCount) || 1),
                        startedAt: Number(task.startedAt) || restoredAt,
                        completedAt: interrupted ? restoredAt : Number(task.completedAt) || undefined,
                        info: pending && resumableEditor ? `${task.info || '图片修改'} · 正在核对服务端状态` : interrupted ? `${task.info || '生图任务'} · 页面刷新后已中断` : String(task.info || '生图任务'),
                        error: interrupted ? '页面刷新后未能恢复这类任务的执行状态；可恢复参数后重新提交。' : typeof task.error === 'string' ? task.error : undefined,
                        interrupted: interrupted || Boolean(task.interrupted),
                        providerPossiblyAccepted: Boolean(task.providerPossiblyAccepted),
                        providerResultWithheld: Boolean(task.providerResultWithheld),
                        resultRecoveryRequired: Boolean(task.resultRecoveryRequired),
                        unconfirmedTaskIds: Array.isArray(task.unconfirmedTaskIds) ? task.unconfirmedTaskIds.filter((id)=>typeof id === 'string').slice(0, 8) : undefined,
                        providerTaskId: typeof task.providerTaskId === 'string' ? task.providerTaskId : undefined,
                        items: [],
                        itemIds: Array.isArray(task.itemIds) ? task.itemIds.filter((id)=>typeof id === 'string') : [],
                        request: task.request
                    };
                });
                setGenerateTasks(tasks);
            }
            } catch  {}
            setGenerateSettingsReady(true);
            setGenerateTasksReady(true);
            void refreshState();
            void refreshAdmin();
            void refreshGallery();
            void refreshChatSessions();
            void loadLocalDirectory();
            // Local preferences and IndexedDB are available immediately. The
            // server workspace is reconciled after the shell is interactive.
            void workspaceRepository.bootstrap()
                .then(() => {
                    if (cancelled) return;
                    void refreshGallery();
                    void refreshChatSessions();
                })
                .catch(() => undefined)
                .finally(() => {
                    if (!cancelled) workspaceSyncRef.current = startWorkspaceSync({
                        onStatus: status=>setWorkspaceFeedback(previous=>agentWorkspaceFeedback(previous, status)),
                        onRestored: showRestoredHistory
                    });
                });
        };
        void start();
        return ()=>{
            cancelled = true;
            workspaceSyncRef.current?.();
            workspaceSyncRef.current = null;
        };
    }, []);
    useEffect(()=>{
        if (!generateSettingsReady) return;
        const settings = {
            modelId: generateModelId,
            upscaleModelId: generateUpscaleModelId,
            ratio,
            customRatioWidth,
            customRatioHeight,
            sizeMode,
            sizeTier,
            count,
            quality,
            customWidth,
            customHeight,
            outputFormat,
            backgroundMode,
            upscaleScale: generateUpscaleScale,
            upscaleTarget: generateUpscaleTarget,
            upscaleSeed: generateUpscaleSeed,
            upscaleColorCorrection: generateUpscaleColorCorrection,
            upscaleAlgorithm: generateUpscaleAlgorithm,
            upscaleOutputFormat: generateUpscaleOutputFormat,
            upscaleOutputQuality: generateUpscaleOutputQuality
        };
        try {
            localStorage.setItem('sanmao-generate-settings', JSON.stringify(settings));
        } catch  {}
    }, [
        generateSettingsReady,
        generateModelId,
        generateUpscaleModelId,
        ratio,
        customRatioWidth,
        customRatioHeight,
        sizeMode,
        sizeTier,
        count,
        quality,
        customWidth,
        customHeight,
        outputFormat,
        backgroundMode,
        generateUpscaleScale,
        generateUpscaleTarget,
        generateUpscaleSeed,
        generateUpscaleColorCorrection,
        generateUpscaleAlgorithm,
        generateUpscaleOutputFormat,
        generateUpscaleOutputQuality
    ]);
    useEffect(()=>{
        if (modelPreferencesRestoredRef.current || !state.models.length) return;
        modelPreferencesRestoredRef.current = true;
        const supports = (modelId, capability)=>Boolean(modelId && activeProviderModels.some((model)=>model.id === modelId && model.enabled && model.published && model.capabilities.includes(capability)));
        const restored = [];
        const agentCall = getLastModelCall('agent');
        if (agentCall) {
            if (agentCall.params.webMode === 'auto' || agentCall.params.webMode === 'always' || agentCall.params.webMode === 'off') setAgentWebMode(agentCall.params.webMode);
            else if (typeof agentCall.params.webSearch === 'boolean') setAgentWebMode(agentCall.params.webSearch ? 'auto' : 'off');
            restored.push('助手');
        }
        const generateCall = getLastModelCall('generate');
        if (generateCall) {
            setGenerateModelId(generateCall.mode === 'manual' && supports(generateCall.modelId, 'generate') ? generateCall.modelId : 'auto');
            const params = generateCall.params;
            if (typeof params.ratio === 'string' && ratios.includes(params.ratio)) setRatio(params.ratio);
            if (typeof params.customRatioWidth === 'number' && params.customRatioWidth > 0) setCustomRatioWidth(Math.round(params.customRatioWidth));
            if (typeof params.customRatioHeight === 'number' && params.customRatioHeight > 0) setCustomRatioHeight(Math.round(params.customRatioHeight));
            if (params.sizeMode === 'system' || params.sizeMode === 'custom') setSizeMode(params.sizeMode);
            if (sizeTiers.some((item)=>item.value === params.sizeTier)) setSizeTier(params.sizeTier);
            if (typeof params.count === 'number' && params.count >= 1 && params.count <= 8) setCount(Math.round(params.count));
            if (typeof params.quality === 'string') setQuality(params.quality);
            if (typeof params.customWidth === 'number' && params.customWidth > 0) setCustomWidth(Math.round(params.customWidth));
            if (typeof params.customHeight === 'number' && params.customHeight > 0) setCustomHeight(Math.round(params.customHeight));
            if (params.outputFormat === 'png' || params.outputFormat === 'jpeg' || params.outputFormat === 'webp') setOutputFormat(params.outputFormat);
            if (params.backgroundMode === 'auto' || params.backgroundMode === 'api-transparent' || params.backgroundMode === 'local-transparent' || params.backgroundMode === 'opaque') setBackgroundMode(params.backgroundMode);
            if ([
                1,
                2,
                3,
                4
            ].includes(params.upscaleScale)) setGenerateUpscaleScale(params.upscaleScale);
            if (params.upscaleTarget === 'auto' || params.upscaleTarget === '1K' || params.upscaleTarget === '2K' || params.upscaleTarget === '4K') setGenerateUpscaleTarget(params.upscaleTarget);
            if (typeof params.upscaleSeed === 'number') setGenerateUpscaleSeed(Math.round(params.upscaleSeed));
            if (params.upscaleColorCorrection === 'wavelet' || params.upscaleColorCorrection === 'none') setGenerateUpscaleColorCorrection(params.upscaleColorCorrection);
            if (params.upscaleAlgorithm === 'lanczos' || params.upscaleAlgorithm === 'bicubic' || params.upscaleAlgorithm === 'nearest') setGenerateUpscaleAlgorithm(params.upscaleAlgorithm);
            if (params.upscaleOutputFormat === 'png' || params.upscaleOutputFormat === 'jpg' || params.upscaleOutputFormat === 'bmp') setGenerateUpscaleOutputFormat(params.upscaleOutputFormat);
            if (typeof params.upscaleOutputQuality === 'number' && params.upscaleOutputQuality >= 30 && params.upscaleOutputQuality <= 100) setGenerateUpscaleOutputQuality(Math.round(params.upscaleOutputQuality));
            restored.push('生图');
        }
        const upscaleCall = getLastModelCall('upscale');
        if (upscaleCall) setGenerateUpscaleModelId(upscaleCall.mode === 'manual' && supports(upscaleCall.modelId, 'upscale') ? upscaleCall.modelId : 'auto');
        if (restored.length) notify(`已恢复上次${restored.join('、')}设置`);
    }, [
        activeProviderModels,
        notify
    ]);
    useEffect(()=>{
        if (!generateTasksReady) return;
        persistGenerateTasks(generateTasks);
    }, [
        generateTasksReady,
        generateTasks
    ]);
    useEffect(()=>{
        if (!generateTasksReady || !gallery.length) return;
        const byId = new Map(gallery.map((item)=>[
                item.id,
                item
            ]));
        setGenerateTasks((old)=>old.map((task)=>{
                if (!task.itemIds?.length) return task;
                const items = task.itemIds.map((id)=>byId.get(id)).filter((item)=>Boolean(item));
                if (items.length === task.items.length && items.every((item, index)=>item.id === task.items[index]?.id)) return task;
                return {
                    ...task,
                    items
                };
            }));
    }, [
        generateTasksReady,
        gallery
    ]);
    useEffect(()=>{
        if (!generateTasksReady) return;
        const pending = generateTasks.filter((task)=>task.mode === 'upscale' && task.upscaleTaskId && task.status !== 'success' && task.status !== 'error' && !upscaleRecoveryRef.current.has(task.upscaleTaskId));
        for (const task of pending) {
            upscaleRecoveryRef.current.add(task.upscaleTaskId);
            void waitForUpscaleTask(task.upscaleTaskId, { taskId: task.upscaleTaskId }).then(async (data)=>{
                if (!data.images?.length || gallery.some((item)=>item.upscaleTaskId === task.upscaleTaskId)) return;
                const sourceImageId = task.request?.sourceImageId || task.request?.references?.[0]?.id;
                const items = await recordImages(data.images, {
                    prompt: task.prompt || 'Upscale this image',
                    modelId: data.model?.id,
                    modelName: data.model?.name,
                    providerName: data.model?.provider,
                    outputSize: `${task.request?.upscaleScale || 2}× 超分`,
                    source: 'upscale',
                    parentId: sourceImageId,
                    sourceImageId,
                    upscaleProvider: data.model?.provider,
                     upscaleModel: data.model?.id,
                     upscaleScale: task.request?.upscaleScale || 2,
                     upscaleTaskId: task.upscaleTaskId,
                      annotations: task.request?.mask?.annotations,
                      mask: task.request?.mask?.dataUrl ? { dataUrl: task.request.mask.dataUrl, feather: Math.max(0, Math.min(48, Math.round(Number(task.request.mask.feather) || 0))), annotations: task.request.mask.annotations, ...(task.request.mask.sourceImageDataUrl ? { sourceImageDataUrl: task.request.mask.sourceImageDataUrl } : {}), ...(task.request.mask.moveSourceMaskDataUrl ? { moveSourceMaskDataUrl: task.request.mask.moveSourceMaskDataUrl } : {}) } : undefined
                });
                setResultItems((old)=>[...items, ...old]);
                patchGenerateTask(task.id, { status: 'success', completedAt: Date.now(), items, itemIds: items.map((item)=>item.id), info: `${data.model?.name || '高清放大'} · 已恢复完成` });
                notify('已恢复完成的高清放大任务。');
            }).catch((error)=>{
                const message = error instanceof Error ? error.message : '高清任务恢复失败';
                const cancelled = message === UPSCALE_CANCELLED_MESSAGE;
                patchGenerateTask(task.id, {
                    status: 'error',
                    completedAt: Date.now(),
                    error: message,
                    ...(cancelled ? { cancelled: true } : {})
                });
            }).finally(()=>upscaleRecoveryRef.current.delete(task.upscaleTaskId));
        }
    }, [generateTasksReady, generateTasks, gallery]);
    useEffect(()=>{
        if (!generateTasksReady) return;
        const recoverable = generateTasks.filter((task)=>isEditorImageTask(task) && (
            task.status === 'pending' || (task.status === 'error' && (task.providerPossiblyAccepted || task.resultRecoveryRequired))
        ));
        const controllers = recoverable.map((task)=>{
            const controller = new AbortController();
            void recoverEditorTask(task, controller);
            return { id: task.id, controller };
        });
        return ()=>{
            for (const { id, controller } of controllers) {
                if (editorRecoveryRef.current.get(id) !== controller) continue;
                editorRecoveryRef.current.delete(id);
                controller.abort();
            }
        };
    }, [generateTasksReady]);
    useEffect(()=>{
        if (!generateTasksReady) return;
        generateTasksRef.current = generateTasks;
        const alreadyScheduled = new Set([
            ...automaticAcceptedGenerationCheckRef.current,
            ...automaticAcceptedGenerationTimersRef.current.keys(),
        ]);
        const taskIds = acceptedGenerationTaskIdsForAutoCheck(generateTasks, alreadyScheduled);
        for (const taskId of taskIds) {
            const task = generateTasks.find((candidate)=>candidate.id === taskId);
            if (!task || isEditorImageTask(task)) continue;
            const timer = window.setTimeout(()=>{
                automaticAcceptedGenerationTimersRef.current.delete(taskId);
                automaticAcceptedGenerationCheckRef.current.add(taskId);
                const currentTask = generateTasksRef.current.find((candidate)=>candidate.id === taskId);
                if (!currentTask || !isGenerateRetryBlocked(currentTask)) return;
                if (!currentTask.checkingAcceptedGeneration) void checkAcceptedGenerateTask(currentTask);
            }, 1500);
            automaticAcceptedGenerationTimersRef.current.set(taskId, timer);
        }
    }, [generateTasksReady, generateTasks]);
    useEffect(()=>()=>{
        for (const timer of automaticAcceptedGenerationTimersRef.current.values()) window.clearTimeout(timer);
        automaticAcceptedGenerationTimersRef.current.clear();
    }, []);
    useEffect(()=>{
        const updateChatScrollState = ()=>{
            const nearBottom = isChatNearBottom();
            const pendingScroll = chatScrollAfterCommitRef.current;
            const nextNearBottom = nearBottom || pendingScroll;
            setChatNearBottom((current)=>current === nextNearBottom ? current : nextNearBottom);
            if (!nearBottom && !pendingScroll) chatAutoFollowRef.current = false;
        };
        updateChatScrollState();
        window.addEventListener('scroll', updateChatScrollState, {
            passive: true
        });
        window.addEventListener('resize', updateChatScrollState);
        return ()=>{
            window.removeEventListener('scroll', updateChatScrollState);
            window.removeEventListener('resize', updateChatScrollState);
        };
    }, [
        messages.length,
        section
    ]);
    useEffect(()=>{
        if (section !== 'agent') return;
        const pendingScroll = chatScrollAfterCommitRef.current;
        if (!chatAutoFollowRef.current && !pendingScroll) return;
        if (pendingScroll) {
            chatAutoFollowRef.current = true;
        }
        scheduleChatScrollToEnd();
    }, [
        messages,
        section,
        activeChatId
    ]);
    useEffect(()=>{
        if (section === 'agent') return;
        cancelScheduledChatScroll();
        chatScrollAfterCommitRef.current = false;
    }, [section]);
    useEffect(()=>{
        if (section !== 'history' || recordTab !== 'works') return;
        const getColumns = (grid: HTMLDivElement | null)=>{
            if (!grid) return undefined;
            const isVideoGrid = grid.classList.contains('creative-video-grid');
            if (!isVideoGrid && window.innerWidth <= 520) return 1;
            if (!isVideoGrid && window.innerWidth <= 780) return 2;
            const style = getComputedStyle(grid);
            const minimum = Number.parseFloat(style.getPropertyValue(isVideoGrid ? '--creative-video-grid-min-column-width' : '--history-grid-min-column-width')) || (isVideoGrid ? 280 : 235);
            const gap = Number.parseFloat(style.columnGap) || 13;
            return historyGridColumnCapacity(grid.clientWidth, minimum, gap);
        };
        const syncPageSizes = ()=>{
            const imageColumns = historyMediaFilter === 'video' ? undefined : getColumns(historyGridRef.current);
            if (imageColumns !== undefined) {
                if (pageSizeMode === 'auto') {
                    const nextPageSize = completeHistoryPageSize(imageColumns, DEFAULT_HISTORY_PAGE_SIZE);
                    setPageSize((current)=>current === nextPageSize ? current : nextPageSize);
                    setHistoryGridColumnCount(null);
                } else {
                    const nextColumns = completeHistoryColumnCount(imageColumns, pageSize);
                    setHistoryGridColumnCount((current)=>current === nextColumns ? current : nextColumns);
                }
            }
            const videoColumns = historyMediaFilter === 'image' ? undefined : getColumns(videoGridRef.current);
            if (videoColumns !== undefined) {
                if (pageSizeMode === 'auto') {
                    const nextPageSize = completeHistoryGridPageSizes({ videos: videoColumns }, DEFAULT_HISTORY_PAGE_SIZE).videos;
                    if (nextPageSize !== undefined) setVideoPageSize((current)=>current === nextPageSize ? current : nextPageSize);
                    setVideoGridColumnCount(null);
                } else {
                    const nextColumns = completeHistoryColumnCount(videoColumns, pageSize);
                    setVideoGridColumnCount((current)=>current === nextColumns ? current : nextColumns);
                }
            }
        };
        const observers: ResizeObserver[] = [];
        for (const grid of [historyGridRef.current, videoGridRef.current]) {
            if (!grid) continue;
            const observer = new ResizeObserver(syncPageSizes);
            observer.observe(grid);
            observers.push(observer);
        }
        syncPageSizes();
        window.addEventListener('resize', syncPageSizes);
        return ()=>{
            observers.forEach((observer)=>observer.disconnect());
            window.removeEventListener('resize', syncPageSizes);
        };
    }, [section, recordTab, historyMediaFilter, filteredGallery.length, videoTotal, pageSizeMode, pageSize]);
    useEffect(()=>{
        setPage(1);
        setVideoPage(1);
    }, [
        historySearch,
        historyFilter,
        historyMediaFilter,
        pageSize,
        effectiveVideoPageSize
    ]);
    useEffect(()=>{
        if (section !== 'history' || recordTab !== 'works') return;
        void refreshVideoTasks(1);
    }, [
        section,
        recordTab,
        historySearch,
        historyFilter,
        historyMediaFilter,
        effectiveVideoPageSize
    ]);
    useEffect(()=>{
        setLogPage(1);
    }, [
        logFilter,
        logSearch,
        historyMediaFilter
    ]);
    useEffect(()=>{
        const isPagedRecordsView = section === 'history' && recordTab === 'works' || section === 'logs' && recordTab === 'tasks';
        if (!isPagedRecordsView) return;
        scrollPaginationToTop();
    }, [
        section,
        recordTab,
        page,
        videoPage,
        logPage
    ]);
    useEffect(()=>{
        if (logPage > logTotalPages) setLogPage(logTotalPages);
    }, [
        logPage,
        logTotalPages
    ]);
    useEffect(()=>{
        if (selectedLog) {
            const latest = generationLogs.find((log)=>log.id === selectedLog.id);
            if (latest && latest !== selectedLog) setSelectedLog(latest);
        }
    }, [
        generationLogs,
        selectedLog
    ]);
    useEffect(()=>{
        if (section !== 'agent') setSelectionPush(null);
    }, [
        section
    ]);
    useEffect(()=>{
        if (!selectionPush) return;
        const closeOnOutsidePointer = (event)=>{
            const target = event.target;
            if (!(target instanceof Element) || !target.closest('.selection-push')) setSelectionPush(null);
        };
        const closeOnEscape = (event)=>{
            if (event.key === 'Escape') setSelectionPush(null);
        };
        const closeOnViewportChange = ()=>setSelectionPush(null);
        document.addEventListener('pointerdown', closeOnOutsidePointer);
        document.addEventListener('keydown', closeOnEscape);
        window.addEventListener('scroll', closeOnViewportChange, true);
        window.addEventListener('resize', closeOnViewportChange);
        return ()=>{
            document.removeEventListener('pointerdown', closeOnOutsidePointer);
            document.removeEventListener('keydown', closeOnEscape);
            window.removeEventListener('scroll', closeOnViewportChange, true);
            window.removeEventListener('resize', closeOnViewportChange);
        };
    }, [
        selectionPush
    ]);
    useEffect(()=>{
        if (section === 'history') markHistoryNoticeSeen();
        if (section === 'logs') markLogErrorNoticeSeen();
    }, [
        section
    ]);
    useEffect(()=>{
        if (section !== 'angle' && angleSuppressAutoOpenId) setAngleSuppressAutoOpenId(null);
    }, [
        section,
        angleSuppressAutoOpenId
    ]);
    useEffect(()=>{
        if (!sidebarOpen) return;
        const closeOnEscape = (event)=>{
            if (event.key === 'Escape') {
                setSidebarOpen(false);
                setRenamingChatId(null);
                setRenamingChatTitle('');
            }
        };
        window.addEventListener('keydown', closeOnEscape);
        return ()=>window.removeEventListener('keydown', closeOnEscape);
    }, [
        sidebarOpen
    ]);
    useEffect(()=>{
        if (section !== 'agent') {
            setRenamingChatId(null);
            setRenamingChatTitle('');
        }
    }, [
        section
    ]);
    useEffect(()=>{
        if (angleOpenBusy && (section !== 'angle' || !angleReference || !angleReference.pending)) {
            angleOpenRequestRef.current = '';
            setAngleOpenBusy(false);
        }
    }, [
        section,
        angleOpenBusy,
        angleReference
    ]);
    useEffect(()=>{
        const handleOutpaint = (event)=>{
            const item = event.detail;
            if (item?.id) openOutpaintEditor(item);
        };
        const handleAngle = (event)=>{
            const item = event.detail;
            if (item?.id) void openAngleConsole(item);
        };
        window.addEventListener('sanmao-outpaint', handleOutpaint);
        window.addEventListener('sanmao-angle', handleAngle);
        return ()=>{
            window.removeEventListener('sanmao-outpaint', handleOutpaint);
            window.removeEventListener('sanmao-angle', handleAngle);
        };
    }, []);
    useEffect(()=>{
        // A running reply shows a live clock, so keep resetting the clock while it waits.
        if (!generateBusy && !activeAgentBusy && section !== 'logs') return;
        const timer = window.setInterval(()=>{
            setGenerateClock(Date.now());
        }, 1000);
        return ()=>window.clearInterval(timer);
    }, [
        generateBusy,
        activeAgentBusy,
        section
    ]);
    useEffect(()=>{
        // A click covers both touch and mouse activation before a background result arrives.
        const syncPreference = ()=>setTaskSoundEnabled(taskResultSoundEnabled());
        window.addEventListener('click', primeTaskSound, true);
        window.addEventListener('keydown', primeTaskSound, true);
        window.addEventListener('storage', syncPreference);
        return ()=>{
            window.removeEventListener('click', primeTaskSound, true);
            window.removeEventListener('keydown', primeTaskSound, true);
            window.removeEventListener('storage', syncPreference);
        };
    }, []);
    useEffect(()=>{
        if (generationLogsHydratedRef.current) observeTaskResults('generation', generationLogs);
    }, [generationLogs]);
    useEffect(()=>{
        if (generateTasksReady) observeTaskResults('local-generation', generateTasks);
    }, [generateTasks, generateTasksReady]);
    useEffect(()=>{
        let disposed = false;
        const pollCangyuan = async (kind: 'music' | '3d') => {
            const { initial, latest } = await readCangyuanTaskResults(kind);
            if (!disposed) observeTaskResults(kind, latest, initial);
        };
        const stop = watchTaskResultSources([
            ()=>refreshGenerationLogs({ syncNotice: false }),
            ()=>pollCangyuan('music'),
            ()=>pollCangyuan('3d'),
            async ()=>{
                const jobs = await readCloneTaskResults();
                if (!disposed) observeTaskResults('clone', jobs);
            },
            async ()=>{
                const snapshot = await readVideoTaskResults();
                if (!disposed && snapshot) observeTaskResults('video', snapshot.latest, snapshot.initial);
            },
        ], TASK_STATUS_REFRESH_INTERVAL_MS);
        return ()=>{
            disposed = true;
            stop();
        };
    }, []);
    useEffect(()=>{
        if (section !== 'logs' || recordTab !== 'tasks') return;
        let refreshing = false;
        const refreshTasks = async ()=>{
            if (refreshing) return;
            refreshing = true;
            try {
                await Promise.all([refreshGenerationLogs(), refreshVideoTasks()]);
            } finally {
                refreshing = false;
            }
        };
        void refreshTasks();
        const timer = window.setInterval(()=>void refreshTasks(), TASK_STATUS_REFRESH_INTERVAL_MS);
        return ()=>window.clearInterval(timer);
    }, [
        section,
        recordTab,
        historyFilter,
        historyMediaFilter,
        historySearch,
        pageSize,
        videoPage
    ]);
    useEffect(()=>{
        if (!generateMask) return;
        if (generateRefs.length !== 1 || generateRefs[0]?.kind !== 'image' || !creativeReferenceUrl(generateRefs[0])) {
            setGenerateMask(null);
            notify('局部编辑仅支持 1 张已准备好的图片参考，原编辑范围已清除');
            return;
        }
        if (generateRefs[0]?.id !== generateMask.referenceId) {
            setGenerateMask(null);
            notify('第一张参考图已变化，原编辑范围已清除');
        }
    }, [
        generateRefs,
        generateMask
    ]);
    useEffect(()=>{
        if (generateUpscaleMode) setGeneratePromptBeforeOptimization(null);
    }, [
        generateUpscaleMode
    ]);
    useEffect(()=>{
        let active = true;
        if (!generateUpscaleMode || !generateRefs[0]) {
            setGenerateUpscaleSourceSize(null);
            return ()=>{
                active = false;
            };
        }
        if (generateRefs[0]?.kind !== 'image') return ()=>{
            active = false;
        };
        void loadImageDimensions(creativeReferenceUrl(generateRefs[0])).then((size)=>{
            if (active) setGenerateUpscaleSourceSize(size);
        }).catch(()=>{
            if (active) setGenerateUpscaleSourceSize(null);
        });
        return ()=>{
            active = false;
        };
    }, [
        generateUpscaleMode,
        generateRefs
    ]);
    useEffect(()=>{
        let active = true;
        if (generateRefs.length !== 1) {
            setGenerateAutoReferenceSize(null);
            return ()=>{
                active = false;
            };
        }
        if (generateRefs[0]?.kind !== 'image') return ()=>{
            active = false;
        };
        void loadImageDimensions(creativeReferenceUrl(generateRefs[0])).then((size)=>{
            if (active) setGenerateAutoReferenceSize(size);
        }).catch(()=>{
            if (active) setGenerateAutoReferenceSize(null);
        });
        return ()=>{
            active = false;
        };
    }, [
        generateRefs
    ]);
    useEffect(()=>{
        if (!viewerId) setViewerExpanded(false);
        setViewerZoom(1);
        setViewerImageSize({
            width: 0,
            height: 0
        });
        viewerStageRef.current?.scrollTo({
            left: 0,
            top: 0
        });
    }, [
        viewerId
    ]);
    useEffect(()=>{
        if (editor?.mode !== 'upscale') {
            setUpscaleSourceSize(null);
            return;
        }
        let cancelled = false;
        setUpscaleSourceSize(null);
        void loadImageDimensions(editor.item.url).then((size)=>{
            if (!cancelled) setUpscaleSourceSize(size);
        }).catch(()=>undefined);
        return ()=>{
            cancelled = true;
        };
    }, [
        editor?.mode,
        editor?.item.url
    ]);
    useEffect(()=>{
        if (!viewerItem || !viewerStageRef.current) return;
        const stage = viewerStageRef.current;
        const update = ()=>setViewerStageSize({
                width: stage.clientWidth,
                height: stage.clientHeight
            });
        update();
        const observer = new ResizeObserver(update);
        observer.observe(stage);
        return ()=>observer.disconnect();
    }, [
        viewerItem
    ]);
    useEffect(()=>{
        setViewerPan({
            x: 0,
            y: 0
        });
    }, [
        viewerId
    ]);
    useAgentInputAutosize(agentInputRef, agentInput, section === 'agent' && welcomeStage === 'workspace');
    useEffect(()=>{
        const composer = agentComposerRef.current;
        if (!composer || typeof ResizeObserver === 'undefined') return;
        const updateComposerHeight = ()=>{
            document.documentElement.style.setProperty('--agent-composer-height', `${composer.getBoundingClientRect().height}px`);
        };
        updateComposerHeight();
        const observer = new ResizeObserver(updateComposerHeight);
        observer.observe(composer);
        return ()=>{
            observer.disconnect();
            document.documentElement.style.removeProperty('--agent-composer-height');
        };
    }, [
        section
    ]);
    function notify(text) {
        if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
        setToast(text);
        toastTimerRef.current = window.setTimeout(()=>{
            setToast('');
            toastTimerRef.current = null;
        }, 3000);
    }
    function selectAgentExample(example, label) {
        setAgentLongPaste('');
        setAgentInput(example);
        setAgentInputBeforeOptimization(null);
        window.setTimeout(()=>focusContentEditableToEnd(agentInputRef.current), 0);
        notify(`${label}已准备，按 Enter 开始`);
    }
    async function saveAgentFileToProject(file: ChatFile): Promise<string> {
        const directory = agentProjectDirectory;
        if (!directory || !projectAccess.access?.writeProjects.includes(directory)) {
            throw new Error('当前项目没有开启写入权限；请在项目菜单中开启“项目可写”。');
        }
        if (!file.artifactId) throw new Error('此文件缺少可验证的文件标识，无法安全保存到项目。');
        const response = await fetch(`/api/artifacts/${encodeURIComponent(file.artifactId)}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ directory }),
            cache: 'no-store'
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result || result.ok !== true || typeof result.fileName !== 'string') {
            throw new Error(typeof result?.error === 'string' ? result.error : '保存到项目失败；原生成文件仍可下载。');
        }
        notify(`已保存到项目：${result.fileName}`);
        return result.fileName;
    }
    async function openAgentFileLocation(file: ChatFile) {
        if (!file.streamDownload || !file.downloadUrl) throw new Error('这个交付物没有可定位的本机文件。');
        let target = '';
        try { target = new URL(file.downloadUrl, window.location.origin).searchParams.get('path') || ''; } catch { /* handled below */ }
        if (!target) throw new Error('交付文件位置已失效，请重新执行任务。');
        const res = await fetch('/api/agent/download/location', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: target }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || '打开文件位置失败');
        notify(`已打开${data.name || file.name}所在位置`);
    }
    function openChatFilePreview(file) {
        if (!isPreviewableChatFile(file)) return;
        if (isVideoChatFile(file)) {
            if (!file.downloadUrl) {
                notify('视频地址已失效，请重新下载');
                return;
            }
            setChatFilePreview({
                ...file,
                name: file.name || '视频文件',
                label: chatFilePreviewKindLabel(file),
                content: ''
            });
            return;
        }
        if (isPdfChatFile(file)) {
            setChatFilePreview({
                ...file,
                name: file.name || 'PDF 文件',
                label: chatFilePreviewKindLabel(file),
                content: ''
            });
            return;
        }
        if (isOfficeArtifactChatFile(file)) {
            const name = file.name || '文件';
            const label = chatFilePreviewKindLabel(file);
            setChatFilePreview({
                name,
                label,
                content: ''
            });
            void (async ()=>{
                try {
                    const query = `?preview=1&theme=${theme === 'dark' ? 'dark' : 'light'}`;
                    const response = await fetch(`/api/artifacts/${encodeURIComponent(file.artifactId)}${query}`, {
                        cache: 'no-store'
                    });
                    if (!response.ok) throw new Error(response.status === 404 ? '文件已过期或被清理，请重新生成' : '文件预览失败');
                    const content = buildChatFilePreviewContent(await response.text());
                    setChatFilePreview((current)=>current && current.name === name ? {
                            name,
                            label,
                            content
                        } : current);
                } catch (error) {
                    setChatFilePreview((current)=>current && current.name === name ? null : current);
                    notify(error instanceof Error ? error.message : '文件预览失败');
                }
            })();
            return;
        }
        if (isHtmlChatFile(file) && file.artifactId) {
            const name = file.name || 'HTML 文件';
            const label = chatFilePreviewKindLabel(file);
            const pending = { name, label, content: '' };
            setChatFilePreview(pending);
            void (async ()=>{
                try {
                    const content = await loadHtmlArtifactPreview(file.artifactId);
                    setChatFilePreview((current)=>current === pending ? { name, label, content } : current);
                } catch (error) {
                    setChatFilePreview((current)=>current === pending ? null : current);
                    notify(error instanceof Error ? error.message : '文件预览失败');
                }
            })();
            return;
        }
        try {
            const content = buildChatFilePreviewContent(getChatFilePreviewContent(file));
            if (!content.trim()) throw new Error('HTML 文件内容为空');
            setChatFilePreview({
                name: file.name || 'HTML 文件',
                label: chatFilePreviewKindLabel(file),
                content
            });
        } catch  {
            notify('文件预览失败');
        }
    }
    function lastChatMessageElement() {
        const lastMessage = messages[messages.length - 1];
        return lastMessage ? document.getElementById(`message-${lastMessage.id}`) : null;
    }
    function chatComposerTop() {
        const top = agentComposerRef.current?.getBoundingClientRect().top;
        return typeof top === 'number' && Number.isFinite(top) ? Math.min(window.innerHeight, top) : window.innerHeight;
    }
    function isChatNearBottom() {
        const documentHeight = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
        if (documentHeight - window.scrollY - window.innerHeight < 120) return true;
        const lastMessage = lastChatMessageElement();
        if (lastMessage) {
            const targetBottom = Math.max(0, chatComposerTop() - 20);
            return Math.abs(lastMessage.getBoundingClientRect().bottom - targetBottom) < 120;
        }
        return false;
    }
    function cancelScheduledChatScroll() {
        if (chatScrollFrameRef.current) window.cancelAnimationFrame(chatScrollFrameRef.current);
        chatScrollFrameRef.current = 0;
    }
    function scheduleChatScrollToEnd() {
        if (chatScrollFrameRef.current) return;
        chatScrollFrameRef.current = window.requestAnimationFrame(()=>{
            chatScrollFrameRef.current = 0;
            if ((!chatAutoFollowRef.current && !chatScrollAfterCommitRef.current) || sectionRef.current !== 'agent') return;
            const lastMessage = lastChatMessageElement();
            if (!lastMessage) return;
            const overlap = lastMessage.getBoundingClientRect().bottom - (chatComposerTop() - 20);
            if (overlap > 0) window.scrollBy({
                top: overlap,
                behavior: 'auto'
            });
            chatAutoFollowRef.current = true;
            chatScrollAfterCommitRef.current = false;
            const nextNearBottom = isChatNearBottom();
            setChatNearBottom((current)=>current === nextNearBottom ? current : nextNearBottom);
        });
    }
    function followChatToEnd() {
        closeConversationNavigator();
        chatAutoFollowRef.current = true;
        chatScrollAfterCommitRef.current = false;
        setChatNearBottom(true);
        scheduleChatScrollToEnd();
    }
    function requestChatScrollAfterCommit() {
        chatAutoFollowRef.current = true;
        chatScrollAfterCommitRef.current = true;
        setChatNearBottom(true);
    }
    function pauseChatAutoFollow() {
        chatAutoFollowRef.current = false;
        chatScrollAfterCommitRef.current = false;
        setChatNearBottom(false);
    }
    function messageViewportTop(id) {
        return document.getElementById(`message-${id}`)?.getBoundingClientRect().top ?? null;
    }
    function restoreMessageViewport(id, beforeTop) {
        if (beforeTop === null) return;
        window.requestAnimationFrame(()=>{
            const nextTop = document.getElementById(`message-${id}`)?.getBoundingClientRect().top;
            if (nextTop === undefined) return;
            const delta = nextTop - beforeTop;
            if (Math.abs(delta) > 1) window.scrollBy({
                top: delta,
                left: 0,
                behavior: 'auto'
            });
        });
    }
    function jumpToMessage(id) {
        pauseChatAutoFollow();
        setSection('agent');
        window.setTimeout(()=>document.getElementById(`message-${id}`)?.scrollIntoView({
                behavior: 'smooth',
                block: 'start'
            }), 0);
    }
    function clearConversationNavCloseTimer() {
        if (conversationNavCloseTimerRef.current) window.clearTimeout(conversationNavCloseTimerRef.current);
        conversationNavCloseTimerRef.current = 0;
    }
    function closeConversationNavigator() {
        clearConversationNavCloseTimer();
        conversationNavCloseAfterClickRef.current = false;
        setConversationNavHoverId(null);
        conversationNavPointerRatioRef.current = null;
    }
    function setThemePreference(next) {
        setTheme(next);
        saveTheme(next);
    }
    function toggleTheme() {
        setThemePreference(theme === 'light' ? 'dark' : 'light');
    }
    function setTaskSoundPreference(enabled) {
        setTaskSoundEnabled(enabled);
        setTaskResultSoundEnabled(enabled);
        if (enabled) primeTaskSound();
    }
    function setAgentInteractionModePreference(mode: 'auto' | 'conversation' | 'plan' | 'work') {
        const nextMode = mode === 'conversation' || mode === 'plan' || mode === 'work' ? mode : 'auto';
        setAgentInteractionMode(nextMode);
        try { localStorage.setItem('sanmao-agent-interaction-mode', nextMode); } catch {}
    }
    async function setAgentApprovalPolicyPreference(nextPolicy: AgentApprovalPolicy) {
        const currentPolicy = state.settings.mcpApprovalPolicy || 'trusted';
        if (agentApprovalPolicyBusy || currentPolicy === nextPolicy) return;
        if (nextPolicy === 'full' && !confirmAgentFullAccess()) return;
        setAgentApprovalPolicyBusy(true);
        try {
            const response = await fetch('/api/settings', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ mcpApprovalPolicy: nextPolicy })
            });
            const data = await applyReturnedState(response);
            const savedPolicy = data.state?.settings?.mcpApprovalPolicy;
            if (savedPolicy !== nextPolicy) throw new Error('执行权限保存失败，请检查当前设置后重试。');
            notify(nextPolicy === 'full'
                ? '已启用「完全访问」：新任务可在授权项目沙箱中自动执行命令，已连接工具不再逐次询问。'
                : nextPolicy === 'always'
                    ? '已切换为「每次确认」。'
                    : '已切换为「必要时确认」。');
        } catch (error) {
            notify(error instanceof Error ? error.message : '保存执行权限失败，请重试。');
        } finally {
            setAgentApprovalPolicyBusy(false);
        }
    }
    function setAgentWebModePreference(mode) {
        const nextMode = mode === 'always' || mode === 'off' ? mode : 'auto';
        if (nextMode === 'always' && !agentWebSearchAvailable) return notify('始终联网需要搜索 API 或支持联网的模型。OpenAI 官方文档可使用智能联网。');
        setAgentWebMode(nextMode);
        try {
            localStorage.setItem('sanmao-agent-web-mode', nextMode);
            localStorage.setItem('sanmao-agent-web-search', nextMode === 'off' ? '0' : '1');
        } catch  {}
    }
    function primeTaskSound() {
        taskResultSoundPlayer.prime();
    }
    function observeTaskResults(source: string, records: readonly TaskResultRecord[], initial?: readonly TaskResultRecord[]) {
        if (!taskResultObserverRef.current) {
            taskResultObserverRef.current = createTaskResultObserver((resultSource, id, outcome) => {
                // The local parent announces the aggregate for an image batch.
                if (resultSource === 'generation' && generateTasksRef.current.some((task) => id.startsWith(`${task.id}-`))) return;
                taskResultSoundPlayer.play(outcome, id);
            });
        }
        taskResultObserverRef.current(source, records, initial);
    }
    function persistNavNoticeState() {
        if (!navNoticeStateReadyRef.current) return;
        try {
            localStorage.setItem(NAV_NOTICE_STORAGE_KEY, JSON.stringify(navNoticeSeenRef.current));
        } catch  {}
    }
    function initializeNavNoticeState() {
        if (navNoticeStateReadyRef.current) return;
        const now = Date.now();
        let saved = null;
        try {
            saved = JSON.parse(localStorage.getItem(NAV_NOTICE_STORAGE_KEY) || 'null');
        } catch  {}
        navNoticeSeenRef.current = {
            historySeenAt: typeof saved?.historySeenAt === 'number' && Number.isFinite(saved.historySeenAt) ? saved.historySeenAt : now,
            logErrorSeenAt: typeof saved?.logErrorSeenAt === 'number' && Number.isFinite(saved.logErrorSeenAt) ? saved.logErrorSeenAt : now
        };
        navNoticeStateReadyRef.current = true;
        persistNavNoticeState();
    }
    function latestGalleryCreatedAt(items) {
        return items.reduce((latest, item)=>Math.max(latest, item.createdAt || 0), 0);
    }
    function latestLogErrorCreatedAt(logs) {
        return logs.reduce((latest, log)=>{
            if (log.status !== 'error') return latest;
            const createdAt = Date.parse(log.createdAt);
            return Number.isFinite(createdAt) ? Math.max(latest, createdAt) : latest;
        }, 0);
    }
    function markHistoryNoticeSeen(at = latestGalleryCreatedAt(gallery)) {
        initializeNavNoticeState();
        navNoticeSeenRef.current.historySeenAt = Math.max(Date.now(), at);
        setHistoryNotice(false);
        persistNavNoticeState();
    }
    function markHistoryImageViewed(item) {
        markHistoryNoticeSeen(item?.createdAt);
    }
    function markLogErrorNoticeSeen(at = latestLogErrorCreatedAt(generationLogs)) {
        initializeNavNoticeState();
        navNoticeSeenRef.current.logErrorSeenAt = Math.max(Date.now(), at);
        setLogErrorNotice(false);
        persistNavNoticeState();
    }
    function syncHistoryNotice(items) {
        initializeNavNoticeState();
        const latest = latestGalleryCreatedAt(items);
        if (latest <= navNoticeSeenRef.current.historySeenAt) return;
        if (section === 'history') markHistoryNoticeSeen(latest);
        else setHistoryNotice(true);
    }
    function syncLogErrorNotice(logs) {
        initializeNavNoticeState();
        const latest = latestLogErrorCreatedAt(logs);
        if (latest <= navNoticeSeenRef.current.logErrorSeenAt) return;
        if (section === 'logs') markLogErrorNoticeSeen(latest);
        else setLogErrorNotice(true);
    }
    function registerHistorySuccess(items, visibleNow = false) {
        if (!items.length) return;
        initializeNavNoticeState();
        const latest = latestGalleryCreatedAt(items);
        if (visibleNow || sectionRef.current === 'history') markHistoryNoticeSeen(latest);
        else setHistoryNotice(true);
    }
    function registerGenerationFailure() {
        initializeNavNoticeState();
        if (section === 'logs') markLogErrorNoticeSeen();
        else setLogErrorNotice(true);
    }
    async function refreshGallery() {
        try {
            const items = await assetRepository.listGallery();
            setGallery(items);
            syncHistoryNotice(items);
        } catch (error) {
            notify(error instanceof Error ? error.message : '读取历史失败');
        }
    }
    function getComparisonSource(item) {
        if (item.parentId) {
            const parent = gallery.find((candidate)=>candidate.id === item.parentId);
            if (parent) return {
                item: parent,
                kind: 'parent',
                label: '前一版'
            };
        }
        const firstReference = galleryReferences(item)[0];
        if (firstReference?.url) {
            return {
                item: {
                    id: `reference-${item.id}`,
                    url: firstReference.url,
                    prompt: firstReference.name || '上传参考图',
                    source: item.source,
                    createdAt: item.createdAt,
                    favorite: false
                },
                kind: 'reference',
                label: '参考图'
            };
        }
        return null;
    }
    function getGalleryParent(item) {
        return getComparisonSource(item)?.item || null;
    }
    function openViewer(item) {
        if (!item) return;
        markHistoryImageViewed(item);
        setViewerId(item.id);
    }
    function openImageLayerWorkbench(item) {
        if (!item?.layerSet?.layers?.length) return;
        setViewerId(null);
        setImageLayerWorkbenchItem(item);
    }
    function openCompare(item) {
        const source = getComparisonSource(item);
        if (!source) return;
        markHistoryImageViewed(item);
        setViewerId(null);
        setCompareState({
            item,
            source,
            parent: source.item
        });
    }
    async function refreshGenerationLogs(options = {}) {
        if (generationLogsRefreshRef.current) return generationLogsRefreshRef.current;
        const request = (async () => {
            try {
                const logs = await listGenerationLogs(200);
                const uniqueLogs = logs.filter((log, index, all) => index === all.findIndex((candidate) => candidate.id === log.id));
                generationLogsHydratedRef.current = true;
                setGenerationLogs(uniqueLogs);
                if (options.syncNotice !== false) syncLogErrorNotice(uniqueLogs);
            } catch {}
        })();
        generationLogsRefreshRef.current = request;
        try {
            await request;
        } finally {
            if (generationLogsRefreshRef.current === request) generationLogsRefreshRef.current = null;
        }
    }
    async function refreshVideoTasks(requestedPage = videoPage) {
        const source = historyFilter === 'canvas' ? 'canvas' : historyFilter === 'agent' ? 'agent' : historyFilter === 'generate' ? 'workspace' : historyFilter === 'all' ? 'all' : 'none';
        const media = historyMediaFilter === 'all' || historyMediaFilter === 'video' ? 'video' : 'none';
        const requestKey = `${requestedPage}:${effectiveVideoPageSize}:${source}:${media}:${historySearch}`;
        if (videoTasksRefreshRef.current?.key === requestKey) return videoTasksRefreshRef.current.promise;
        const requestId = ++videoTasksRequestIdRef.current;
        const request = (async () => {
            try {
                const data = await listVideoTasksPage({ page: requestedPage, pageSize: effectiveVideoPageSize, source, media, search: historySearch });
                if (!data || requestId !== videoTasksRequestIdRef.current) return;
                setVideoTasks(data.tasks);
                setVideoTotal(Math.max(0, data.total));
                const nextPage = Math.max(1, data.page);
                if (nextPage !== videoPage) setVideoPage(nextPage);
            } catch  {}
        })();
        videoTasksRefreshRef.current = { key: requestKey, promise: request };
        try {
            await request;
        } finally {
            if (videoTasksRefreshRef.current?.promise === request) videoTasksRefreshRef.current = null;
        }
    }
    async function deleteVideoTask(task) {
        try {
            await deleteVideoTaskRequest(task.id);
            setVideoTasks((old)=>old.filter((item)=>item.id !== task.id));
            setVideoTotal((total)=>Math.max(0, total - 1));
            void refreshVideoTasks(videoPage);
            notify(task.status === 'failed' ? '失败视频任务已删除' : '视频作品已删除');
        } catch (error) {
            notify(error instanceof Error ? error.message : '删除视频任务失败');
        }
    }
    async function patchVideoTask(task, action) {
        try {
            const updatedTask = await patchVideoTaskRequest(task.id, action);
            if (action === 'cancel') {
                setVideoTasks((old)=>old.map((item)=>item.id === task.id ? updatedTask : item));
                notify('已停止跟踪这条视频任务，服务商可能仍在生成');
            } else {
                void refreshVideoTasks(videoPage);
                notify('已按原参数重新提交一条视频任务');
            }
        } catch (error) {
            notify(error instanceof Error ? error.message : '视频任务操作失败');
        }
    }
    function askDeleteVideoTask(task) {
        const status = videoTaskStatus(task);
        if (status === 'pending' || status === 'running') {
            notify('视频正在生成，先取消任务再删除');
            return;
        }
        setConfirmState({
            title: status === 'failed' ? '删除这条失败任务？' : '删除这段视频？',
            text: '删除后会从本机创作记录中移除，已保存的视频文件会移入回收站并保留 7 天。',
            danger: true,
            confirmText: '确认删除',
            action: async ()=>{ await deleteVideoTask(task); }
        });
    }
    async function refreshStorageMaintenance() {
        try {
            const data = await loadStorageMaintenance();
            setStorageUsage(data.usage || null);
            setLocalSnapshots(data.snapshots);
        } catch {}
    }
    useEffect(()=>{
        if (section === 'settings') void refreshStorageMaintenance();
    }, [section]);
    async function createManualSnapshot() {
        setBackupBusy(true);
        try {
            const data = await createManualStorageSnapshot();
            setLocalSnapshots(Array.isArray(data.snapshots) ? data.snapshots : []);
            await refreshStorageMaintenance();
            notify('本地快照已创建');
        } catch (error) { notify(error instanceof Error ? error.message : '创建快照失败'); }
        finally { setBackupBusy(false); }
    }
    async function restoreLocalSnapshotByName(name) {
        setBackupBusy(true);
        try {
            const data = await restoreLocalStorageSnapshot(name);
            const skipped = Number(data.skippedMediaCount || 0);
            notify(`快照恢复完成：${data.restoredImages || 0} 个图片文件${skipped ? `，${skipped} 个媒体文件未包含` : ''}，正在重新加载`);
            window.setTimeout(()=>window.location.reload(), 700);
        } catch (error) { notify(error instanceof Error ? error.message : '恢复快照失败'); }
        finally { setBackupBusy(false); }
    }
    useEffect(()=>{
        const pendingLogs = generationLogs.filter((log)=>!log.outputSize && log.imageUrls?.[0] && !logImageSpecs[log.id]);
        if (!pendingLogs.length) return;
        let cancelled = false;
        void Promise.all(pendingLogs.map(async (log)=>{
            try {
                const dimensions = await loadImageDimensions(log.imageUrls[0]);
                return [
                    log.id,
                    {
                        ...dimensions,
                        ratio: ratioFromDimensions(dimensions.width, dimensions.height),
                        resolution: resolutionFromDimensions(dimensions.width, dimensions.height)
                    }
                ];
            } catch  {
                return null;
            }
        })).then((entries)=>{
            if (cancelled) return;
            const next = {};
            for (const entry of entries)if (entry) next[entry[0]] = entry[1];
            if (Object.keys(next).length) setLogImageSpecs((old)=>({
                    ...old,
                    ...next
                }));
        });
        return ()=>{
            cancelled = true;
        };
    }, [
        generationLogs,
        logImageSpecs
    ]);
    function askCleanupGenerationLogs(days, deleteImages) {
        const scope = days ? `清理 90 天前的${deleteImages ? '日志和图片' : '日志'}` : `清空全部${deleteImages ? '日志和图片' : '日志'}`;
        setConfirmState({
            title: `${scope}？`,
             text: deleteImages ? '将清理符合条件的服务端日志记录；仍被画布、图库、聊天或保留日志引用的图片会保留，其余本地图片移入回收站并保留 7 天。' : '只会清理服务端日志记录，生成图片会保留。此操作不可恢复。',
            danger: true,
            confirmText: '确认清理',
            action: async ()=>{
                setCleanupBusy(true);
                try {
                    const data = await cleanupGenerationLogs(days, deleteImages);
                    await refreshGenerationLogs();
                     notify(`已清理 ${data.removedLogs || 0} 条日志${deleteImages ? `，${data.deletedImages || 0} 个图片文件已移入回收站${data.preservedImages ? `，${data.preservedImages} 个仍被引用的图片已保留` : ''}` : ''}`);
                } catch (error) {
                    notify(error instanceof Error ? error.message : '清理日志失败');
                } finally{
                    setCleanupBusy(false);
                }
            }
        });
    }
    async function previewCleanupGenerationLogs(days, deleteImages) {
        setCleanupBusy(true);
        try {
            const data = await previewGenerationLogCleanup(days, deleteImages);
            notify(`预计清理 ${data.removedLogs || 0} 条日志${deleteImages ? `，${data.deletedImages || 0} 个图片文件将移入回收站${data.preservedImages ? `，${data.preservedImages} 个仍被引用的图片会保留` : ''}` : ''}`);
        } catch (error) { notify(error instanceof Error ? error.message : '预览清理失败'); }
        finally { setCleanupBusy(false); }
    }
    async function exportLocalBackup(backupMode = 'content') {
        setBackupBusy(true);
        try {
            const backupPassword = window.prompt('请输入备份密码（至少 12 个字符；不会保存）：');
            if (backupPassword === null) return;
            if (backupPassword.length < 12) throw new Error('备份密码至少需要 12 个字符');
            const preferenceKeys = [
                'sanmao-theme',
                'sanmao-success-sound',
                HISTORY_PAGE_SIZE_STORAGE_KEY,
                HISTORY_PAGE_SIZE_MODE_STORAGE_KEY,
                'sanmao-generate-settings',
                'sanmao-generate-tasks',
                'sanmao-image-presets-v1',
                PROVIDER_SETUP_DISMISSED_STORAGE_KEY
            ];
            const preferences = {};
            for (const key of preferenceKeys){
                const value = localStorage.getItem(key);
                if (value !== null) preferences[key] = value;
            }
            const client = {
                workspace: {
                    ...(await workspaceRepository.collect()),
                    gallery: await normalizeGalleryForBackup(await assetRepository.listGallery()),
                    chatSessions: [...await conversationRepository.list()],
                    preferences,
                },
            };
            const res = await fetch('/api/backup/archive', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ client, backupPassword, backupMode })
            });
            if (!res.ok) {
                const data = await res.json().catch(()=>({}));
                throw new Error(data.error || '生成完整备份失败');
            }
            const blob = await res.blob();
            const objectUrl = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = objectUrl;
            anchor.download = `SANMAO-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.sanmao-backup`;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            window.setTimeout(()=>URL.revokeObjectURL(objectUrl), 1500);
            const skillCount = Number(res.headers.get('X-SANMAO-Backup-Skills') || 0);
            notify(`加密备份完成：${client.workspace.gallery.length} 张图片索引、${client.workspace.chatSessions.length} 段对话、${skillCount} 个技能，已包含服务端图片与技能文件`);
        } catch (error) {
            notify(error instanceof Error ? error.message : '导出备份失败');
        } finally{
            setBackupBusy(false);
        }
    }
    async function restoreClientBackup(client) {
        const canonical = client?.workspace && typeof client.workspace === 'object' ? client.workspace : client;
        if (!canonical || !Array.isArray(canonical.gallery) || !Array.isArray(canonical.chatSessions)) throw new Error('备份缺少浏览器历史数据');
        const preferenceKeys = [
            'sanmao-theme',
            'sanmao-success-sound',
            HISTORY_PAGE_SIZE_STORAGE_KEY,
            HISTORY_PAGE_SIZE_MODE_STORAGE_KEY,
            'sanmao-generate-settings',
            'sanmao-generate-tasks',
            'sanmao-image-presets-v1',
            PROVIDER_SETUP_DISMISSED_STORAGE_KEY
        ];
        const previous = await workspaceRepository.collect();
        const previousPreferences = Object.fromEntries(preferenceKeys.flatMap((key) => {
            const value = localStorage.getItem(key);
            return value === null ? [] : [[key, value]];
        }));
        const applyPreferences = (preferences) => {
            for (const key of preferenceKeys) localStorage.removeItem(key);
            for (const [key, value] of Object.entries(preferences || {})) {
                if (preferenceKeys.includes(key) && typeof value === 'string') localStorage.setItem(key, value);
            }
        };
        try {
            await assetRepository.replaceGallery(canonical.gallery);
            await conversationRepository.replaceAll(canonical.chatSessions);
            if (client?.workspace && typeof client.workspace === 'object') await workspaceRepository.restore(canonical);
            applyPreferences(canonical.preferences);
        } catch (error) {
            // Browser stores are separate IndexedDB transactions. Restore the
            // captured repository snapshot if any later store or preference
            // write fails, so a failed import does not leave mixed history.
            try {
                await workspaceRepository.restore(previous);
                applyPreferences(previousPreferences);
            } catch (rollbackError) {
                console.error('[Backup] client restore rollback failed', rollbackError);
            }
            throw error;
        }
    }
    async function prepareRestoreBackup(file) {
        try {
            if (/\.(?:sanmao-backup\.)?tar\.gz$/i.test(file.name) || /\.sanmao-backup$/i.test(file.name) || file.type === 'application/gzip' || file.type === 'application/octet-stream') {
                setConfirmState({
                    title: '恢复完整本地备份？',
                     text: '这会覆盖当前服务端配置、日志和浏览器历史，并把备份中的图片和技能恢复到当前数据目录。新格式备份已使用独立密码加密；旧版未加密备份仍可导入。',
                    danger: true,
                    confirmText: '确认恢复',
                    action: async ()=>{
                        setBackupBusy(true);
                        try {
                            const backupPassword = window.prompt('请输入备份密码（至少 12 个字符）：') || '';
                            const res = await fetch('/api/backup/archive', {
                                method: 'PUT',
                                headers: {
                                    'Content-Type': 'application/octet-stream',
                                    'X-SANMAO-Backup-Password': backupPassword
                                },
                                body: file
                            });
                            const data = await res.json();
                            if (!res.ok) throw new Error(data.error || '恢复完整备份失败');
                            await restoreClientBackup(data.client);
                            notify(`${data.includesSecrets ? (data.externalMasterKey ? '完整备份恢复完成，但原备份依赖 SANMAO_MASTER_KEY；请在当前环境配置相同主密钥。' : '完整加密备份恢复完成') : '内容备份恢复完成（保留匹配的本机接口凭据；旧包可能包含 MCP 配置）'}：${data.restoredImages || 0} 个图片文件、${data.restoredSkills || 0} 个技能，正在重新加载`);
                            window.setTimeout(()=>window.location.reload(), 700);
                        } catch (error) {
                            notify(error instanceof Error ? error.message : '恢复完整备份失败');
                        } finally {
                            setBackupBusy(false);
                        }
                    }
                });
                return;
            }
            const parsed = JSON.parse(await file.text());
            const legacyClient = parsed?.client?.workspace && typeof parsed.client.workspace === 'object' ? parsed.client.workspace : parsed?.client;
            if (parsed?.format !== 'sanmao-ai-local-backup' || parsed.version !== 1 || !parsed.server || !legacyClient || !Array.isArray(legacyClient.gallery) || !Array.isArray(legacyClient.chatSessions)) throw new Error('这不是有效的 SANMAO.AI 本地备份文件');
            const keyWarning = parsed.server.externalMasterKey ? '该备份原先使用环境变量主密钥，恢复后仍需配置相同的 SANMAO_MASTER_KEY。' : '备份包含恢复接口密钥所需的本机主密钥，请妥善保存。';
            setConfirmState({
                title: '恢复本地备份？',
                text: `将覆盖当前接口配置、模型选择、生成日志、图库索引、对话和界面参数。原始图片文件不会删除。${keyWarning}`,
                danger: true,
                confirmText: '确认恢复',
                action: async ()=>{
                    setBackupBusy(true);
                    try {
                        const res = await fetch('/api/backup', {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json'
                            },
                            body: JSON.stringify({
                                server: parsed.server
                            })
                        });
                        const data = await res.json();
                        if (!res.ok) throw new Error(data.error || '恢复服务端数据失败');
                        await restoreClientBackup(parsed.client);
                        notify('备份恢复完成，正在重新加载');
                        window.setTimeout(()=>window.location.reload(), 700);
                    } catch (error) {
                        notify(error instanceof Error ? error.message : '恢复备份失败');
                    } finally{
                        setBackupBusy(false);
                    }
                }
            });
        } catch (error) {
            notify(error instanceof Error ? error.message : '读取备份文件失败');
        } finally{
            if (backupInputRef.current) backupInputRef.current.value = '';
        }
    }
    async function loadLocalDirectory() {
        try {
            const handle = await loadImageDirectoryHandle();
            if (!handle) return;
            const permission = await handle.queryPermission?.({
                mode: 'readwrite'
            });
            if (permission !== 'denied') {
                localDirectoryHandleRef.current = handle;
                setLocalDirectoryName(handle.name);
            }
        } catch  {}
    }
    async function chooseLocalDirectory() {
        const picker = window.showDirectoryPicker;
        if (!picker) return notify('当前浏览器不支持选择本地目录，请使用 Edge 或 Chrome');
        try {
            const handle = await picker();
            const permission = await handle.requestPermission?.({
                mode: 'readwrite'
            });
            if (permission !== 'granted') throw new Error('没有获得目录写入权限，请重新选择目录并允许写入');
            await saveImageDirectoryHandle(handle);
            localDirectoryHandleRef.current = handle;
            setLocalDirectoryName(handle.name);
            notify(`已选择本地目录：${handle.name}`);
        } catch (error) {
            if (error?.name !== 'AbortError') notify(error instanceof Error ? error.message : '选择目录失败');
        }
    }
    async function stopLocalDirectorySave() {
        try {
            await clearImageDirectoryHandle();
            localDirectoryHandleRef.current = null;
            setLocalDirectoryName('');
            notify('已停止浏览器额外保存');
        } catch (error) {
            notify(error instanceof Error ? error.message : '停止额外保存失败');
        }
    }
    async function saveImagesToLocalDirectory(images) {
        const handle = localDirectoryHandleRef.current;
        if (!handle) return;
        try {
            await saveImagesToDirectory(handle, images);
        } catch (error) {
            notify(error instanceof Error ? error.message : '额外保存失败');
        }
    }
    async function openImageStorageDirectory() {
        try {
            const res = await fetch('/api/storage/open', { method: 'POST' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || '打开目录失败');
            notify('已请求在应用所在电脑打开媒体库');
        } catch (error) {
            notify(error instanceof Error ? error.message : '打开目录失败');
        }
    }
    async function pickStorageDirectory() {
        try {
            const res = await fetch('/api/storage/pick', { method: 'POST' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || '选择目录失败');
            return typeof data.path === 'string' && data.path.trim() ? data.path : null;
        } catch (error) {
            notify(error instanceof Error ? error.message : '选择目录失败');
            return null;
        }
    }
    async function saveStoragePath(nextPath = storagePath) {
        setStorageBusy(true);
        try {
            const next = nextPath.trim();
            const res = await fetch('/api/settings', {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    mediaStoragePath: next
                })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || '保存失败');
            setStoragePath(data.state?.settings?.mediaStoragePath || '');
            setState(data.state);
            notify(next ? '媒体库根目录已保存' : '已恢复默认媒体库');
        } catch (error) {
            notify(error instanceof Error ? error.message : '保存失败');
        } finally{
            setStorageBusy(false);
        }
    }
    async function testWebSearchApiConnection() {
        const key = webSearchApiKey.trim();
        if (!key && !selectedWebSearchConfigured) {
            setWebSearchApiResult(webSearchAnySearchSelected ? '请先填写并保存 AnySearch API Key，或设置 ANYSEARCH_API_KEY' : '请先配置当前服务商的 API Key');
            setWebSearchApiResultOk(false);
            return;
        }
        setWebSearchApiBusy(true);
        setWebSearchApiResult('');
        setWebSearchApiResultOk(false);
        try {
            const res = await fetch('/api/web-search/test', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    provider: webSearchApiProvider,
                    apiKey: key,
                    useStored: !key
                })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || '搜索 API 测试失败');
            setWebSearchApiResultOk(true);
            const sample = Array.isArray(data.sample) ? data.sample.map((item)=>item.title).filter(Boolean).slice(0, 2).join('、') : '';
            const providerLabel = webSearchApiProvider === 'anysearch' ? 'AnySearch' : '百度千帆';
            if (key) {
                await saveWebSearchApi(false, {
                    successMessage: `${providerLabel}搜索可用，测试成功，已自动保存；返回设置后仍会保持连接`,
                    failurePrefix: `${providerLabel}搜索测试成功，但自动保存失败：`,
                });
                return;
            }
            setWebSearchApiResult(`${providerLabel}搜索可用，返回 ${data.resultCount || 0} 条结果${sample ? `：${sample}` : ''}`);
        } catch (error) {
            setWebSearchApiResult(error instanceof Error ? error.message : '搜索 API 测试失败');
            setWebSearchApiResultOk(false);
        } finally{
            setWebSearchApiBusy(false);
        }
    }
    async function saveWebSearchApi(clear = false, options = {}) {
        if (!clear && !webSearchApiKey.trim() && !selectedWebSearchConfigured) return notify(`请先填写${webSearchAnySearchSelected ? 'AnySearch' : '百度千帆'} API Key`);
        setWebSearchApiBusy(true);
        setWebSearchApiResult('');
        setWebSearchApiResultOk(false);
        try {
            const res = await fetch('/api/settings', {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    webSearchApi: {
                        provider: webSearchApiProvider,
                        apiKey: webSearchApiKey.trim(),
                        clear
                    }
                })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || '保存搜索 API 失败');
            setState(data.state);
            setWebSearchApiKey('');
            setWebSearchApiResult(clear ? `已清除${webSearchAnySearchSelected ? 'AnySearch' : '百度千帆'}页面保存的 Key；若设置了环境变量，仍会继续可用` : options.successMessage || `${webSearchAnySearchSelected ? 'AnySearch' : '百度千帆'} API Key 已加密保存`);
            setWebSearchApiResultOk(!clear);
            return true;
        } catch (error) {
            const message = error instanceof Error ? error.message : '保存搜索 API 失败';
            setWebSearchApiResult(`${options.failurePrefix || ''}${message}`);
            setWebSearchApiResultOk(false);
            return false;
        } finally{
            setWebSearchApiBusy(false);
        }
    }
    function displayAgentSession(id, history) {
        const visible = pendingChatMessagesRef.current.get(id) || history;
        const request = agentRequestsRef.current.get(id);
        setMessages(visible);
        setActiveAssistantRunStatus(request ? request.runStatus || null : interruptedAssistantStatus(visible));
    }
    function displayWorkspaceHistory(history) {
        chatMemoryRef.current = history.memories;
        queuedTurnsBySessionRef.current = history.queues;
        setQueuedTurnCounts(history.counts);
        setChatSessions(history.sessions);
    }
    async function refreshChatSessions() {
        const originalActiveId = activeChatIdRef.current;
        try {
            const rawSessions = await conversationRepository.list();
            const fallbackProjectId = readWorkspaceContext().creativeProjectId;
            const history = projectWorkspaceHistory(rawSessions, fallbackProjectId);
            const { sessions } = history;
            displayWorkspaceHistory(history);
            // Persist the one-time migration so a stale pending marker cannot
            // return after the next reload or workspace reconciliation.
            await Promise.all(rawSessions.map((rawSession) => {
                const hadPending = rawSession.messages.some((message) => Boolean((message as unknown as { pending?: boolean }).pending));
                return hadPending ? queueChatSave(rawSession.id, async ()=>{
                    const current = await conversationRepository.get(rawSession.id);
                    if (current?.messages.some((message) => Boolean((message as { pending?: boolean }).pending))) {
                        await conversationRepository.save(normalizeChatSession(current, fallbackProjectId));
                    }
                }) : Promise.resolve();
            }));
            for (const session of sessions) {
                if (session.messages.some((message) => message.role === 'assistant' && message.assistantRun?.runId)) {
                    attachManagedAssistantRun(session.id, session.messages);
                }
            }
            if (activeChatIdRef.current !== originalActiveId || busyChatIdsRef.current.has(originalActiveId)) return;
            const current = sessions.find((session)=>session.id === originalActiveId) || sessions[0];
            if (current) {
                activeChatIdRef.current = current.id;
                agentPersonaRef.current = current.persona || '';
                setActiveChatId(current.id);
                displayAgentSession(current.id, current.messages);
                if (current.id !== originalActiveId) requestChatScrollAfterCommit();
                void startNextQueuedAgentTurn(current.id);
            }
        } catch (error) {
            notify(error instanceof Error ? error.message : '读取会话记录失败');
        }
    }
    async function refreshAdmin() {
        try {
            const session = await requestAdminSession();
            setAdminRequired(session.required);
            setIsAdmin(session.authenticated);
        } catch  {}
    }
    async function refreshState() {
        setLoadingState(true);
        const controller = new AbortController();
        const timeoutId = window.setTimeout(()=>controller.abort(), 12000);
        try {
            const res = await fetch('/api/state', {
                cache: 'no-store',
                signal: controller.signal
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || '读取配置失败');
            setState(data);
            setStoragePath(data.settings?.mediaStoragePath || '');
            if (data.settings?.webSearchProvider) setWebSearchApiProvider(data.settings.webSearchProvider);
            if (!data.providers?.length && localStorage.getItem(PROVIDER_SETUP_DISMISSED_STORAGE_KEY) !== '1') setSection('providers');
        } catch (error) {
            const timedOut = error instanceof DOMException && error.name === 'AbortError';
            notify(timedOut ? '读取本地配置超时，请检查后台服务后重试。' : error instanceof Error ? error.message : '读取配置失败');
        } finally{
            window.clearTimeout(timeoutId);
            setLoadingState(false);
        }
    }
    async function refreshAgentModelHealth() {
        try {
            const response = await fetch('/api/agent/health', { cache: 'no-store' });
            if (!response.ok) return;
            const data = await response.json();
            if (Array.isArray(data.agentHealth)) setState((current)=>({ ...current, agentHealth: data.agentHealth }));
        } catch {}
    }
    async function applyReturnedState(res) {
        const contentType = res.headers.get('content-type') || '';
        const body = await res.text();
        let data = {};
        try {
            data = body.trim() ? JSON.parse(body) : {};
        } catch {
            const isHtml = contentType.includes('text/html') || /^\s*<!doctype\s+html|^\s*<html[\s>]/i.test(body);
            throw new Error(isHtml ? '服务器返回了 HTML 页面，当前本地服务可能尚未重新构建，请重启应用后重试。' : '服务器返回了无法解析的响应，请重试。');
        }
        if (!res.ok) throw new Error(data.error || '操作失败');
        if (data.state) setState(data.state);
        return data;
    }
    function toggleLocalUpscaleMode() {
        if (generateUpscaleMode) {
            setGenerateWorkflow('generate');
            notify('已返回普通生图模式');
            return;
        }
        if (generateRefs.length !== 1 || generateRefs[0]?.kind !== 'image' || !creativeReferenceUrl(generateRefs[0])) return notify('本地超分需要恰好 1 张已准备好的图片参考');
        if (generateRefs.some((reference)=>reference.pending)) return notify('参考图正在准备，请稍候片刻再超分');
        if (!availableUpscaleModels.length) return notify('还没有可用的超分模型。请到模型库重新读取并启用 SeedVR2-7B。');
        const lastCall = getLastModelCall('upscale');
        const rememberedModel = lastCall?.mode === 'manual' && lastCall.modelId && availableUpscaleModels.some((model)=>model.id === lastCall.modelId) ? lastCall.modelId : 'auto';
        setGenerateUpscaleModelId(rememberedModel);
        setGeneratePromptBeforeOptimization(null);
        setGenerateWorkflow('upscale');
        notify(lastCall ? '已进入本地图片超分模式，并恢复上次设置' : '已进入本地图片超分模式');
    }
    async function addReferences(files, target) {
        try {
            const current = target === 'agent' ? agentRefs : target === 'generate' ? generateRefs : angleReference ? [
                angleReference
            ] : [];
            const room = Math.max(0, target === 'angle' ? 1 : 16 - current.length);
            const refs = await Promise.all(Array.from(files).slice(0, room).map((file)=>createCreativeReferenceFromFile(file, {
                    createId: uid,
                    compressForChat: true,
                    target
                })));
            if (target === 'generate' && refs.length) {
                markGenerateDraftInteraction();
                dismissGenerateDraftReferencesNotice();
            }
            if (target === 'agent') setAgentRefs((old)=>[
                    ...old,
                    ...refs
                ].slice(0, 16));
            else if (target === 'generate') setGenerateRefs((old)=>[
                    ...old,
                    ...refs
                ].slice(0, 16));
            else if (refs[0]) {
                setAngleReference(refs[0]);
                setAngleCameraSeed(null);
                setAngleCameraStartSeed(null);
                setAngleResults([]);
            }
            const noticeParts = [];
            const optimizedCount = refs.filter((reference)=>reference.optimized).length;
            if (optimizedCount) noticeParts.push(`已自动优化 ${optimizedCount} 张图片后添加`);
            if (Array.from(files).length > room) noticeParts.push(target === 'angle' ? '角度控制台只使用一张参考图' : '最多保留 16 个引用素材');
            if (noticeParts.length) notify(noticeParts.join('；'));
        } catch (error) {
            notify(error instanceof Error ? error.message : '读取引用素材失败');
        }
    }
    async function addAgentAttachments(files) {
        const incoming = ps2AeFiles.take(files);
        if (!incoming.length) return;
        const media = incoming.filter((file)=>!isPhotoshopFile(file) && (file.type.startsWith('image/') || file.type.startsWith('video/')));
        const audio = incoming.filter((file)=>!isPhotoshopFile(file) && isAgentAudioFileInput(file));
        const documents = incoming.filter((file)=>!media.includes(file) && !audio.includes(file));
        const existingAudioCount = agentFiles.filter((file)=>isAgentAudioAttachment(file)).length;
        if (audio.length && agentAudioUpload) {
            notify('音频正在上传，请完成后再添加另一条音频');
            return;
        }
        const audioToUpload = existingAudioCount ? [] : audio.slice(0, 1);
        if (audio.length > audioToUpload.length) notify('每条消息只支持一个音频文件，已忽略多余音频');
        let addedAudioCount = 0;
        if (media.length) await addReferences(media, 'agent');
        if (audioToUpload.length) {
            const room = Math.max(0, 8 - agentFiles.length);
            if (room < audioToUpload.length) notify('最多同时分析 8 个文件，音频未添加');
            for (const file of audioToUpload.slice(0, room)) {
                if (!file.size) {
                    notify(`${file.name || '音频文件'} 是空文件`);
                    continue;
                }
                if (file.size > 50 * 1024 * 1024) {
                    notify(`${file.name || '音频文件'} 超过 50MB`);
                    continue;
                }
                try {
                    setAgentAudioUpload({ name: file.name || '音频文件', loaded: 0, total: file.size });
                    const uploaded = await new Promise((resolve, reject) => {
                        const request = new XMLHttpRequest();
                        request.open('POST', '/api/agent/audio');
                        request.responseType = 'json';
                        request.upload.onprogress = (event) => {
                            setAgentAudioUpload({ name: file.name || '音频文件', loaded: event.loaded, total: event.total || file.size });
                        };
                        request.onerror = () => reject(new Error('音频上传失败，请检查网络连接'));
                        request.onload = () => {
                            const data = request.response && typeof request.response === 'object' ? request.response : (() => {
                                try { return JSON.parse(request.responseText || '{}'); } catch { return {}; }
                            })();
                            if (request.status < 200 || request.status >= 300) {
                                reject(new Error(typeof data?.error === 'string' ? data.error : '音频上传失败'));
                                return;
                            }
                            resolve(data);
                        };
                        const form = new FormData();
                        form.append('file', file);
                        request.send(form);
                    });
                    const artifact = uploaded || {};
                    if (typeof artifact.artifactId !== 'string' || !artifact.artifactId.trim()) throw new Error('音频上传响应无效，请重试');
                    const chatFile = {
                        id: uid('file'),
                        name: typeof artifact.name === 'string' ? artifact.name : file.name || 'audio.mp3',
                        mimeType: typeof artifact.mimeType === 'string' ? artifact.mimeType : file.type || 'audio/mpeg',
                        artifactId: artifact.artifactId,
                        downloadUrl: typeof artifact.downloadUrl === 'string' ? artifact.downloadUrl : `/api/artifacts/${artifact.artifactId}`,
                        size: typeof artifact.size === 'number' ? artifact.size : file.size,
                        sourceSize: file.size,
                    };
                    setAgentFiles((old)=>[...old, chatFile].slice(0, 8));
                    addedAudioCount += 1;
                } catch (error) {
                    notify(error instanceof Error ? error.message : '音频上传失败');
                } finally {
                    setAgentAudioUpload(null);
                }
            }
        }
        if (!documents.length) return;
        try {
            const room = Math.max(0, 8 - agentFiles.length - addedAudioCount);
            // 逐个解析：Office/PDF 要走服务端，并发解析几个大文件容易把内存顶满。
            const parsed = [];
            for (const file of documents.slice(0, room)) parsed.push(await readAgentChatFile(file, uid));
            ps2AeFiles.remember(parsed, documents);
            const totalBytes = [
                ...agentFiles.filter((file)=>!isAgentAudioAttachment(file)),
                ...parsed
            ].reduce((total, file)=>total + (file.size || new TextEncoder().encode(file.content).length), 0);
            if (totalBytes > 4 * 1024 * 1024) throw new Error('本轮文本文件总大小不能超过 4MB，请减少文件数量或拆分后上传');
            setAgentFiles((old)=>[
                    ...old,
                    ...parsed
                ].slice(0, 8));
            setAgentRefs((old)=>[
                    ...old,
                    ...parsed.map((file) => chatFileToCreativeReference(file, uid))
                ].slice(0, 16));
            const notices = documents.length > room ? ['最多同时分析 8 个文件'] : [];
            const truncated = parsed.filter((file)=>file.truncated).map((file)=>file.name);
            if (truncated.length === 1) notices.push(`${truncated[0]} 内容较长，只取得了前面的部分`);
            else if (truncated.length > 1) notices.push(`${truncated.length} 个文件内容较长，只取得了前面的部分`);
            if (notices.length) notify(notices.join('；'));
        } catch (error) {
            notify(error instanceof Error ? error.message : '读取附件失败');
        }
    }
    async function pasteClipboardImages(target) {
        try {
            if (!navigator.clipboard?.read) throw new Error('当前浏览器不支持一键读取剪贴板，请在参考图区按 Ctrl+V');
            const clipboardItems = await navigator.clipboard.read();
            const files = [];
            for (const item of clipboardItems){
                const type = item.types.find((value)=>value.startsWith('image/'));
                if (!type) continue;
                const blob = await item.getType(type);
                files.push(new File([
                    blob
                ], `clipboard-${Date.now()}-${files.length + 1}.${type.includes('jpeg') ? 'jpg' : type.includes('webp') ? 'webp' : 'png'}`, {
                    type
                }));
            }
            if (!files.length) throw new Error('剪贴板里没有图片');
            await addReferences(files, target);
            notify(`已从剪贴板添加 ${files.length} 张参考图`);
        } catch (error) {
            notify(error instanceof Error ? error.message : '读取剪贴板失败');
        }
    }
    async function loginAdmin(e) {
        e.preventDefault();
        setAdminBusy(true);
        try {
            const res = await fetch('/api/admin/login', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    password: adminPassword
                })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || '登录失败');
            setAdminPassword('');
            await refreshAdmin();
            notify('管理员已登录');
        } catch (error) {
            notify(error instanceof Error ? error.message : '登录失败');
        } finally{
            setAdminBusy(false);
        }
    }
    async function logoutAdmin() {
        await fetch('/api/admin/logout', {
            method: 'POST'
        }).catch(()=>undefined);
        await refreshAdmin();
        notify('已退出管理模式');
    }
    function invalidateProviderConnectionRequest() {
        providerConnectionRequestRef.current += 1;
        setProviderTestResult('');
        setProviderTestSucceeded(false);
        setProviderTestBusy(false);
        setProviderBusy(false);
    }
    function setProviderForm(update: Parameters<typeof setProviderFormState>[0]) {
        invalidateProviderConnectionRequest();
        setProviderFormState(update);
    }
    function closeProviderEditor() {
        invalidateProviderConnectionRequest();
        setProviderEditor(false);
        setProviderEditId(null);
        if (!state.providers.length) setProviderSetupDismissed(true);
    }
    function openAddProvider() {
        setProviderEditId(null);
        setProviderTestResult('');
        setJimengLogin({ status: 'idle', installed: false, version: '', verificationUri: '', userCode: '', deviceCode: '', message: '', error: '', account: null, accountCheckedAt: '', accountError: '' });
        setProviderForm(emptyProviderForm());
        setProviderEditor(true);
    }
    function openEditProvider(provider) {
        setProviderEditId(provider.id);
        setProviderTestResult('');
        setJimengLogin({ status: 'idle', installed: false, version: '', verificationUri: '', userCode: '', deviceCode: '', message: '', error: '', account: null, accountCheckedAt: '', accountError: '' });
        setProviderForm({
            name: provider.name,
            type: provider.type,
            platform: provider.platform || (provider.type === 'google-gemini' ? 'google-gemini' : 'custom'),
            baseUrl: provider.baseUrl,
            apiKey: '',
            modelsPath: provider.modelsPath || '/models',
            chatPath: provider.chatPath || '/chat/completions',
            imageGenerationPath: provider.imageGenerationPath || '/images/generations',
            imageEditPath: provider.imageEditPath || '/images/edits',
            imageUpscalePath: provider.imageUpscalePath || provider.imageEditPath || '/images/edits',
            imageUpscaleStatusPath: provider.imageUpscaleStatusPath || '',
            responsesPath: normalizeResponsesPath(provider.platform || 'custom', provider.responsesPath || defaultResponsesPath(provider.platform || 'custom')),
            creativeTaskProtocol: provider.creativeTaskProtocol || '',
            videoTransport: provider.videoTransport || '',
            videoBaseUrl: provider.videoBaseUrl || '',
            videoTaskPath: provider.videoTaskPath || '/v1/tasks',
            videoTaskStatusPath: provider.videoTaskStatusPath || '/v1/tasks/{id}',
            videoGenerationPath: provider.videoGenerationPath || '/v1/videos',
            videoModelsPath: provider.videoModelsPath || '/v1/models',
            videoPricingPath: provider.videoPricingPath || '/v1/pricing',
            videoApiKey: '',
            jimengCliPath: provider.jimengCliPath || '',
            authHeader: provider.authHeader || 'Authorization',
            authPrefix: provider.authPrefix ?? 'Bearer '
        });
        setProviderEditor(true);
    }
    async function saveVideoTaskLocally(task) {
        try {
            const updatedTask = await saveVideoTaskLocallyRequest(task.id);
            setVideoTasks((old)=>old.map((item)=>item.id === task.id ? updatedTask : item));
            void refreshVideoTasks(videoPage);
            notify('已再次保存视频');
        } catch (error) {
            notify(error instanceof Error ? error.message : '再次保存视频失败');
        }
    }
    function openManualModelDialog(provider) {
        setManualModelProvider(provider);
        setManualModelForm({ rawId: '', displayName: '', kind: 'auto', audioTask: '' });
    }
    function applyProviderPreset(platform) {
        const preset = getProviderPreset(platform);
        const existingCount = state.providers.filter((provider)=>provider.platform === platform && provider.id !== providerEditId).length;
        const suggestedName = existingCount ? `${preset.short} ${existingCount + 1}` : preset.short;
        setProviderTestResult('');
        setProviderForm((old)=>({
                ...old,
                type: preset.type,
                platform,
                baseUrl: preset.needsBaseUrl ? old.platform === platform ? old.baseUrl : '' : preset.baseUrl,
                responsesPath: defaultResponsesPath(platform),
                creativeTaskProtocol: preset.creativeTaskProtocol || (platform === old.platform ? old.creativeTaskProtocol : ''),
                videoTransport: preset.videoTransport || (platform === 'custom' ? old.videoTransport : ''),
                videoBaseUrl: preset.videoBaseUrl || (platform === 'custom' ? old.videoBaseUrl : ''),
                videoTaskPath: preset.videoTaskPath || old.videoTaskPath || '/v1/tasks',
                videoTaskStatusPath: preset.videoTaskStatusPath || old.videoTaskStatusPath || '/v1/tasks/{id}',
                videoGenerationPath: preset.videoGenerationPath || old.videoGenerationPath || '/v1/videos',
                videoModelsPath: preset.videoModelsPath || old.videoModelsPath || '/v1/models',
                videoPricingPath: preset.videoPricingPath || old.videoPricingPath || '/v1/pricing',
                name: providerEditId ? old.name : suggestedName
            }));
    }
    async function testProvider(requestVersion = ++providerConnectionRequestRef.current, form = { ...providerForm }, editId = providerEditId) {
        const localCli = form.videoTransport === 'jimeng-cli';
        if ((!form.baseUrl.trim() && !localCli) || (!form.apiKey.trim() && !editId && !localCli)) return notify('请先填写服务地址和访问密钥');
        setProviderTestBusy(true);
        setProviderTestResult('');
        setProviderTestSucceeded(false);
        try {
            const res = await fetch('/api/providers/test', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    ...form,
                    providerId: editId
                })
            });
            const data = await res.json();
            if (requestVersion !== providerConnectionRequestRef.current) return false;
            if (!res.ok) {
                const status = Number(data.providerStatus || 0);
                const hint = form.platform === 'agnes' && status === 401 ? '（HTTP 401：Agnes 已拒绝本次 Key；请确认国内 .cn Key 配套 https://api.agnes-ai.cn/v1，国际 .com Key 配套 https://apihub.agnes-ai.com/v1，Key 只填 sk- 开头内容，不要填 Bearer）' : '';
                throw new Error(`${data.error || '连接测试失败'}${hint}`);
            }
            const names = Array.isArray(data.sample) ? data.sample.map((m)=>m.id).slice(0, 4).join('、') : '';
            setProviderTestResult(data.message || `${data.verified === false ? '配置就绪' : '连接成功'}，发现 ${data.count} 个模型${names ? `：${names}${data.count > 4 ? '…' : ''}` : ''}`);
            setProviderTestSucceeded(true);
            return true;
        } catch (error) {
            if (requestVersion !== providerConnectionRequestRef.current) return false;
            setProviderTestResult(`连接失败：${error instanceof Error ? error.message : '请求失败'}`);
            setProviderTestSucceeded(false);
            return false;
        } finally{
            if (requestVersion === providerConnectionRequestRef.current) setProviderTestBusy(false);
        }
    }
    async function jimengLoginAction(action) {
        if (!providerEditId) return notify('请先保存即梦 CLI 服务配置，再开始登录');
        setJimengLogin((old) => ({ ...old, status: action === 'check' ? 'checking' : action === 'inspect' ? 'inspecting' : action === 'account' || action === 'refresh-account' ? 'accounting' : 'starting', error: '', accountError: '' }));
        try {
            const res = await fetch('/api/video/jimeng/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ providerId: providerEditId, action, deviceCode: jimengLogin.deviceCode }) });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || '即梦 CLI 操作失败');
            setJimengLogin((old) => ({ ...old, ...data, status: data.status || (action === 'inspect' ? data.installed ? 'ready' : 'failed' : action === 'account' || action === 'refresh-account' ? data.authorized ? 'authorized' : 'idle' : old.status), error: data.error || '' }));
            if (data.error) notify(data.error);
        } catch (error) {
            const message = error instanceof Error ? error.message : '即梦 CLI 操作失败';
            setJimengLogin((old) => ({ ...old, status: 'failed', error: message }));
            notify(message);
        }
    }
    async function saveProvider(e) {
        e.preventDefault();
        const form = { ...providerForm };
        const editId = providerEditId;
        const localCli = form.videoTransport === 'jimeng-cli';
        if (!form.baseUrl.trim() && !localCli) return notify('请填写服务商提供的 API 地址');
        if (!editId && !form.apiKey.trim() && !localCli) return notify('请填写访问密钥');
        const requestVersion = ++providerConnectionRequestRef.current;
        setProviderBusy(true);
        try {
            const connected = await testProvider(requestVersion, form, editId);
            if (!connected || requestVersion !== providerConnectionRequestRef.current) return;
            const res = await fetch(editId ? `/api/providers/${editId}` : '/api/providers', {
                method: editId ? 'PATCH' : 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(form)
            });
            const data = await applyReturnedState(res);
            if (requestVersion !== providerConnectionRequestRef.current) return;
            const id = editId || data.id;
            setProviderEditor(false);
            setProviderEditId(null);
            setProviderTestResult('');
            notify(editId ? '连接已更新，正在重新读取模型' : '连接已保存，正在读取模型');
            await syncProvider(id, requestVersion);
        } catch (error) {
            if (requestVersion === providerConnectionRequestRef.current) notify(error instanceof Error ? error.message : '保存失败');
        } finally{
            if (requestVersion === providerConnectionRequestRef.current) setProviderBusy(false);
        }
    }
    async function syncProvider(id, requestVersion?: number) {
        const syncRequestVersion = ++providerSyncRequestRef.current;
        setSyncingId(id);
        try {
            const previousIds = new Set(state.models.filter((model)=>model.providerId === id).map((model)=>model.rawId || model.id));
            const res = await fetch(`/api/providers/${id}/sync`, {
                method: 'POST'
            });
            const data = await applyReturnedState(res);
            if (requestVersion !== undefined && requestVersion !== providerConnectionRequestRef.current) return;
            const syncedModels = data.state?.models?.filter((model)=>model.providerId === id) || [];
            const newCount = syncedModels.filter((model)=>!previousIds.has(model.rawId || model.id)).length;
            const enabledCount = syncedModels.filter((model)=>model.enabled && model.published).length;
            notify(`读取完成：${data.count} 个模型${newCount ? `，新增 ${newCount} 个` : ''}，已启用 ${enabledCount} 个。`);
            setModelProviderFilter(id);
            setModelSearch('');
            setModelKindFilter('all');
            setModelQuickFilter('all');
            setExpandedModelProviders(new Set([id]));
            setModelProviderGroupExpansion({ filterKey: '', overrides: new Map() });
            setSection('models');
        } catch (error) {
            if (requestVersion !== undefined && requestVersion !== providerConnectionRequestRef.current) return;
            notify(error instanceof Error ? error.message : '读取模型失败');
            await refreshState();
        } finally{
            if (syncRequestVersion === providerSyncRequestRef.current) setSyncingId(null);
        }
    }
    async function addManualModel(event) {
        event.preventDefault();
        if (!manualModelProvider || !manualModelForm.rawId.trim()) return notify('请填写模型 ID');
        setManualModelBusy(true);
        try {
            const providerId = manualModelProvider.id;
            const res = await fetch(`/api/providers/${providerId}/models`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    rawId: manualModelForm.rawId.trim(),
                    displayName: manualModelForm.displayName.trim(),
                    kind: manualModelForm.kind,
                    audioTask: manualModelForm.audioTask
                })
            });
            const data = await applyReturnedState(res);
            setManualModelProvider(null);
            setModelProviderFilter(providerId);
            setExpandedModelProviders((current)=>new Set([...current, providerId]));
            setModelProviderGroupExpansion({ filterKey: '', overrides: new Map() });
            setSection('models');
            notify(`已登记模型 ${data.model?.displayName || manualModelForm.rawId.trim()}，默认未启用`);
        } catch (error) {
            notify(error instanceof Error ? error.message : '登记模型失败');
        } finally{
            setManualModelBusy(false);
        }
    }
    function toggleModelProviderGroup(providerId) {
        setModelProviderGroupExpansion((current)=>toggleModelLibraryGroupExpansion(current, providerId, modelGroupFilters, expandedModelProviders));
    }
    async function toggleProviderModelLibrary(provider) {
        try {
            const res = await fetch(`/api/providers/${provider.id}`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    modelLibraryEnabled: !isProviderModelLibraryEnabled(provider)
                })
            });
            await applyReturnedState(res);
            notify(isProviderModelLibraryEnabled(provider) ? '已从模型库隐藏该服务商' : '已将该服务商加入模型库');
        } catch (error) {
            notify(error instanceof Error ? error.message : '更新服务商模型库状态失败');
        }
    }
    function askDeleteProvider(id) {
        setConfirmState({
            title: '删除接口服务？',
            text: '该服务下同步的模型也会一起移除。此操作不会影响本地创作记录。',
            danger: true,
            confirmText: '删除服务',
            action: async ()=>{
                const res = await fetch(`/api/providers/${id}`, {
                    method: 'DELETE'
                });
                await applyReturnedState(res);
                notify('接口服务已删除');
            }
        });
    }
    async function patchModel(model, patch) {
        try {
            const res = await fetch(`/api/models/${model.id}`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(patch)
            });
            return await applyReturnedState(res);
        } catch (error) {
            notify(error instanceof Error ? error.message : '更新模型失败');
            return null;
        }
    }
    async function setModelKind(model, kind) {
        if (model.kind === kind) return;
        if (modelKindBusyRef.current.has(model.id)) return;
        modelKindBusyRef.current.add(model.id);
        setModelKindBusy(new Set(modelKindBusyRef.current));
        try {
            const data = await patchModel(model, {
                kind
            });
            if (data?.state) {
                const saved = data.state.models?.find((item) => item.id === model.id);
                notify(`已归类为${modelKindLabel(saved?.kind || kind)}`);
            }
        } finally {
            modelKindBusyRef.current.delete(model.id);
            setModelKindBusy(new Set(modelKindBusyRef.current));
        }
    }
    async function patchSettings(patch) {
        try {
            const res = await fetch('/api/settings', {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(patch)
            });
            await applyReturnedState(res);
        } catch (error) {
            notify(error instanceof Error ? error.message : '保存默认模型失败');
        }
    }
    async function toggleModelUse(model) {
        if (model.kind === 'unknown') return notify('先把这个模型标记为“对话、图片、视频、配音或三维模型”');
        const nextUse = !(model.enabled && model.published);
        const data = await patchModel(model, {
            enabled: nextUse,
            published: nextUse
        });
        if (!data?.state || !nextUse) return;
        const nextState = data.state;
        if (model.kind === 'chat' && !isInternalIntentModel(model) && !nextState.settings.agentModelId) await patchSettings({
            agentModelId: model.id
        });
        if (model.kind === 'image' && model.capabilities.includes('generate') && !nextState.settings.defaultImageModelId) await patchSettings({
            defaultImageModelId: model.id
        });
        if (model.kind === 'video' && !nextState.settings.defaultVideoModelId) await patchSettings({
            defaultVideoModelId: model.id
        });
    }
    function askBulkModelState(enabled) {
        const ids = visibleModels.filter((model)=>model.kind !== 'unknown' && (model.enabled && model.published) !== enabled).map((model)=>model.id);
        if (!ids.length) return notify(enabled ? '当前筛选中没有可启用的模型' : '当前筛选中没有已启用的模型');
        const skipped = bulkModelCounts.unclassified;
        setConfirmState({
            title: `${enabled ? '启用' : '停用'}当前筛选中的模型？`,
            text: `将${enabled ? '启用' : '停用'} ${ids.length} 个模型${skipped ? `，跳过 ${skipped} 个未分类模型` : ''}。操作范围包括当前搜索、服务商、快捷筛选和分类结果。`,
            danger: !enabled,
            confirmText: enabled ? `启用 ${ids.length} 个模型` : `停用 ${ids.length} 个模型`,
            action: async ()=>{
                setBulkModelBusy(true);
                try {
                    const res = await fetch('/api/models/bulk-state', {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ ids, enabled })
                    });
                    const result = await applyReturnedState(res);
                    if (enabled && result.state) {
                        if (!result.state.settings.agentModelId) {
                            const model = visibleModels.find((item)=>ids.includes(item.id) && item.kind === 'chat' && !isInternalIntentModel(item));
                            if (model) await patchSettings({ agentModelId: model.id });
                        }
                        if (!result.state.settings.defaultImageModelId) {
                            const model = visibleModels.find((item)=>ids.includes(item.id) && item.kind === 'image' && item.capabilities.includes('generate'));
                            if (model) await patchSettings({ defaultImageModelId: model.id });
                        }
                        if (!result.state.settings.defaultVideoModelId) {
                            const model = visibleModels.find((item)=>ids.includes(item.id) && item.kind === 'video');
                            if (model) await patchSettings({ defaultVideoModelId: model.id });
                        }
                    }
                    notify(`已${enabled ? '启用' : '停用'} ${ids.length} 个模型${skipped ? `，跳过 ${skipped} 个未分类模型` : ''}`);
                } catch (error) {
                    notify(error instanceof Error ? error.message : '批量更新模型失败');
                } finally {
                    setBulkModelBusy(false);
                }
            }
        });
    }
    function askDeleteManualModel(model) {
        setConfirmState({
            title: '删除手动登记模型？',
            text: `将从模型库移除“${model.displayName || model.rawId}”，不会影响服务商 Key 或其他创作记录。`,
            danger: true,
            confirmText: '删除模型',
            action: async ()=>{
                const res = await fetch(`/api/models/${model.id}`, {
                    method: 'DELETE'
                });
                await applyReturnedState(res);
                notify('手动登记模型已删除');
            }
        });
    }
    async function persistReferenceImages(references) {
        const normalized = (references || []).map((reference, index)=>normalizeCreativeReference(reference, index)).filter(Boolean);
        const source = normalized.map((reference, index)=>({
            reference,
            index,
            dataUrl: reference.kind !== 'text' ? String(reference.url || '') : ''
        })).filter((entry)=>entry.reference.kind === 'text' || (entry.dataUrl && (/^data:(?:image|video)\//i.test(entry.dataUrl) || /^https?:\/\//i.test(entry.dataUrl) || entry.dataUrl.startsWith('/api/storage/file?') || entry.dataUrl.startsWith('/api/storage/video?')))).slice(0, 16);
        if (!source.length) return [];
        const textRecords = source.filter((entry)=>entry.reference.kind === 'text').map((entry)=>({
            id: entry.reference.id,
            kind: 'text',
            name: entry.reference.name,
            text: entry.reference.text || '',
            mimeType: entry.reference.mimeType
        }));
        const mediaSource = source.filter((entry)=>entry.reference.kind !== 'text');
        if (!mediaSource.length) return textRecords;
        try {
            const data = await storeImages(mediaSource.filter((entry)=>entry.reference.kind === 'image').map((entry)=>({ url: entry.dataUrl })));
            const imageSource = mediaSource.filter((entry)=>entry.reference.kind === 'image');
            if (data.ok && Array.isArray(data.images)) return [
                ...textRecords,
                ...mediaSource.map((entry)=>({
                    id: entry.reference.id,
                    kind: entry.reference.kind,
                    name: entry.reference.name,
                    url: entry.reference.kind === 'image'
                        ? (typeof data.images[imageSource.indexOf(entry)]?.url === 'string' ? data.images[imageSource.indexOf(entry)].url : entry.dataUrl)
                        : entry.dataUrl,
                    mimeType: entry.reference.mimeType
                }))
            ];
        } catch  {}
        return [
            ...textRecords,
            ...mediaSource.map((entry)=>({ id: entry.reference.id, kind: entry.reference.kind, name: entry.reference.name, url: entry.dataUrl, mimeType: entry.reference.mimeType }))
        ];
    }
    async function persistHistoryImage(image) {
        if (!image?.url || (!image.url.startsWith('data:image/') && !/^https?:\/\//i.test(image.url))) return image;
        try {
            const data = await storeImages([image]);
            const saved = data.images?.[0];
            return data.ok && typeof saved?.url === 'string' ? {
                ...image,
                ...saved
            } : image;
        } catch {
            return image;
        }
    }
    async function normalizeGalleryForBackup(items) {
        const normalized = [];
        for (const item of items) {
            const next = await persistHistoryImage(item);
            const references = Array.isArray(item.references) ? await Promise.all(item.references.map(async (reference)=>{
                const stored = await persistHistoryImage({ url: reference.url });
                return {
                    ...reference,
                    url: stored.url
                };
            })) : [];
            const compareReference = item.compareReferenceUrl ? await persistHistoryImage({ url: item.compareReferenceUrl }) : null;
            normalized.push({
                ...item,
                url: next.url,
                references: references.length ? references : item.references,
                compareReferenceUrl: references[0]?.url || compareReference?.url || item.compareReferenceUrl,
                compareReferenceName: references[0]?.name || item.compareReferenceName
            });
        }
        return normalized;
    }
    async function recordImages(images, meta, editorTaskId, editorImageIndexes, recoveryTaskId) {
        const storedImages = await Promise.all(images.map(async (image)=>{
            return persistHistoryImage(image);
        }));
        const now = Date.now();
        const items = buildGalleryItems(
            storedImages.map((image)=>({
                url: image.url,
                localFileName: image.localFileName,
                creativeReview: image.creativeReview,
                revisedPrompt: image.revisedPrompt,
                thoughtSummary: image.thoughtSummary,
                layerSet: image.layerSet
            })),
            {
                ...meta,
                projectId: meta.projectId || readWorkspaceContext().creativeProjectId
            },
            {
                createdAt: now,
                createId: (_image, index)=>editorTaskId ? editorTaskGalleryItemId(editorTaskId, editorImageIndexes?.[index] ?? index) : recoveryTaskId ? acceptedGenerationGalleryItemId(recoveryTaskId, index) : uid('img'),
                includeCompareReference: true
            }
        );
        await assetRepository.saveGallery(items);
        const itemIds = new Set(items.map((item)=>item.id));
        setGallery((old)=>[...items, ...old.filter((item)=>!itemIds.has(item.id))]);
        registerHistorySuccess(items, sectionRef.current === 'generate' || (meta.source === 'agent' && sectionRef.current === 'agent'));
        void saveImagesToLocalDirectory(storedImages);
        return items;
    }
    function patchGenerateTask(id, patch) {
        setGenerateTasks((old)=>old.map((task)=>task.id === id ? {
                    ...task,
                    ...patch
                } : task));
    }
    function appendGenerateTaskItems(id, items) {
        if (!items.length) return;
        setGenerateTasks((old)=>old.map((task)=>task.id === id ? {
                    ...task,
                    items: [
                        ...task.items,
                        ...items
                    ],
                    itemIds: [
                        ...task.itemIds || task.items.map((item)=>item.id),
                        ...items.map((item)=>item.id)
                    ]
                } : task));
    }
    function editorStateFromTask(task) {
        const source = findEditorTaskSource(task, gallery);
        return source ? restoreEditorTaskState(task, source, availableEditModels.map((model)=>model.id)) : null;
    }
    function restoreGenerateTask(task) {
        const request = task.request;
        if (!request) return notify('这轮任务没有保存完整参数，无法恢复');
        if (isEditorImageTask(task)) {
            const restoredEditor = editorStateFromTask(task);
            if (!restoredEditor) return notify('原图已不在本机图库，无法恢复局部编辑参数。');
            setEditorMaskOpen(false);
            setEditor(restoredEditor);
            setSection('generate');
            if (request.maskOmitted) return notify('任务结果仍可恢复，但原蒙版未能随任务保存；请重新绘制编辑范围后再提交。');
            if (request.moveGuideOmitted) return notify('旧任务的移动引导图未能随任务保存；请在局部编辑器中重新确认并应用移动范围后再提交。');
            if (request.moveSourceMaskOmitted) return notify('任务结果仍可恢复，但移动原位置范围未能随任务保存；请重新确认移动范围后再提交。');
            notify('已恢复局部编辑参数；不会自动重新提交。');
            return;
        }
        if (request.angle) {
            setAngleReference(request.references?.[0] || null);
            setAngleCameraSeed(request.angle);
            setAngleNoteSeed(request.angleNote || '');
            setAngleCameraStartSeed(null);
            setAngleResults(task.items || []);
            setSection('angle');
            notify(request.referencesOmitted ? '视角参数已恢复，但参考图较大未能随任务保存，请重新添加参考图' : request.angle.viewpoint?.version === 2 ? '已恢复这一轮的视角与光影参数' : '旧版参数无法换算相对视角，已回到原图机位');
            return;
        }
        dismissGenerateDraftReferencesNotice();
        setGeneratePrompt(task.prompt === 'Upscale this image' ? '' : task.prompt);
        setGeneratePromptBeforeOptimization(null);
        const restoringUpscale = task.mode === 'upscale';
        if (restoringUpscale) {
            setGenerateWorkflow('upscale');
            setGenerateUpscaleModelId(request.modelId && availableUpscaleModels.some((model)=>model.id === request.modelId) ? request.modelId : 'auto');
        } else {
            setGenerateWorkflow('generate');
            setGenerateModelId(request.modelId && availableGenerationModels.some((model)=>model.id === request.modelId) ? request.modelId : 'auto');
        }
        setRatio(request.ratio || '1:1');
        setCustomRatioWidth(Math.max(1, Math.round(request.customRatioWidth || 16)));
        setCustomRatioHeight(Math.max(1, Math.round(request.customRatioHeight || 9)));
        setSizeMode(request.sizeMode || 'system');
        setSizeTier(request.sizeTier || '1k');
        setCount(Math.max(1, Math.min(8, request.count || task.expectedCount || 1)));
        setQuality(request.quality || '自动');
        setCustomWidth(Math.max(1, Math.round(request.customWidth || 1024)));
        setCustomHeight(Math.max(1, Math.round(request.customHeight || 1024)));
        setOutputFormat(request.outputFormat || 'png');
        setBackgroundMode(request.backgroundMode || 'auto');
        setGenerateUpscaleScale(request.upscaleScale || 2);
        setGenerateUpscaleTarget(request.upscaleTarget || 'auto');
        setGenerateUpscaleSeed(Number.isFinite(request.upscaleSeed) ? request.upscaleSeed : 42);
        setGenerateUpscaleColorCorrection(request.upscaleColorCorrection || 'wavelet');
        setGenerateUpscaleAlgorithm(request.upscaleAlgorithm || 'lanczos');
        if (request.upscaleOutputFormat === 'png' || request.upscaleOutputFormat === 'jpg' || request.upscaleOutputFormat === 'bmp') setGenerateUpscaleOutputFormat(request.upscaleOutputFormat);
        if (typeof request.upscaleOutputQuality === 'number' && request.upscaleOutputQuality >= 30 && request.upscaleOutputQuality <= 100) setGenerateUpscaleOutputQuality(Math.round(request.upscaleOutputQuality));
        setGenerateRefs(request.references || []);
        setGenerateMask(request.mask ? {
            ...request.mask,
            ...(request.moveGuideOmitted ? { legacyMoveTargetsProtected: true } : {})
        } : null);
        setSection('generate');
        notify(request.referencesOmitted ? '参数已恢复，但参考图较大未能随任务保存，请重新添加参考图' : '已恢复这一轮的生图参数');
    }
    function findGenerateTaskForLog(log) {
        const identifiers = new Set([log?.id, log?.taskId].filter(Boolean).map((value) => String(value)));
        if (!identifiers.size) return null;
        return generateTasks.find((task) => identifiers.has(String(task.id)) || identifiers.has(String(task.request?.taskId))) || null;
    }
    function canRestoreGenerationLogContext(log) {
        return Boolean(findGenerateTaskForLog(log)?.request || generationLogComposerDraft(log));
    }
    function restoreGenerationLogContext(log) {
        const localTask = findGenerateTaskForLog(log);
        if (localTask?.request) {
            setSelectedLog(null);
            restoreGenerateTask(localTask);
            return;
        }
        const draft = generationLogComposerDraft(log);
        if (!draft) {
            notify('这条记录暂时没有可直接恢复的完整生图参数，请复制提示词后到对应工作台确认。');
            return;
        }
        dismissGenerateDraftReferencesNotice();
        setGenerateWorkflow('generate');
        setGeneratePrompt(draft.prompt);
        setGeneratePromptBeforeOptimization(null);
        setGenerateModelId(draft.modelId && availableGenerationModels.some((model) => model.id === draft.modelId) ? draft.modelId : 'auto');
        setRatio(ratios.includes(draft.aspectRatio) ? draft.aspectRatio : '自动');
        setCount(draft.count);
        const restoredReferences = normalizeCreativeReferences(draft.references);
        setGenerateRefs(restoredReferences);
        setGenerateMask(null);
        setSection('generate');
        setSelectedLog(null);
        notify(draft.references.length && restoredReferences.length < draft.references.length
            ? '已恢复生图参数，但部分参考素材已不可用；请重新添加后再提交。'
            : restoredReferences.length
                ? '已恢复生图参数和参考图；请检查素材后再提交，不会自动调用模型。'
            : '已恢复生图参数；请检查内容后再提交，不会自动调用模型。');
    }
    async function checkAcceptedGenerateTask(task) {
        if (acceptedGenerationRecoveryRef.current.has(task.id)) return;
        const taskIds = Array.isArray(task.unconfirmedTaskIds) && task.unconfirmedTaskIds.length
            ? task.unconfirmedTaskIds
            : [task.id];
        acceptedGenerationRecoveryRef.current.add(task.id);
        patchGenerateTask(task.id, { checkingAcceptedGeneration: true });
        try {
            const results = await inspectAcceptedGenerationLogs(taskIds, (taskId)=>getGenerationLog(taskId));
            let recoveredCount = 0;
            let resultRecoveryFailed = false;
            const failedRecoveryIds = new Set();
            for (const result of results) {
                if (result.status !== 'success') continue;
                try {
                    const log = result.log;
                    const items = await recordImages(result.imageUrls.map((url, index)=>({ url, layerSet: result.log.imageLayerSets?.[index] || undefined })), {
                        prompt: log.prompt || task.prompt,
                        modelId: log.modelId,
                        modelName: log.modelName,
                        providerName: log.providerName,
                        aspectRatio: log.aspectRatio || task.request?.ratio,
                        outputSize: log.outputSize,
                        outputFormat: task.request?.outputFormat,
                        source: log.source || (task.mode === 'edit' ? 'edit' : 'generate'),
                        references: log.references || task.request?.references,
                        angle: task.request?.angle,
                        angleNote: task.request?.angleNote,
                        annotations: task.request?.mask?.annotations,
                        mask: task.request?.mask?.dataUrl ? task.request.mask : undefined,
                    }, undefined, undefined, result.taskId);
                    appendGenerateTaskItems(task.id, items);
                    setResultItems((old)=>[...items, ...old]);
                    recoveredCount += items.length;
                    if (task.request?.angle && items[0]) {
                        setAngleResults((old)=>[...items, ...old].slice(0, 100));
                        setAngleResultToast(items[0]);
                        setAngleSuppressAutoOpenId(items[0].id);
                    }
                } catch {
                    failedRecoveryIds.add(result.taskId);
                    resultRecoveryFailed = true;
                }
            }
            const projectedResults = results.map((result)=>failedRecoveryIds.has(result.taskId)
                ? { taskId: result.taskId, status: 'unavailable' }
                : result);
            const projection = projectAcceptedGenerationRecovery(
                Math.max(1, Number(task.expectedCount) || 1),
                task.items?.length || 0,
                projectedResults,
            );
            patchGenerateTask(task.id, {
                status: projection.status,
                completedAt: Date.now(),
                providerPossiblyAccepted: projection.providerPossiblyAccepted,
                resultRecoveryRequired: resultRecoveryFailed,
                unconfirmedTaskIds: projection.unconfirmedTaskIds,
                checkingAcceptedGeneration: false,
                error: resultRecoveryFailed
                    ? '原任务结果已找到，但保存到本机图库失败。可再次核对并找回，不会重新调用模型。'
                    : projection.error,
                info: `${task.info || '图片生成'} · ${projection.phase === 'waiting' ? `${projection.unconfirmedTaskIds.length} 项待核对` : projection.phase === 'retryable' ? '已确认可重试剩余项' : '已从原任务记录找回'}`,
            });
            if (recoveredCount) notify(`已从原任务记录找回 ${recoveredCount} 张图片。`);
            else if (projection.phase === 'waiting') notify(`仍有 ${projection.unconfirmedTaskIds.length} 项等待服务端确认，没有重新提交。`);
            else notify('原任务已确认结束；现在可重试未完成的图片。');
            void refreshGenerationLogs();
        } catch (error) {
            patchGenerateTask(task.id, {
                status: 'error',
                providerPossiblyAccepted: true,
                checkingAcceptedGeneration: false,
                error: error instanceof Error ? `无法读取服务端任务记录：${error.message}` : '无法读取服务端任务记录；没有重新提交。',
                info: `${task.info || '图片生成'} · 状态待核对`,
            });
            notify('当前无法读取原任务记录；没有重新提交图片模型，请稍后再核对。');
        } finally {
            acceptedGenerationRecoveryRef.current.delete(task.id);
        }
    }
    async function retryGenerateTask(task) {
        if (isEditorImageTask(task)) return retryEditorTask(task);
        if (isGenerateRetryBlocked(task)) return checkAcceptedGenerateTask(task);
        const request = task.request;
        if (!request) return notify('这轮任务没有保存完整参数，无法重试');
        if (request.referencesOmitted) return notify('这轮任务的参考图过大未保存，请先点击“恢复参数”并重新添加参考图');
        const remainingCount = task.mode === 'generate' || task.mode === 'edit' ? Math.max(1, task.expectedCount - task.items.length) : 1;
        const retryRequest = {
            ...request,
            count: remainingCount,
            references: [
                ...request.references
            ],
            mask: request.mask ? {
                ...request.mask
            } : null
        };
        await submitGenerate(undefined, {
            prompt: task.prompt,
            references: retryRequest.references,
            modelId: retryRequest.modelId,
            angle: retryRequest.angle,
            angleStart: retryRequest.angleStart,
            mode: task.mode,
            request: retryRequest
        });
    }
    function retryEditorTask(task) {
        const action = editorTaskAction(task);
        if (action === 'recover-result' || action === 'check-record') {
            const controller = new AbortController();
            void recoverEditorTask(task, controller);
            notify(action === 'recover-result'
                ? '正在从原任务记录找回结果，不会再次调用图片模型。'
                : '正在重新读取原任务记录，不会再次调用图片模型。');
            return;
        }
        const request = task.request || {};
        if (request.maskOmitted || request.moveGuideOmitted || request.moveSourceMaskOmitted) {
            restoreGenerateTask(task);
            return;
        }
        const currentEditor = editorStateFromTask(task);
        if (!currentEditor) return notify('原图已不在本机图库，无法安全重试这轮局部编辑。');
        const completedCount = Math.max(task.items?.length || 0, task.itemIds?.length || 0);
        const remainingCount = Math.max(1, Math.min(8, task.expectedCount - completedCount));
        const retryEditor = { ...currentEditor, count: remainingCount };
        const taskId = uid('edit-task');
        const taskDraft = buildEditorTaskDraft(retryEditor, taskId, Date.now());
        setGenerateTasks((old)=>[taskDraft, ...old]);
        setGenerateClock(Date.now());
        void processEditorTask(retryEditor, taskId);
        notify('已按原局部编辑参数重新提交；本次结果会作为新任务记录。');
    }
    const UPSCALE_CANCELLED_MESSAGE = '高清任务已取消。';
    async function cancelGenerateTask(task) {
        if (task.status !== 'pending') return notify('这条任务已经结束，无法停止跟踪');
        if (task.mode !== 'upscale' || !task.upscaleTaskId) return notify('当前只有后台高清放大任务支持停止跟踪');
        try {
            const response = await fetch(`/api/upscale/tasks/${encodeURIComponent(task.upscaleTaskId)}`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    action: 'cancel'
                })
            });
            const data = await response.json().catch(()=>({}));
            if (!response.ok) throw new Error(data.error || '停止跟踪失败');
            patchGenerateTask(task.id, {
                status: 'error',
                cancelled: true,
                completedAt: Date.now(),
                error: UPSCALE_CANCELLED_MESSAGE,
                info: `${task.info || '高清放大'} · 已停止跟踪`
            });
            notify('已停止跟踪这条高清任务；服务商可能仍在生成，可在创作记录里重试。');
        } catch (error) {
            notify(error instanceof Error ? error.message : '停止跟踪失败');
        }
    }
    async function submitGenerate(e, overrides) {
        e?.preventDefault();
        const savedRequest = overrides?.request;
        const isAngleGeneration = Boolean(savedRequest?.angle || overrides?.angle);
        const submittedAngleOutput = savedRequest?.angleOutput || overrides?.angleOutput;
        const rawSubmittedPrompt = overrides?.prompt.trim() || generatePrompt.trim();
        const availableSubmittedRefs = savedRequest ? [
            ...savedRequest.references
        ] : overrides ? [
            ...overrides.references
        ] : [
            ...generateRefs
        ];
        const naturalReferenceReplacement = replaceNaturalReferenceLabels(rawSubmittedPrompt, availableSubmittedRefs);
        const referenceSelection = selectCreativeReferences(naturalReferenceReplacement.value, availableSubmittedRefs);
        if (referenceSelection.invalidNumbers.length) return notify(`引用编号无效：${referenceSelection.invalidNumbers.map((number)=>`@${number}`).join('、')}，请重新选择引用`);
        const submittedRefs = referenceSelection.references;
        const submittedPrompt = appendTextReferenceContext(naturalReferenceReplacement.value, submittedRefs);
        if (submittedRefs.some((reference)=>reference.kind === 'video')) return notify('图片生成不能接收视频引用；请移除视频，或切换到视频工作台。');
        const submittedImageRefs = submittedRefs.filter((reference)=>reference.kind === 'image' && creativeReferenceUrl(reference));
        const submittedUpscaleMode = !isAngleGeneration && (savedRequest ? overrides?.mode === 'upscale' : generateUpscaleMode);
        const hasLocalEditMask = !isAngleGeneration && Boolean((savedRequest ? savedRequest.mask?.dataUrl : generateMask?.dataUrl) && submittedImageRefs.length === 1);
        const submittedImageModelOptions = isAngleGeneration || hasLocalEditMask
            ? availableEditModels
            : submittedImageRefs.length ? availableReferenceGenerationModels : availableGenerationModels;
        const requestedModelId = savedRequest?.modelId || overrides?.modelId || (submittedUpscaleMode ? generateUpscaleModelId : generateModelId);
        const submittedModelId = requestedModelId;
        const submittedModel = submittedModelId !== 'auto' ? (submittedUpscaleMode ? availableUpscaleModels.find((model)=>model.id === submittedModelId) : submittedImageModelOptions.find((model)=>model.id === submittedModelId)) : submittedUpscaleMode ? selectedUpscaleModel : selectAutomaticModel(submittedImageModelOptions, state.settings.defaultProviderId, state.settings.defaultImageModelId);
        const moveSourceMaskDataUrl = !isAngleGeneration && submittedImageRefs.length === 1
            ? (savedRequest ? savedRequest.mask?.moveSourceMaskDataUrl : generateMask?.moveSourceMaskDataUrl) || ''
            : '';
        const submittedImageReferenceUrls = submittedImageRefs.map((reference)=>creativeReferenceUrl(reference)).filter(Boolean);
        const submittedSizeMode = savedRequest?.sizeMode || sizeMode;
        const submittedCustomWidth = savedRequest?.customWidth || customWidth;
        const submittedCustomHeight = savedRequest?.customHeight || customHeight;
        if (submittedRefs.some((reference)=>reference.pending)) return notify('参考图正在准备，请稍候片刻再提交');
        if (!submittedUpscaleMode && !submittedPrompt) return notify('先描述你想生成什么');
        if (!submittedUpscaleMode && !isAngleGeneration && submittedSizeMode === 'custom' && (submittedCustomWidth < 1 || submittedCustomHeight < 1)) return notify('请输入有效的自定义宽高');
        const hasAvailableModel = submittedUpscaleMode ? availableUpscaleModels.length > 0 : submittedImageModelOptions.length > 0;
        if (!hasAvailableModel) return notify(submittedUpscaleMode ? '还没有可用的超分模型，请先到模型库启用模型' : hasLocalEditMask ? '还没有支持局部编辑的图片模型，请先到模型库启用带“修改”能力的图片模型' : submittedImageRefs.length ? '还没有支持参考图生成的图片模型，请先到模型库启用带“参考图”能力的模型' : '还没有可用图片模型，请先到模型库启用模型');
        if (!submittedUpscaleMode && requestedModelId !== 'auto' && !submittedImageModelOptions.some((model)=>model.id === requestedModelId)) {
            const operationLabel = hasLocalEditMask || isAngleGeneration ? '改图' : submittedImageRefs.length ? '参考图生成' : '生图';
            return notify(`当前选择的图片模型不支持${operationLabel}，请切换到支持该操作的模型或选择自动。`);
        }
        const taskId = uid('generate-task');
        const taskPrompt = submittedPrompt || 'Upscale this image';
        const taskRefs = submittedRefs;
        const taskReferenceBytes = submittedImageReferenceUrls.reduce((total, reference)=>total + reference.length, 0) + (isAngleGeneration ? 0 : (savedRequest ? savedRequest.mask?.dataUrl.length || 0 : generateMask?.dataUrl.length || 0) + moveSourceMaskDataUrl.length);
        if (taskReferenceBytes > 7000000) return notify('参考图和局部编辑范围总大小过大，已停止提交；请减少图片数量或重新上传后再试');
        if (submittedUpscaleMode && (submittedRefs.some((reference)=>reference.kind !== 'image') || submittedImageRefs.length !== 1)) return notify('本地超分需要恰好 1 张图片引用，文本或视频不能用于超分');
        const taskMode = savedRequest ? overrides?.mode || (submittedUpscaleMode ? 'upscale' : submittedImageRefs.length ? 'edit' : 'generate') : submittedUpscaleMode ? 'upscale' : submittedImageRefs.length ? 'edit' : 'generate';
        const taskCount = savedRequest ? Math.max(1, Math.min(8, savedRequest.count || 1)) : submittedUpscaleMode || isAngleGeneration ? 1 : count;
        const taskModelId = submittedModelId;
        const taskModel = submittedModel;
        const requestedRatio = isAngleGeneration ? submittedAngleOutput?.aspectRatio || '自动' : savedRequest?.ratio || ratio;
        const autoReferenceSize = requestedRatio === '自动' && submittedImageRefs.length >= 1 && (isAngleGeneration || submittedImageRefs.length === 1) ? (isAngleGeneration ? null : generateAutoReferenceSize) || await loadImageDimensions(creativeReferenceUrl(submittedImageRefs[0])).catch(()=>null) : null;
        const taskRatio = requestedRatio === '自动' && autoReferenceSize ? exactRatioFromDimensions(autoReferenceSize.width, autoReferenceSize.height) : requestedRatio;
        const taskCustomRatioWidth = savedRequest?.customRatioWidth || customRatioWidth;
        const taskCustomRatioHeight = savedRequest?.customRatioHeight || customRatioHeight;
        const taskSizeMode = isAngleGeneration ? 'custom' : savedRequest?.sizeMode || sizeMode;
        const taskSizeTier = isAngleGeneration ? '1k' : savedRequest?.sizeTier || sizeTier;
        const taskCustomWidth = isAngleGeneration ? submittedAngleOutput?.width || 1280 : savedRequest?.customWidth || customWidth;
        const taskCustomHeight = isAngleGeneration ? submittedAngleOutput?.height || 1280 : savedRequest?.customHeight || customHeight;
        const taskQuality = isAngleGeneration ? '自动' : savedRequest?.quality || quality;
        const taskOutputFormat = isAngleGeneration ? 'png' : savedRequest?.outputFormat || outputFormat;
        const taskBackgroundMode = isAngleGeneration ? 'auto' : savedRequest?.backgroundMode || backgroundMode;
        const taskMaskAsset = isAngleGeneration ? null : savedRequest ? savedRequest.mask : generateMask;
        const taskMask = taskMaskAsset?.dataUrl;
        const taskUpscaleScale = savedRequest?.upscaleScale || generateUpscaleScale;
        const taskUpscaleTarget = savedRequest?.upscaleTarget || generateUpscaleTarget;
        const taskUpscaleSeed = savedRequest?.upscaleSeed ?? generateUpscaleSeed;
        const taskUpscaleColorCorrection = savedRequest?.upscaleColorCorrection || generateUpscaleColorCorrection;
        const taskUpscaleAlgorithm = savedRequest?.upscaleAlgorithm || generateUpscaleAlgorithm;
        const taskUpscaleOutputFormat = savedRequest?.upscaleOutputFormat || generateUpscaleOutputFormat;
        const taskUpscaleOutputQuality = savedRequest?.upscaleOutputQuality || generateUpscaleOutputQuality;
        const taskRequest = savedRequest ? {
            ...savedRequest,
            modelId: taskModelId,
            ratio: taskRatio,
            customRatioWidth: taskCustomRatioWidth,
            customRatioHeight: taskCustomRatioHeight,
            sizeMode: taskSizeMode,
            sizeTier: taskSizeTier,
            count: taskCount,
            quality: taskQuality,
            customWidth: taskCustomWidth,
            customHeight: taskCustomHeight,
            outputFormat: taskOutputFormat,
            backgroundMode: taskBackgroundMode,
            upscaleScale: taskUpscaleScale,
            upscaleTarget: taskUpscaleTarget,
            upscaleSeed: taskUpscaleSeed,
            upscaleColorCorrection: taskUpscaleColorCorrection,
            upscaleAlgorithm: taskUpscaleAlgorithm,
            upscaleOutputFormat: taskUpscaleOutputFormat,
            upscaleOutputQuality: taskUpscaleOutputQuality,
            references: taskRefs,
            sourceImageId: submittedUpscaleMode ? taskRefs[0]?.id : undefined,
            mask: isAngleGeneration ? null : savedRequest.mask ? {
                ...savedRequest.mask
            } : null,
            angle: savedRequest.angle,
            angleStart: savedRequest.angleStart,
            angleNote: savedRequest.angleNote,
            angleGuide: savedRequest.angleGuide,
            angleOutput: savedRequest.angleOutput
        } : {
            modelId: taskModelId,
            ratio: taskRatio,
            customRatioWidth: taskCustomRatioWidth,
            customRatioHeight: taskCustomRatioHeight,
            sizeMode: taskSizeMode,
            sizeTier: taskSizeTier,
            count: taskCount,
            quality: taskQuality,
            customWidth: taskCustomWidth,
            customHeight: taskCustomHeight,
            outputFormat: taskOutputFormat,
            backgroundMode: taskBackgroundMode,
            upscaleScale: taskUpscaleScale,
            upscaleTarget: taskUpscaleTarget,
            upscaleSeed: taskUpscaleSeed,
            upscaleColorCorrection: taskUpscaleColorCorrection,
            upscaleAlgorithm: taskUpscaleAlgorithm,
            upscaleOutputFormat: taskUpscaleOutputFormat,
            upscaleOutputQuality: taskUpscaleOutputQuality,
            references: taskRefs,
            sourceImageId: submittedUpscaleMode ? taskRefs[0]?.id : undefined,
            mask: isAngleGeneration ? null : generateMask ? {
                ...generateMask
            } : null,
            angle: overrides?.angle,
            angleStart: overrides?.angleStart,
            angleNote: overrides?.angleNote,
            angleGuide: overrides?.angleGuide,
            angleOutput: overrides?.angleOutput
        };
        const preferenceContext = taskMode === 'upscale' ? 'upscale' : submittedImageRefs.length ? 'edit' : 'generate';
        const manualImageModel = taskModelId !== 'auto' ? activeProviderModels.find((model)=>model.id === taskModelId) : undefined;
        const recordImagePreference = (actualModelId)=>{
            if (isAngleGeneration) return;
            const actualModel = actualModelId ? state.models.find((model)=>model.id === actualModelId) : undefined;
            const usedModel = manualImageModel || actualModel;
            recordModelCall({
                context: preferenceContext,
                mode: manualImageModel ? 'manual' : 'auto',
                providerId: usedModel?.providerId,
                modelId: usedModel?.id,
                params: {
                    ratio: taskRatio,
                    customRatioWidth: taskCustomRatioWidth,
                    customRatioHeight: taskCustomRatioHeight,
                    sizeMode: taskSizeMode,
                    sizeTier: taskSizeTier,
                    count: taskCount,
                    quality: taskQuality,
                    customWidth: taskCustomWidth,
                    customHeight: taskCustomHeight,
                    outputFormat: taskOutputFormat,
                    backgroundMode: taskBackgroundMode,
                    upscaleScale: taskUpscaleScale,
                    upscaleTarget: taskUpscaleTarget,
                    upscaleSeed: taskUpscaleSeed,
                    upscaleColorCorrection: taskUpscaleColorCorrection,
                    upscaleAlgorithm: taskUpscaleAlgorithm
                }
            });
        };
        const requestStartedAt = performance.now();
        let imageSubmissionStarted = false;
        let imageResponseParsed = false;
        let imageResponseHasImages = false;
        primeTaskSound();
        setGenerateTasks((old)=>[
                {
                    id: taskId,
                    status: 'pending',
                    mode: taskMode,
                    prompt: taskPrompt,
                    expectedCount: taskCount,
                    startedAt: Date.now(),
                    info: `${taskModel?.displayName || '自动模型'} · ${taskMode === 'upscale' ? '图片超分' : taskMode === 'edit' ? '参考图生成' : '文本生成'}`,
                    items: [],
                    itemIds: [],
                    request: taskRequest
                },
                ...old
            ]);
        setGenerateClock(Date.now());
        setLastGenerateInfo('');
        try {
            const referenceRecords = await persistReferenceImages(taskRefs);
            if (taskMode === 'upscale') {
                if (!submittedImageRefs.length) throw new Error('SeedVR2-7B 是图片超分模型，请先添加一张图片引用，再点击生成。');
                const sourceSize = await loadImageDimensions(creativeReferenceUrl(submittedImageRefs[0]));
                 const targetSize = upscaleTargetDimensions(sourceSize, taskUpscaleScale, taskModel, taskUpscaleTarget);
                 const cloudUpscale = isCloudUpscaleModel(taskModel);
                 const taskCloudOutputFormat = cloudUpscale && taskModel?.outputFormats?.includes(taskUpscaleOutputFormat) ? taskUpscaleOutputFormat : undefined;
                const upscaleRes = await fetch('/api/upscale', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        taskId,
                        prompt: taskPrompt,
                        model: taskModelId === 'auto' ? taskModel?.id : taskModelId,
                        reference: creativeReferenceUrl(submittedImageRefs[0]),
                        sourceImageId: taskRefs[0].id,
                         referenceImages: referenceRecords,
                         scale: taskUpscaleScale,
                         ...(cloudUpscale ? {
                            ...(taskCloudOutputFormat ? { outputFormat: taskCloudOutputFormat } : {}),
                            ...(taskCloudOutputFormat === 'jpg' ? { outputQuality: taskUpscaleOutputQuality } : {})
                        } : {
                            size: `${targetSize.width}x${targetSize.height}`,
                            seed: taskUpscaleSeed,
                            colorCorrection: taskUpscaleColorCorrection,
                            resizeMethod: taskUpscaleAlgorithm
                        })
                    })
                });
                let upscaleData = await upscaleRes.json();
                if (!upscaleRes.ok) throw new Error(upscaleData.error || '图片超分失败');
                if (upscaleData.taskId) patchGenerateTask(taskId, { upscaleTaskId: upscaleData.taskId, info: `${upscaleData.model?.name || '高清放大'} · 后台处理中` });
                if (upscaleData.taskId && (upscaleData.status === 'queued' || upscaleData.status === 'processing')) upscaleData = await waitForUpscaleTask(upscaleData.taskId, upscaleData);
                recordImagePreference(upscaleData.model?.id);
                const durationMs = Math.round(performance.now() - requestStartedAt);
                const items = await recordImages(upscaleData.images || [], {
                    prompt: taskPrompt,
                    modelId: upscaleData.model?.id,
                    modelName: upscaleData.model?.name,
                    providerName: upscaleData.model?.provider,
                    aspectRatio: '自动',
                    outputSize: `${taskUpscaleScale}× 超分`,
                    outputFormat: taskCloudOutputFormat ? taskCloudOutputFormat === 'jpg' ? 'jpeg' : taskCloudOutputFormat : 'png',
                    generationMs: durationMs,
                    source: 'upscale',
                    parentId: upscaleData.sourceImageId || taskRefs[0].id,
                    sourceImageId: upscaleData.sourceImageId || taskRefs[0].id,
                    upscaleProvider: upscaleData.model?.provider,
                    upscaleModel: upscaleData.model?.id,
                    upscaleScale: taskUpscaleScale,
                    upscaleOutputFormat: taskCloudOutputFormat,
                    upscaleOutputQuality: taskCloudOutputFormat === 'jpg' ? taskUpscaleOutputQuality : undefined,
                     upscaleTaskId: upscaleData.taskId,
                     references: referenceRecords,
                     annotations: taskMaskAsset?.annotations,
                     mask: taskMaskAsset?.dataUrl ? { dataUrl: taskMaskAsset.dataUrl, feather: Math.max(0, Math.min(48, Math.round(Number(taskMaskAsset.feather) || 0))), annotations: taskMaskAsset.annotations, ...(taskMaskAsset.sourceImageDataUrl ? { sourceImageDataUrl: taskMaskAsset.sourceImageDataUrl } : {}), ...(taskMaskAsset.moveSourceMaskDataUrl ? { moveSourceMaskDataUrl: taskMaskAsset.moveSourceMaskDataUrl } : {}) } : undefined
                });
                const info = `${upscaleData.model?.name || '超分模型'} · ${taskUpscaleScale}× · 图片超分 · ${(durationMs / 1000).toFixed(1)}s · ${items.length} 张`;
                setResultItems((old)=>[
                        ...items,
                        ...old
                    ]);
                patchGenerateTask(taskId, {
                    status: 'success',
                    completedAt: Date.now(),
                    info,
                    items
                });
                void refreshGenerationLogs();
                setLastGenerateInfo(info);
                return;
            }
            const requestRatio = taskSizeMode === 'custom' ? '自定义' : taskRatio;
            const presetSize = presetDimensions(taskRatio, taskSizeTier, customRatioWidth, customRatioHeight);
            const requestWidth = taskSizeMode === 'system' && taskRatio !== '自动' ? presetSize.width : taskSizeMode === 'custom' ? taskCustomWidth : 0;
            const requestHeight = taskSizeMode === 'system' && taskRatio !== '自动' ? presetSize.height : taskSizeMode === 'custom' ? taskCustomHeight : 0;
            const outputSize = requestWidth && requestHeight ? `${requestWidth}×${requestHeight}` : `${taskSizeTier.toUpperCase()} · 自动比例`;
            if (taskCount > 1) {
                let completedCount = 0;
                let failedCount = 0;
                let transparentFailures = 0;
                let resolvedModelName = taskModel?.displayName || '图片模型';
                const failures = [];
                const unconfirmedTaskIds = [];
                const runs = Array.from({
                    length: taskCount
                }, (_, index)=>(async ()=>{
                        const childTaskId = `${taskId}-${index + 1}`;
                        const childStartedAt = performance.now();
                        let childResponseParsed = false;
                        let childResponseHasImages = false;
                        try {
                            const childRes = await fetch('/api/generate', {
                                method: 'POST',
                                headers: {
                                    'Content-Type': 'application/json'
                                },
                                body: JSON.stringify({
                                    taskId: childTaskId,
                                    imageOperation: taskMask || isAngleGeneration ? 'edit' : submittedImageRefs.length ? 'auto' : 'generate',
                                    prompt: taskPrompt,
                                    model: taskModelId,
                                    aspectRatio: requestRatio,
                                    resolution: taskSizeTier.toUpperCase(),
                                    sizeMode: taskSizeMode,
                                    count: 1,
                                    width: requestWidth,
                                    height: requestHeight,
                                    quality: taskQuality,
                                    fidelity: isAngleGeneration ? 'low' : 'high',
                                    outputFormat: taskBackgroundMode === 'local-transparent' ? 'png' : taskOutputFormat,
                                     background: taskBackgroundMode === 'api-transparent' ? 'transparent' : taskBackgroundMode === 'opaque' ? 'opaque' : undefined,
                                     mask: taskMask,
                                     moveSourceMask: moveSourceMaskDataUrl || undefined,
                                      references: submittedImageReferenceUrls,
                                    referenceImages: referenceRecords,
                                    camera: isAngleGeneration ? taskRequest.angle : undefined,
                                    cameraStart: isAngleGeneration ? taskRequest.angleStart : undefined,
                                    angleNote: isAngleGeneration ? taskRequest.angleNote : undefined,
                                    angleGuide: isAngleGeneration ? taskRequest.angleGuide : undefined
                                })
                            });
                            const childData = await childRes.json();
                            childResponseParsed = true;
                            childResponseHasImages = Array.isArray(childData.images) && childData.images.length > 0;
                            if (isProviderAcceptanceResponse(childRes.status, childData)) {
                                unconfirmedTaskIds.push(childTaskId);
                                patchGenerateTask(taskId, {
                                    providerPossiblyAccepted: true,
                                    unconfirmedTaskIds: [...unconfirmedTaskIds],
                                    info: `${resolvedModelName} · ${unconfirmedTaskIds.length} 张状态待核对`,
                                });
                                void refreshGenerationLogs();
                                return;
                            }
                            if (!childRes.ok) throw new Error(childData.error || `第 ${index + 1} 张生成失败`);
                            recordImagePreference(childData.model?.id);
                            let returnedImages = childData.images || [];
                            if (!returnedImages.length) {
                                unconfirmedTaskIds.push(childTaskId);
                                patchGenerateTask(taskId, {
                                    providerPossiblyAccepted: true,
                                    unconfirmedTaskIds: [...unconfirmedTaskIds],
                                    info: `${resolvedModelName} · ${unconfirmedTaskIds.length} 张结果待核对`,
                                });
                                void refreshGenerationLogs();
                                return;
                            }
                            if (taskBackgroundMode === 'local-transparent') {
                                let failuresForImage = 0;
                                returnedImages = await Promise.all(returnedImages.map(async (image)=>{
                                    try {
                                        return await makeWhiteBackgroundTransparent(image);
                                    } catch  {
                                        failuresForImage++;
                                        return image;
                                    }
                                }));
                                transparentFailures += failuresForImage;
                            }
                            const durationMs = Math.round(performance.now() - childStartedAt);
                            const actualOutputFormat = taskBackgroundMode === 'local-transparent' ? 'png' : taskOutputFormat;
                            const items = await recordImages(returnedImages, {
                                prompt: taskPrompt,
                                modelId: childData.model?.id,
                                modelName: childData.model?.name,
                                providerName: childData.model?.provider,
                                aspectRatio: requestRatio,
                                outputSize,
                                outputFormat: actualOutputFormat,
                                generationMs: durationMs,
                                source: submittedImageRefs.length ? 'edit' : 'generate',
                                 references: referenceRecords,
                                 angle: taskRequest.angle,
                  annotations: taskMaskAsset?.annotations,
                  mask: taskMaskAsset?.dataUrl ? { dataUrl: taskMaskAsset.dataUrl, feather: Math.max(0, Math.min(48, Math.round(Number(taskMaskAsset.feather) || 0))), annotations: taskMaskAsset.annotations, ...(taskMaskAsset.sourceImageDataUrl ? { sourceImageDataUrl: taskMaskAsset.sourceImageDataUrl } : {}), ...(taskMaskAsset.moveSourceMaskDataUrl ? { moveSourceMaskDataUrl: taskMaskAsset.moveSourceMaskDataUrl } : {}) } : undefined
                            });
                            completedCount += items.length;
                            resolvedModelName = childData.model?.name || resolvedModelName;
                            appendGenerateTaskItems(taskId, items);
                            setResultItems((old)=>[
                                    ...items,
                                    ...old
                                ]);
                            patchGenerateTask(taskId, {
                                info: `${resolvedModelName} · 已返回 ${completedCount}/${taskCount} 张`
                            });
                            void refreshGenerationLogs();
                        } catch (error) {
                            if (!childResponseParsed || childResponseHasImages) {
                                unconfirmedTaskIds.push(childTaskId);
                                patchGenerateTask(taskId, {
                                    providerPossiblyAccepted: true,
                                    unconfirmedTaskIds: [...unconfirmedTaskIds],
                                    info: `${resolvedModelName} · ${unconfirmedTaskIds.length} 张状态待核对`,
                                });
                                void refreshGenerationLogs();
                                return;
                            }
                            failedCount += 1;
                            failures.push(`第 ${index + 1} 张：${error instanceof Error ? error.message : '生成失败'}`);
                            registerGenerationFailure();
                            void refreshGenerationLogs();
                        }
                    })());
                void refreshGenerationLogs();
                await Promise.all(runs);
                const durationMs = Math.round(performance.now() - requestStartedAt);
                const info = `${resolvedModelName} · ${outputSize || '自动分辨率'} · ${submittedImageRefs.length ? '参考图生成' : '文本生成'} · ${(durationMs / 1000).toFixed(1)}s · ${completedCount}/${taskCount} 张已返回${failedCount ? `，${failedCount} 张失败` : ''}${unconfirmedTaskIds.length ? `，${unconfirmedTaskIds.length} 张待核对` : ''}`;
                const errorMessage = failures.length ? failures.join('；') : undefined;
                patchGenerateTask(taskId, {
                    status: failedCount || unconfirmedTaskIds.length ? 'error' : 'success',
                    completedAt: Date.now(),
                    info,
                    error: unconfirmedTaskIds.length ? '部分请求已被服务端接收，结果待核对；确认前不会开放重试。' : errorMessage,
                    providerPossiblyAccepted: unconfirmedTaskIds.length > 0,
                    unconfirmedTaskIds: [...unconfirmedTaskIds],
                });
                if (transparentFailures) notify(`${transparentFailures} 张图片受到跨域限制，已保留原背景；可改用“API 透明”`);
                if (failedCount) notify(`本轮已返回 ${completedCount} 张，${failedCount} 张失败`);
                setLastGenerateInfo(info);
                void refreshGenerationLogs();
                return;
            }
            imageSubmissionStarted = true;
            const res = await fetch('/api/generate', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    taskId,
                    imageOperation: taskMask || isAngleGeneration ? 'edit' : submittedImageRefs.length ? 'auto' : 'generate',
                    prompt: taskPrompt,
                    model: taskModelId,
                    aspectRatio: requestRatio,
                    resolution: taskSizeTier.toUpperCase(),
                    sizeMode: taskSizeMode,
                    count: taskCount,
                    width: requestWidth,
                    height: requestHeight,
                    quality: taskQuality,
                    fidelity: isAngleGeneration ? 'low' : 'high',
                    outputFormat: taskBackgroundMode === 'local-transparent' ? 'png' : taskOutputFormat,
                    background: taskBackgroundMode === 'api-transparent' ? 'transparent' : taskBackgroundMode === 'opaque' ? 'opaque' : undefined,
                    mask: taskMask,
                    moveSourceMask: moveSourceMaskDataUrl || undefined,
                    references: submittedImageReferenceUrls,
                    referenceImages: referenceRecords,
                    camera: isAngleGeneration ? taskRequest.angle : undefined,
                    cameraStart: isAngleGeneration ? taskRequest.angleStart : undefined,
                    angleNote: isAngleGeneration ? taskRequest.angleNote : undefined,
                    angleGuide: isAngleGeneration ? taskRequest.angleGuide : undefined
                })
            });
            const data = await res.json();
            imageResponseParsed = true;
            imageResponseHasImages = Array.isArray(data.images) && data.images.length > 0;
            if (isProviderAcceptanceResponse(res.status, data)) {
                const message = data.message || '服务商可能已接收任务，图片结果尚未确认。';
                patchGenerateTask(taskId, {
                    status: 'error',
                    completedAt: Date.now(),
                    providerPossiblyAccepted: true,
                    unconfirmedTaskIds: [taskId],
                    error: message,
                    info: `${taskModel?.displayName || '图片模型'} · 服务商状态待核对`,
                });
                void refreshGenerationLogs();
                notify('服务商可能已接收这次生成；结果确认前不会重提。请在任务卡中核对记录。');
                return;
            }
            if (!res.ok) throw new Error(data.error || '生成失败');
            recordImagePreference(data.model?.id);
            const durationMs = Math.round(performance.now() - requestStartedAt);
            let returnedImages = data.images || [];
            if (!returnedImages.length) {
                patchGenerateTask(taskId, {
                    status: 'error',
                    completedAt: Date.now(),
                    providerPossiblyAccepted: true,
                    unconfirmedTaskIds: [taskId],
                    error: '服务端没有返回可用图片，原请求状态需要核对后才能重试。',
                    info: `${taskModel?.displayName || '图片模型'} · 结果待核对`,
                });
                void refreshGenerationLogs();
                notify('服务端没有返回图片；已保留原任务，请先核对记录，避免重复提交。');
                return;
            }
            if (taskBackgroundMode === 'local-transparent') {
                let failures = 0;
                returnedImages = await Promise.all(returnedImages.map(async (image)=>{
                    try {
                        return await makeWhiteBackgroundTransparent(image);
                    } catch  {
                        failures++;
                        return image;
                    }
                }));
                if (failures) notify(`${failures} 张图片受跨域限制，已保留原背景；可改用“API 透明”`);
            }
            const actualOutputFormat = taskBackgroundMode === 'local-transparent' ? 'png' : taskOutputFormat;
            const items = await recordImages(returnedImages, {
                prompt: taskPrompt,
                modelId: data.model?.id,
                modelName: data.model?.name,
                providerName: data.model?.provider,
                aspectRatio: requestRatio,
                outputSize,
                outputFormat: actualOutputFormat,
                generationMs: durationMs,
                source: submittedImageRefs.length ? 'edit' : 'generate',
                 references: referenceRecords,
                  angle: taskRequest.angle,
                  angleNote: isAngleGeneration ? taskRequest.angleNote : undefined,
                  annotations: taskMaskAsset?.annotations,
                   mask: taskMaskAsset?.dataUrl ? { dataUrl: taskMaskAsset.dataUrl, feather: Math.max(0, Math.min(48, Math.round(Number(taskMaskAsset.feather) || 0))), annotations: taskMaskAsset.annotations, ...(taskMaskAsset.sourceImageDataUrl ? { sourceImageDataUrl: taskMaskAsset.sourceImageDataUrl } : {}), ...(taskMaskAsset.moveSourceMaskDataUrl ? { moveSourceMaskDataUrl: taskMaskAsset.moveSourceMaskDataUrl } : {}) } : undefined
            });
            const info = `${data.model?.name || '图片模型'} · ${outputSize || '自动分辨率'} · ${submittedImageRefs.length ? '参考图生成' : '文本生成'} · ${(durationMs / 1000).toFixed(1)}s · ${items.length} 张`;
            setResultItems((old)=>[
                    ...items,
                    ...old
                ]);
            patchGenerateTask(taskId, {
                status: 'success',
                completedAt: Date.now(),
                info,
                items
            });
            if (isAngleGeneration) {
                setAngleResults(previous => [...items, ...previous].slice(0, 100));
                if (items.length) {
                    setAngleResultToast(items[0]);
                    setAngleSuppressAutoOpenId(items[0].id);
                }
            }
            setLastGenerateInfo(info);
            void refreshGenerationLogs();
        } catch (error) {
            const message = error instanceof Error ? error.message : '生成失败';
            const cancelled = message === UPSCALE_CANCELLED_MESSAGE;
            if (imageSubmissionStarted && !imageResponseParsed) {
                patchGenerateTask(taskId, {
                    status: 'error',
                    completedAt: Date.now(),
                    providerPossiblyAccepted: true,
                    unconfirmedTaskIds: [taskId],
                    error: `未能确认服务端是否完成响应：${message}`,
                    info: `${taskModel?.displayName || '图片模型'} · 状态待核对`,
                });
                void refreshGenerationLogs();
                notify('连接在收到生成结果前中断；已保留原任务，请先核对记录再决定后续操作。');
                return;
            }
            if (imageSubmissionStarted && imageResponseParsed && imageResponseHasImages) {
                patchGenerateTask(taskId, {
                    status: 'error',
                    completedAt: Date.now(),
                    providerPossiblyAccepted: true,
                    resultRecoveryRequired: true,
                    unconfirmedTaskIds: [taskId],
                    error: `服务端已返回图片，但本机归档未完成：${message}`,
                    info: `${taskModel?.displayName || '图片模型'} · 结果待保存`,
                });
                void refreshGenerationLogs();
                notify('图片服务已返回结果，但本机保存未完成。请核对原任务并找回图片，不会再次调用模型。');
                return;
            }
            patchGenerateTask(taskId, {
                status: 'error',
                completedAt: Date.now(),
                error: message,
                ...(cancelled ? { cancelled: true } : {}),
                info: `${taskModel?.displayName || '图片模型'} · ${cancelled ? '已停止跟踪' : '生成失败'}`
            });
            if (!cancelled) registerGenerationFailure();
            void refreshGenerationLogs();
            notify(cancelled ? '已停止跟踪这条高清任务，服务商可能仍在生成。' : message);
        }
    }
    async function submitAngleGeneration(input) {
        setAngleBusy(true);
        setAngleReference(input.reference);
        try {
            await submitGenerate(undefined, {
                prompt: input.prompt,
                references: [
                    input.reference,
                    ...(input.guideReference ? [input.guideReference] : [])
                ],
                modelId: input.camera.modelId,
                angle: input.camera,
                angleStart: input.cameraStart || undefined,
                angleNote: input.note,
                angleGuide: Boolean(input.guideReference),
                angleOutput: input.output
            });
        } finally{
            setAngleBusy(false);
        }
    }
    function openAngleResultFromToast() {
        if (!angleResultToast) return;
        markHistoryImageViewed(angleResultToast);
        setSection('angle');
        setAngleResultOpenRequest(angleResultToast.id);
        setAngleResultToast(null);
    }
    async function prepareAgentMemory(sessionId, context, model, signal) {
        const previous = chatMemoryRef.current.get(sessionId);
        let memory;
        try {
            memory = await prepareConversationMemory(context, previous, async (summary, transcript)=>{
            const response = await fetch('/api/agent/memory', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal,
                body: JSON.stringify({ summary, transcript, model })
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || '整理对话记忆失败，请重试');
            return result.summary;
            }, signal);
        } catch (error) {
            if (signal.aborted) throw error;
            const safePrevious = validConversationMemory(previous, context.filter((message)=>!message.pending));
            console.warn('[Agent] 对话摘要失败，降级为近期消息上下文', error);
            return safePrevious?.summary || '';
        }
        signal.throwIfAborted();
        chatMemoryRef.current.set(sessionId, memory);
        try {
            await persistAgentSession(sessionId, pendingChatMessagesRef.current.get(sessionId) || context);
        } catch (error) {
            chatMemoryRef.current.set(sessionId, previous);
            throw error;
        }
        return memory.summary;
    }
    async function saveAgentMemory(summary) {
        const sessionId = activeChatIdRef.current;
        if (!sessionId || busyChatIdsRef.current.has(sessionId)) throw new Error('请等待当前对话完成');
        const currentMessages = pendingChatMessagesRef.current.get(sessionId) || messages;
        const previous = chatMemoryRef.current.get(sessionId);
        chatMemoryRef.current.set(sessionId, editConversationMemory(currentMessages, summary));
        try {
            await persistAgentSession(sessionId, currentMessages);
        } catch (error) {
            chatMemoryRef.current.set(sessionId, previous);
            throw error;
        }
        notify(summary.trim() ? '对话记忆已保存' : '摘要已清空，最近消息仍会作为上下文');
    }
    async function saveAgentPersona(persona) {
        const sessionId = activeChatIdRef.current;
        const normalized = normalizeConversationPersona(persona);
        agentPersonaRef.current = normalized;
        if (!sessionId) {
            setAgentPersonaDraft(normalized);
            notify(normalized ? '新对话角色设定已保存，发送后生效' : '新对话角色设定已清空');
            return;
        }
        if (busyChatIdsRef.current.has(sessionId)) throw new Error('请等待当前对话完成');
        await queueChatSave(sessionId, async ()=>{
            const current = await conversationRepository.get(sessionId);
            if (!current) throw new Error('当前对话不存在');
            const next = { ...current, persona: normalized, updatedAt: Date.now() };
            await conversationRepository.save(next);
            setChatSessions((old)=>old.map((session)=>session.id === sessionId ? next : session));
        });
        notify(normalized ? '角色设定已保存' : '角色设定已清空');
    }
    function queueChatSave(id, save) {
        return queueSessionMutation(chatSaveQueuesRef.current, id, save);
    }
    function handleAgentModelChange(value, effort?: AgentReasoningEffort) {
        const modelId = normalizeAgentModelId(value);
        const reasoningEffort = reasoningEffortForModel(modelId, availableChatModels, effort ?? (modelId === activeAgentModelId ? agentReasoningEffort : 'auto'));
        const sessionId = activeChatIdRef.current;
        if (!sessionId) {
            setDraftAgentModelId(modelId);
            setDraftAgentReasoningEffort(reasoningEffort);
            return;
        }
        const change = { modelId, reasoningEffort };
        setPendingAgentModelChanges((old)=>new Map(old).set(sessionId, change));
        void queueChatSave(sessionId, async ()=>{
            const saved = await saveSessionAgentModel(conversationRepository, sessionId, modelId, { reasoningEffort });
            if (!saved) return;
            setChatSessions((old)=>old.map((session)=>session.id === sessionId ? { ...session, agentModelId: saved.agentModelId, reasoningEffort: saved.reasoningEffort, updatedAt: saved.updatedAt } : session));
        }).catch(()=>notify('未能保存对话模型')).finally(()=>{
            setPendingAgentModelChanges((old)=>{
                if (old.get(sessionId) !== change) return old;
                const next = new Map(old);
                next.delete(sessionId);
                return next;
            });
        });
    }
    async function handleAgentProjectChange(directory: string | null, sessionId: string | null, draftScope: number) {
        if (activeChatIdRef.current !== sessionId || (!sessionId && agentDraftProjectScope.current !== draftScope)) {
            notify('对话已切换，未更改工作项目。可从当前输入框重新选择。');
            return;
        }
        if (!sessionId) {
            setDraftAgentProject(directory);
            return;
        }
        const change = { directory };
        setPendingAgentProjects((old)=>new Map(old).set(sessionId, change));
        try {
            await queueChatSave(sessionId, async ()=>{
                const saved = await saveSessionAgentProject(conversationRepository, sessionId, directory);
                if (!saved) throw new Error('对话尚未保存，无法切换项目，请重试。');
                setChatSessions((old)=>old.map((session)=>session.id === sessionId ? { ...session, projectDirectory: saved.projectDirectory, updatedAt: saved.updatedAt } : session));
            });
        } finally {
            setPendingAgentProjects((old)=>{
                if (old.get(sessionId) !== change) return old;
                const next = new Map(old);
                next.delete(sessionId);
                return next;
            });
        }
    }
    async function persistAgentSession(
        id,
        nextMessages,
        initialModelId = 'auto',
        initialProject = null,
        initialReasoningEffort?: AgentReasoningEffort,
        mergeLatestMessages?: (latest: ChatHistoryMessage[], persisted: ChatHistoryMessage[]) => ChatHistoryMessage[],
    ) {
        const suppliedMessages = normalizeAssistantImageSources(nextMessages.filter((message)=>!message.pending || message.assistantRun?.runId).map(({ pending: _pending, activity: _activity, ...message })=>message));
        if (!suppliedMessages.length) return;
        const now = Date.now();
        const existing = chatSessions.find((session)=>session.id === id);
        await queueChatSave(id, async ()=>{
            const persisted = await conversationRepository.get(id);
            const latestMessages = pendingChatMessagesRef.current.get(id) || suppliedMessages;
            const sourceMessages = mergeLatestMessages
                ? mergeLatestMessages(latestMessages, persisted?.messages || [])
                : nextMessages;
            const storedMessages = normalizeAssistantImageSources(sourceMessages.filter((message)=>!message.pending || message.assistantRun?.runId).map(({ pending: _pending, activity: _activity, ...message })=>message));
            if (!storedMessages.length) return;
            if (mergeLatestMessages) {
                pendingChatMessagesRef.current.set(id, sourceMessages);
                if (activeChatIdRef.current === id) setMessages(sourceMessages);
            }
            const firstUser = storedMessages.find((message)=>message.role === 'user')?.content.trim() || '新对话';
            const session = {
                id,
                projectId: existing?.projectId || readWorkspaceContext().creativeProjectId,
                title: existing?.title || firstUser.slice(0, 30),
                createdAt: existing?.createdAt || now,
                updatedAt: now,
                messages: storedMessages,
                persona: id === activeChatIdRef.current ? (agentPersonaRef.current || existing?.persona || agentPersonaDraft) : existing?.persona || '',
                memory: validConversationMemory(chatMemoryRef.current.get(id), storedMessages),
                queuedTurns: normalizeAgentQueuedTurns(queuedTurnsBySessionRef.current.get(id))
            };
            const messages = mergeResolvedApprovalOutcomes(storedMessages, persisted?.messages || []);
            const next = { ...session, title: persisted?.title || session.title, createdAt: persisted?.createdAt || session.createdAt, updatedAt: Math.max(now, persisted?.updatedAt || 0), agentModelId: agentModelIdForSessionWrite(persisted, initialModelId), reasoningEffort: reasoningEffortForSessionWrite(persisted, initialReasoningEffort), projectDirectory: agentProjectForSessionWrite(persisted, initialProject), messages, memory: validConversationMemory(chatMemoryRef.current.get(id), messages) };
            await conversationRepository.save(next);
            setChatSessions((old)=>[
                    next,
                    ...old.filter((item)=>item.id !== id)
                ].sort((a, b)=>b.updatedAt - a.updatedAt));
            const inFlight = pendingChatMessagesRef.current.get(id);
            if (persisted && inFlight) {
                pendingChatMessagesRef.current.set(id, mergeResolvedApprovalOutcomes(inFlight, persisted.messages));
            }
            if (activeChatIdRef.current === id && persisted) {
                setMessages((current)=>mergeResolvedApprovalOutcomes(current, persisted.messages));
            }
        });
    }
    function setChatBusy(id, busy) {
        const next = new Set(busyChatIdsRef.current);
        if (busy) next.add(id);
        else next.delete(id);
        busyChatIdsRef.current = next;
        setBusyChatIds([
            ...next
        ]);
    }
    function setQueuedTurns(sessionId, queue) {
        const normalized = normalizeAgentQueuedTurns(queue);
        if (normalized.length) queuedTurnsBySessionRef.current.set(sessionId, normalized);
        else queuedTurnsBySessionRef.current.delete(sessionId);
        setQueuedTurnCounts((current) => ({ ...current, [sessionId]: normalized.length }));
    }
    function queuedTurnsForSession(sessionId) {
        return normalizeAgentQueuedTurns(queuedTurnsBySessionRef.current.get(sessionId));
    }
    function recordAcceptedAgentRunGuidance(sessionId, request, guidanceInput) {
        const guidance = {
            id: uid('msg'),
            runId: request.runId,
            queueItemId: guidanceInput.queueItemId || uid('guidance'),
            content: guidanceInput.content,
            projectDirectory: guidanceInput.projectDirectory,
            assistantMessageId: guidanceInput.assistantMessageId || request.pendingId,
        };
        const currentMessages = pendingChatMessagesRef.current.get(sessionId)
            || (activeChatIdRef.current === sessionId ? messages : chatSessions.find((session)=>session.id === sessionId)?.messages)
            || [];
        const updatedMessages = appendAgentRunGuidanceMessage(currentMessages, guidance);
        pendingChatMessagesRef.current.set(sessionId, updatedMessages);
        if (activeChatIdRef.current === sessionId) setMessages(updatedMessages);
        if (guidanceInput.removeQueuedItem) {
            setQueuedTurns(sessionId, removeQueuedAgentTurn(queuedTurnsForSession(sessionId), guidance.queueItemId));
        }
        const mergeLatest = (latest: ChatHistoryMessage[], persisted: ChatHistoryMessage[]) =>
            mergeAcceptedAgentRunGuidanceHistory(latest, persisted, guidance);
        void persistAgentSession(sessionId, updatedMessages, 'auto', guidance.projectDirectory, undefined, mergeLatest)
            .catch(()=>notify('引导已接受并保留在当前页面，但历史保存失败；请勿重复发送。'));
    }
    async function editQueuedAgentTurn(itemId, action) {
        const sessionId = activeChatIdRef.current;
        if (!sessionId || queueGuidanceRef.current.has(sessionId) || queuedGuidanceSubmissionRef.current.hasSession(sessionId)
            || (queuedDrainRef.current.has(sessionId) && !agentRequestsRef.current.get(sessionId)?.submitted)) return false;
        const previous = queuedTurnsForSession(sessionId);
        if (!previous.some((turn) => turn.id === itemId)) return false;
        const wasRunning = agentRequestsRef.current.has(sessionId);
        queueGuidanceRef.current.add(sessionId);
        setQueuedTurns(sessionId, editAgentQueue(previous, itemId, action));
        try {
            await persistAgentSession(sessionId, pendingChatMessagesRef.current.get(sessionId) || messages);
            return true;
        } catch {
            const added = queuedTurnsForSession(sessionId).filter((turn) => !previous.some((item) => item.id === turn.id));
            setQueuedTurns(sessionId, [...previous, ...added]);
            notify('未能保存排队修改，请重试');
            return false;
        } finally {
            queueGuidanceRef.current.delete(sessionId);
            if (wasRunning && !agentRequestsRef.current.has(sessionId)) void startNextQueuedAgentTurn(sessionId);
        }
    }
    function queuedTurnUnavailable(turn) {
        if (agentMessageSelectionActive) return '请先退出消息选择';
        if (!activeAgentBusy) return;
        const running = agentRequestsRef.current.get(activeChatId);
        if ((turn.projectDirectory ?? null) !== (running?.projectDirectory ?? null)) return '这条消息与当前任务使用不同项目，将按原项目继续排队';
        if (turn.references.length || turn.files.length || turn.task || turn.skillId || turn.followUp || turn.content.length > 8000) {
            return '当前任务只接受纯文本引导，这条消息会继续排队';
        }
        if (!['running', 'waiting_for_input'].includes(activeAssistantRunStatus?.state)) return '当前任务暂不能接收引导';
    }
    async function sendQueuedAgentTurn(itemId) {
        const sessionId = activeChatIdRef.current;
        if (!sessionId || queueGuidanceRef.current.has(sessionId)) return;
        const turn = queuedTurnsForSession(sessionId).find((item) => item.id === itemId);
        if (!turn || queuedTurnUnavailable(turn)) return;
        const request = agentRequestsRef.current.get(sessionId);
        if (!request) {
            if (activeAgentBusy) return notify('当前任务已结束，引导未发送');
            return startNextQueuedAgentTurn(sessionId, itemId);
        }
        if (!request.managed || !request.accepted) return notify('当前任务还未准备好接收引导');
        if ((turn.projectDirectory ?? null) !== (request.projectDirectory ?? null)) return notify('项目不同，这条消息将按原项目继续排队');
        const tracker = queuedGuidanceSubmissionRef.current;
        if (!tracker.begin(sessionId, itemId)) return;
        const status = request.runStatus;
        try {
            if (status?.state === 'waiting_for_input' && status.inputRequest?.questionId) {
                await submitActiveAssistantGuidance(request.runId, status.inputRequest.questionId, turn.content, {
                    queueItemId: itemId,
                    projectDirectory: turn.projectDirectory,
                    removeQueuedItem: true,
                    submissionTracked: true,
                });
            } else {
                await sendAssistantRunGuidance(request.runId, '', turn.content, { steerItemId: itemId });
                recordAcceptedAgentRunGuidance(sessionId, request, {
                    queueItemId: itemId,
                    content: turn.content,
                    projectDirectory: turn.projectDirectory,
                    assistantMessageId: request.pendingId,
                    removeQueuedItem: true,
                });
            }
            notify('引导已加入历史消息并交给当前任务');
        } catch (error) {
            notify(error instanceof Error ? error.message : '引导提交失败');
        } finally {
            tracker.finish(sessionId, itemId);
            if (!agentRequestsRef.current.has(sessionId) && !tracker.hasSession(sessionId) && !queueGuidanceRef.current.has(sessionId)) {
                void startNextQueuedAgentTurn(sessionId);
            }
        }
    }
    // A run reattached during boot still drains with the current model catalog.
    useEffect(()=>{
        queuedAgentSenderRef.current = loadingState ? null : sendAgent;
    });
    useEffect(()=>{
        if (!loadingState && activeChatId) void startNextQueuedAgentTurn(activeChatId);
    }, [loadingState, activeChatId]);
    async function startNextQueuedAgentTurn(sessionId, itemId) {
        if (!queuedAgentSenderRef.current || agentRequestsRef.current.has(sessionId) || queuedDrainRef.current.has(sessionId)
            || queueGuidanceRef.current.has(sessionId) || queuedGuidanceSubmissionRef.current.hasSession(sessionId)) return;
        if (!queuedTurnsForSession(sessionId).length) return;
        queuedDrainRef.current.add(sessionId);
        let next;
        let started = false;
        try {
            const saved = await queueChatSave(sessionId, () => conversationRepository.get(sessionId));
            const sendQueuedTurn = queuedAgentSenderRef.current;
            if (!saved || !sendQueuedTurn || agentRequestsRef.current.has(sessionId) || queueGuidanceRef.current.has(sessionId)
                || queuedGuidanceSubmissionRef.current.hasSession(sessionId)) return;
            const queue = queuedTurnsForSession(sessionId);
            next = itemId ? queue.find((turn) => turn.id === itemId) : firstQueuedAgentTurn(queue);
            if (!next) return;
            const last = saved.messages.at(-1);
            if (last?.approval || last?.needsInput || last?.assistantRun || (!itemId && (last?.interrupted || (last?.agentError && !hasProjectCommandExit(last.commandSteps))))) return;
            started = await sendQueuedTurn(next.content, next.task, next.references, next.deliverable, next.durationSeconds, next, sessionId, saved.messages) === true;
        } catch (error) {
            notify(error instanceof Error ? error.message : '排队消息启动失败，已保留在队列中');
        } finally {
            queuedDrainRef.current.delete(sessionId);
            if (started && firstQueuedAgentTurn(queuedTurnsForSession(sessionId))) {
                void startNextQueuedAgentTurn(sessionId);
            }
        }
    }
    function isCurrentAgentRequest(sessionId, requestId) {
        return agentRequestsRef.current.get(sessionId)?.requestId === requestId;
    }
    function showAssistantCommandSteps(sessionId, request, commandSteps) {
        if (!isCurrentAgentRequest(sessionId, request.requestId)) return;
        request.commandSteps = commandSteps;
        const current = pendingChatMessagesRef.current.get(sessionId);
        if (!current) return;
        const updated = current.map((message)=>{
            if (message.id !== request.pendingId) return message;
            if (!request.retryVersionId) return { ...message, commandSteps };
            const versions = messageVersionsFor(message).map((version)=>version.id === request.retryVersionId
                ? { ...version, commandSteps }
                : version);
            return applyMessageVersion(message, versions, messageVersionIndex(message), true);
        });
        pendingChatMessagesRef.current.set(sessionId, updated);
        if (activeChatIdRef.current === sessionId) setMessages(updated);
    }
    function appendReattachedAgentReply(sessionId, request, event) {
        if (event.type !== 'delta' || !isCurrentAgentRequest(sessionId, request.requestId)) return;
        request.partialText += String(event.text || '');
        const current = pendingChatMessagesRef.current.get(sessionId);
        if (!current) return;
        const updated = current.map((message)=>{
            if (message.id !== request.pendingId) return message;
            if (request.retryVersionId) {
                const versions = messageVersionsFor(message).map((version)=>version.id === request.retryVersionId ? { ...version, content: request.partialText } : version);
                return { ...applyMessageVersion(message, versions, versions.findIndex((version)=>version.id === request.retryVersionId), true), activity: undefined };
            }
            return { ...message, content: request.partialText, activity: undefined };
        });
        pendingChatMessagesRef.current.set(sessionId, updated);
        if (activeChatIdRef.current === sessionId) setMessages(updated);
    }
    async function completeAgentRequest(sessionId, requestId, request, drainQueue = true) {
        if (!isCurrentAgentRequest(sessionId, requestId)) return;
        agentRequestsRef.current.delete(sessionId);
        setChatBusy(sessionId, false);
        if (activeChatIdRef.current === sessionId) {
            setActiveAssistantRunStatus(request?.runStatus?.state === 'interrupted' ? request.runStatus : null);
        }
        if (drainQueue && !request?.stopped) await startNextQueuedAgentTurn(sessionId);
    }
    function updateAssistantRunStatus(sessionId, request, status) {
        if (!isCurrentAgentRequest(sessionId, request.requestId)) return;
        if (request.runStatus && !shouldAcceptAssistantRunStatus(request.runStatus, status)) return;
        const previousState = request.runStatus?.state;
        request.accepted = true;
        request.runStatus = status;
        if (activeChatIdRef.current === sessionId) {
            setActiveAssistantRunStatus(status.state === 'succeeded' ? null : status);
        }
        const current = pendingChatMessagesRef.current.get(sessionId) || [];
        let activity;
        if (status.state === 'paused' || status.state === 'pausing') {
            activity = { stage: status.state, message: status.state === 'paused' ? '任务已暂停' : '正在安全暂停…' };
        } else if (status.state === 'cancelling') {
            activity = { stage: 'cancelling', message: '正在停止当前任务…' };
        } else if (status.state === 'waiting_for_approval') {
            activity = { stage: 'approval', message: '等待确认，尚未执行这一步' };
        } else if (status.state === 'waiting_for_input') {
            activity = { stage: 'waiting_for_input', message: '等待补充信息…' };
        } else if (status.state === 'running' && ['waiting_for_input', 'paused', 'pausing'].includes(previousState)) {
            activity = { stage: 'answering', message: '任务已继续，正在处理…' };
        }
        if (!activity) return;
        const updated = current.map((message) => {
            if (message.id !== request.pendingId) return message;
            const { agentRunStatus: _previousRunStatus, ...rest } = message;
            return {
                ...rest,
                ...(status.state === 'waiting_for_input' ? { agentRunStatus: status } : {}),
                activity,
                ...(message.pending && ['waiting_for_input', 'paused', 'pausing'].includes(previousState) && status.state === 'running' && !request.partialText
                    ? { content: activity.message } : {})
            };
        });
        pendingChatMessagesRef.current.set(sessionId, updated);
        if (activeChatIdRef.current === sessionId) setMessages(updated);
        if (status.state === 'waiting_for_input' && previousState !== 'waiting_for_input') {
            void persistAgentSession(sessionId, updated).catch(() => undefined);
        }
    }
    async function preserveInterruptedTurn(sessionId, request, error) {
        const retained = retainInterruptedAssistantRun(pendingChatMessagesRef.current.get(sessionId) || [], request, error);
        if (!retained) return false;
        request.runStatus = retained.status;
        pendingChatMessagesRef.current.set(sessionId, retained.messages);
        if (activeChatIdRef.current === sessionId) setMessages(retained.messages);
        await persistAgentSession(sessionId, retained.messages).catch(() => undefined);
        return true;
    }
    function attachManagedAssistantRun(sessionId, sessionMessages) {
        if (agentRequestsRef.current.has(sessionId)) return;
        const pendingMessage = sessionMessages.find((message) => message.role === 'assistant' && message.assistantRun?.runId && message.agentRunStatus?.state !== 'interrupted' && !['failed', 'cancelled', 'succeeded'].includes(message.agentRunStatus?.state));
        const marker = pendingMessage?.assistantRun;
        if (!pendingMessage || !marker?.runId) return;
        const requestId = uid('agent-request');
        const request = {
            requestId, runId: marker.runId, controller: new AbortController(), pendingId: pendingMessage.id,
            retryVersionId: marker.retryVersionId, kind: marker.retryVersionId ? 'retry' : 'send',
            partialText: '', stopped: false, managed: true, submitted: true, accepted: true, projectDirectory: marker.projectDirectory
        };
        agentRequestsRef.current.set(sessionId, request);
        pendingChatMessagesRef.current.set(sessionId, sessionMessages);
        setChatBusy(sessionId, true);
        const stopProgress = pollAgentProgress(marker.runId, {
            signal: request.controller.signal,
            onProgress: (progress)=>{
                if (!isCurrentAgentRequest(sessionId, requestId)) return;
                if (request.partialText || ['paused', 'pausing', 'cancelling'].includes(request.runStatus?.state)) return;
                const current = pendingChatMessagesRef.current.get(sessionId) || sessionMessages;
                const updated = current.map((message)=>message.id === request.pendingId ? {
                    ...message, activity: progress, ...(message.pending ? { content: progress.message } : {})
                } : message);
                pendingChatMessagesRef.current.set(sessionId, updated);
                if (activeChatIdRef.current === sessionId) setMessages(updated);
            }
        });
        void (async () => {
            try {
                const result = await waitForAssistantRun(marker.runId, {
                    signal: request.controller.signal,
                    onRunStatus: (status) => updateAssistantRunStatus(sessionId, request, status),
                    onCommandSteps: (steps) => showAssistantCommandSteps(sessionId, request, steps),
                    onEvent: (event) => appendReattachedAgentReply(sessionId, request, event),
                    onRunConnectionIssue: (message) => { request.connectionIssue = message; }
                });
                if (!isCurrentAgentRequest(sessionId, requestId)) return;
                await reconcileManagedAssistantResult(sessionId, request, result);
            } catch (error) {
                if (!isCurrentAgentRequest(sessionId, requestId)) return;
                const outcome = managedAssistantRunOutcome(error, {
                    userRequestedStop: request.stopped,
                    signalAborted: request.controller.signal.aborted,
                    status: request.runStatus,
                    partialText: request.partialText
                });
                const current = pendingChatMessagesRef.current.get(sessionId) || sessionMessages;
                const settled = current.map((message) => message.id === request.pendingId
                    ? settleManagedAssistantRunMessage(message, outcome)
                    : message);
                pendingChatMessagesRef.current.set(sessionId, settled);
                if (activeChatIdRef.current === sessionId) setMessages(settled);
                await persistAgentSession(sessionId, settled).catch(() => undefined);
                if (outcome.kind === 'failed' || outcome.kind === 'unknown') {
                    notify(outcome.reason || '刷新后无法确认原助手任务状态。');
                }
            } finally {
                stopProgress();
                if (isCurrentAgentRequest(sessionId, requestId)) {
                    await completeAgentRequest(sessionId, requestId, request);
                }
            }
        })();
    }
    async function reconcileManagedAssistantResult(sessionId, request, data) {
        const current = pendingChatMessagesRef.current.get(sessionId) || [];
        const pendingMessage = current.find((message) => message.id === request.pendingId);
        if (!pendingMessage) return;
        const latestUser = [...current].reverse().find((message) => message.role === 'user' && !message.agentGuidance);
        const references = latestUser?.references || [];
        const needsInput = data.needsInput === true || data.deliverable === 'CLARIFY';
        let images = [];
        if (Array.isArray(data.images) && data.images.length) {
            const generation = Array.isArray(data.generations) ? data.generations[0] : null;
            images = await recordImages(data.images, {
                prompt: generation?.prompt || latestUser?.content || '', modelId: generation?.modelId, modelName: generation?.modelName,
                providerName: generation?.providerName, aspectRatio: generation?.aspectRatio || '自动', source: 'agent', references
            }, undefined, undefined, request.runId);
        }
        if (!isCurrentAgentRequest(sessionId, request.requestId)) return;
        const latestMessages = pendingChatMessagesRef.current.get(sessionId) || current;
        const files = agentGeneratedChatFiles(data.files, () => uid('file'));
        const followUps = followUpsForMessage(data.followUps, pendingMessage.id);
        const completed = latestMessages.map((message) => {
            if (message.id !== request.pendingId) return message;
            if (request.kind === 'retry') {
                const versions = messageVersionsFor(message).map((version) => version.id === request.retryVersionId ? {
                    ...version, content: data.message || '已完成。', images, files, ...(followUps ? { followUps } : {}), progressSteps: data.progressSteps || undefined, commandSteps: data.commandSteps || undefined,
                    executionPlan: data.executionPlan || undefined, verificationSummary: data.verificationSummary || undefined, webSearch: data.webSearch || undefined,
                    webSearchDecision: data.webSearchDecision || undefined, skills: Array.isArray(data.skills) && data.skills.length ? data.skills : undefined,
                    mcpTools: Array.isArray(data.mcpTools) && data.mcpTools.length ? data.mcpTools : undefined, approval: data.approval || undefined,
                    deliverable: data.deliverable || 'TEXT', needsInput, verificationGap: data.verificationGap, remoteDelivery: data.remoteDelivery, intentPreview: data.intentPreview || undefined, interrupted: data.cancelled || undefined
                } : version);
                const { assistantRun: _assistantRun, pending: _pending, pendingSince: _pendingSince, agentRunStatus: _agentRunStatus, ...rest } = message;
                const result = applyMessageVersion({ ...rest, activity: undefined, retrying: false }, versions, versions.findIndex((version) => version.id === request.retryVersionId));
                const { agentError: _agentError, agentErrorModelId: _agentErrorModelId, ...clean } = result;
                return { ...clean, ...(followUps ? { followUps } : {}) };
            }
            const { assistantRun: _assistantRun, pending: _pending, activity: _activity, pendingSince: _pendingSince, ...rest } = message;
            return {
                ...rest, content: data.message || '已完成。', images, files, ...(followUps ? { followUps } : {}), progressSteps: data.progressSteps || undefined, commandSteps: data.commandSteps || undefined,
                executionPlan: data.executionPlan || undefined, verificationSummary: data.verificationSummary || undefined, webSearch: data.webSearch || undefined,
                webSearchDecision: data.webSearchDecision || undefined, skills: Array.isArray(data.skills) && data.skills.length ? data.skills : undefined,
                mcpTools: Array.isArray(data.mcpTools) && data.mcpTools.length ? data.mcpTools : undefined, fallbackFrom: data.fallbackFrom || undefined,
                approval: data.approval || undefined, deliverable: data.deliverable || message.deliverable || 'TEXT', needsInput, verificationGap: data.verificationGap, remoteDelivery: data.remoteDelivery, intentPreview: data.intentPreview || undefined,
                interrupted: data.cancelled || undefined, agentRunStatus: data.cancelled ? request.runStatus : undefined,
                ...(message.task ? { task: message.task, durationSeconds: data.durationSeconds || message.durationSeconds } : {})
            };
        });
        pendingChatMessagesRef.current.set(sessionId, completed);
        if (activeChatIdRef.current === sessionId) setMessages(completed);
        await persistAgentSession(sessionId, completed);
    }
    async function finalizeStoppedAgentRequest(sessionId, request) {
        const currentMessages = pendingChatMessagesRef.current.get(sessionId) || (activeChatIdRef.current === sessionId ? messages : []);
        const commandSteps = readCommandSteps(request.commandSteps);
        const stoppedMessages = currentMessages.map((message)=>{
            if (message.id !== request.pendingId) return message;
            if (request.kind === 'retry') {
                const versions = messageVersionsFor(message).map((version)=>version.id === request.retryVersionId ? {
                        ...version,
                        content: request.partialText?.trim() || request.interruptionMessage || '本轮回答已停止。',
                        interrupted: true,
                        progressSteps: request.progressSteps,
                        ...(commandSteps.length ? { commandSteps } : {}),
                    } : version);
                const { assistantRun: _assistantRun, pendingSince: _pendingSince, ...rest } = message;
                return applyMessageVersion({
                    ...rest,
                    retrying: false,
                    activity: undefined
                }, versions, versions.findIndex((version)=>version.id === request.retryVersionId));
            }
            const { pending: _pending, activity: _activity, assistantRun: _assistantRun, ...rest } = message;
            return {
                ...rest,
                content: request.partialText?.trim() || '本轮回答已停止。',
                interrupted: true,
                progressSteps: request.progressSteps,
                ...(commandSteps.length ? { commandSteps } : {})
            };
        });
        pendingChatMessagesRef.current.set(sessionId, stoppedMessages);
        if (activeChatIdRef.current === sessionId) setMessages(stoppedMessages);
        await persistAgentSession(sessionId, stoppedMessages).catch(()=>undefined);
    }
    async function resumeInterruptedManagedAssistantRun(sessionId, message, status) {
        if (agentRequestsRef.current.has(sessionId) || status?.state !== 'interrupted' || !message.assistantRun?.runId) return;
        const requestId = uid('agent-request');
        const request = {
            requestId,
            runId: message.assistantRun.runId,
            controller: new AbortController(),
            pendingId: message.id,
            retryVersionId: message.assistantRun.retryVersionId,
            kind: message.assistantRun.retryVersionId ? 'retry' : 'send',
            partialText: '',
            stopped: false,
            managed: true,
            submitted: true,
            accepted: true,
            projectDirectory: message.assistantRun.projectDirectory,
            runStatus: status
        };
        agentRequestsRef.current.set(sessionId, request);
        const current = pendingChatMessagesRef.current.get(sessionId) || messages;
        const working = current.map((item) => {
            if (item.id !== message.id) return item;
            const { agentRunStatus: _agentRunStatus, agentRunRecoveryIssue: _agentRunRecoveryIssue, ...rest } = item;
            return { ...rest, pending: true, interrupted: undefined, ...(status.mcpJobAvailable ? { approvalResult: undefined } : {}),
                activity: { stage: 'answering', message: status.mcpJobAvailable ? '正在查询原任务进度…' : '正在从检查点继续…' } };
        });
        pendingChatMessagesRef.current.set(sessionId, working);
        if (activeChatIdRef.current === sessionId) setMessages(working);
        setChatBusy(sessionId, true);
        setActiveAssistantRunStatus(status);
        try {
            await persistAgentSession(sessionId, working);
            const resumed = await controlAssistantRun(request.runId, 'resume_interrupted', request.controller.signal);
            updateAssistantRunStatus(sessionId, request, resumed);
            const result = await waitForAssistantRun(request.runId, {
                signal: request.controller.signal,
                onRunStatus: (nextStatus) => updateAssistantRunStatus(sessionId, request, nextStatus),
                onCommandSteps: (steps) => showAssistantCommandSteps(sessionId, request, steps),
                onEvent: (event) => appendReattachedAgentReply(sessionId, request, event),
                onRunConnectionIssue: (detail) => { request.connectionIssue = detail; }
            });
            if (isCurrentAgentRequest(sessionId, requestId)) await reconcileManagedAssistantResult(sessionId, request, result);
        } catch (error) {
            if (!isCurrentAgentRequest(sessionId, requestId)) return;
            const outcome = managedAssistantRunOutcome(error, {
                userRequestedStop: request.stopped,
                signalAborted: request.controller.signal.aborted,
                status: request.runStatus,
                partialText: request.partialText
            });
            const latest = pendingChatMessagesRef.current.get(sessionId) || working;
            const settled = latest.map((item) => item.id === request.pendingId ? settleManagedAssistantRunMessage(item, outcome) : item);
            pendingChatMessagesRef.current.set(sessionId, settled);
            if (activeChatIdRef.current === sessionId) setMessages(settled);
            await persistAgentSession(sessionId, settled).catch(() => undefined);
            if (!outcome.status?.mcpJobAvailable) notify(error instanceof Error ? error.message : '无法从检查点继续助手任务');
        } finally {
            if (isCurrentAgentRequest(sessionId, requestId)) {
                await completeAgentRequest(sessionId, requestId, request);
            }
        }
    }
    async function submitActiveAssistantGuidance(runId, questionId, text, guidanceOptions?: {
        queueItemId?: string;
        projectDirectory?: string | null;
        removeQueuedItem?: boolean;
        submissionTracked?: boolean;
    }) {
        const sessionId = activeChatIdRef.current;
        const request = sessionId && agentRequestsRef.current.get(sessionId);
        if (!sessionId || !request?.managed || request.runId !== runId || request.runStatus?.state !== 'waiting_for_input'
            || request.runStatus.inputRequest?.questionId !== questionId) {
            throw new Error('当前问题已更新，请查看任务状态。');
        }
        const queueItemId = guidanceOptions?.queueItemId || uid('guidance');
        const tracker = queuedGuidanceSubmissionRef.current;
        const ownsSubmission = !guidanceOptions?.submissionTracked;
        if (ownsSubmission && !tracker.begin(sessionId, queueItemId)) throw new Error('这条引导正在提交。');
        try {
            const reply = await sendAssistantRunGuidance(runId, questionId, text, { signal: request.controller.signal });
            updateAssistantRunStatus(sessionId, request, reply.run);
            recordAcceptedAgentRunGuidance(sessionId, request, {
                queueItemId,
                content: text,
                projectDirectory: guidanceOptions && Object.prototype.hasOwnProperty.call(guidanceOptions, 'projectDirectory')
                    ? guidanceOptions.projectDirectory
                    : request.projectDirectory,
                assistantMessageId: request.pendingId,
                removeQueuedItem: guidanceOptions?.removeQueuedItem,
            });
        } finally {
            if (ownsSubmission) {
                tracker.finish(sessionId, queueItemId);
                if (!agentRequestsRef.current.has(sessionId) && !tracker.hasSession(sessionId) && !queueGuidanceRef.current.has(sessionId)) {
                    void startNextQueuedAgentTurn(sessionId);
                }
            }
        }
    }
    async function controlActiveAssistantRun(action) {
        const sessionId = activeChatIdRef.current;
        const request = sessionId ? agentRequestsRef.current.get(sessionId) : null;
        if (action === 'resume_interrupted') {
            if (request) return;
            if (!sessionId || activeAssistantRunStatus?.state !== 'interrupted') return;
            const current = pendingChatMessagesRef.current.get(sessionId) || messages;
            const interruptedMessage = [...current].reverse().find((message) => message.role === 'assistant'
                && message.assistantRun?.runId === activeAssistantRunStatus.runId
                && message.agentRunStatus?.state === 'interrupted');
            if (!interruptedMessage) return notify('找不到可恢复的助手任务记录。');
            await resumeInterruptedManagedAssistantRun(sessionId, interruptedMessage, activeAssistantRunStatus);
            return;
        }
        if (!request?.runId || !request.managed || request.controlPending) return;
        if (action === 'pause' && request.runStatus?.state !== 'running') return;
        if (action === 'resume' && request.runStatus?.state !== 'paused') return;
        request.controlPending = true;
        try {
            const status = await controlAssistantRun(request.runId, action, request.controller.signal);
            updateAssistantRunStatus(sessionId, request, status);
        } catch (error) {
            notify(error instanceof Error ? error.message : '无法控制助手任务');
        } finally {
            request.controlPending = false;
        }
    }
    async function stopAgent() {
        const sessionId = activeChatIdRef.current;
        if (!sessionId) return;
        const request = agentRequestsRef.current.get(sessionId);
        if (!request) return;
        if (request.managed && request.submitted) {
            if (request.cancelRequested) return;
            request.cancelRequested = true;
            request.stopped = true;
            try {
                const status = await controlAssistantRun(request.runId, 'cancel', request.controller.signal);
                updateAssistantRunStatus(sessionId, request, status);
            } catch (error) {
                if (error?.status === 404 && !request.accepted) {
                    request.controller.abort(new Error('AGENT_CANCELLED'));
                    await finalizeStoppedAgentRequest(sessionId, request);
                    await completeAgentRequest(sessionId, request.requestId);
                    return;
                }
                request.cancelRequested = false;
                request.stopped = false;
                notify(error instanceof Error ? error.message : '停止助手任务失败');
            }
            return;
        }
        request.stopped = true;
        request.controller.abort(new Error('AGENT_CANCELLED'));
        await finalizeStoppedAgentRequest(sessionId, request);
        await completeAgentRequest(sessionId, request.requestId);
    }
    function resetMessageSelection() {
        setAgentMessageSelectionMode(false);
        setSelectedAgentMessages(new Set());
    }
    function resetShareSelection() {
        setShareSelectionMode(false);
        setSelectedShareGroups(new Set());
    }
    function beginShareSelection() {
        if (!messages.length) return notify('当前对话还没有可分享的内容');
        if (!selectableShareGroups.length) return notify('当前对话还没有可分享的已完成内容');
        setShareSelectionMode(true);
        setSelectedShareGroups(new Set());
    }
    function toggleShareGroupSelection(id) {
        const group = shareGroups.find((item)=>item.id === id);
        if (!group?.selectable) return;
        setSelectedShareGroups((old)=>{
            const next = new Set(old);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }
    function toggleAllShareGroups() {
        const allSelected = selectableShareGroups.length > 0 && selectableShareGroups.every((group)=>selectedShareGroups.has(group.id));
        setSelectedShareGroups(allSelected ? new Set() : new Set(selectableShareGroups.map((group)=>group.id)));
    }
    function clearShareGroupSelection() {
        setSelectedShareGroups(new Set());
    }
    function closeSidebarOnMobile() {
        if (window.matchMedia('(max-width: 780px)').matches) setSidebarOpen(false);
    }
    function startNewChat() {
        pauseChatAutoFollow();
        ++agentDraftProjectScope.current;
        const retainedProject = projectAccess.projectGrant?.directory
            && projectAccess.access?.projects.includes(projectAccess.projectGrant.directory)
            ? projectAccess.projectGrant.directory
            : agentTerminalProjectReady ? agentProjectDirectory : null;
        activeChatIdRef.current = null;
        agentPersonaRef.current = '';
        setActiveChatId(null);
        setDraftAgentModelId('auto');
        setDraftAgentProject(retainedProject);
        setDraftAgentReasoningEffort('auto');
        setMessages([]);
        setActiveAssistantRunStatus(null);
        setAgentRefs([]);
        setAgentFiles([]);
        setAgentSkillId('');
        setAgentInput('');
        setAgentLongPaste('');
        setAgentInputBeforeOptimization(null);
        setAgentFollowUp(null);
        setAgentPersonaDraft('');
        resetMessageSelection();
        resetShareSelection();
        setSection('agent');
    }
    function openChatSession(session) {
        const normalized = normalizeChatSession(session, readWorkspaceContext().creativeProjectId);
        activeChatIdRef.current = session.id;
        agentPersonaRef.current = session.persona || '';
        setActiveChatId(session.id);
        displayAgentSession(session.id, normalized.messages);
        if (!agentRequestsRef.current.has(session.id)) attachManagedAssistantRun(session.id, normalized.messages);
        void startNextQueuedAgentTurn(session.id);
        setAgentRefs([]);
        setAgentFiles([]);
        setAgentSkillId('');
        setAgentInput('');
        setAgentLongPaste('');
        setAgentInputBeforeOptimization(null);
        setAgentFollowUp(null);
        setAgentPersonaDraft(session.persona || '');
        resetMessageSelection();
        resetShareSelection();
        setSection('agent');
        requestChatScrollAfterCommit();
    }
    function beginChatRename(session) {
        if (chatSelectionMode) return;
        setRenamingChatId(session.id);
        setRenamingChatTitle(session.title);
    }
    function cancelChatRename() {
        setRenamingChatId(null);
        setRenamingChatTitle('');
    }
    async function commitChatRename(session) {
        const title = renamingChatTitle.trim().slice(0, 48);
        if (!title) {
            cancelChatRename();
            notify('对话名称不能为空');
            return;
        }
        cancelChatRename();
        try {
            const renamed = await queueChatSave(session.id, async ()=>{
                const current = await conversationRepository.get(session.id);
                if (!current || current.title === title) return false;
                await conversationRepository.save({ ...current, title });
                setChatSessions((old)=>old.map((item)=>item.id === session.id ? { ...item, title } : item));
                return true;
            });
            if (renamed) notify('对话已重命名');
        } catch (error) {
            notify(error instanceof Error ? error.message : '重命名失败');
        }
    }
    async function deleteChatSessions(ids) {
        const selectedIds = new Set(ids.filter((id)=>!busyChatIdsRef.current.has(id)));
        if (!selectedIds.size) return;
        await Promise.all([...selectedIds].map((id)=>queueChatSave(id, ()=>conversationRepository.remove(id))));
        const remaining = chatSessions.filter((item)=>!selectedIds.has(item.id));
        setChatSessions((old)=>old.filter((session)=>!selectedIds.has(session.id)));
        for (const id of selectedIds)pendingChatMessagesRef.current.delete(id);
        setSelectedChatSessions((old)=>new Set([
                ...old
            ].filter((id)=>!selectedIds.has(id))));
        if (activeChatIdRef.current && selectedIds.has(activeChatIdRef.current)) {
            const next = remaining[0];
            activeChatIdRef.current = next?.id || null;
            setActiveChatId(next?.id || null);
            setDraftAgentModelId('auto');
            setDraftAgentProject(null);
            setDraftAgentReasoningEffort('auto');
            displayAgentSession(next?.id, next?.messages || []);
            setAgentFollowUp(null);
            resetMessageSelection();
        }
    }
    function askDeleteChatSession(session) {
        if (busyChatIdsRef.current.has(session.id)) {
            notify('当前对话正在回答，完成后再删除');
            return;
        }
        setConfirmState({
            title: '删除这段对话？',
            text: `将从本机会话记录中删除“${session.title || '未命名对话'}”，此操作不可恢复。`,
            danger: true,
            confirmText: '确认删除',
            action: async ()=>{
                await deleteChatSessions([session.id]);
                notify('对话已删除');
            }
        });
    }
    function toggleChatSelectionMode() {
        setChatSelectionMode((old)=>!old);
        setSelectedChatSessions(new Set());
    }
    function toggleChatSessionSelection(id) {
        if (busyChatIdsRef.current.has(id)) return;
        setSelectedChatSessions((old)=>{
            const next = new Set(old);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }
    function toggleAllChatSessionSelection(visibleIds: string[]) {
        const selectableIds = visibleIds.filter((id)=>!busyChatIdsRef.current.has(id));
        setSelectedChatSessions((old)=>toggleChatHistorySelectionScope(old, selectableIds));
    }
    async function deleteSelectedChatSessions(visibleIds: string[]) {
        const ids = visibleIds.filter((id)=>selectedChatSessions.has(id) && !busyChatIdsRef.current.has(id));
        if (!ids.length) return;
        await deleteChatSessions(ids);
        setChatSelectionMode(false);
        setSelectedChatSessions(new Set());
        notify(`已删除 ${ids.length} 段对话`);
    }
    function followUpRequestContent(question, followUp) {
        if (!followUp?.content) return question;
        const label = followUp.role === 'assistant' ? '助手回复' : '你的消息';
        return `请围绕下面引用的${label}继续回答。\n\n<引用内容>\n${followUp.content}\n</引用内容>\n\n用户的追问：\n${question}`;
    }
    function followUpFromMessage(message) {
        const source = message.content.trim();
        if (!source) return notify('这条消息没有可追问的文字内容');
        const excerpt = source.length > 6000 ? `${source.slice(0, 6000)}\n\n（内容过长，已截取前 6000 字）` : source;
        setAgentFollowUp({
            messageId: message.id,
            role: message.role,
            content: excerpt
        });
        requestAnimationFrame(()=>{
            const input = agentInputRef.current;
            if (!input) return;
            focusContentEditableToEnd(input);
        });
        notify('已引用这条消息，可直接补充你的追问');
    }
    function beginAgentMessageSelection(messageId) {
        if (shareSelectionMode) return notify('请先完成或取消分享选择');
        if (messages.some((message)=>message.pending)) return notify('请等当前消息生成完成后再批量删除');
        if (activeChatIdRef.current && busyChatIdsRef.current.has(activeChatIdRef.current)) return notify('当前对话正在回答，完成后再批量删除');
        setAgentMessageSelectionMode(true);
        setSelectedAgentMessages(messageId ? new Set([messageId]) : new Set());
        requestAnimationFrame(()=>{
            const bar = agentComposerRef.current?.querySelector('.agent-message-selection-bar');
            bar?.focus({ preventScroll: true });
            bar?.scrollIntoView({ block: 'nearest' });
        });
    }
    function toggleAgentMessageSelection(id) {
        setSelectedAgentMessages((old)=>{
            const next = new Set(old);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }
    async function deleteSelectedAgentMessages() {
        if (!selectedAgentMessages.size) return;
        const sessionId = activeChatIdRef.current;
        if (sessionId && busyChatIdsRef.current.has(sessionId)) return notify('当前对话正在回答，完成后再删除消息');
        const current = (sessionId && pendingChatMessagesRef.current.get(sessionId)) || messages;
        const nextMessages = current.filter((item)=>!selectedAgentMessages.has(item.id));
        try {
            if (sessionId) {
                if (nextMessages.length) {
                    await persistAgentSession(sessionId, nextMessages);
                    const latest = pendingChatMessagesRef.current.get(sessionId);
                    if (latest) pendingChatMessagesRef.current.set(sessionId, latest.filter((item)=>!selectedAgentMessages.has(item.id)));
                } else {
                    await queueChatSave(sessionId, ()=>conversationRepository.remove(sessionId));
                    pendingChatMessagesRef.current.delete(sessionId);
                    setChatSessions((old)=>old.filter((item)=>item.id !== sessionId));
                }
            }
        } catch {
            notify('删除消息保存失败，请重试');
            return;
        }
        if (activeChatIdRef.current === sessionId) {
            if (!nextMessages.length) {
                activeChatIdRef.current = null;
                setActiveChatId(null);
                setDraftAgentModelId('auto');
                setDraftAgentProject(null);
                setDraftAgentReasoningEffort('auto');
            }
            setMessages((old)=>old.filter((item)=>!selectedAgentMessages.has(item.id)));
            if (!agentRequestsRef.current.has(sessionId)) setActiveAssistantRunStatus(interruptedAssistantStatus(nextMessages));
            setAgentFollowUp((old)=>old && selectedAgentMessages.has(old.messageId) ? null : old);
            resetMessageSelection();
        }
        notify('已删除所选消息');
    }
    function switchAgentMessageVersion(message, nextIndex) {
        if (message.retrying) return;
        pauseChatAutoFollow();
        const versions = messageVersionsFor(message);
        const activeVersion = Math.min(Math.max(0, nextIndex), versions.length - 1);
        if (activeVersion === messageVersionIndex(message)) return;
        const beforeTop = messageViewportTop(message.id);
        const nextMessages = messages.map((item)=>item.id === message.id ? applyMessageVersion(item, versions, activeVersion) : item);
        setMessages(nextMessages);
        restoreMessageViewport(message.id, beforeTop);
        const sessionId = activeChatIdRef.current;
        if (sessionId) {
            pendingChatMessagesRef.current.set(sessionId, nextMessages);
            void persistAgentSession(sessionId, nextMessages).catch(()=>notify('切换版本后保存失败'));
        }
    }
    async function continueAgentFromImage(message, direction) {
        const image = latestAssistantImage([
            message
        ]);
        if (!image) return false;
        const sessionId = activeChatIdRef.current;
        if (sessionId && busyChatIdsRef.current.has(sessionId)) {
            notify('当前对话正在回答，请等本轮完成后再续图');
            return false;
        }
        markHistoryImageViewed(image);
        try {
            const reference = await galleryItemToReference(image);
            setSection('agent');
            const result = await sendAgent(buildContinuationPrompt(followUpPromptForMessage(message, direction)), undefined, [
                reference
            ], undefined, undefined, undefined, undefined, undefined, undefined, followUpForMessage(message, direction));
            return result === true;
        } catch (error) {
            notify(error instanceof Error ? error.message : '读取上一张生成图片失败，暂时不能续图');
            return false;
        }
    }
    async function continueAgentFromChat(message, direction) {
        if (!direction?.trim()) return false;
        const sessionId = activeChatIdRef.current;
        if (sessionId && busyChatIdsRef.current.has(sessionId)) {
            notify('当前对话正在回答，请等本轮完成后再继续');
            return false;
        }
        setSection('agent');
        const result = await sendAgent(followUpPromptForMessage(message, direction), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, followUpForMessage(message, direction));
        return result === true;
    }
    function projectTaskContinuationForMessage(message) {
        const sessionId = activeChatIdRef.current;
        if (!sessionId) return null;
        const sourceMessages = pendingChatMessagesRef.current.get(sessionId)
            || (activeChatId === sessionId ? messages : chatSessions.find((session)=>session.id === sessionId)?.messages)
            || [];
        const assistantIndex = sourceMessages.findIndex((item)=>item.id === message.id);
        if (assistantIndex < 0) return null;
        const sourceUser = sourceMessages.slice(0, assistantIndex).findLast((item)=>item.role === 'user');
        if (!sourceUser || !isAgentProjectDirectory(sourceUser.projectDirectory)
            || sourceUser.interactionMode === 'conversation' || sourceUser.interactionMode === 'plan') return null;
        const prompt = projectTaskContinuationPrompt(message.commandSteps);
        return prompt ? { prompt, sourceMessages, sourceUser, sessionId } : null;
    }
    async function continueProjectTask(message) {
        const continuation = projectTaskContinuationForMessage(message);
        if (!continuation) return notify('这条消息没有可恢复的项目失败回执；请先查看执行步骤。');
        if (busyChatIdsRef.current.has(continuation.sessionId)) return notify('当前对话正在执行，请等本轮结束后再继续');
        const turn = {
            id: uid('queued-turn'),
            content: continuation.prompt,
            references: [],
            files: [],
            projectDirectory: continuation.sourceUser.projectDirectory,
            interactionMode: 'work',
            createdAt: Date.now(),
        };
        await sendAgent(continuation.prompt, undefined, undefined, undefined, undefined, turn, continuation.sessionId, continuation.sourceMessages);
    }
    async function retryAgentMessage(message, modelOverride = activeAgentModelId) {
        if (message.retrying || (message.remoteDelivery && !message.agentRunStatus?.mcpJobAvailable)) return;
        pauseChatAutoFollow();
        const sessionId = activeChatIdRef.current;
        if (!sessionId) return notify('请先发送一条消息后再重新生成');
        if (busyChatIdsRef.current.has(sessionId)) return notify('当前对话正在回答，完成后再重新生成');
        if (message.agentRunStatus?.mcpJobAvailable) {
            if (!interruptedAssistantStatus([message])) return notify('未能核对原任务，请先查看外部服务的任务记录。');
            return resumeInterruptedManagedAssistantRun(sessionId, message, message.agentRunStatus);
        }
        const messageIndex = messages.findIndex((item)=>item.id === message.id);
        if (messageIndex < 0) return;
        const contextMessages = messages.slice(0, messageIndex).filter((item)=>!item.pending);
        const latestUserMessage = contextMessages.findLast((item)=>item.role === 'user');
        if (!latestUserMessage) return notify('找不到这条回复对应的提问，暂时无法重新生成');
        const projectDirectory = latestUserMessage.projectDirectory;
        const originalVersions = messageVersionsFor(message);
        const originalActiveVersion = messageVersionIndex(message);
        const beforeTop = messageViewportTop(message.id);
        const retryVersionId = uid('reply-version');
        // 保留当前版本的正文，避免重试开始时内容瞬间缩短导致浏览器把页面夹到底部。
        const retryVersion = {
            id: retryVersionId,
            content: message.content,
            images: message.images,
            files: message.files,
            webSearch: message.webSearch,
            webSearchDecision: message.webSearchDecision,
            task: message.task,
            durationSeconds: message.durationSeconds,
            createdAt: Date.now()
        };
        const workingVersions = [
            ...originalVersions,
            retryVersion
        ];
        const workingVersionIndex = workingVersions.length - 1;
        const retryStartedAt = Date.now();
        const retryRunId = uid('run');
        const retryImageFlow = message.deliverable === 'IMAGE' || message.deliverable === 'BOTH';
        const workingMessages = messages.map((item)=>item.id === message.id ? {
            ...applyMessageVersion(item, workingVersions, workingVersionIndex, true),
            assistantRun: { runId: retryRunId, retryVersionId, previousVersionIndex: originalActiveVersion, pendingSince: retryStartedAt, projectDirectory },
            pendingSince: retryStartedAt,
            ...(retryImageFlow ? { activity: { stage: 'image_planning', message: '正在构思画面…', imageFlow: true } } : {})
        } : item);
        const requestId = uid('agent-request');
        const requestController = new AbortController();
        const agentRequest = { requestId, runId: retryRunId, controller: requestController, pendingId: message.id, retryVersionId, kind: 'retry', partialText: '', stopped: false, managed: true, projectDirectory };
        agentRequestsRef.current.set(sessionId, agentRequest);
        pendingChatMessagesRef.current.set(sessionId, workingMessages);
        setMessages(workingMessages);
        setChatBusy(sessionId, true);
        setActiveAssistantRunStatus(null);
        void persistAgentSession(sessionId, workingMessages).catch(()=>undefined);
        const isCurrentRequest = ()=>isCurrentAgentRequest(sessionId, requestId);
        let stopRetryProgress = ()=>{};
        try {
            var streamUpdateScheduler = null;
            const latestUserId = latestUserMessage?.id;
            const referenceSource = latestUserMessage;
            const officePdfSources = !message.task && parseOfficePdfRequest(latestUserMessage?.content || '')
                ? officePdfSourcesForHistory(contextMessages) : undefined;
            const retryHistory = contextMessages.slice(0, contextMessages.indexOf(latestUserMessage));
            const retryImage = !officePdfSources && !referenceSource?.references?.length ? conversationImage(latestUserMessage?.content || '', retryHistory) : null;
            const retryReferences = retryImage ? [await galleryItemToReference(retryImage)] : referenceSource?.references || [];
            const [referencesForRequest, referenceRecords, memory] = officePdfSources ? [[], [], ''] satisfies [[], [], string] : await Promise.all([
                prepareAgentReferences(retryReferences, compressReferenceDataUrl),
                persistReferenceImages(retryReferences),
                prepareAgentMemory(sessionId, contextMessages, modelOverride, requestController.signal),
            ]);
            if (requestController.signal.aborted || !isCurrentRequest()) return;
            const selectedContextMessages = selectRelevantConversationMessages(contextMessages, latestUserMessage?.content || '', 8, 3, 11);
            const payloadMessages = selectedContextMessages.slice(-11).map((item)=>({
                    role: item.role,
                    content: conversationMessageText(item),
                    references: item.id === latestUserId ? referencesForRequest : [],
                    ...(item.id === latestUserId && item.audioTask === 'subtitle' ? { audioTask: 'subtitle' as const } : {}),
                    ...(item.id === latestUserId && item.audioTranscriptionModelId ? { audioTranscriptionModelId: item.audioTranscriptionModelId } : {}),
                    files: item.id === latestUserId ? (item.files || []).map((file)=>({
                            name: file.name,
                            mimeType: file.mimeType,
                            ...(typeof file.content === 'string' ? { content: file.content, encoding: file.encoding } : {}),
                            ...(file.artifactId ? { artifactId: file.artifactId } : {}),
                            size: file.size
                        })) : historyArtifactFiles(item)
                }));
            let streamedText = '';
            /* 重新生成也可能是长任务：阶段文案挂在被重试的那条消息上（消息操作栏里显示）。 */
            const updateRetryActivity = (activity)=>{
                if (!isCurrentRequest()) return;
                if (agentRequest.partialText) return;
                streamUpdateScheduler?.flush();
                const current = pendingChatMessagesRef.current.get(sessionId) || workingMessages;
                const updated = current.map((item)=>item.id === message.id ? {
                        ...item,
                        activity: activity ? { ...activity, ...(retryImageFlow && !agentRequest.partialText ? { imageFlow: true } : {}) } : activity
                    } : item);
                pendingChatMessagesRef.current.set(sessionId, updated);
                if (activeChatIdRef.current === sessionId) setMessages(updated);
            };
            streamUpdateScheduler = createStreamUpdateScheduler((nextContent)=>{
                if (!isCurrentRequest()) return;
                const current = pendingChatMessagesRef.current.get(sessionId) || workingMessages;
                const updated = current.map((item)=>{
                    if (item.id !== message.id) return item;
                    const versions = messageVersionsFor(item).map((version)=>version.id === retryVersionId ? { ...version, content: nextContent } : version);
                    return {
                        ...applyMessageVersion(item, versions, workingVersionIndex, true),
                        ...(item.activity ? { activity: { ...item.activity, imageFlow: false } } : {})
                    };
                });
                pendingChatMessagesRef.current.set(sessionId, updated);
                if (activeChatIdRef.current === sessionId) setMessages(updated);
            });
            const updateRetryContent = (nextContent)=>{
                agentRequest.partialText = nextContent;
                streamUpdateScheduler.schedule(nextContent);
            };
            stopRetryProgress = pollAgentProgress(retryRunId, {
                signal: requestController.signal,
                onProgress: (progress)=>{
                    agentRequest.progressSteps = progress.steps;
                    updateRetryActivity(progress);
                }
            });
            const retryImageModelId = latestUserMessage?.imageModelId || activeAgentImageModelId;
            const data = await requestAgent({
                    messages: officePdfSources ? [{ role: 'user', content: latestUserMessage.content }] : payloadMessages,
                    ...(projectDirectory !== undefined ? { projectDirectory } : {}),
                    ...(officePdfSources ? { officePdfSources } : {}),
                    memory,
                    persona: sessionId === activeChatIdRef.current ? agentPersonaRef.current : (chatSessions.find((session)=>session.id === sessionId)?.persona || ''),
                    referenceImages: referenceRecords,
                    model: modelOverride,
                    ...(modelOverride === activeAgentModelId && reasoningEffortForModel(modelOverride, availableChatModels, agentReasoningEffort) !== 'auto'
                        ? { reasoningEffort: agentReasoningEffort } : {}),
                    ...(latestUserMessage?.audioTask === 'subtitle' && latestUserMessage.audioTranscriptionModelId
                        ? { audioTranscription: audioTranscriptionSelectionForChoice(latestUserMessage.audioTranscriptionModelId) }
                        : {}),
                    imageModelId: retryImageModelId,
                    ...(message.task === 'one_take_video_prompt' && message.durationSeconds !== undefined ? { task: message.task, durationSeconds: message.durationSeconds } : {}),
                    interactionMode: latestUserMessage?.interactionMode === 'conversation' || latestUserMessage?.interactionMode === 'plan' || latestUserMessage?.interactionMode === 'work' ? latestUserMessage.interactionMode : 'auto',
                    interactionModeProvenance: 'retry-original',
                    webMode: agentWebMode,
                    webSearch: agentWebMode !== 'off',
                    deliverable: message.deliverable,
                    intentReason: '按原问题和原交付形式重新生成完整答复',
                    runId: retryRunId,
                    managedRun: true
                }, {
                signal: requestController.signal,
                onRunStatus: (status) => updateAssistantRunStatus(sessionId, agentRequest, status),
                onCommandSteps: (steps) => showAssistantCommandSteps(sessionId, agentRequest, steps),
                onEvent: (event)=>{
                    if (event.type === 'status') updateRetryActivity({
                        stage: event.stage || 'answering',
                        message: event.message || '正在处理…',
                        model: event.model,
                        mode: event.mode,
                        count: event.count
                    });
                    if (event.type === 'delta' && isCurrentRequest()) {
                        streamedText += String(event.text || '');
                        /* 正文开始输出就让位：扫光卡片只负责“还没出图”的等待。 */
                        updateRetryContent(streamedText);
                    }
                    if (event.type === 'error') throw new Error(event.message || '助手流式响应失败');
                }
            });
            stopRetryProgress();
            streamUpdateScheduler.flush();
            if (requestController.signal.aborted || !isCurrentRequest()) return;
            void refreshGenerationLogs();
            void refreshAgentModelHealth();
            let images = [];
            if (Array.isArray(data.images) && data.images.length) {
                const generation = Array.isArray(data.generations) ? data.generations[0] : null;
                images = await recordImages(data.images, {
                    prompt: generation?.prompt || message.content,
                    modelId: generation?.modelId,
                    modelName: generation?.modelName,
                    providerName: generation?.providerName,
                    aspectRatio: generation?.aspectRatio || '自动',
                    source: 'agent',
                    references: referenceRecords
                });
            }
            if (requestController.signal.aborted || !isCurrentRequest()) return;
            const files = agentGeneratedChatFiles(data.files, () => uid('file'));
            const retryCommandSteps = readCommandSteps(Array.isArray(data.commandSteps) && data.commandSteps.length ? data.commandSteps : agentRequest.commandSteps);
            const completedMessages = (pendingChatMessagesRef.current.get(sessionId) || workingMessages).map((item)=>{
                if (item.id !== message.id) return item;
                const versions = messageVersionsFor(item).map((version)=>version.id === retryVersionId ? {
                        ...version,
                        content: data.message || '已完成。',
                        ...(followUpsForMessage(data.followUps, message.id) ? { followUps: followUpsForMessage(data.followUps, message.id) } : {}),
                        images,
                        files,
                        progressSteps: data.progressSteps || undefined,
                        executionPlan: data.executionPlan || undefined,
                        verificationSummary: data.verificationSummary || undefined,
                        ...(retryCommandSteps.length ? { commandSteps: retryCommandSteps } : {}),
                        webSearch: data.webSearch || undefined,
                        webSearchDecision: data.webSearchDecision || undefined,
                        skills: Array.isArray(data.skills) && data.skills.length ? data.skills : undefined,
                        mcpTools: Array.isArray(data.mcpTools) && data.mcpTools.length ? data.mcpTools : undefined,
                        approval: data.approval || undefined,
                        deliverable: data.deliverable || 'TEXT',
                        verificationGap: data.verificationGap, remoteDelivery: data.remoteDelivery,
                        needsInput: data.needsInput === true || data.deliverable === 'CLARIFY',
                        interrupted: data.cancelled || undefined,
                        intentPreview: data.intentPreview || undefined,
                        ...(message.task === 'one_take_video_prompt' ? { task: message.task, durationSeconds: data.durationSeconds || message.durationSeconds } : {})
                    } : version);
                const completedItem = applyMessageVersion({ ...item, activity: undefined }, versions, versions.findIndex((version)=>version.id === retryVersionId));
                // A successful retry replaces the failed turn. Do not carry
                // the old error badge into the newly completed version.
                const { agentError: _agentError, agentErrorModelId: _agentErrorModelId, assistantRun: _assistantRun, agentRunStatus: _agentRunStatus, ...cleanItem } = completedItem;
                return { ...cleanItem, pendingSince: undefined };
            });
            if (!isCurrentRequest()) return;
            pendingChatMessagesRef.current.delete(sessionId);
            if (activeChatIdRef.current === sessionId) {
                setMessages(completedMessages);
                restoreMessageViewport(message.id, beforeTop);
            }
            await persistAgentSession(sessionId, completedMessages);
            notify('已生成新的文本版本');
        } catch (error) {
            const errorName = error instanceof Error ? error.name : '';
            const errorMessage = error instanceof Error ? error.message : '重新生成失败';
            const cancelled = agentRequest.stopped || requestController.signal.aborted || errorName === 'AbortError' || errorMessage === 'AGENT_CANCELLED';
            if (isCurrentRequest() && await preserveInterruptedTurn(sessionId, agentRequest, error)) return;
            if (cancelled) {
                if (isCurrentRequest()) {
                    agentRequest.stopped = true;
                    await finalizeStoppedAgentRequest(sessionId, agentRequest);
                }
                return;
            }
            if (!isCurrentRequest()) return;
            const latestMessages = pendingChatMessagesRef.current.get(sessionId) || messages;
            const retryCommandSteps = readCommandSteps(agentRequest.commandSteps);
            const restoredMessages = latestMessages.map((item)=>{
                if (item.id !== message.id) return item;
                if (!retryCommandSteps.length) return applyMessageVersion(item, originalVersions, originalActiveVersion);
                const failedAttemptVersion = {
                    ...retryVersion,
                    content: agentRequest.partialText?.trim() || '本次重新生成失败；已保留实际命令执行步骤。',
                    ...(Array.isArray(agentRequest.progressSteps) && agentRequest.progressSteps.length ? { progressSteps: agentRequest.progressSteps } : {}),
                    commandSteps: retryCommandSteps,
                };
                const versions = [...originalVersions, failedAttemptVersion];
                const { assistantRun: _assistantRun, pendingSince: _pendingSince, ...rest } = item;
                return applyMessageVersion({ ...rest, activity: undefined, retrying: false }, versions, versions.length - 1);
            });
            pendingChatMessagesRef.current.delete(sessionId);
            if (activeChatIdRef.current === sessionId) setMessages(restoredMessages);
            await persistAgentSession(sessionId, restoredMessages).catch(()=>undefined);
            notify(retryCommandSteps.length
                ? `${errorMessage}（已将失败尝试和 ${retryCommandSteps.length} 条实际执行步骤保存在新版本中）`
                : errorMessage);
            void refreshGenerationLogs();
            void refreshAgentModelHealth();
        } finally{
            stopRetryProgress();
            streamUpdateScheduler?.cancel();
            if (isCurrentRequest()) {
                await completeAgentRequest(sessionId, requestId, agentRequest);
            }
        }
    }
    async function sendAgent(text = agentDraftValue, task, overrideRefs, deliverableOverride, durationSeconds, queuedTurn, sessionIdOverride, storedMessages, sourceFollowUp) {
        if (sendHold) {
            if (queuedTurn) throw new Error('暂时无法连接主机，排队消息已保留。');
            return notify(sendHold);
        }
        closeAgentSkillMenu();
        const selectedSkill = agentSkills.find((skill)=>skill.id === agentSkillId);
        const explicitSkillId = queuedTurn ? queuedTurn.skillId : (selectedSkill && text.trimStart().startsWith(skillTriggerText(selectedSkill.name, selectedSkill.selectionKind)) ? selectedSkill.id : '');
        if (!queuedTurn && agentAudioUpload) return notify('音频正在上传，请完成后再发送');
        if (!queuedTurn && agentMessageSelectionMode) return notify('请先完成或取消删除选择');
        if (!queuedTurn && shareSelectionMode) return notify('请先完成或取消分享选择');
        const rawContent = text.trim();
        const requestInteractionMode = queuedTurn ? queuedTurn.interactionMode || 'auto' : agentInteractionMode;
        const interactionModeProvenance = queuedTurn ? 'queued-start' as const : 'composer' as const;
        const incomingFiles = queuedTurn ? queuedTurn.files : agentFiles;
        const incomingReferences = queuedTurn ? queuedTurn.references : agentRefs;
        if (!rawContent && !incomingFiles.length && !incomingReferences.length) return;
        const hasAudioAttachment = incomingFiles.some((file)=>isAgentAudioAttachment(file));
        const officePdfCommand = requestInteractionMode !== 'conversation' && !explicitSkillId && !task && !queuedTurn?.task ? parseOfficePdfRequest(rawContent) : null;
        const renderCommand = requestInteractionMode !== 'conversation' && !task && !queuedTurn?.task ? parseHyperframesRequest(rawContent) : null;
        const fixedCommand = requestInteractionMode !== 'conversation' && !task && !queuedTurn?.task && !explicitSkillId && !incomingReferences.length && !incomingFiles.length
            ? selectLocalProjectCommand(rawContent) : null;
        const deviceRequest = requestInteractionMode !== 'conversation' && !task && !queuedTurn?.task && !explicitSkillId && !incomingReferences.length && !incomingFiles.length && !overrideRefs?.length
            ? selectLocalDeviceRequest(rawContent) : undefined;
        const hasTurnAttachments = Boolean(incomingFiles.length || incomingReferences.length || overrideRefs?.length);
        const ps2AeCommand = requestInteractionMode !== 'conversation' && requestInteractionMode !== 'plan' && !task && !queuedTurn?.task
            && selectPs2AeRequest(rawContent, explicitSkillId, hasTurnAttachments);
        if (ps2AeCommand && hasTurnAttachments) {
            if (!queuedTurn && !overrideRefs && ps2AeFiles.canUseDraft) return ps2AeFiles.open();
            const message = '请从「＋」打开「ps图层整理」，选择 PSD 或 PSB 原稿。其他附件不会交给 Photoshop。';
            if (queuedTurn) throw new Error(message);
            return notify(message);
        }
        const localCommand = Boolean(officePdfCommand || renderCommand || fixedCommand || deviceRequest || ps2AeCommand);
        const docsRequest = requestInteractionMode !== 'conversation' && !task && !queuedTurn?.task ? selectSanmaoDocsRequest(rawContent, explicitSkillId) : null;
        if (!availableChatModels.length && !hasAudioAttachment && !localCommand && !docsRequest) {
            if (queuedTurn) throw new Error('排队消息启动时没有可用对话模型，消息已保留在队列中');
            return notify('还没有可用对话模型，请先去模型库勾选');
        }
        const sessionId = sessionIdOverride || activeChatId || uid('chat');
        const currentSessionMessages = storedMessages || pendingChatMessagesRef.current.get(sessionId) || (activeChatIdRef.current === sessionId ? messages : []);
        const availableReferences = overrideRefs ? [...overrideRefs] : queuedTurn?.references ? [...queuedTurn.references] : [...agentRefs];
        const naturalReferenceReplacement = overrideRefs || queuedTurn || localCommand
            ? { value: rawContent, unresolved: [] }
            : replaceNaturalReferenceLabels(rawContent, availableReferences);
        const content = naturalReferenceReplacement.value;
        const selection = localCommand || overrideRefs
            ? { references: localCommand ? [] : availableReferences, invalidNumbers: [], hasMentions: false }
            : selectCreativeReferences(content, availableReferences);
        if (selection.invalidNumbers.length) return notify(`引用编号无效：${selection.invalidNumbers.map((number)=>`@${number}`).join('、')}，请重新选择引用`);
        let refs = selection.references;
        if (!localCommand && !overrideRefs && !refs.length && !task) {
            const previousImage = conversationImage(content, currentSessionMessages);
            if (previousImage) {
                try {
                    refs = [
                        await galleryItemToReference(previousImage)
                    ];
                } catch (error) {
                    return notify(error instanceof Error ? error.message : '无法读取上一张生成图片，暂时不能续图');
                }
            }
        }
        if (refs.some((reference)=>reference.pending)) return notify('引用素材正在准备，请稍候片刻再发送');
        const files = queuedTurn ? [...queuedTurn.files] : overrideRefs ? [] : agentFiles.filter((file)=>isAgentAudioAttachment(file) || refs.some((reference)=>reference.id === file.id && reference.kind !== 'text'));
        const audioFile = files.find((file)=>isAgentAudioAttachment(file));
        const transcriptionSelection = resolveAgentTranscriptionModelSelection(agentTranscriptionSelection.options, queuedTurn?.audioTranscriptionModelId || agentTranscriptionSelection.modelId);
        const subtitleRequested = Boolean(audioFile && (queuedTurn?.audioTask === 'subtitle' || agentTranscriptionSelection.subtitleRequested));
        if (subtitleRequested && !queuedTurn && agentTranscriptionSelection.requiresSelection) return notify('请先选择转写方式');
        const requestTask = queuedTurn?.task || task;
        const requestDeliverable = queuedTurn?.deliverable || deliverableOverride;
        const requestModelId = queuedTurn ? queuedTurn.model || 'auto' : activeAgentModelId;
        const requestReasoningEffort = reasoningEffortForModel(requestModelId, availableChatModels, queuedTurn ? queuedTurn.reasoningEffort : agentReasoningEffort);
        const requestImageModelId = queuedTurn?.imageModelId || activeAgentImageModelId;
        const requestWebMode = queuedTurn?.webMode || agentWebMode;
        const oneTakeDuration = requestTask === 'one_take_video_prompt'
            ? (queuedTurn?.durationSeconds || normalizeOneTakeDuration(durationSeconds))
            : undefined;
        const followUp = queuedTurn ? (queuedTurn.followUp || null) : overrideRefs ? null : agentFollowUp;
        const projectDirectory = requestInteractionMode === 'conversation' ? undefined : queuedTurn ? queuedTurn.projectDirectory : defaultWritableProjectForAgentWork({
            requestText: content,
            interactionMode: requestInteractionMode,
            selectedProject: agentProjectDirectory,
            grantedProject: projectAccess.access?.grant?.directory,
            messages: currentSessionMessages,
            writableProjects: !localCommand && !requestTask && !explicitSkillId && !refs.length && !files.length
                && !projectAccess.busy ? projectAccess.access?.writeProjects || [] : [],
        });
        const projectGrantRevision = fixedCommand && !followUp && selectDirectLocalProjectCheck(rawContent) === fixedCommand
            ? queuedTurn ? queuedTurn.projectGrantRevision
                : !overrideRefs && !projectAccess.busy && projectDirectory && projectAccess.projectGrant?.directory === projectDirectory
                    ? projectAccess.projectGrant.revision : undefined
            : undefined;
            const requestContent = content || '请分析我上传的文件和参考图';
            if (!queuedTurn && busyChatIdsRef.current.has(sessionId)) {
                const queueItem = {
                    id: uid('queued-turn'),
                    content: requestContent,
                    references: refs.map((reference) => ({ ...reference, pending: undefined, error: undefined })),
                    files: files.map((file) => ({ ...file })),
                    ...(requestTask ? { task: requestTask } : {}),
                    ...(requestDeliverable ? { deliverable: requestDeliverable } : {}),
                    ...(oneTakeDuration !== undefined ? { durationSeconds: oneTakeDuration } : {}),
                    ...(followUp ? { followUp } : {}),
                    ...(explicitSkillId ? { skillId: explicitSkillId } : {}),
                    ...(subtitleRequested ? { audioTask: 'subtitle' } : {}),
                    ...(subtitleRequested && transcriptionSelection.modelId ? { audioTranscriptionModelId: transcriptionSelection.modelId } : {}),
                    model: requestModelId,
                    reasoningEffort: requestReasoningEffort,
                    projectDirectory,
                    ...(projectGrantRevision ? { projectGrantRevision } : {}),
                    imageModelId: requestImageModelId,
                    webMode: requestWebMode,
                    interactionMode: requestInteractionMode,
                    createdAt: Date.now(),
                };
                const nextQueue = enqueueAgentTurn(queuedTurnsForSession(sessionId), queueItem);
                if (!nextQueue.some((item) => item.id === queueItem.id)) return notify('排队已满，请等当前任务完成后再发送');
                setQueuedTurns(sessionId, nextQueue);
                setAgentInput('');
                setAgentLongPaste('');
                setAgentSkillId('');
                setAgentInputBeforeOptimization(null);
                setAgentRefs([]);
                setAgentFiles([]);
                setAgentFollowUp(null);
                try {
                    await persistAgentSession(sessionId, currentSessionMessages);
                    void startNextQueuedAgentTurn(sessionId);
                    // The turn is accepted only after the queue snapshot is
                    // durable, so a failed save can unlock the action again.
                    return true;
                } catch {
                    notify('排队消息保存失败，请不要刷新页面');
                    return false;
                }
            }
            const requestIntent = classifyAgentDeliverable(requestContent, {
            messages: currentSessionMessages,
            hasReferences: refs.length > 0,
            hasFiles: files.length > 0,
            interactionMode: requestInteractionMode,
            projectWritable: Boolean(projectDirectory && !projectAccess.busy
                && projectAccess.access?.writeProjects?.includes(projectDirectory)),
        });
        const selectedDeliverable = requestDeliverable || requestIntent.deliverable;
            const creativeRoute = resolveCreativeRoute(requestContent, {
                messages: currentSessionMessages,
                hasReferences: refs.length > 0,
                hasFiles: files.length > 0,
                ...(requestTask ? { task: requestTask } : {}),
            }, requestIntent);
        const likelyImageRequest = !localCommand && !requestTask && isImageDeliverable(selectedDeliverable);
        const user = {
            id: uid('msg'),
            role: 'user',
            content: requestContent,
            projectDirectory,
            interactionMode: requestInteractionMode,
            interactionModeProvenance,
            imageModelId: requestImageModelId,
            references: refs,
            files,
            ...(subtitleRequested ? { audioTask: 'subtitle' as const } : {}),
            ...(subtitleRequested && transcriptionSelection.modelId ? { audioTranscriptionModelId: transcriptionSelection.modelId } : {}),
            followUp: sourceFollowUp || followUp || undefined
        };
        const pendingId = uid('msg');
        const progressRunId = queuedTurn?.id || uid('run');
        const pendingSince = Date.now();
        const pending = {
            id: pendingId,
            role: 'assistant',
            content: likelyImageRequest ? '正在构思画面…' : '正在准备回答…',
            pending: true,
            assistantRun: { runId: progressRunId, pendingSince, task: requestTask, durationSeconds: oneTakeDuration, deliverable: selectedDeliverable, model: requestModelId, imageModelId: requestImageModelId, projectDirectory },
            generationTaskId: progressRunId,
            pendingSince,
            activity: likelyImageRequest ? { stage: 'image_planning', message: '正在构思画面…', imageFlow: true } : { stage: 'answering', message: '正在准备回答…' }
        };
        const requestId = uid('agent-request');
        const requestController = new AbortController();
        const agentRequest = { requestId, runId: progressRunId, controller: requestController, pendingId, partialText: '', stopped: false, managed: true, projectDirectory };
        agentRequestsRef.current.set(sessionId, agentRequest);
        primeTaskSound();
        const nextMessages = [
            ...currentSessionMessages.filter((message)=>!message.pending),
            user
        ];
        const shouldShowSession = !sessionIdOverride || activeChatIdRef.current === sessionId;
        if (shouldShowSession) activeChatIdRef.current = sessionId;
        const imageRecoveryPlan = !requestTask && !refs.length && !files.length
            && isImageResultRecoveryRequest(requestContent)
            ? planImageResultRecovery(currentSessionMessages)
            : null;
        if (imageRecoveryPlan) {
            setChatBusy(sessionId, true);
            const recoveryPending = { id: pendingId, role: 'assistant', content: '正在核对本轮图片任务…', pending: true, generationTaskId: imageRecoveryPlan.kind === 'task' ? imageRecoveryPlan.taskId : undefined };
            const recoveryWorking = [...nextMessages, recoveryPending];
            pendingChatMessagesRef.current.set(sessionId, recoveryWorking);
            if (shouldShowSession) {
                setActiveChatId(sessionId);
                setMessages(recoveryWorking);
                setActiveAssistantRunStatus(null);
            }
            if (!queuedTurn) {
                setAgentInput('');
                setAgentLongPaste('');
                setAgentSkillId('');
                setAgentInputBeforeOptimization(null);
                setAgentRefs([]);
                setAgentFiles([]);
                setAgentFollowUp(null);
            }
            try {
                const recovery = await resolveImageResultRecovery(currentSessionMessages, (taskId) => getGenerationLog(taskId));
                let recoveredImages = [];
                let recoveryMessage = '没有找到与这条回复关联的可恢复图片；原任务未重新提交。请在任务日志中核对该次结果。';
                if (recovery.kind === 'recovered' && recovery.source === 'conversation') {
                    recoveredImages = [...recovery.images];
                    recoveryMessage = '已把当前对话上一条回复中已有的图片重新显示；没有重新调用图片模型。';
                } else if (recovery.kind === 'recovered' && recovery.source === 'task') {
                    try {
                        recoveredImages = await recordImages(recovery.urls.map((url, index) => ({ url, layerSet: recovery.log.imageLayerSets?.[index] || undefined })), {
                            prompt: recovery.log.prompt || requestContent,
                            modelId: recovery.log.modelId,
                            modelName: recovery.log.modelName,
                            providerName: recovery.log.providerName,
                            aspectRatio: recovery.log.aspectRatio || '自动',
                            outputSize: recovery.log.outputSize,
                            source: 'agent',
                        }, undefined, undefined, recovery.taskId);
                        recoveryMessage = '已从当前对话这条原任务记录找回图片；没有重新调用图片模型。';
                    } catch {
                        recoveryMessage = '已找到原任务成功记录，但读取图片失败；没有重新提交任务，请检查原图文件后再试。';
                    }
                } else if (recovery.kind === 'waiting') {
                    recoveryMessage = '原任务目前还没有可交付的图片结果；我没有重新提交，避免重复计费。请稍后再核对任务日志。';
                } else if (recovery.kind === 'not_found') {
                    recoveryMessage = '没有找到与这条回复关联的原任务记录；我没有重新提交图片任务。请在任务日志中核对结果。';
                } else if (recovery.kind === 'failed') {
                    recoveryMessage = '原任务记录里没有成功图片结果；我没有自动重试。确认任务状态后再决定是否重试。';
                } else if (recovery.reason === 'task_unreadable') {
                    recoveryMessage = '暂时无法读取原任务记录；没有重新提交图片任务，请稍后再核对。';
                }
                const completed = [...nextMessages, {
                    id: pendingId, role: 'assistant', content: recoveryMessage, images: recoveredImages, files: [],
                    generationTaskId: imageRecoveryPlan.kind === 'task' ? imageRecoveryPlan.taskId : undefined,
                    deliverable: recoveredImages.length ? 'IMAGE' : 'OTHER',
                }];
                pendingChatMessagesRef.current.set(sessionId, completed);
                if (activeChatIdRef.current === sessionId) setMessages(completed);
                await persistAgentSession(sessionId, completed, agentModelId, projectDirectory, requestReasoningEffort).catch(() => {
                    if (activeChatIdRef.current === sessionId) setMessages(completed);
                    notify('图片已核对，但对话记录保存失败；请稍后重试保存。');
                });
                void refreshGenerationLogs();
                return true;
            } finally {
                pendingChatMessagesRef.current.delete(sessionId);
                if (agentRequestsRef.current.get(sessionId)?.requestId === requestId) agentRequestsRef.current.delete(sessionId);
                setChatBusy(sessionId, false);
                void startNextQueuedAgentTurn(sessionId);
            }
        }
        pendingChatMessagesRef.current.set(sessionId, [
            ...nextMessages,
            pending
        ]);
        if (shouldShowSession) {
            setActiveChatId(sessionId);
            setMessages([
                ...nextMessages,
                pending
            ]);
            setActiveAssistantRunStatus(null);
            requestChatScrollAfterCommit();
        }
        if (!queuedTurn) {
            setAgentInput('');
            setAgentLongPaste('');
            setAgentSkillId('');
            setAgentInputBeforeOptimization(null);
            setAgentRefs([]);
            setAgentFiles([]);
            setAgentFollowUp(null);
        }
        setChatBusy(sessionId, true);
        const isCurrentRequest = ()=>isCurrentAgentRequest(sessionId, requestId);
        if (!queuedTurn) void persistAgentSession(sessionId, [...nextMessages, pending], agentModelId, projectDirectory, requestReasoningEffort).catch(()=>undefined);
        if (requestController.signal.aborted || !isCurrentRequest()) return;
        let stopAgentProgress = ()=>{};
        try {
            var streamUpdateScheduler = null;
            const updatePendingMessage = (patch)=>{
                if (!isCurrentRequest()) return;
                const current = pendingChatMessagesRef.current.get(sessionId) || [
                    ...nextMessages,
                    pending
                ];
                const updated = current.map((message)=>message.id === pendingId && message.pending ? {
                            ...message,
                            ...patch
                        } : message);
                pendingChatMessagesRef.current.set(sessionId, updated);
                if (activeChatIdRef.current === sessionId) setMessages(updated);
            };
            streamUpdateScheduler = createStreamUpdateScheduler((nextContent)=>{
                updatePendingMessage({ content: nextContent, activity: undefined });
            });
            const updatePendingContent = (nextContent)=>{
                agentRequest.partialText = nextContent;
                /* 正文开始流式输出 → 不再属于“等出图”，扫光卡片立刻让位。 */
                streamUpdateScheduler.schedule(nextContent);
            };
            const updatePendingActivity = (activity)=>{
                if (agentRequest.partialText || ['waiting_for_input', 'paused', 'pausing', 'cancelling'].includes(agentRequest.runStatus?.state)) return;
                streamUpdateScheduler.flush();
                updatePendingMessage({
                    content: activity?.message,
                    activity: activity ? { ...activity, ...(likelyImageRequest && !agentRequest.partialText ? { imageFlow: true } : {}) } : activity
                });
            };
            const latestUserMessage = [
                ...nextMessages
            ].reverse().find((message)=>message.role === 'user');
            const latestUserId = latestUserMessage?.id;
            const referenceSource = latestUserMessage;
            const officePdfSources = officePdfCommand ? officePdfSourcesForHistory(nextMessages) : undefined;
            const spreadsheetContext = !localCommand && !officePdfCommand && !requestTask && !explicitSkillId
                && !referenceSource?.files?.length && !referenceSource?.references?.length
                ? selectSpreadsheetDelivery(nextMessages.map((message)=>({
                    role: message.role,
                    content: followUpRequestContent(message.content, message.followUp)
                })))?.context
                : undefined;
            updatePendingActivity({ stage: 'preparing', message: '正在准备引用和对话上下文…' });
            const [referencesForRequest, referenceRecords, memory] = localCommand || spreadsheetContext ? [[], [], ''] satisfies [[], [], string] : await Promise.all([
                prepareAgentReferences(referenceSource?.references || [], compressReferenceDataUrl),
                persistReferenceImages(referenceSource?.references || []),
                prepareAgentMemory(sessionId, nextMessages, requestModelId, requestController.signal),
            ]);
            if (requestController.signal.aborted || !isCurrentRequest()) return;
            const selectedContextMessages = selectRelevantConversationMessages(nextMessages, requestContent);
            const contextWithGithubInstall = retainGithubInstallContext(requestContent, nextMessages, selectedContextMessages);
            const payloadMessages = spreadsheetContext || contextWithGithubInstall.map((m)=>({
                    role: m.role,
                    content: m.id === latestUserId
                        ? followUpRequestContent(m.content, m.followUp)
                        : conversationMessageText(m),
                    references: m.id === latestUserId ? referencesForRequest : [],
                    ...(m.id === latestUserId && m.audioTask === 'subtitle' ? { audioTask: 'subtitle' as const } : {}),
                    ...(m.id === latestUserId && m.audioTranscriptionModelId ? { audioTranscriptionModelId: m.audioTranscriptionModelId } : {}),
                    files: m.id === latestUserId ? (m.files || []).map((file)=>({
                            name: file.name,
                            mimeType: file.mimeType,
                            ...(typeof file.content === 'string' ? { content: file.content, encoding: file.encoding } : {}),
                            ...(file.artifactId ? { artifactId: file.artifactId } : {}),
                            size: file.size
                        })) : historyArtifactFiles(m)
                }));
            updatePendingActivity(likelyImageRequest ? { stage: 'image_planning', message: '正在构思画面…' } : { stage: 'answering', message: '正在准备回答…' });
            let streamedText = '';
            /*
             * 长任务进度：主管线在工具轮里写快照（app/api/agent/progress），这里按 runId 轮询。
             * 正文与阶段提示并行显示，进度轮询会持续到本轮结算。
             * 单次模型调用可能很久，所以同一步骤超过 3 秒会带上秒表（见 lib/agent-client）。
             */
            stopAgentProgress = pollAgentProgress(progressRunId, {
                signal: requestController.signal,
                onProgress: (progress)=>{
                    agentRequest.progressSteps = progress.steps;
                    updatePendingActivity({
                        stage: progress.stage,
                        message: progress.message,
                        steps: progress.steps
                    });
                }
            });
            if (queuedTurn) {
                const queue = queuedTurnsForSession(sessionId);
                if (!queue.some((turn) => turn.id === queuedTurn.id)) return;
                setQueuedTurns(sessionId, removeQueuedAgentTurn(queue, queuedTurn.id));
                try {
                    await persistAgentSession(sessionId, pendingChatMessagesRef.current.get(sessionId) || [...nextMessages, pending], agentModelId);
                } catch (error) {
                    const remaining = queuedTurnsForSession(sessionId);
                    remaining.splice(queue.findIndex((turn) => turn.id === queuedTurn.id), 0, queuedTurn);
                    setQueuedTurns(sessionId, remaining);
                    throw error;
                }
            }
            if (requestController.signal.aborted || !isCurrentRequest()) return;
            agentRequest.submitted = true;
            const data = await requestAgent({
                    messages: localCommand ? [{ role: 'user', content: requestContent }] : payloadMessages,
                    ...(projectDirectory !== undefined ? { projectDirectory } : {}),
                    ...(officePdfSources ? { officePdfSources } : {}),
                    memory,
                    persona: sessionId === activeChatIdRef.current ? agentPersonaRef.current : (chatSessions.find((session)=>session.id === sessionId)?.persona || ''),
                    referenceImages: referenceRecords,
                    model: requestModelId,
                    ...(requestReasoningEffort !== 'auto' && !localCommand ? { reasoningEffort: requestReasoningEffort } : {}),
                    ...(subtitleRequested && transcriptionSelection.modelId ? { audioTranscription: audioTranscriptionSelectionForChoice(transcriptionSelection.modelId) } : {}),
                    imageModelId: requestImageModelId,
                    task: requestTask,
                    ...(oneTakeDuration !== undefined ? { durationSeconds: oneTakeDuration } : {}),
                    interactionMode: requestInteractionMode,
                    interactionModeProvenance,
                    webMode: requestWebMode,
                    webSearch: requestWebMode !== 'off',
                    deliverable: selectedDeliverable,
                    intentReason: requestIntent.reason,
                    ...(explicitSkillId ? { skillId: explicitSkillId } : {}),
                    creativeRoute,
                    runId: progressRunId,
                    managedRun: true
                }, {
                signal: requestController.signal,
                projectGrantRevision,
                onRunStatus: (status) => updateAssistantRunStatus(sessionId, agentRequest, status),
                onCommandSteps: (steps) => showAssistantCommandSteps(sessionId, agentRequest, steps),
                onEvent: (event)=>{
                    if (event.type === 'status') updatePendingActivity({
                        stage: event.stage || 'answering',
                        message: event.message || '正在处理…',
                        model: event.model,
                        mode: event.mode,
                        count: event.count
                    });
                    if (event.type === 'delta' && isCurrentRequest()) {
                        streamedText += String(event.text || '');
                        updatePendingContent(streamedText);
                    }
                    if (event.type === 'error') throw new Error(event.message || '助手流式响应失败');
                }
            });
            stopAgentProgress();
            streamUpdateScheduler.flush();
            if (requestController.signal.aborted || !isCurrentRequest()) return;
            void refreshGenerationLogs();
            void refreshAgentModelHealth();
            if (!localCommand && !data.cancelled) {
                const submittedChatModel = requestModelId !== 'auto' ? availableChatModels.find((model)=>model.id === requestModelId) : undefined;
                const actualChatModelId = submittedChatModel?.id || data.modelId || (Array.isArray(data.generations) ? data.generations[0]?.modelId : undefined);
                const actualChatModel = actualChatModelId ? state.models.find((model)=>model.id === actualChatModelId) : undefined;
                const usedChatModel = submittedChatModel || actualChatModel || (requestModelId === 'auto' ? activeAgentChatModel : undefined);
                recordModelCall({
                    context: 'agent',
                    mode: submittedChatModel ? 'manual' : 'auto',
                    providerId: usedChatModel?.providerId,
                    modelId: usedChatModel?.id,
                    params: {
                        webMode: requestWebMode,
                        webSearch: requestWebMode !== 'off'
                    }
                });
            }
            let items = [];
            if (Array.isArray(data.images) && data.images.length) {
                const gen = Array.isArray(data.generations) ? data.generations[0] : null;
                items = await recordImages(data.images, {
                    prompt: gen?.prompt || requestContent,
                    modelId: gen?.modelId,
                    modelName: gen?.modelName,
                    providerName: gen?.providerName,
                    aspectRatio: gen?.aspectRatio || '自动',
                    source: 'agent',
                    references: referenceRecords
                });
            }
            if (requestController.signal.aborted || !isCurrentRequest()) return;
            const files = agentGeneratedChatFiles(data.files, () => uid('file'));
            const completedHistory = mergeAgentRunGuidanceMessages(
                nextMessages,
                pendingChatMessagesRef.current.get(sessionId) || [],
                progressRunId,
            );
            const completed = [
                ...completedHistory,
                {
                    id: pendingId,
                    role: 'assistant',
                    content: data.message || '已完成。',
                    ...(followUpsForMessage(data.followUps, pendingId) ? { followUps: followUpsForMessage(data.followUps, pendingId) } : {}),
                    images: items,
                    generationTaskId: progressRunId,
                    files,
                    progressSteps: data.progressSteps || undefined,
                    executionPlan: data.executionPlan || undefined,
                    verificationSummary: data.verificationSummary || undefined,
                    commandSteps: data.commandSteps || undefined,
                    webSearch: data.webSearch || undefined,
                    webSearchDecision: data.webSearchDecision || undefined,
                    skills: Array.isArray(data.skills) && data.skills.length ? data.skills : undefined,
                    mcpTools: Array.isArray(data.mcpTools) && data.mcpTools.length ? data.mcpTools : undefined,
                    fallbackFrom: data.fallbackFrom || undefined,
                    approval: data.approval || undefined,
                    deliverable: data.deliverable || selectedDeliverable,
                    verificationGap: data.verificationGap, remoteDelivery: data.remoteDelivery,
                    needsInput: data.needsInput === true || data.deliverable === 'CLARIFY',
                    interrupted: data.cancelled || undefined,
                    agentRunStatus: data.cancelled ? agentRequest.runStatus : undefined,
                    intentPreview: data.intentPreview || undefined,
                    ...(requestTask === 'one_take_video_prompt' ? { task: requestTask, durationSeconds: data.durationSeconds || oneTakeDuration } : {})
                }
            ];
            if (!isCurrentRequest()) return;
            pendingChatMessagesRef.current.set(sessionId, completed);
            if (activeChatIdRef.current === sessionId) setMessages(completed);
            await persistAgentSession(sessionId, completed, agentModelId, projectDirectory, requestReasoningEffort);
            pendingChatMessagesRef.current.delete(sessionId);
            return true;
        } catch (error) {
            const errorName = error instanceof Error ? error.name : '';
            const errorMessage = error instanceof Error ? error.message : '';
            const cancelled = agentRequest.stopped || requestController.signal.aborted || errorName === 'AbortError' || errorMessage === 'AGENT_CANCELLED';
            if (isCurrentRequest() && await preserveInterruptedTurn(sessionId, agentRequest, error)) return;
            if (queuedTurn && !agentRequest.submitted && isCurrentRequest() && !cancelled) {
                pendingChatMessagesRef.current.delete(sessionId);
                if (activeChatIdRef.current === sessionId) setMessages(currentSessionMessages);
                notify('排队消息尚未提交，已保留在队列中');
                return;
            }
            if (cancelled) {
                if (isCurrentRequest()) {
                    agentRequest.stopped = true;
                    if (error?.progressSteps?.length) agentRequest.progressSteps = error.progressSteps;
                    if (error?.commandSteps?.length) agentRequest.commandSteps = error.commandSteps;
                    await finalizeStoppedAgentRequest(sessionId, agentRequest);
                }
                return;
            }
            if (!isCurrentRequest()) return;
            const failedHistory = mergeAgentRunGuidanceMessages(
                nextMessages,
                pendingChatMessagesRef.current.get(sessionId) || [],
                progressRunId,
            );
            const failed = [
                ...failedHistory,
                {
                    id: pendingId,
                    role: 'assistant',
                    content: `请求失败：${error instanceof Error ? error.message : '未知错误'}`,
                    generationTaskId: progressRunId,
                    agentError: true,
                    agentErrorModelId: requestModelId,
                    ...(error?.commandSteps?.length ? { commandSteps: error.commandSteps } : {}),
                    ...(error?.progressSteps?.length ? { progressSteps: error.progressSteps } : {})
                }
            ];
            pendingChatMessagesRef.current.delete(sessionId);
            if (activeChatIdRef.current === sessionId) setMessages(failed);
            await persistAgentSession(sessionId, failed, agentModelId, projectDirectory, requestReasoningEffort).catch(()=>undefined);
            void refreshGenerationLogs();
            void refreshAgentModelHealth();
        } finally{
            stopAgentProgress();
            streamUpdateScheduler?.cancel();
            if (isCurrentRequest()) {
                await completeAgentRequest(sessionId, requestId, agentRequest, !queuedTurn || agentRequest.accepted);
            }
        }
    }
    async function resolveAgentApprovalMessage(sessionId, message, outcome) {
        const resolved = await queueChatSave(sessionId, async ()=>{
            const session = await conversationRepository.get(sessionId);
            if (!session) return;
            const updated = applyApprovalOutcomeToSession(session, message.id, outcome, Date.now(), message);
            if (!updated) return;
            await conversationRepository.save(updated);
            setChatSessions((old)=>[
                updated,
                ...old.filter((item)=>item.id !== sessionId)
            ].sort((a, b)=>b.updatedAt - a.updatedAt));
            const inFlight = pendingChatMessagesRef.current.get(sessionId);
            if (inFlight) pendingChatMessagesRef.current.set(sessionId, mergeResolvedApprovalOutcomes(inFlight, updated.messages));
            if (activeChatIdRef.current === sessionId) {
                setMessages((current)=>mergeResolvedApprovalOutcomes(current, updated.messages));
                if (outcome?.agentRunStatus?.mcpJobAvailable && !agentRequestsRef.current.has(sessionId)) setActiveAssistantRunStatus(outcome.agentRunStatus);
            }
            return true;
        });
        if (resolved && !outcome?.agentRunStatus?.mcpJobAvailable) void startNextQueuedAgentTurn(sessionId);
    }
    async function toggleFavorite(item) {
        await assetRepository.patchGallery(item.id, {
            favorite: !item.favorite
        });
        setGallery((old)=>old.map((x)=>x.id === item.id ? {
                    ...x,
                    favorite: !x.favorite
                } : x));
        setResultItems((old)=>old.map((x)=>x.id === item.id ? {
                    ...x,
                    favorite: !x.favorite
                } : x));
        setGenerateTasks((old)=>old.map((task)=>({
                    ...task,
                    items: task.items.map((x)=>x.id === item.id ? {
                            ...x,
                            favorite: !x.favorite
                        } : x)
                })));
    }
    async function reversePrompt(item) {
        if (!availableChatModels.length) return notify('还没有可用对话模型，请先去模型库勾选');
        markHistoryImageViewed(item);
        try {
            let ref;
            if (item.url.startsWith('data:image/')) ref = {
                id: uid('ref'),
                name: `历史-${item.id.slice(-6)}`,
                dataUrl: item.url
            };
            else {
                const response = await fetch(item.url);
                if (!response.ok) throw new Error('无法读取历史图片');
                const blob = await response.blob();
                ref = await createCreativeReferenceFromFile(new File([
                    blob
                ], `历史-${item.id.slice(-6)}.png`, {
                    type: blob.type || 'image/png'
                }), {
                    compressForChat: true,
                    createId: uid,
                });
            }
            setSection('agent');
            await sendAgent('请根据这张图片反推提示词', 'reverse_prompt', [
                ref
            ]);
        } catch (error) {
            notify(error instanceof Error ? error.message : '反推提示词失败');
        }
    }
    async function reversePromptFromReferences(durationSeconds = ONE_TAKE_DEFAULT_DURATION) {
        if (!agentRefs.length) return notify('请先上传一张参考图');
        if (!availableChatModels.length) return notify('还没有可用对话模型，请先去模型库勾选');
        if (agentRefs.length === 1) {
            await sendAgent('请根据我上传的参考图反推提示词', 'reverse_prompt', agentRefs);
            return;
        }
        const duration = normalizeOneTakeDuration(durationSeconds);
        await sendAgent(buildOneTakeVideoRequest(duration), 'one_take_video_prompt', agentRefs, undefined, duration);
    }
    async function refreshAgentSkills() {
        try {
            const response = await fetch('/api/skills', { cache: 'no-store' });
            const data = await response.json();
            setAgentSkills(groupSkillsForPicker(data?.settings?.enabled !== false && Array.isArray(data?.skills) ? data.skills : []));
        } catch {}
    }
    function closeAgentSkillMenu() {
        agentSkillMenuFromSlashRef.current = false;
        setAgentSkillMenuOpen(false);
        setAgentSkillQuery('');
    }
    function openAgentSkillMenu(query) {
        setAgentSkillQuery(query || '');
        setAgentSkillActive(0);
        setAgentSkillMenuOpen(true);
        void refreshAgentSkills();
    }
    function applyAgentSkill(skill) {
        setAgentInput(skillMessageValue(agentDraftValue, skill.name, skill.selectionKind));
        setAgentLongPaste('');
        setAgentSkillId(skill.id);
        setAgentInputBeforeOptimization(null);
        closeAgentSkillMenu();
        window.setTimeout(()=>focusContentEditableToEnd(agentInputRef.current), 0);
    }
    async function optimizeAgentPrompt() {
        const original = agentDraftValue;
        const source = original.trim();
        if (!source) return notify('请先在输入框写下想润色的文字');
        if (!availableChatModels.length) return notify('还没有可用对话模型，请先去模型库勾选');
        if (promptOptimizing) return;
        setPromptOptimizing(true);
        try {
            const optimized = await requestPromptOptimization(source, [], activeAgentModelId, 'polish_text');
            setAgentInputBeforeOptimization(original);
            setAgentLongPaste('');
            setAgentInput(optimized);
            requestAnimationFrame(()=>{
                focusContentEditableToEnd(agentInputRef.current);
            });
            notify('已完成 AI 润色，可继续修改后发送；也可以撤销');
        } catch (error) {
            notify(error instanceof Error ? error.message : 'AI 润色失败');
        } finally{
            setPromptOptimizing(false);
        }
    }
    function undoAgentPromptOptimization() {
        if (agentInputBeforeOptimization === null) return;
        setAgentLongPaste('');
        setAgentInput(agentInputBeforeOptimization);
        setAgentInputBeforeOptimization(null);
        window.setTimeout(()=>focusContentEditableToEnd(agentInputRef.current), 0);
        notify('已撤销 AI 润色');
    }
    async function optimizeGeneratePrompt() {
        const source = generatePrompt.trim();
        if (!source) return notify('请先在提示词框写下想润色的文字');
        if (generateUpscaleMode) return notify('图片超分模式不需要 AI 润色');
        if (!availableChatModels.length) return notify('还没有可用对话模型，请先去模型库勾选');
        if (generatePromptOptimizing) return;
        setGeneratePromptOptimizing(true);
        try {
            const optimized = await requestPromptOptimization(source, [], activeAgentModelId, 'polish_text');
            setGeneratePromptBeforeOptimization(generatePrompt);
            setGeneratePrompt(optimized);
            requestAnimationFrame(()=>{
                focusContentEditableToEnd(generatePromptRef.current);
            });
            notify('已完成 AI 润色，可继续修改后生成；也可以撤销');
        } catch (error) {
            notify(error instanceof Error ? error.message : 'AI 润色失败');
        } finally{
            setGeneratePromptOptimizing(false);
        }
    }
    function undoGeneratePromptOptimization() {
        if (generatePromptBeforeOptimization === null) return;
        setGeneratePrompt(generatePromptBeforeOptimization);
        setGeneratePromptBeforeOptimization(null);
        window.setTimeout(()=>generatePromptRef.current?.focus(), 0);
        notify('已撤销 AI 优化');
    }
    function reuseItem(item) {
        setGeneratePrompt(item.prompt);
        setGeneratePromptBeforeOptimization(null);
        setGenerateWorkflow('generate');
        setGenerateModelId(item.modelId && availableGenerationModels.some((m)=>m.id === item.modelId) ? item.modelId : 'auto');
        setRatio(item.aspectRatio === '自定义' ? '1:1' : item.aspectRatio || '自动');
        setGenerateRefs([]);
        const dimensions = item.outputSize?.split('×').map(Number);
        if (dimensions?.length === 2 && dimensions.every((value)=>value > 0)) {
            const longEdge = Math.max(dimensions[0], dimensions[1]);
            const tier = sizeTiers.find((option)=>option.longEdge === longEdge);
            if (tier) {
                setSizeMode('system');
                setSizeTier(tier.value);
            } else {
                setSizeMode('custom');
                setCustomWidth(dimensions[0]);
                setCustomHeight(dimensions[1]);
            }
        } else {
            const storedTier = sizeTiers.find((option)=>item.outputSize?.toUpperCase().startsWith(option.label));
            if (storedTier) setSizeTier(storedTier.value);
            setSizeMode(item.aspectRatio === '自定义' ? 'custom' : 'system');
        }
        setSection('generate');
        notify('已带入原图参数，可修改后重新生成');
    }
    async function galleryItemToReference(item) {
        if (item.url.startsWith('data:image/')) return {
            id: uid('ref'),
            name: `历史-${item.id.slice(-6)}`,
            dataUrl: item.url
        };
        let sourceUrl = item.url;
        if (/^https?:\/\//i.test(sourceUrl)) {
            const cacheData = await storeImages([{ url: sourceUrl }]);
            const cachedUrl = cacheData?.images?.[0]?.url;
            if (!cacheData.ok || typeof cachedUrl !== 'string' || cachedUrl === sourceUrl) throw new Error('服务端无法读取这张远程图片，可能是图片链接已失效');
            sourceUrl = cachedUrl;
        }
        const response = await fetch(sourceUrl);
        if (!response.ok) throw new Error('无法读取历史图片');
        const blob = await response.blob();
        return createCreativeReferenceFromFile(new File([
            blob
        ], `历史-${item.id.slice(-6)}.png`, {
            type: blob.type || 'image/png'
        }), {
            compressForChat: true,
            createId: uid,
        });
    }
    async function openAngleConsole(item) {
        markHistoryImageViewed(item);
        const originalUrl = item.angle ? item.references?.[0]?.url : item.url;
        if (!originalUrl) return notify('这张结果没有保存原始参考图，请重新添加原图后调整视角');
        const sourceItem = { ...item, url: originalUrl };
        const requestId = uid('angle-open');
        const hasImmediateImage = originalUrl.startsWith('data:image/');
        const optimisticRef = {
            id: uid('ref'),
            name: `历史-${item.id.slice(-6)}`,
            dataUrl: originalUrl,
            pending: true
        };
        angleOpenRequestRef.current = requestId;
        setAngleReference(optimisticRef);
        setAngleCameraSeed(item.angle || null);
        setAngleNoteSeed(item.angleNote || '');
        setAngleCameraStartSeed(null);
        setAngleResults([]);
        setAngleOpenBusy(true);
        setSection('angle');
        notify('正在打开角度控制台，正在准备参考图…');
        if (hasImmediateImage) {
            window.setTimeout(()=>{
                if (angleOpenRequestRef.current !== requestId) return;
                setAngleReference((current)=>current?.id === optimisticRef.id ? {
                        ...current,
                        pending: false
                    } : current);
                setAngleOpenBusy(false);
                notify('已将历史图片带入角度控制台');
            }, 450);
            return;
        }
        try {
            const ref = await galleryItemToReference(sourceItem);
            if (angleOpenRequestRef.current !== requestId) return;
            setAngleReference({
                ...ref,
                id: optimisticRef.id,
                pending: false
            });
            setAngleOpenBusy(false);
            notify('已将历史图片带入角度控制台');
        } catch (error) {
            if (angleOpenRequestRef.current === requestId) {
                setAngleOpenBusy(false);
                setAngleReference(null);
                notify(error instanceof Error ? error.message : '读取历史图片失败');
            }
        }
    }
    async function useAsReference(item, target = 'generate') {
        markHistoryImageViewed(item);
        const optimisticRef = {
            id: uid('ref'),
            name: `历史-${item.id.slice(-6)}.png`,
            dataUrl: item.url,
            pending: true
        };
        const updateRefs = target === 'agent' ? setAgentRefs : setGenerateRefs;
        updateRefs((old)=>[
                optimisticRef,
                ...old
            ].slice(0, 16));
        setSection(target);
        notify(target === 'agent' ? '已加入助手参考图，正在后台准备…' : '已加入生图参考图，正在后台准备…');
        void galleryItemToReference(item).then((preparedRef)=>{
            updateRefs((old)=>old.map((ref)=>ref.id === optimisticRef.id ? {
                        ...preparedRef,
                        id: optimisticRef.id,
                        pending: false
                    } : ref));
        }).catch((error)=>{
            updateRefs((old)=>old.filter((ref)=>ref.id !== optimisticRef.id));
            notify(error instanceof Error ? error.message : '读取历史图片失败');
        });
    }
    function editorDefaults() {
        return {
            sizeMode: 'system',
            sizeTier: '1k',
            customWidth: 1024,
            customHeight: 1024,
            targetSize: 'auto',
            seed: 42,
            colorCorrection: 'wavelet',
            algorithm: 'lanczos',
            upscaleOutputFormat: 'png',
            upscaleOutputQuality: 95,
            mask: null
        };
    }
    function openEdit(item) {
        setEditorMaskOpen(false);
        if (!availableEditModels.length) return notify('还没有支持图片修改的模型，请先到模型库启用带“修改”能力的图片模型。');
        markHistoryImageViewed(item);
        const lastCall = getLastModelCall('edit');
        const saved = lastCall?.params || {};
        const legacySavedMask = item?.params?.mask || item?.mask;
        const restoredMask = typeof legacySavedMask === 'string' ? legacySavedMask : legacySavedMask?.dataUrl || legacySavedMask?.url || null;
        const restoredAnnotations = Array.isArray(item?.annotations) ? item.annotations : Array.isArray(legacySavedMask?.annotations) ? legacySavedMask.annotations : [];
        const restoredFeather = Number.isFinite(Number(item?.feather ?? legacySavedMask?.feather)) ? Math.max(0, Math.min(48, Math.round(Number(item?.feather ?? legacySavedMask?.feather)))) : 0;
        const restoredLegacySource = typeof legacySavedMask === 'object' && legacySavedMask
            ? legacySavedMask.sourceImageDataUrl || legacySavedMask.sourceUrl
            : undefined;
        const dimensions = outputDimensions(item.outputSize);
        const ratio = item.aspectRatio || (dimensions ? exactRatioFromDimensions(dimensions.width, dimensions.height) : '自动');
        const tier = dimensions ? sizeTierFromDimensions(dimensions.width, dimensions.height) : '1k';
        const preset = presetDimensions(ratio === '自动' ? '1:1' : ratio, tier);
        const useCustomSize = Boolean(dimensions && (dimensions.width !== preset.width || dimensions.height !== preset.height));
        const rememberedModel = lastCall?.mode === 'manual' && lastCall.modelId && availableEditModels.some((model)=>model.id === lastCall.modelId) ? lastCall.modelId : 'auto';
        const rememberedRatio = typeof saved.ratio === 'string' && ratios.includes(saved.ratio) ? saved.ratio : ratio;
        const rememberedSizeMode = saved.sizeMode === 'system' || saved.sizeMode === 'custom' ? saved.sizeMode : useCustomSize ? 'custom' : 'system';
        const rememberedTier = sizeTiers.some((entry)=>entry.value === saved.sizeTier) ? saved.sizeTier : tier;
        setEditor({
            mode: 'edit',
            item,
            prompt: '',
            modelId: rememberedModel,
            ratio: rememberedRatio,
            count: typeof saved.count === 'number' ? Math.max(1, Math.min(8, Math.round(saved.count))) : 1,
            quality: typeof saved.quality === 'string' ? saved.quality : '自动',
            fidelity: saved.fidelity === 'low' ? 'low' : 'high',
            scale: 2,
            ...editorDefaults(),
            sizeMode: rememberedSizeMode,
            sizeTier: rememberedTier,
            customWidth: typeof saved.customWidth === 'number' && saved.customWidth > 0 ? Math.round(saved.customWidth) : dimensions?.width || preset.width,
            customHeight: typeof saved.customHeight === 'number' && saved.customHeight > 0 ? Math.round(saved.customHeight) : dimensions?.height || preset.height,
            mask: restoredMask,
            annotations: restoredAnnotations,
            feather: restoredFeather,
            ...(typeof restoredLegacySource === 'string' && restoredLegacySource ? { sourceImageDataUrl: restoredLegacySource } : {}),
            ...(typeof legacySavedMask?.moveSourceMaskDataUrl === 'string' ? { moveSourceMaskDataUrl: legacySavedMask.moveSourceMaskDataUrl } : {})
        });
        if (lastCall) notify('已恢复上次图片修改设置');
    }
    function openUpscale(item) {
        setEditorMaskOpen(false);
        setViewerId(null);
        if (!availableUpscaleModels.length) return notify('还没有可用的超分模型。请到模型库重新读取并启用 SeedVR2-7B。');
        markHistoryImageViewed(item);
        const lastCall = getLastModelCall('upscale');
        const saved = lastCall?.params || {};
        const rememberedModel = lastCall?.mode === 'manual' && lastCall.modelId && availableUpscaleModels.some((model)=>model.id === lastCall.modelId) ? lastCall.modelId : 'auto';
        const dimensions = outputDimensions(item.outputSize);
        const ratio = item.aspectRatio || (dimensions ? exactRatioFromDimensions(dimensions.width, dimensions.height) : '自动');
        setEditor({
            mode: 'upscale',
            item,
            prompt: '',
            modelId: rememberedModel,
            ratio,
            count: 1,
            quality: 'high',
            fidelity: 'high',
            scale: [
                1,
                2,
                3,
                4
            ].includes(saved.upscaleScale) ? saved.upscaleScale : 2,
            ...editorDefaults(),
            sizeMode: 'system',
            sizeTier: dimensions ? sizeTierFromDimensions(dimensions.width, dimensions.height) : '1k',
            customWidth: dimensions?.width || 1024,
            customHeight: dimensions?.height || 1024,
            targetSize: saved.upscaleTarget === 'auto' || saved.upscaleTarget === '1K' || saved.upscaleTarget === '2K' || saved.upscaleTarget === '4K' ? saved.upscaleTarget : 'auto',
            seed: typeof saved.upscaleSeed === 'number' ? Math.max(0, Math.round(saved.upscaleSeed)) : 42,
            colorCorrection: saved.upscaleColorCorrection === 'none' ? 'none' : 'wavelet',
            algorithm: saved.upscaleAlgorithm === 'bicubic' || saved.upscaleAlgorithm === 'nearest' ? saved.upscaleAlgorithm : 'lanczos',
            upscaleOutputFormat: saved.upscaleOutputFormat === 'jpg' || saved.upscaleOutputFormat === 'bmp' ? saved.upscaleOutputFormat : 'png',
            upscaleOutputQuality: typeof saved.upscaleOutputQuality === 'number' && saved.upscaleOutputQuality >= 30 && saved.upscaleOutputQuality <= 100 ? Math.round(saved.upscaleOutputQuality) : 95
        });
        if (lastCall) notify('已恢复上次图片超分设置');
    }
    function openOutpaintEditor(item) {
        markHistoryImageViewed(item);
        setViewerId(null);
        setOutpaintEditor({
            item
        });
    }
    async function publishOutpaintReference(result) {
        if (!outpaintEditor) return;
        const item = outpaintEditor.item;
        const ref = {
            id: uid('ref'),
            name: `扩图白底-${item.id.slice(-6)}.png`,
            dataUrl: result.dataUrl
        };
        setGenerateRefs((old)=>[
                ref,
                ...old.filter((existing)=>existing.id !== ref.id)
            ].slice(0, 16));
        setGenerateWorkflow('generate');
        setGeneratePrompt('Remove white area and fill the scene');
        setGeneratePromptBeforeOptimization(null);
        setSizeMode('custom');
        setCustomWidth(result.width);
        setCustomHeight(result.height);
        setRatio(ratioFromDimensions(result.width, result.height));
        setGenerateMask(null);
        const preferredGenerateModelId = availableGenerationModels.find((model)=>model.id === generateModelId)?.id || availableGenerationModels[0]?.id || 'auto';
        if (generateModelId !== preferredGenerateModelId) setGenerateModelId(preferredGenerateModelId);
        setOutpaintEditor(null);
        setSection('generate');
        window.setTimeout(()=>generatePromptRef.current?.focus(), 0);
        notify('已发布到生图参考图，并填入扩图提示词');
    }
    async function saveLocalImageEdit(result, operations) {
        if (!outpaintEditor) return;
        const item = outpaintEditor.item;
        const label = operations.length ? `本地处理：${operations.join('、')}` : '本地处理：导出副本';
        const items = await recordImages([
            {
                url: result.dataUrl,
                revisedPrompt: label
            }
        ], {
            prompt: item.prompt,
            modelName: '本地图片工具',
            providerName: '本地处理',
            aspectRatio: ratioFromDimensions(result.width, result.height),
            outputSize: `${result.width}×${result.height}`,
            outputFormat: 'png',
            source: 'edit',
            parentId: item.id
        });
        setResultItems((old)=>[
                ...items,
                ...old
            ]);
        setOutpaintEditor(null);
        setSection('generate');
        notify(`已生成本地处理版本${operations.length ? `：${operations.join('、')}` : ''}`);
    }
    function runEditor(e) {
        e.preventDefault();
        const currentEditor = editor;
        if (!currentEditor) return;
        if (currentEditor.mode !== 'upscale' && !currentEditor.prompt.trim()) return notify(currentEditor.mode === 'edit' ? '请描述要怎么修改' : '提示词不能为空');
        const taskId = uid('edit-task');
        const taskDraft = buildEditorTaskDraft(currentEditor, taskId, Date.now());
        setGenerateTasks((old)=>[
                taskDraft,
                ...old
            ]);
        setGenerateClock(Date.now());
        setEditorMaskOpen(false);
        setEditor(null);
        notify('已提交后台任务，可以关闭修改窗口或继续修改下一张；完成后会自动进入创作记录。');
        void processEditorTask(currentEditor, taskId);
    }
    async function waitForUpscaleTask(taskId, initialData = {}) {
        let lastData = initialData;
        for (let attempt = 0; attempt < 120; attempt += 1) {
            await new Promise((resolve)=>window.setTimeout(resolve, attempt === 0 ? 800 : 2000));
            const response = await fetch(`/api/upscale/tasks/${encodeURIComponent(taskId)}?refresh=false`, { cache: 'no-store' });
            const data = await response.json().catch(()=>({}));
            if (!response.ok) throw new Error(data.error || '读取高清任务状态失败');
            lastData = { ...lastData, ...data, taskId, status: data.task?.status || data.status, images: data.images || lastData.images };
            if (lastData.status === 'succeeded') return lastData;
            if (lastData.status === 'cancelled') throw new Error(UPSCALE_CANCELLED_MESSAGE);
            if (lastData.status === 'failed') throw new Error(data.task?.error || '高清处理失败');
        }
        throw new Error('高清处理时间较长，请稍后重试。');
    }
    async function processEditorTask(currentEditor, taskId) {
        const requestStartedAt = performance.now();
        let providerRequestStarted = false;
        let providerResponseReceived = false;
        let successfulHttpResponse = false;
        let editorImagesReceived = false;
        try {
            const sourceSize = currentEditor.mode === 'upscale' ? await loadImageDimensions(currentEditor.item.url) : null;
            const editorUpscaleModel = currentEditor.mode === 'upscale' ? availableUpscaleModels.find((model)=>model.id === currentEditor.modelId) || defaultUpscaleModel : null;
            const { endpoint, body, editorReference, ratio: editRatio, cloudUpscale, cloudOutputFormat: editorCloudOutputFormat } = buildEditorRequest(currentEditor, taskId, sourceSize, editorUpscaleModel);
            providerRequestStarted = true;
            const res = await fetch(endpoint, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(body)
            });
            providerResponseReceived = true;
            successfulHttpResponse = res.ok;
            let data;
            try {
                data = await res.json();
            } catch {
                throw new Error('服务端返回内容无法读取；请先核对任务状态，避免重复提交。');
            }
            if (!res.ok) {
                const error = new Error(data.error || '处理失败');
                error.providerPossiblyAccepted = Boolean(data.providerPossiblyAccepted || data.providerResultWithheld);
                error.providerResultWithheld = Boolean(data.providerResultWithheld);
                error.providerTaskId = data.providerTaskId;
                error.errorCode = data.errorCode;
                throw error;
            }
            if (currentEditor.mode === 'upscale' && data.taskId) patchGenerateTask(taskId, { upscaleTaskId: data.taskId, info: `${data.model?.name || '高清放大'} · 后台处理中` });
            if (currentEditor.mode === 'upscale' && data.taskId && (data.status === 'queued' || data.status === 'processing')) data = await waitForUpscaleTask(data.taskId, data);
            const resultImages = requireEditorImages(data.images);
            editorImagesReceived = true;
            const knownUpscaleModels = [...state.models, ...(state.upscaleModels || [])];
            recordModelCall(buildEditorModelCallInput(currentEditor, data, knownUpscaleModels, cloudUpscale, editorCloudOutputFormat));
            const durationMs = Math.round(performance.now() - requestStartedAt);
            const items = await recordImages(resultImages, buildEditorHistoryMeta(currentEditor, data, durationMs, editorReference, editorCloudOutputFormat, taskId), taskId);
            const info = editorCompletionInfo(currentEditor, data, durationMs, items.length);
            const incomplete = items.length < (currentEditor.mode === 'edit' ? currentEditor.count : 1);
            const taskError = incomplete ? `服务端仅返回 ${items.length}/${currentEditor.mode === 'edit' ? currentEditor.count : 1} 张图片。已收到的结果已保存，可安全重试剩余数量。` : undefined;
            const savedItemIds = new Set(items.map((item)=>item.id));
            setResultItems((old)=>[...items, ...old.filter((item)=>!savedItemIds.has(item.id))]);
            patchGenerateTask(taskId, {
                status: incomplete ? 'error' : 'success',
                completedAt: Date.now(),
                info,
                error: taskError,
                providerPossiblyAccepted: false,
                providerResultWithheld: false,
                resultRecoveryRequired: false,
                items,
                itemIds: items.map((item)=>item.id)
            });
            void refreshGenerationLogs();
            notify(taskError || (currentEditor.mode === 'upscale' ? '后台超分已完成，结果已返回创作记录。' : '后台图片修改已完成，结果已返回创作记录。'));
        } catch (error) {
            const message = error instanceof Error ? error.message : '处理失败';
            const cancelled = message === UPSCALE_CANCELLED_MESSAGE;
            const providerResultWithheld = Boolean(error?.providerResultWithheld);
            const providerPossiblyAccepted = providerResultWithheld || Boolean(error?.providerPossiblyAccepted) || editorImagesReceived || (providerRequestStarted && !providerResponseReceived) || (successfulHttpResponse && !editorImagesReceived);
            const resultRecoveryRequired = editorImagesReceived;
            patchGenerateTask(taskId, {
                status: 'error',
                completedAt: Date.now(),
                error: message,
                ...(cancelled ? { cancelled: true } : {}),
                providerPossiblyAccepted,
                providerResultWithheld,
                resultRecoveryRequired,
                providerTaskId: error?.providerTaskId,
                errorCode: error?.errorCode,
                info: `${currentEditor.mode === 'upscale' ? '图片超分' : '图片修改'} · ${resultRecoveryRequired ? '结果待保存' : providerResultWithheld ? '安全拦截' : providerPossiblyAccepted ? '状态待核对' : cancelled ? '已停止跟踪' : '处理失败'}`
            });
            void refreshGenerationLogs();
            if (resultRecoveryRequired) notify('模型已返回图片，但本机图库保存未完成。请在任务卡片中找回原结果，不要重新调用模型。');
            else if (providerResultWithheld) notify('服务商已返回图片，但蒙版保护处理失败；未将未受保护的结果应用到图库。');
            else if (providerPossiblyAccepted) notify('服务商可能已接收任务，当前结果未确认。请先核对服务商状态，不要重复提交。');
            else notify(cancelled ? '已停止跟踪这条高清任务，服务商可能仍在生成。' : `后台${currentEditor.mode === 'upscale' ? '超分' : '图片修改'}失败：${message}`);
        }
    }
    async function recoverEditorTask(task, controller = new AbortController()) {
        if (!isEditorImageTask(task) || !task.id || editorRecoveryRef.current.has(task.id)) return;
        editorRecoveryRef.current.set(task.id, controller);
        let serverResultFound = false;
        try {
            const recovery = await waitForEditorTaskLog(
                task.id,
                (taskId, signal)=>getGenerationLog(taskId, signal),
                { signal: controller.signal },
            );
            if (controller.signal.aborted) return;
            if (recovery.kind === 'pending') {
                patchGenerateTask(task.id, {
                    status: 'pending',
                    completedAt: undefined,
                    providerPossiblyAccepted: true,
                    info: '图片修改 · 服务端仍在处理，请勿重复提交',
                    error: recovery.message,
                });
                return;
            }
            if (recovery.kind === 'not-found') {
                const providerPossiblyAccepted = Boolean(task.providerPossiblyAccepted);
                patchGenerateTask(task.id, {
                    status: 'error',
                    completedAt: Date.now(),
                    interrupted: true,
                    providerPossiblyAccepted,
                    providerResultWithheld: Boolean(task.providerResultWithheld),
                    resultRecoveryRequired: false,
                    error: providerPossiblyAccepted
                        ? '本机没有找到原任务记录，但此前状态显示服务商可能已接收；请先核对服务商任务或用量，不要直接重提。'
                        : '服务端没有找到这轮编辑任务记录；未发现已提交任务，可以安全重试。',
                    info: providerPossiblyAccepted ? '图片修改 · 服务商状态待核对' : '图片修改 · 服务端未找到任务',
                });
                notify(providerPossiblyAccepted
                    ? '原任务记录暂不可用，未重新提交；请先核对服务商任务状态。'
                    : '未找到已提交的编辑任务，可以恢复参数后安全重试。');
                return;
            }
            if (recovery.kind === 'failed') {
                patchGenerateTask(task.id, {
                    status: 'error',
                    completedAt: Date.now(),
                    providerPossiblyAccepted: recovery.providerPossiblyAccepted,
                    providerResultWithheld: recovery.providerResultWithheld,
                    resultRecoveryRequired: false,
                    providerTaskId: recovery.providerTaskId,
                    errorCode: recovery.errorCode,
                    error: recovery.error,
                    info: recovery.providerResultWithheld ? '图片修改 · 蒙版保护失败，结果已拦截' : recovery.providerPossiblyAccepted ? '图片修改 · 服务商状态待核对' : '图片修改 · 处理失败',
                });
                notify(recovery.providerPossiblyAccepted
                    ? '原任务记录仍未确认结果；为避免重复扣费，没有重新提交。'
                    : recovery.error);
                return;
            }

            serverResultFound = true;

            const source = findEditorTaskSource(task, gallery, recovery.log.references || []);
            const editorState = source ? restoreEditorTaskState(task, source, availableEditModels.map((model)=>model.id)) : null;
            const response = {
                taskId: task.id,
                model: {
                    id: recovery.log.modelId,
                    name: recovery.log.modelName,
                    provider: recovery.log.providerName,
                },
            };
            const durationMs = Number(recovery.log.durationMs) || Math.max(0, Date.now() - Number(task.startedAt || Date.now()));
            const reference = source ? {
                id: source.id,
                name: `上一版-${source.id.slice(-6)}`,
                url: source.url,
            } : null;
            const historyMeta = editorState && reference
                ? {
                    ...buildEditorHistoryMeta(editorState, response, durationMs, reference, undefined, task.id),
                    prompt: task.prompt,
                    modelId: recovery.log.modelId,
                    modelName: recovery.log.modelName,
                    providerName: recovery.log.providerName,
                    aspectRatio: recovery.log.aspectRatio || editorState.ratio,
                    outputSize: recovery.log.outputSize,
                }
                : {
                    prompt: task.prompt,
                    modelId: recovery.log.modelId,
                    modelName: recovery.log.modelName,
                    providerName: recovery.log.providerName,
                    aspectRatio: recovery.log.aspectRatio,
                    outputSize: recovery.log.outputSize,
                    source: 'edit',
                    ...(source ? { parentId: source.id, references: [{ id: source.id, name: reference.name, url: source.url }] } : {}),
                    taskId: task.id,
                    generationMs: durationMs,
                };
            const existingItems = gallery.filter((item)=>item.taskId === task.id);
            const existingUrls = new Set(existingItems.map((item)=>item.url));
            const missing = recovery.images
                .map((image, index)=>({ image, index }))
                .filter(({ image })=>!existingUrls.has(image.url));
            const recoveredItems = missing.length
                ? (await Promise.all(missing.map(({ image, index })=>recordImages([image], historyMeta, task.id, [index])))).flat()
                : [];
            const items = [...existingItems, ...recoveredItems].sort((left, right)=>left.createdAt - right.createdAt);
            if (controller.signal.aborted) return;
            const expectedCount = Math.max(1, Number(task.expectedCount) || 1);
            const incomplete = items.length < expectedCount;
            const error = incomplete ? `服务端已保存 ${items.length}/${expectedCount} 张图片；可安全重试剩余数量。` : undefined;
            const itemIds = new Set(items.map((item)=>item.id));
            setResultItems((old)=>[...items, ...old.filter((item)=>!itemIds.has(item.id))]);
            patchGenerateTask(task.id, {
                status: incomplete ? 'error' : 'success',
                completedAt: Date.now(),
                providerPossiblyAccepted: false,
                providerResultWithheld: false,
                resultRecoveryRequired: false,
                items,
                itemIds: items.map((item)=>item.id),
                error,
                info: incomplete ? `图片修改 · 已恢复 ${items.length}/${expectedCount} 张` : `图片修改 · 已恢复 ${items.length} 张`,
            });
            notify(incomplete ? error : '已从服务端任务记录找回局部编辑结果。');
        } catch (error) {
            if (controller.signal.aborted) return;
            const providerPossiblyAccepted = Boolean(task.providerPossiblyAccepted || task.status === 'pending' || serverResultFound);
            patchGenerateTask(task.id, {
                status: 'error',
                completedAt: Date.now(),
                providerPossiblyAccepted,
                resultRecoveryRequired: serverResultFound,
                error: serverResultFound
                    ? error instanceof Error ? error.message : '本地结果保存失败'
                    : error instanceof Error ? `无法读取服务端任务记录：${error.message}` : '无法读取服务端任务记录；未重新提交。',
                info: serverResultFound ? '图片修改 · 结果待保存' : '图片修改 · 状态待核对',
            });
            notify(serverResultFound
                ? '服务端已有图片结果，但图库保存未完成。可再次点击“找回结果”，不会重新调用模型。'
                : '无法读取原任务记录；没有重新提交图片模型，请检查本地服务后再核对。');
        } finally {
            if (editorRecoveryRef.current.get(task.id) === controller) editorRecoveryRef.current.delete(task.id);
        }
    }
    function askDeleteItems(ids) {
        if (!ids.length) return;
        setConfirmState({
            title: ids.length > 1 ? `删除 ${ids.length} 张图片？` : '删除这张图片？',
            text: '删除后会从本机历史记录中移除，不会影响第三方服务商。',
            danger: true,
            confirmText: '确认删除',
            action: async ()=>{
                await assetRepository.removeGallery(ids);
                setGallery((old)=>old.filter((x)=>!ids.includes(x.id)));
                setResultItems((old)=>old.filter((x)=>!ids.includes(x.id)));
                setGenerateTasks((old)=>old.map((task)=>({
                            ...task,
                            items: task.items.filter((x)=>!ids.includes(x.id)),
                            itemIds: task.itemIds?.filter((id)=>!ids.includes(id))
                        })));
                setSelectedHistory(new Set());
                if (viewerId && ids.includes(viewerId)) setViewerId(null);
                notify('已删除');
            }
        });
    }
    async function copyPrompt(text) {
        try {
            await navigator.clipboard.writeText(text);
            notify('提示词已复制');
        } catch  {
            notify('复制失败');
        }
    }
    async function copyMessage(text) {
        try {
            await navigator.clipboard.writeText(text);
            notify('消息已复制');
        } catch  {
            notify('复制失败');
        }
    }
    async function shareConversation() {
        if (shareBusy) return;
        if (!selectedShareMessages.length) return notify('请至少选择一组已完成的问答内容');
        if (activeAgentBusy || selectedShareMessages.some((message)=>message.pending)) return notify('请等待当前回答完成后再分享');
        setShareBusy(true);
        try {
            const result = await createShareConversationPreview(selectedShareMessages);
            const url = URL.createObjectURL(result.blob);
            setSharePreview({
                url,
                width: result.width,
                height: result.height,
                filename: `SANMAO-对话分享-${new Date().toISOString().slice(0, 10)}.png`
            });
        } catch (error) {
            notify(error instanceof Error ? error.message : '分享长图生成失败');
        } finally {
            setShareBusy(false);
        }
    }
    function downloadSharePreview() {
        if (!sharePreview) return;
        const anchor = document.createElement('a');
        anchor.href = sharePreview.url;
        anchor.download = sharePreview.filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        notify('分享长图已下载');
    }
    async function copyAuthorWechat() {
        try {
            await navigator.clipboard.writeText('wcsanmao');
            notify('微信号已复制：wcsanmao');
        } catch  {
            notify('微信号：wcsanmao');
        }
    }
    function captureMessageSelection(container) {
        const selection = window.getSelection();
        const text = selection?.toString().trim() || '';
        if (!selection || selection.isCollapsed || !text || !selection.anchorNode || !selection.focusNode || !selection.rangeCount || !container.contains(selection.anchorNode) || !container.contains(selection.focusNode)) return setSelectionPush(null);
        const rect = selection.getRangeAt(0).getBoundingClientRect();
        const toolbarWidth = Math.min(360, Math.max(280, window.innerWidth - 24));
        const toolbarHeight = window.innerWidth <= 520 ? 146 : 126;
        const gap = 12;
        const showBelow = rect.top < toolbarHeight + gap + 18 && window.innerHeight - rect.bottom > rect.top;
        const selectionCenter = rect.left + rect.width / 2;
        const halfCard = toolbarWidth / 2;
        const x = Math.min(window.innerWidth - halfCard - 12, Math.max(halfCard + 12, selectionCenter));
        setSelectionPush({
            text,
            x,
            y: showBelow ? Math.min(window.innerHeight - gap, rect.bottom + gap) : Math.max(gap, rect.top - gap),
            placement: showBelow ? 'below' : 'above'
        });
    }
    function pushTextToGenerate(text, navigate = true) {
        const nextText = text.trim();
        if (!nextText) return;
        setGeneratePromptBeforeOptimization(null);
        setGeneratePrompt((current)=>{
            const existing = current.trimEnd();
            return existing ? `${existing}\n${nextText}` : nextText;
        });
        setSelectionPush(null);
        window.getSelection()?.removeAllRanges();
        if (navigate) {
            setSection('generate');
            window.setTimeout(()=>generatePromptRef.current?.focus(), 0);
            notify('已追加到生图提示词，并已跳转');
        } else {
            notify('已追加到生图提示词，可继续选择内容');
        }
    }
    function pushTextToVideo(text, navigate = true, durationSeconds) {
        const nextText = text.trim();
        if (!nextText) return;
        if (!availableVideoModels.length) {
            setSelectionPush(null);
            notify('请先在模型库启用视频模型');
            return;
        }
        setVideoPromptPrefill((current)=>{
            const existing = current?.trimEnd() || '';
            return existing ? `${existing}\n${nextText}` : nextText;
        });
        setVideoDurationPrefill(durationSeconds === undefined ? null : normalizeOneTakeDuration(durationSeconds));
        setSelectionPush(null);
        window.getSelection()?.removeAllRanges();
        if (navigate) {
            setSection('video');
            notify('已追加到视频提示词，并已跳转');
        } else {
            notify('已追加到视频提示词，可继续选择内容');
        }
    }
    function restoreVideoTask(task) {
        setVideoTaskPrefill(task);
        setSection('video');
    }
    function resetViewerView() {
        setViewerZoom(1);
        setViewerPan({
            x: 0,
            y: 0
        });
    }
    const VIDEO_QUEUE_MAX = 20;

    function pushVideoQueueItem(item) {
        if (!availableVideoModels.length) {
            notify('请先在模型库启用视频模型');
            return false;
        }
        if (videoReferenceQueue.some((queued)=>queued.id === item.id)) {
            notify('该图片已在视频队列');
            return false;
        }
        if (videoReferenceQueue.length >= VIDEO_QUEUE_MAX) {
            notify('视频参考队列最多 ' + VIDEO_QUEUE_MAX + ' 张，请先清理');
            return false;
        }
        markHistoryImageViewed(item);
        setVideoReferenceQueue((current)=>[
            ...current,
            {
                id: item.id,
                url: item.url
            }
        ]);
        notify('已加入视频参考，可继续选择图片');
        return true;
    }
    function pushToVideo(item) {
        void pushVideoQueueItem(item);
    }
    function pushSelectedToVideo() {
        if (!availableVideoModels.length) {
            notify('请先在模型库启用视频模型');
            return;
        }
        const queuedIds = new Set(videoReferenceQueue.map((queued)=>queued.id));
        const additions = [];
        let duplicateCount = 0;
        for (const id of selectedHistory) {
            const item = gallery.find((entry)=>entry.id === id);
            if (!item) continue;
            if (queuedIds.has(item.id)) {
                duplicateCount++;
                continue;
            }
            if (videoReferenceQueue.length + additions.length >= VIDEO_QUEUE_MAX) break;
            queuedIds.add(item.id);
            additions.push({
                id: item.id,
                url: item.url
            });
        }
        if (!additions.length) {
            notify(duplicateCount ? '所选图片都已在视频队列' : '没有可推送的作品');
            return;
        }
        setVideoReferenceQueue((current)=>[
            ...current,
            ...additions
        ]);
        notify('已加入 ' + additions.length + ' 张到视频参考');
    }
    function clearVideoQueue() {
        setVideoReferenceQueue([]);
    }
    async function goVideoFromQueue() {
        if (!videoReferenceQueue.length) return;
        const queueSnapshot = videoReferenceQueue;
        const results = await Promise.allSettled(queueSnapshot.map(async (queued)=>{
            const item = gallery.find((entry)=>entry.id === queued.id) || gallery.find((entry)=>entry.url === queued.url);
            if (!item) throw new Error('找不到对应作品');
            const prepared = await galleryItemToReference(item);
            return {
                name: prepared.name,
                url: prepared.dataUrl,
                kind: 'image'
            };
        }));
        const resolved = [];
        let failedCount = 0;
        for (const result of results) {
            if (result.status === 'fulfilled') resolved.push(result.value);
            else failedCount++;
        }
        if (!resolved.length) {
            notify('没有可用的图片，请重试');
            return;
        }
        if (failedCount) notify('有 ' + failedCount + ' 张图片无法读取，已跳过');
        const capped = resolved.slice(0, VIDEO_QUEUE_MAX);
        setVideoMediaPrefill(capped);
        setVideoMediaPrefillToken((token)=>token + 1);
        setVideoReferenceQueue([]);
        setSection('video');
        if (!failedCount) notify('已带入 ' + capped.length + ' 张参考图到视频');
    }
    function adjustViewerZoom(next) {
        const value = Math.min(10, Math.max(0.25, Math.round(next * 20) / 20));
        setViewerZoom(value);
        if (value <= 1) setViewerPan({
            x: 0,
            y: 0
        });
    }
    function handleViewerWheel(event) {
        event.preventDefault();
        adjustViewerZoom(viewerZoom + (event.deltaY < 0 ? 0.1 : -0.1));
    }
    function handleViewerPointerDown(event) {
        if (viewerZoom <= 1 || event.target.closest('button')) return;
        const stage = event.currentTarget;
        viewerDragRef.current = {
            active: true,
            x: event.clientX,
            y: event.clientY,
            panX: viewerPan.x,
            panY: viewerPan.y
        };
        stage.setPointerCapture(event.pointerId);
        setViewerDragging(true);
        event.preventDefault();
    }
    function handleViewerPointerMove(event) {
        const drag = viewerDragRef.current;
        if (!drag.active) return;
        setViewerPan({
            x: drag.panX + event.clientX - drag.x,
            y: drag.panY + event.clientY - drag.y
        });
    }
    function handleViewerPointerUp(event) {
        if (!viewerDragRef.current.active) return;
        viewerDragRef.current.active = false;
        setViewerDragging(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    }
    function scrollModelLibrary(position) {
        if (typeof window === 'undefined') return;
        window.scrollTo({
            top: position === 'bottom' ? document.documentElement.scrollHeight : 0,
            behavior: document.documentElement.dataset.motion === 'off' ? 'instant' : 'smooth'
        });
    }
    function scrollPaginationToTop() {
        if (typeof window === 'undefined') return;
        window.scrollTo({
            top: 0,
            left: 0,
            behavior: 'auto'
        });
    }
    function renderModelCard(model) {
        const inUse = model.enabled && model.published;
        const favorite = modelFavorites.includes(model.id);
        const capabilityLabel = (cap)=>cap === 'chat' ? '对话' : cap === 'vision' ? '识图' : cap === 'edit' ? '改图' : cap === 'reference' ? '参考图' : cap === 'typography' ? '文字' : cap === 'generate' ? '生图' : cap === 'upscale' ? '超分' : cap === 'web-search' ? '原生联网' : cap === 'video-generate' ? '视频生成' : cap === 'video-edit' ? '视频编辑' : cap === 'video-extend' ? '视频扩展' : cap === 'video-first-frame' ? '首帧' : cap === 'video-reference' ? '多图参考' : cap === 'video-audio' ? '音频' : cap === 'speech' ? '配音' : cap === 'music-generate' ? '音乐生成' : cap === 'sound-effect' ? '音效' : cap === 'audio-conversation' ? '音频对话' : cap === 'transcription' ? '语音转写' : cap === '3d-generate' ? '三维生成' : cap;
        return /*#__PURE__*/ _jsxs("article", {
            className: `model-card surface ${inUse ? 'in-use' : ''}`,
            children: [
                /*#__PURE__*/ _jsx("button", {
                    className: `use-check ${inUse ? 'checked' : ''}`,
                    onClick: ()=>void toggleModelUse(model),
                    title: inUse ? '停止使用' : '使用这个模型',
                    "aria-label": (inUse ? '停止使用 ' : '使用模型 ') + model.displayName,
                    "aria-pressed": inUse,
                    children: inUse && /*#__PURE__*/ _jsx(Icon, {
                        name: "check",
                        size: 15
                    })
                }),
                /*#__PURE__*/ _jsx("button", {
                    type: "button",
                    className: `model-card-favorite ${favorite ? 'active' : ''}`,
                    onClick: ()=>setModelFavorite(model.id, !favorite),
                    title: favorite ? '取消收藏' : '收藏模型',
                    "aria-pressed": favorite,
                    "aria-label": favorite ? '取消收藏' : '收藏模型',
                    children: /*#__PURE__*/ _jsx(Icon, { name: "star", size: 17 })
                }),
                model.source === 'manual' && /*#__PURE__*/ _jsx("button", {
                    type: "button",
                    className: "model-card-delete",
                    onClick: ()=>askDeleteManualModel(model),
                    title: "删除手动登记模型",
                    "aria-label": "删除手动登记模型",
                    children: /*#__PURE__*/ _jsx(Icon, {
                        name: "trash",
                        size: 14
                    })
                }),
                /*#__PURE__*/ _jsxs("div", {
                    className: "model-card-main",
                    children: [
                        /*#__PURE__*/ _jsxs("div", {
                            className: "model-card-title",
                            children: [
                                /*#__PURE__*/ _jsx("strong", {
                                    title: model.displayName,
                                    children: model.displayName
                                }),
                                /*#__PURE__*/ _jsx("span", {
                                    className: `kind-badge ${model.kind}`,
                                    children: modelLibraryCategoryLabel(model)
                                }),
                                model.source === 'manual' && /*#__PURE__*/ _jsx("span", {
                                    className: "model-source-badge",
                                    children: "手动"
                                }),
                                modelClassificationLabel(model) && /*#__PURE__*/ _jsx("span", {
                                    className: "model-classification-badge",
                                    title: modelClassificationHint(model),
                                    children: modelClassificationLabel(model)
                                }),
                                model.billing && /*#__PURE__*/ _jsx("span", {
                                    className: `billing-badge ${model.billing}`,
                                    children: agnesBillingLabel(model.billing)
                                }),
                                inUse && /*#__PURE__*/ _jsx("span", {
                                    className: "model-use-status",
                                    children: "使用中"
                                })
                            ]
                        }),
                        /*#__PURE__*/ _jsxs("div", {
                            className: "model-card-meta",
                            children: [
                                /*#__PURE__*/ _jsx("span", { title: model.providerName, children: model.providerName }),
                                /*#__PURE__*/ _jsx("small", { title: model.rawId, children: model.rawId })
                            ]
                        })
                    ]
                }),
                /*#__PURE__*/ _jsxs("div", {
                    className: "model-type-control",
                    children: [
                        /*#__PURE__*/ _jsxs("div", {
                            className: "segmented mini model-kind-segmented",
                            role: "group",
                            "aria-label": `${model.displayName} 的模型分类`,
                            children: [
                                /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    className: `model-kind-option chat ${model.kind === 'chat' ? 'active' : ''}`,
                                    "aria-pressed": model.kind === 'chat',
                                    disabled: modelKindBusy.has(model.id),
                                    onClick: ()=>void setModelKind(model, 'chat'),
                                    children: "对话"
                                }),
                                /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    className: `model-kind-option image ${model.kind === 'image' ? 'active' : ''}`,
                                    "aria-pressed": model.kind === 'image',
                                    disabled: modelKindBusy.has(model.id),
                                    onClick: ()=>void setModelKind(model, 'image'),
                                    children: "图片"
                                }),
                                /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    className: `model-kind-option video ${model.kind === 'video' ? 'active' : ''}`,
                                    "aria-pressed": model.kind === 'video',
                                    disabled: modelKindBusy.has(model.id),
                                    onClick: ()=>void setModelKind(model, 'video'),
                                    children: "视频"
                                }),
                                /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    className: `model-kind-option audio ${model.kind === 'audio' ? 'active' : ''}`,
                                    "aria-pressed": model.kind === 'audio',
                                    disabled: modelKindBusy.has(model.id),
                                    onClick: ()=>void setModelKind(model, 'audio'),
                                    children: "音频"
                                }),
                                /*#__PURE__*/ _jsx("button", {
                                    type: "button",
                                    className: `model-kind-option 3d ${model.kind === '3d' ? 'active' : ''}`,
                                    "aria-pressed": model.kind === '3d',
                                    disabled: modelKindBusy.has(model.id),
                                    onClick: ()=>void setModelKind(model, '3d'),
                                    children: "三维"
                                })
                            ]
                        })
                    ]
                }),
                 /*#__PURE__*/ _jsx("div", {
                     className: "capability-tags",
                     children: model.capabilities.slice(0, 5).map((cap)=>/*#__PURE__*/ _jsx("span", {
                             className: `capability-tag-${cap}`,
                             children: capabilityLabel(cap)
                         }, cap))
                 }),
            ]
        }, model.id);
    }
    const imageModeActive = section === 'generate' || section === 'angle';
    if (welcomeStage === 'boot') {
        return /*#__PURE__*/ _jsxs("div", {
            className: "welcome-boot",
            children: [
                /*#__PURE__*/ _jsx("span", {
                    className: "loader"
                }),
                /*#__PURE__*/ _jsx("p", {
                    children: "正在读取本地配置…"
                })
            ]
        });
    }
    if (welcomeStage === 'welcome') {
        return /*#__PURE__*/ _jsx(WelcomeExperience, {
            theme,
            onEnter: ()=>enterWelcome()
        });
    }
    return /*#__PURE__*/ _jsxs(WorkspaceShell, {
        section: section,
        sidebarOpen: sidebarOpen,
        children: [
            /*#__PURE__*/ _jsx(UpdateNotice, {}),
            /*#__PURE__*/ _jsxs("aside", {
                className: `sidebar ${sidebarOpen ? 'expanded' : ''} ${section === 'agent' ? 'agent-context' : ''}`,
                "aria-label": "侧边导航",
                children: [
                    /*#__PURE__*/ _jsx(SidebarBrandHeader, {
                        sidebarOpen: sidebarOpen,
                        Icon: Icon,
                        onToggle: ()=>setSidebarOpen((open)=>!open),
                        onBrandClick: ()=>{
                            setSection('agent');
                            closeSidebarOnMobile();
                        }
                    }),
                    section === 'agent' && /*#__PURE__*/ _jsx(SidebarNewSessionButton, {
                        sidebarOpen: sidebarOpen,
                        mode: agentInteractionMode,
                        Icon: Icon,
                        onStartAuto: ()=>{
                            setAgentInteractionModePreference('auto');
                            startNewChat();
                            closeSidebarOnMobile();
                        },
                        onStartConversation: ()=>{
                            setAgentInteractionModePreference('conversation');
                            startNewChat();
                            closeSidebarOnMobile();
                        },
                        onStartWork: ()=>{
                            setAgentInteractionModePreference('work');
                            startNewChat();
                            closeSidebarOnMobile();
                        }
                    }),
                    /*#__PURE__*/ _jsx(SidebarChatHistory, {
                        visible: sidebarOpen && section === 'agent',
                        sessions: chatSessions,
                        filteredSessions: filteredChatSessions,
                        personaChatCount: personaChatCount,
                        personaOnly: chatPersonaOnly,
                        search: chatHistorySearch,
                        selectionMode: chatSelectionMode,
                        selectedIds: selectedChatSessions,
                        activeChatId: activeChatId,
                        busyChatIds: busyChatIds,
                        renamingChatId: renamingChatId,
                        renamingChatTitle: renamingChatTitle,
                        Icon: Icon,
                        formatTime: formatTime,
                        historyGroupLabel: chatHistoryGroupLabel,
                        personaBadgeLabel: personaBadgeLabel,
                        onTogglePersonaFilter: ()=>setChatPersonaOnly((prev)=>!prev),
                        onSearchChange: (event)=>setChatHistorySearch(event.target.value),
                        onClearSearch: ()=>setChatHistorySearch(''),
                        onToggleSelectionMode: toggleChatSelectionMode,
                        onOpenSession: (session, mode)=>{
                            setAgentInteractionModePreference(mode);
                            openChatSession(session);
                            closeSidebarOnMobile();
                        },
                        onBeginRename: beginChatRename,
                        onRenameTitleChange: (event)=>setRenamingChatTitle(event.target.value),
                        onCommitRename: commitChatRename,
                        onCancelRename: cancelChatRename,
                        onToggleSessionSelection: toggleChatSessionSelection,
                        onDeleteSession: askDeleteChatSession,
                        onToggleAll: toggleAllChatSessionSelection,
                        onDeleteSelected: deleteSelectedChatSessions
                    }),
                    /*#__PURE__*/ _jsx(SidebarNavigation, {
                        section: section,
                        sidebarOpen: sidebarOpen,
                        managementNavOpen: managementNavOpen,
                        historyNotice: historyNotice,
                        logErrorNotice: logErrorNotice,
                        scheduleUnreadCount,
                        Icon: Icon,
                        onSection: (nextSection)=>{
                            setSection(nextSection);
                            closeSidebarOnMobile();
                        },
                        onRecordClick: ()=>{
                            markHistoryNoticeSeen();
                            const nextRecordTab = logErrorNotice ? 'tasks' : 'works';
                            setRecordTab(nextRecordTab);
                            setSection(nextRecordTab === 'tasks' ? 'logs' : 'history');
                            closeSidebarOnMobile();
                        },
                        onToggleManagement: ()=>setManagementNavOpen((open)=>!open)
                    }),
                    /*#__PURE__*/ _jsx("div", {
                        className: "sidebar-fill"
                    }),
                    /*#__PURE__*/ _jsx(SidebarFooterActions, {
                        sidebarOpen: sidebarOpen,
                        imageModelCount: availableImageModels.length,
                        chatModelCount: availableChatModels.length,
                        videoModelCount: availableVideoModels.length,
                        audioModelCount: activeProviderModels.filter((model)=>model.enabled && model.published && model.kind === 'audio').length,
                        threeDModelCount: activeProviderModels.filter((model)=>model.enabled && model.published && model.kind === '3d').length,
                        Icon: Icon,
                        onOpenModels: ()=>{
                            setManagementNavOpen(true);
                            setSection('models');
                            closeSidebarOnMobile();
                        },
                        onOpenSupport: ()=>{
                            setSupportTab('community');
                            setSupportOpen(true);
                        }
                    })
                ]
            }),
            /*#__PURE__*/ _jsxs(MainColumn, {
                children: [
                    /*#__PURE__*/ _jsx(WorkspaceTopbar, {
                        section: section,
                        sidebarOpen: sidebarOpen,
                        theme: theme,
                        syncStatus: workspaceFeedback.status,
                        taskSummary: workspaceTaskSummary,
                        agentSources: section === 'agent' && /*#__PURE__*/ _jsx(AgentConversationSources, {
                            messages,
                            Icon,
                            onJump: jumpToMessage,
                            onPreview: openChatFilePreview,
                            onDownload: (file)=>void downloadChatFile(file).catch(()=>notify('文件下载失败'))
                        }, activeChatId || 'new'),
                        Icon: Icon,
                        onOpenSidebar: ()=>setSidebarOpen(true),
                        onGoAgent: ()=>setSection('agent'),
                        onGoGenerate: ()=>{
                            setSection('generate');
                            closeSidebarOnMobile();
                        },
                        onGoVideo: ()=>{
                            setSection('video');
                            closeSidebarOnMobile();
                        },
                        onGoAudio: ()=>{
                            setSection('audio');
                            closeSidebarOnMobile();
                        },
                        onGoTasks: ()=>{
                            setRecordTab('tasks');
                            markLogErrorNoticeSeen();
                            setSection('logs');
                            closeSidebarOnMobile();
                        },
                        onToggleTheme: toggleTheme,
                        onCanvasClick: closeSidebarOnMobile
                    }),
                    loadingState ? /*#__PURE__*/ _jsxs("div", {
                        className: "page-loading",
                        children: [
                            /*#__PURE__*/ _jsx("span", {
                                className: "loader"
                            }),
                            /*#__PURE__*/ _jsx("p", {
                                children: "正在读取本地配置…"
                            })
                        ]
                    }) : /*#__PURE__*/ _jsxs(_Fragment, {
                        children: [
                            section === 'agent' && /*#__PURE__*/ _jsxs("section", {
                                className: "agent-page",
                                onClick: ps2AeFiles.openFromChat,
                                onDragOver: (e)=>e.preventDefault(),
                                onDrop: (e)=>{
                                    e.preventDefault();
                                    if (e.dataTransfer.files?.length) void addAgentAttachments(e.dataTransfer.files);
                                },
                                children: [
                                    ps2AeFiles.dialog,
                                    !messages.length ? /*#__PURE__*/ _jsx(AgentWelcome, {
                                        orbState: agentOrbStatus.phase,
                                        examples: examples,
                                        interactionMode: agentInteractionMode,
                                        onInteractionModeChange: setAgentInteractionModePreference,
                                        recentDraft: recentAgentDraft,
                                        onSelectExample: (example, label)=>selectAgentExample(example, label)
                                    }) : /*#__PURE__*/ _jsxs(_Fragment, {
                                        children: [
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "message-list",
                                                children: [
                                            messages.map((message)=>/*#__PURE__*/ _jsxs("article", {
                                                    id: `message-${message.id}`,
                                                    className: `message ${message.role} ${message.interrupted ? 'interrupted' : ''} ${conversationNavActiveId === message.id ? 'conversation-nav-highlight' : ''} ${agentMessageSelectionActive ? 'selecting' : ''} ${shareSelectionMode && selectedShareGroups.has(shareGroupByMessageId.get(message.id)?.id) ? 'share-selected' : ''}`,
                                                    children: [
                                                        /*#__PURE__*/ _jsx(AgentMessageAvatar, {
                                                            role: message.role,
                                                            pending: message.pending,
                                                            orbState: agentOrbStatus.phase
                                                        }),
                                                        /*#__PURE__*/ _jsxs("div", {
                                                            className: `message-body ${agentMessageSelectionActive ? 'selecting' : ''}`,
                                                            onMouseUp: (e)=>captureMessageSelection(e.currentTarget),
                                                            children: [
                                                                agentMessageSelectionMode && /*#__PURE__*/ _jsxs("label", {
                                                                    className: "message-selection-toggle",
                                                                    title: "选择这条消息",
                                                                    children: [
                                                                        /*#__PURE__*/ _jsx("input", {
                                                                            type: "checkbox",
                                                                            checked: selectedAgentMessages.has(message.id),
                                                                            disabled: message.pending,
                                                                            onChange: ()=>toggleAgentMessageSelection(message.id)
                                                                        }),
                                                                        /*#__PURE__*/ _jsx("span", {})
                                                                    ]
                                                                }),
                                                                shareSelectionMode && shareGroupByMessageId.get(message.id)?.messageIds[0] === message.id && /*#__PURE__*/ _jsxs("label", {
                                                                    className: "message-selection-toggle share-selection-toggle",
                                                                    title: shareGroupByMessageId.get(message.id)?.label || '选择问答组',
                                                                    children: [
                                                                        /*#__PURE__*/ _jsx("input", {
                                                                            type: "checkbox",
                                                                            checked: selectedShareGroups.has(shareGroupByMessageId.get(message.id)?.id),
                                                                            disabled: !shareGroupByMessageId.get(message.id)?.selectable,
                                                                            onChange: ()=>toggleShareGroupSelection(shareGroupByMessageId.get(message.id)?.id)
                                                                        }),
                                                                        /*#__PURE__*/ _jsx("span", {})
                                                                    ]
                                                                }),
                                                                /*#__PURE__*/ _jsxs(AgentMessageLabel, {
                                                                    className: "message-label",
                                                                    children: [
                                                                        /*#__PURE__*/ _jsx("span", {
                                                                            children: message.role === 'user' ? '你' : 'SANMAO.AI'
                                                                        }),
                                                                          message.role === 'user' && message.queued && /*#__PURE__*/ _jsx("small", {
                                                                              className: "message-queued-badge",
                                                                              children: "排队中"
                                                                          }),
                                                                         message.role === 'assistant' && message.interrupted && /*#__PURE__*/ _jsx("small", {
                                                                             className: "message-interrupted-badge",
                                                                             children: message.agentRunRecoveryIssue ? '状态待核实' : message.agentRunStatus?.state === 'interrupted' ? (message.agentRunStatus.mcpJobAvailable ? '等待外部结果' : '任务中断') : message.agentRunStatus?.state === 'cancelled' ? '任务已取消' : '已停止'
                                                                         }),
                                                                         message.role === 'assistant' && !message.pending && (message.webSearch || message.webSearchDecision) && /*#__PURE__*/ _jsxs("small", {
                                                                             className: "message-web-badge",
                                                                             children: [
                                                                                 message.webSearchDecision?.status === 'disabled' ? '联网已关闭' : message.webSearchDecision?.status === 'failed' ? '联网搜索失败，已如实回答' : message.webSearch ? message.webSearch.source === 'native' ? '模型原生联网' : message.webSearch.fallbackFrom === 'native' ? '外部搜索 API（原生搜索失败后回退）' : '外部搜索 API' : '智能联网：本轮未触发',
                                                                                 message.webSearchDecision?.status === 'failed' ? ' · 未获得可靠来源' : message.webSearch?.resultCount ? ` · ${message.webSearch.resultCount} 条来源` : ''
                                                                             ]
                                                                         }),
                                                                        message.role === 'assistant' && !message.pending && message.fallbackFrom && /*#__PURE__*/ _jsx("small", {
                                                                            className: "message-model-fallback-badge",
                                                                            children: `模型异常，已切换：${message.fallbackFrom}`
                                                                        }),
                                                                        message.role === 'assistant' && !message.pending && message.skills?.length && /*#__PURE__*/ _jsx("small", {
                                                                            className: "message-skill-badge",
                                                                            children: `技能：${message.skills.map((skill)=>skill.name).join('、')}`
                                                                        }),
                                                                        message.role === 'assistant' && !message.pending && message.mcpTools?.length && /*#__PURE__*/ _jsx("button", {
                                                                            type: "button",
                                                                            className: "message-mcp-detail",
                                                                            title: "查看本轮 MCP 服务、工具及执行结果",
                                                                            "aria-expanded": activeMcpMessageId === message.id,
                                                                            onClick: (event)=>{
                                                                                event.stopPropagation();
                                                                                setActiveMcpMessageId((current)=>current === message.id ? null : message.id);
                                                                            },
                                                                            children: /*#__PURE__*/ _jsx("small", {
                                                                                className: "message-mcp-badge",
                                                                                children: `MCP · ${message.mcpTools.length} 次调用${message.mcpTools.some((tool)=>!tool.ok) ? ' · 含失败' : ''}`
                                                                            })
                                                                        }),
                                                                         message.role === 'assistant' && !message.pending && !message.remoteDelivery && message.intentPreview && /*#__PURE__*/ _jsx(AgentIntentPreview, {
                                                                             preview: message.intentPreview
                                                                         }),
                                                                         message.role === 'assistant' && !message.pending && message.needsInput && /*#__PURE__*/ _jsx("small", {
                                                                             className: "message-needs-input-badge",
                                                                             children: "等待补充信息"
                                                                         }),
                                                                         message.role === 'assistant' && !message.pending && !message.agentRunStatus?.mcpJobAvailable && (message.remoteDelivery || !message.intentPreview || message.verificationGap) && /*#__PURE__*/ _jsx(AgentDeliveryBadge, {
                                                                             verificationGap: message.verificationGap, remoteDelivery: message.remoteDelivery,
                                                                             deliverable: message.deliverable,
                                                                             files: message.files,
                                                                             hasApproval: Boolean(message.approval || (message.approvalResult && !message.verificationGap))
                                                                         }),
                                                                        message.role === 'assistant' && !message.pending && messageVersionsFor(message).length > 1 && /*#__PURE__*/ _jsx(AgentMessageVersionSwitch, {
                                                                            index: messageVersionIndex(message),
                                                                            total: messageVersionsFor(message).length,
                                                                            retrying: message.retrying,
                                                                            Icon: Icon,
                                                                            onPrevious: ()=>switchAgentMessageVersion(message, messageVersionIndex(message) - 1),
                                                                            onNext: ()=>switchAgentMessageVersion(message, messageVersionIndex(message) + 1)
                                                                        })
                                                                    ]
                                                                }),
                                                                message.role === 'assistant' && !message.pending && message.approval && /*#__PURE__*/ _jsx(AgentApprovalCard, {
                                                                    approval: message.approval,
                                                                    onResolved: (outcome)=>resolveAgentApprovalMessage(activeChatId, message, outcome)
                                                                }, message.approval.id),
                                                                message.role === 'assistant' && !message.pending && message.approvalResult && (message.content !== message.approvalResult || message.filesystemUndos?.length > 0) && /*#__PURE__*/ _jsx(AgentApprovalResult, {
                                                                    message: message.approvalResult,
                                                                    filesystemUndos: message.filesystemUndos,
                                                                    onResolved: (outcome)=>resolveAgentApprovalMessage(activeChatId, message, outcome)
                                                                }),
                                                                message.references?.length ? /*#__PURE__*/ _jsx(AgentMessageReferences, {
                                                                    references: message.references,
                                                                    resolveUrl: creativeReferenceUrl,
                                                                    onPreview: setMessageReferencePreview
                                                                }) : null,
                                                                message.images?.length ? /*#__PURE__*/ _jsx(AgentMessageImages, {
                                                                    images: message.images,
                                                                    renderImage: (item)=>/*#__PURE__*/ _jsx(ImageCard, {
                                                                            Icon,
                                                                            sourceLabel: gallerySourceLabel,
                                                                            item: item,
                                                                            onOpenAngle: ()=>void openAngleConsole(item),
                                                                            onOpenOutpaint: ()=>openOutpaintEditor(item),
                                                                            previousItem: getGalleryParent(item),
                                                                            onPreview: ()=>openViewer(item),
                                                                            onLayers: ()=>openImageLayerWorkbench(item),
                                                                            onEdit: ()=>openEdit(item),
                                                                            onUpscale: ()=>openUpscale(item),
                                                                            onReuse: ()=>reuseItem(item),
                                                                            onReference: ()=>useAsReference(item, 'agent'),
                                                                            onCompare: ()=>openCompare(item),
                                                                            onReversePrompt: ()=>reversePrompt(item),
                                                                            onFavorite: ()=>void toggleFavorite(item),
                                                                            onDownload: ()=>void downloadImage(item.url, `SANMAO-${item.id}.png`),
                                                                            onDelete: ()=>askDeleteItems([
                                                                                    item.id
                                                                                ])
                                                                        }, item.id)
                                                                }) : null,
                                                                message.role === 'assistant' && message.images?.length ? _jsx(AgentImageReview, { images: message.images }) : null,
                                                                message.role === 'assistant' && /*#__PURE__*/ _jsx(AgentProgressSummary, {
                                                                    collapsible: true,
                                                                    live: message.pending || message.retrying || !!(
                                                                        activeAssistantRunStatus
                                                                        && activeAssistantRunStatus.runId === message.assistantRun?.runId
                                                                        && ['running', 'pausing', 'paused', 'waiting_for_input', 'waiting_for_approval', 'executing_approval', 'cancelling'].includes(activeAssistantRunStatus.state)
                                                                    ),
                                                                    executionPlan: activeAssistantRunStatus?.runId && activeAssistantRunStatus.runId === message.assistantRun?.runId ? activeAssistantRunStatus.executionPlan || message.agentRunStatus?.executionPlan || message.executionPlan : message.agentRunStatus?.executionPlan || message.executionPlan,
                                                                    verificationSummary: activeAssistantRunStatus?.runId && activeAssistantRunStatus.runId === message.assistantRun?.runId
                                                                        ? activeAssistantRunStatus.verificationSummary || message.agentRunStatus?.verificationSummary || message.verificationSummary
                                                                        : message.agentRunStatus?.verificationSummary || message.verificationSummary,
                                                                    verificationHistorical: (activeAssistantRunStatus?.runId && activeAssistantRunStatus.runId === message.assistantRun?.runId ? activeAssistantRunStatus.verificationSummaryHistorical : message.agentRunStatus?.verificationSummaryHistorical),
                                                                    commandSteps: message.commandSteps,
                                                                    steps: message.activity?.steps?.length ? message.activity.steps : message.progressSteps
                                                                }),
                                                                message.role === 'assistant' && message.agentRunStatus?.state === 'interrupted' && message.assistantRun?.runId === message.agentRunStatus.runId && activeAssistantRunStatus?.runId !== message.agentRunStatus.runId && /*#__PURE__*/ _jsx(AgentRunPauseButton, {
                                                                    status: message.agentRunStatus,
                                                                    busy: activeAgentBusy,
                                                                    showLifecycleControls: false,
                                                                    showExecutionPlan: false,
                                                                    onAction: (action) => {
                                                                        if (action === 'resume_interrupted') void resumeInterruptedManagedAssistantRun(activeChatId, message, message.agentRunStatus);
                                                                    }
                                                                }),
                                                                (!waitingAssistantRunStatus || waitingAssistantRunStatus.runId !== message.assistantRun?.runId) && showAgentImageLoadingCard(message) ? /*#__PURE__*/ _jsx(AgentImageLoadingCard, {
                                                                    activity: message.activity
                                                                }) : message.role === 'assistant' && !message.pending ? message.ps2AeTask ? null : message.agentError ? /*#__PURE__*/ _jsx(AgentMessageError, {
                                                                    message: message.content,
                                                                    retrying: Boolean(message.retrying),
                                                                    commandFailed: Boolean(message.commandSteps?.length),
                                                                    disabled: activeAgentBusy || Boolean(message.retrying),
                                                                    onRetryAutomatic: ()=>{
                                                                        if (activeAgentBusy || message.retrying) return;
                                                                        void retryAgentMessage(message, 'auto');
                                                                    },
                                                                    onRetryCurrent: ()=>{
                                                                        if (activeAgentBusy || message.retrying) return;
                                                                        void retryAgentMessage(message);
                                                                    }
                                                                }) : /*#__PURE__*/ _jsx(AssistantMarkdown, {
                                                                    content: message.content,
                                                                    Icon,
                                                                    onNotify: notify,
                                                                    directionPicker: message.images?.length ? {
                                                                        kind: 'image',
                                                                        directions: directionsForMessage(message, 'image'),
                                                                         disabled: activeAgentBusy || agentMessageSelectionActive || message.retrying,
                                                                        onSelect: (direction)=>continueAgentFromImage(message, direction),
                                                                    } : {
                                                                        kind: 'chat',
                                                                        directions: directionsForMessage(message, 'chat'),
                                                                         disabled: activeAgentBusy || agentMessageSelectionActive || message.retrying,
                                                                        onSelect: (direction)=>continueAgentFromChat(message, direction),
                                                                    }
                                                                }) : message.role === 'assistant' && message.pending ? /*#__PURE__*/ _jsx(AgentMessagePending, {
                                                                    content: waitingAssistantRunStatus?.runId === message.assistantRun?.runId && waitingAssistantRunStatus ? '等待补充信息…' : message.content,
                                                                    elapsedSeconds: message.pendingSince ? Math.max(1, Math.round((generateClock - message.pendingSince) / 1000)) : undefined,
                                                                    runStatus: activeAssistantRunStatus?.runId === message.assistantRun?.runId
                                                                        ? activeAssistantRunStatus
                                                                        : message.agentRunStatus
                                                                 }) : message.role === 'user' && !message.pending && isLongAgentMessage(message.content) ? /*#__PURE__*/ _jsx(AgentLongTextMessage, {
                                                                    text: message.content,
                                                                    onNotify: notify
                                                                 }) : /*#__PURE__*/ _jsx(SkillInlineText, {
                                                                    className: message.pending ? 'pending' : '',
                                                                    text: message.content
                                                                }),
                                                                 message.role === 'assistant' && message.pending && planRequestForMessage(message)?.request?.planProposal && /*#__PURE__*/ _jsx(AgentPlanProposalMessage, {
                                                                     runId: planRequestForMessage(message)?.runId,
                                                                     request: planRequestForMessage(message)?.request,
                                                                     onSubmitGuidance: submitActiveAssistantGuidance,
                                                                     onConfirmed: ()=>setAgentInteractionModePreference('work')
                                                                 }, String(planRequestForMessage(message)?.runId || '') + ':' + String(planRequestForMessage(message)?.request?.questionId || '')),
                                                                 message.ps2AeTask && /*#__PURE__*/ _jsx(Ps2AeTaskMessage, {
                                                                     task: message.ps2AeTask
                                                                 }),
                                                                 message.files?.length ? /*#__PURE__*/ _jsx(AgentChatFileList, {
                                                                     files: message.files,
                                                                     Icon,
                                                                     onOpenLocation: message.role === 'assistant' ? (file)=>openAgentFileLocation(file).catch((error)=>notify(error instanceof Error ? error.message : '打开文件位置失败')) : undefined,
                                                                     onDownload: (file)=>{
                                                                         void downloadChatFile(file).catch(()=>notify('文件下载失败'));
                                                                     },
                                                                     onPreview: message.role === 'assistant' ? openChatFilePreview : undefined,

                                                                     onSaveToProject: message.role === 'assistant' && agentProjectDirectory && projectAccess.access?.writeProjects.includes(agentProjectDirectory) ? saveAgentFileToProject : undefined,

                                                                     saveScopeKey: agentProjectDirectory,
                                                                     isPreviewable: isPreviewableChatFile,
                                                                     fileTypeLabel: (file)=>isAgentAudioAttachment(file) ? '音频 ' : chatFileTypeLabel(file),
                                                                     formatSize: formatFileSize
                                                                 }) : null,
                                                                  !message.pending && !message.ps2AeTask && !agentMessageSelectionActive && /*#__PURE__*/ _jsx(AgentMessageTools, {
                                                                    role: message.role,
                                                                    retrying: Boolean(message.retrying),
                                                                    retryLabel: message.agentRunStatus?.mcpJobAvailable ? '查询原任务' : message.retrying ? '重新生成中…' : message.images?.length ? '重新生成图片' : '重新生成文本',
                                                                    retryTitle: message.agentRunStatus?.mcpJobAvailable ? '只读查询进度，不重新提交' : message.images?.length ? '在新的图片生成窗口中重新生成' : '在当前对话中生成一个新版本',
                                                                    retryActivity: message.retrying && !showAgentImageLoadingCard(message) ? message.activity?.message : undefined,
                                                                    onContinueProjectTask: message.role === 'assistant' && !message.pending && !message.retrying && projectTaskContinuationForMessage(message) ? ()=>void continueProjectTask(message) : undefined,
                                                                    continueProjectTaskBusy: Boolean(message.retrying),
                                                                    videoPushTitle: message.task === 'one_take_video_prompt' && message.durationSeconds ? `按 ${message.durationSeconds} 秒推送到视频面板` : undefined,
                                                                    Icon: Icon,
                                                                    onCopy: ()=>void copyMessage(message.content),
                                                                    onFollowUp: ()=>followUpFromMessage(message),
                                                                    onRetry: message.remoteDelivery && !message.agentRunStatus?.mcpJobAvailable ? undefined : ()=>void retryAgentMessage(message),
                                                                    onPushVideo: ()=>pushTextToVideo(message.content, true, message.durationSeconds),
                                                                    onDelete: ()=>beginAgentMessageSelection(message.id)
                                                                })
                                                            ]
                                                        })
                                                    ]
                                                }, message.id)),
                                             /*#__PURE__*/ _jsx("div", {
                                                 ref: chatEndRef
                                             })
                                         ]
                                     }),
                                     conversationItems.length > 0 && /*#__PURE__*/ _jsxs("div", {
                                         ref: conversationNavigatorRef,
                                          className: "conversation-navigator",
                                         style: { '--conversation-nav-height': `${conversationNavHeight}px` },
                                         onPointerLeave: closeConversationNavigator,
                                        onBlurCapture: (event)=>{
                                            const nextTarget = event.relatedTarget;
                                             if (!(nextTarget instanceof Node && event.currentTarget.contains(nextTarget))) closeConversationNavigator();
                                        },
                                        children: [
                                            /*#__PURE__*/ _jsx("div", {
                                                className: "conversation-nav-rail",
                                                role: "button",
                                                tabIndex: 0,
                                                "data-global-tooltip-disabled": true,
                                                "aria-label": "对话导航",
                                                onPointerLeave: closeConversationNavigator,
                                                onClick: (event)=>{
                                                    const rail = event.currentTarget.getBoundingClientRect();
                                                    const trackHeight = Math.max(1, rail.height - 20);
                                                    const ratio = Math.min(1, Math.max(0, (event.clientY - rail.top - 10) / trackHeight));
                                                    const item = conversationItems[Math.round(ratio * Math.max(0, conversationItems.length - 1))];
                                                    if (!item) return;
                                                    setConversationNavActiveId(item.id);
                                                    jumpToMessage(item.id);
                                                    closeConversationNavigator();
                                                },
                                                onKeyDown: (event)=>{
                                                    if (event.key === 'Enter' || event.key === ' ') {
                                                        event.preventDefault();
                                                        const item = conversationItems.find((entry)=>entry.id === conversationNavHoverId) || conversationItems[0];
                                                        if (!item) return;
                                                        setConversationNavActiveId(item.id);
                                                        jumpToMessage(item.id);
                                                        closeConversationNavigator();
                                                    }
                                                },
                                                onPointerMove: (event)=>{
                                                    const rail = event.currentTarget.getBoundingClientRect();
                                                    const trackHeight = Math.max(1, rail.height - 20);
                                                    const ratio = Math.min(1, Math.max(0, (event.clientY - rail.top - 10) / trackHeight));
                                                    const item = conversationItems[Math.round(ratio * Math.max(0, conversationItems.length - 1))];
                                                    conversationNavPointerRatioRef.current = ratio;
                                                    conversationNavPreviewRef.current?.style.setProperty('--conversation-nav-preview-top', `${ratio * 100}%`);
                                                    if (item) {
                                                        setConversationNavHoverId(item.id);
                                                        setConversationNavActiveId(item.id);
                                                    }
                                                },
                                                children: /*#__PURE__*/ _jsx("div", {
                                                    className: "conversation-nav-track",
                                                    "aria-hidden": "true",
                                                    children: conversationItems.map((item)=>/*#__PURE__*/ _jsx("i", {
                                                        className: `${conversationNavHoverId === item.id ? 'is-active ' : ''}${conversationNavActiveId === item.id ? 'is-current' : ''}`.trim(),
                                                        style: { top: `${conversationItems.length > 1 ? (item.index - 1) / (conversationItems.length - 1) * 100 : 50}%` },
                                                        onPointerEnter: ()=>{
                                                            setConversationNavHoverId(item.id);
                                                            setConversationNavActiveId(item.id);
                                                        },
                                                    "aria-label": `第 ${item.index} 个提问`,
                                                    }, item.id))
                                                })
                                            }),
                                             conversationNavHoverId && /*#__PURE__*/ (()=>{
                                                 const item = conversationItems.find((entry)=>entry.id === conversationNavHoverId);
                                                 const previewPosition = conversationNavPointerRatioRef.current === null
                                                     ? (item ? (item.index / (conversationItems.length + 1)) * 100 : 50)
                                                     : conversationNavPointerRatioRef.current * 100;
                                                 return item ? /*#__PURE__*/ _jsx("button", {
                                                     type: "button",
                                                     className: "conversation-nav-preview",
                                                     ref: conversationNavPreviewRef,
                                                     style: { '--conversation-nav-preview-top': `${previewPosition}%` },
                                                     children: /*#__PURE__*/ _jsx("span", {
                                                         className: "conversation-nav-preview-copy",
                                                         children: item.text
                                                     }, item.id)
                                                 }) : null;
                                             })(),
                                            !chatNearBottom && /*#__PURE__*/ _jsx("button", {
                                                type: "button",
                                                className: "conversation-nav-bottom",
                                                onPointerDown: closeConversationNavigator,
                                                onClick: followChatToEnd,
                                                "data-tooltip": "跳到对话底部",
                                                "aria-label": "跳到对话底部",
                                                children: /*#__PURE__*/ _jsx(Icon, {
                                                    name: "chevron",
                                                    size: 15
                                                })
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "conversation-nav-popover",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "conversation-nav-title",
                                                        children: [
                                                            "本次对话 \xb7 ",
                                                            conversationItems.length,
                                                            " 个提问"
                                                        ]
                                                    }),
                                                    conversationItems.map((item)=>/*#__PURE__*/ _jsx("button", {
                                                            type: "button",
                                                            className: conversationNavActiveId === item.id ? 'is-current' : '',
                                                            onClick: ()=>{
                                                                jumpToMessage(item.id);
                                                                closeConversationNavigator();
                                                            },
                                                            title: item.text,
                                                            children: item.text
                                                        }, item.id))
                                                ]
                                     }),
                                 ]
                             })
                             ]
                              }),
                              section === 'angle' && /*#__PURE__*/ _jsx(AngleConsole, {
                                    }),
                                    /*#__PURE__*/ _jsx("div", {
                                        ref: agentComposerRef,
                                        className: "agent-composer-wrap",
                                        children: /*#__PURE__*/ _jsxs("div", {
                                            className: "agent-composer",
                                            children: [
                                                /*#__PURE__*/ _jsx(AgentWorkspaceNotice, {
                                                    feedback: workspaceFeedback,
                                                    onRetry: ()=>workspaceSyncRef.current?.retry()
                                                }),
                                                /*#__PURE__*/ _jsx(AgentTurnQueue, {
                                                    turns: activeChatId && queuedTurnCounts[activeChatId] ? queuedTurnsForSession(activeChatId) : [],
                                                    busy: activeAgentBusy,
                                                    unavailable: queuedTurnUnavailable,
                                                    onSend: sendQueuedAgentTurn,
                                                    onEdit: editQueuedAgentTurn,
                                                    Icon
                                                }, activeChatId),
                                                agentMessageSelectionMode && /*#__PURE__*/ _jsx(AgentMessageSelectionBar, {
                                                    selectedCount: selectedAgentMessages.size,
                                                    Icon: Icon,
                                                    onCancel: resetMessageSelection,
                                                    onDeleteSelected: ()=>void deleteSelectedAgentMessages()
                                                }),
                                                ps2AeFiles.shortcut,
                                                agentRefs.length > 0 && /*#__PURE__*/ _jsx(CreativeReferenceStrip, {
                                                    refs: agentRefs,
                                                    Icon,
                                                    onAdd: (files)=>Array.from(files).some(isPhotoshopFile) ? void addAgentAttachments(files) : void addReferences(files, 'agent'),
                                                    onRemove: (id)=>{
                                                        setAgentRefs((old)=>old.filter((x)=>x.id !== id));
                                                        setAgentFiles((old)=>old.filter((file)=>file.id !== id));
                                                    },
                                                    onReorder: (fromIndex, toIndex)=>setAgentRefs((old)=>reorderCreativeReferences(old, fromIndex, toIndex)),
                                                    onClear: ()=>{
                                                        setAgentRefs([]);
                                                        setAgentFiles([]);
                                                    },
                                                    label: agentRefs.some((ref)=>ref.kind === 'text') ? "本轮引用" : "本轮参考图",
                                                    hint: "支持图片 / 视频 / 文档",
                                                    accept: agentReferenceAccept
                                                }),
                                                agentFiles.length > 0 && /*#__PURE__*/ _jsx(AgentChatFileList, {
                                                    files: agentFiles,
                                                    Icon,
                                                    isPreviewable: isPreviewableChatFile,
                                                    fileTypeLabel: (file)=>isAgentAudioAttachment(file) ? '音频 ' : chatFileTypeLabel(file),
                                                    formatSize: formatFileSize,
                                                    onRemove: (file)=>{
                                                        setAgentFiles((old)=>old.filter((item)=>item.id !== file.id));
                                                        setAgentRefs((old)=>old.filter((reference)=>reference.id !== file.id));
                                                    }
                                                }),
                                                agentAudioFileKey && /*#__PURE__*/ _jsx(AgentTranscriptionModelControl, {
                                                    options: agentTranscriptionSelection.options,
                                                    value: agentTranscriptionSelection.modelId,
                                                    subtitleRequested: agentTranscriptionSelection.subtitleRequested,
                                                    requiresSelection: agentTranscriptionSelection.requiresSelection,
                                                    onChange: agentTranscriptionSelection.onChange,
                                                    onToggleSubtitle: agentTranscriptionSelection.onToggleSubtitle
                                                }),
                                                agentAudioUpload && /*#__PURE__*/ _jsxs("div", {
                                                    className: "agent-audio-upload-progress",
                                                    role: "status",
                                                    children: [
                                                        /*#__PURE__*/ _jsx("span", { children: `${agentAudioUpload.name} 上传中` }),
                                                        /*#__PURE__*/ _jsx("span", { children: `${Math.round(agentAudioUpload.total ? agentAudioUpload.loaded / agentAudioUpload.total * 100 : 0)}%` })
                                                    ]
                                                }),
                                                agentFollowUp && /*#__PURE__*/ _jsx(AgentFollowUpCard, {
                                                    role: agentFollowUp.role,
                                                    content: agentFollowUp.content,
                                                    Icon: Icon,
                                                    onClear: ()=>setAgentFollowUp(null)
                                                }),
                                                activeAgentIntent.deliverable === 'CLARIFY' && agentDraftValue.trim() && !agentMessageSelectionActive && !promptOptimizing && /*#__PURE__*/ _jsx(AgentIntentClarifyCard, {
                                                    summary: activeAgentIntent.summary,
                                                    onChoose: (value)=>void sendAgent(agentDraftValue, undefined, undefined, value)
                                                }),
                                                agentLongPaste && /*#__PURE__*/ _jsx(AgentLongTextPasteCard, {
                                                    text: agentLongPaste,
                                                    onReveal: ()=>{
                                                        setAgentInput((current)=>composeAgentDraft(current, agentLongPaste));
                                                        setAgentLongPaste('');
                                                        setAgentInputBeforeOptimization(null);
                                                        window.setTimeout(()=>focusContentEditableToEnd(agentInputRef.current), 0);
                                                    },
                                                    onRemove: ()=>setAgentLongPaste('')
                                                }),
                                                /*#__PURE__*/ _jsxs("div", {
                                                    className: "agent-textarea-wrap",
                                                    children: [
                                                /*#__PURE__*/ _jsx(ReferenceMentionEditor, {
                                                    ref: agentInputRef,
                                                    value: agentInput,
                                                    references: referenceMentionOptions(agentRefs),
                                                    readOnly: agentMessageSelectionActive || promptOptimizing,
                                                    placeholder: "输入问题、任务或创作要求；可上传图片/文件，也可引用本轮素材。",
                                                    className: "agent-prompt-mention-editor",
                                                    menuClassName: "agent-mention-menu",
                                                    ariaLabel: "Agent 输入",
                                                    onChange: (value)=>{
                                                        setAgentInput(value);
                                                        if (agentSkillId && !agentSkills.some((skill)=>skill.id === agentSkillId && value.trimStart().startsWith(skillTriggerText(skill.name, skill.selectionKind)))) setAgentSkillId('');
                                                        setAgentInputBeforeOptimization(null);
                                                        const slashQuery = skillSlashQuery(value);
                                                        if (slashQuery !== null) {
                                                            agentSkillMenuFromSlashRef.current = true;
                                                            if (!agentSkillMenuOpen) void refreshAgentSkills();
                                                            setAgentSkillQuery(slashQuery);
                                                            setAgentSkillActive(0);
                                                            setAgentSkillMenuOpen(true);
                                                        } else if (agentSkillMenuFromSlashRef.current) {
                                                            closeAgentSkillMenu();
                                                        }
                                                    },
                                                    transformPastedText: (value)=>replaceNaturalReferenceLabels(value, agentRefs).value,
                                                    onPaste: (event)=>{
                                                        const files = Array.from(event.clipboardData.files || []);
                                                        if (files.some(isPhotoshopFile)) {
                                                            event.preventDefault();
                                                            void addAgentAttachments(files);
                                                            return;
                                                        }
                                                        if (files.some((file)=>file.type.startsWith('image/') || file.type.startsWith('video/'))) {
                                                            event.preventDefault();
                                                            void addReferences(files, 'agent');
                                                            return;
                                                        }
                                                        const pastedText = event.clipboardData.getData('text/plain');
                                                        if (isLongAgentPaste(pastedText)) {
                                                            event.preventDefault();
                                                            setAgentLongPaste((current)=>appendAgentLongPaste(current, normalizeAgentPastedText(pastedText)));
                                                        }
                                                    },
                                                    onKeyDown: (event)=>{
                                                        if (agentSkillMenuOpen) {
                                                            const visibleSkills = filterSkills(agentSkills, agentSkillQuery);
                                                            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                                                                event.preventDefault();
                                                                if (visibleSkills.length) setAgentSkillActive((current)=>{
                                                                    const next = event.key === 'ArrowDown' ? current + 1 : current - 1;
                                                                    return (next + visibleSkills.length) % visibleSkills.length;
                                                                });
                                                                return;
                                                            }
                                                            if (event.key === 'Escape') {
                                                                event.preventDefault();
                                                                closeAgentSkillMenu();
                                                                return;
                                                            }
                                                            if (agentSkillMenuFromSlashRef.current && (event.key === 'Enter' || event.key === 'Tab') && visibleSkills.length) {
                                                                event.preventDefault();
                                                                applyAgentSkill(visibleSkills[Math.min(Math.max(agentSkillActive, 0), visibleSkills.length - 1)]);
                                                                return;
                                                            }
                                                        }
                                                        if (event.key === 'Enter' && !event.shiftKey) {
                                                            // While an IME is composing, Enter confirms the candidate instead of sending.
                                                            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                                                            event.preventDefault();
                                                            void sendAgent();
                                                        }
                                                    }
                                                }),
                                                /*#__PURE__*/ _jsx(AgentSkillMenu, {
                                                    open: agentSkillMenuOpen,
                                                    skills: agentSkills,
                                                    query: agentSkillQuery,
                                                    activeIndex: agentSkillActive,
                                                    onActiveIndexChange: setAgentSkillActive,
                                                    onSelect: applyAgentSkill,
                                                    onClose: closeAgentSkillMenu
                                                }),
                                                (agentInput || agentLongPaste) && !agentMessageSelectionActive && !promptOptimizing && /*#__PURE__*/ _jsx("button", {
                                                    type: "button",
                                                    className: "agent-input-clear",
                                                    title: "清空输入内容",
                                                    onClick: ()=>{
                                                        setAgentInput('');
                                                        setAgentLongPaste('');
                                                        setAgentSkillId('');
                                                        setAgentInputBeforeOptimization(null);
                                                    },
                                                    children: "清空"
                                                }),
                                                    ]
                                                }),
                                                waitingAssistantRunStatus && /*#__PURE__*/ _jsx(AgentRunPauseButton, {
                                                    status: waitingAssistantRunStatus,
                                                    onSubmitGuidance: submitActiveAssistantGuidance,
                                                    showWaitingStop: false,
                                                    showExecutionPlan: false,
                                                    onAction: (action) => void controlActiveAssistantRun(action)
                                                }),
                                                !waitingAssistantRunStatus && (activeAgentBusy || activeAssistantRunStatus || agentOrbStatus.phase === 'error') && /*#__PURE__*/ _jsxs("div", {
                                                    className: `composer-state-group${activeAssistantRunStatus && ['running', 'pausing', 'paused', 'cancelling'].includes(activeAssistantRunStatus.state) ? ' composer-state-group-active' : ''}`,
                                                    children: [
                                                        (activeAgentBusy || agentOrbStatus.phase === 'error') && /*#__PURE__*/ _jsx(AgentOrbStatus, {
                                                            phase: agentOrbStatus.phase,
                                                            title: agentOrbStatus.title,
                                                            detail: agentOrbStatus.detail
                                                        }),
                                                        activeAssistantRunStatus && /*#__PURE__*/ _jsx(AgentRunPauseButton, {
                                                            status: activeAssistantRunStatus,
                                                            busy: activeAgentBusy,
                                                            showLifecycleControls: false,
                                                            showExecutionPlan: false,
                                                            wideTerminal: true,
                                                            composerCompact: true,
                                                            onStop: () => void stopAgent(),
                                                            onAction: (action) => void controlActiveAssistantRun(action)
                                                        })
                                                    ]
                                                }),
                                                /*#__PURE__*/ _jsxs("div", {
                                                    className: "composer-footer",
                                                    children: [
                                                        /*#__PURE__*/ _jsxs("div", {
                                                            className: "composer-left",
                                                            children: [
                                                                /*#__PURE__*/ _jsxs("div", {
                                                                    className: "composer-utility-group",
                                                                    children: [
                                                                        /*#__PURE__*/ _jsx(AgentProjectAccessControl, { ...projectAccess, directory: agentProjectDirectory, approvalPolicy: state.settings.mcpApprovalPolicy || 'trusted', onSelectDirectory: (directory)=>handleAgentProjectChange(directory, activeChatId, projectSelectionDraftScope), onPrepareIsolatedWorktree: ()=>{
                                                                                const instruction = '本轮代码任务请使用当前项目的隔离 worktree：先创建隔离工作区，只在返回的 worktreePath 内读写和测试；验收后 inspect 核对差异并 apply。若主工作区不干净、创建失败或应用冲突，保留现有状态并说明具体结果。';
                                                                                setAgentInput((current)=>composeAgentDraft(current, instruction));
                                                                                setAgentInputBeforeOptimization(null);
                                                                                window.setTimeout(()=>focusContentEditableToEnd(agentInputRef.current), 0);
                                                                            }, onPrepareWorktreeAction: (action, worktreeKey)=>{
                                                                                const instruction = action === 'inspect'
                                                                                    ? `请检查隔离 worktree ${worktreeKey}：使用 project_worktree(action=inspect, worktreeKey=${worktreeKey})，仅报告状态与差异摘要，不应用或删除内容。`
                                                                                    : `我已在隔离 worktree 管理面板确认回收 ${worktreeKey}。请仅在它仍归属当前授权项目、且没有未提交内容时调用 project_worktree(action=cleanup, worktreeKey=${worktreeKey})；如果状态变脏或归属无法确认，停止并保留隔离区。`;
                                                                                setAgentInput((current)=>composeAgentDraft(current, instruction));
                                                                                setAgentInputBeforeOptimization(null);
                                                                                window.setTimeout(()=>focusContentEditableToEnd(agentInputRef.current), 0);
                                                                            } }, activeChatId),
                                                                        /*#__PURE__*/ _jsx(AgentTerminalPanel, { ref: agentTerminalPanelRef, directory: agentProjectDirectory, projectReady: agentTerminalProjectReady, showLauncher: false, onSessionActiveChange: setAgentTerminalSessionActive }),
                                                                        /*#__PURE__*/ _jsx(AgentComposerMoreMenu, {
                                                                            Icon: Icon,
                                                                            variant: "add",
                                                                            active: Boolean(agentInteractionMode === 'plan' || agentSkillId || agentSkillMenuOpen),
                                                                            children: /*#__PURE__*/ _jsxs("section", {
                                                                                className: "agent-composer-add-section",
                                                                                children: [
                                                                                    /*#__PURE__*/ _jsx("small", { children: "添加与执行" }),
                                                                                    /*#__PURE__*/ _jsxs("label", {
                                                                                        className: "agent-composer-add-action",
                                                                                        "aria-label": "添加图片或文件",
                                                                                        title: "添加图片或文件",
                                                                                        children: [
                                                                                            /*#__PURE__*/ _jsx("input", {
                                                                                                type: "file",
                                                                                                hidden: true,
                                                                                                accept: agentUploadAccept,
                                                                                                multiple: true,
                                                                                                "data-agent-settings-dismiss-on-change": "true",
                                                                                                onChange: (e)=>{
                                                                                                    if (e.target.files) void addAgentAttachments(e.target.files);
                                                                                                    e.currentTarget.value = '';
                                                                                                }
                                                                                            }),
                                                                                            /*#__PURE__*/ _jsx(Icon, { name: "upload", size: 15 }),
                                                                                            /*#__PURE__*/ _jsx("span", { children: "图片 / 文件" })
                                                                                        ]
                                                                                    }),
                                                                                    /*#__PURE__*/ _jsxs("button", {
                                                                                        type: "button",
                                                                                        className: "agent-composer-add-action",
                                                                                        "data-agent-settings-dismiss": "true",
                                                                                        disabled: !agentTerminalProjectReady,
                                                                                        title: agentTerminalProjectReady
                                                                                            ? "打开手动交互式终端；任务中的命令由 Agent 按当前模式与审批策略独立执行"
                                                                                            : "先选择并授权一个本机项目",
                                                                                        "aria-label": agentTerminalSessionActive ? "打开项目终端，会话运行中" : "打开项目终端",
                                                                                        onClick: ()=>agentTerminalPanelRef.current?.open(),
                                                                                        children: [
                                                                                            /*#__PURE__*/ _jsx(Icon, { name: "terminal", size: 15 }),
                                                                                            /*#__PURE__*/ _jsx("span", { children: "项目终端" }),
                                                                                            /*#__PURE__*/ _jsx("small", { children: agentTerminalSessionActive ? "运行中" : agentTerminalProjectReady ? "交互会话" : "需选项目" })
                                                                                        ]
                                                                                    }),
                                                                                    /*#__PURE__*/ _jsx(Ps2AeMenuItem, { count: ps2AeFiles.count }),
                                                                                    /*#__PURE__*/ _jsx(AgentPlanModeMenuItem, {
                                                                                        Icon: Icon,
                                                                                        mode: agentInteractionMode,
                                                                                        disabled: activeAgentBusy,
                                                                                        onChange: setAgentInteractionModePreference
                                                                                    }),
                                                                                    /*#__PURE__*/ _jsxs("button", {
                                                                                        type: "button",
                                                                                        className: `agent-composer-add-action agent-composer-skill-button${agentSkillMenuOpen ? " active" : ""}`,
                                                                                        "data-agent-settings-dismiss": "true",
                                                                                        disabled: activeAgentBusy,
                                                                                        onClick: ()=>agentSkillMenuOpen ? closeAgentSkillMenu() : openAgentSkillMenu(''),
                                                                                        title: "默认由助手自动选择；需要时可指定，也可在输入框输入 / 呼出",
                                                                                        "aria-label": "选择本轮技能",
                                                                                        children: [
                                                                                            /*#__PURE__*/ _jsx(SkillIcon, { size: 14 }),
                                                                                            /*#__PURE__*/ _jsx("span", { children: "选择技能" }),
                                                                                            /*#__PURE__*/ _jsx("small", { children: agentSkillId ? "已指定" : "自动" })
                                                                                        ]
                                                                                    }),
                                                                                ]
                                                                            })
                                                                        }),
                                                                        /*#__PURE__*/ _jsx(AgentComposerMoreMenu, {
                                                                            Icon: Icon,
                                                                            active: Boolean(agentWebMode !== 'auto' || agentInteractionMode !== 'auto' || activeAgentImageModelId !== 'auto' || agentReasoningEffort !== 'auto'),
                                                                            children: /*#__PURE__*/ _jsxs(_Fragment, {
                                                                                children: [
                                                                                    /*#__PURE__*/ _jsxs("section", {
                                                                                        className: "agent-composer-settings-section",
                                                                                        children: [
                                                                                            /*#__PURE__*/ _jsx("small", { children: "工作方式" }),
                                                                                            /*#__PURE__*/ _jsx(AgentInteractionModeControl, { mode: agentInteractionMode, onChange: setAgentInteractionModePreference })
                                                                                        ]
                                                                                    }),
                                                                                    /*#__PURE__*/ _jsxs("section", {
                                                                                        className: "agent-composer-settings-section",
                                                                                        children: [
                                                                                            /*#__PURE__*/ _jsx("small", { children: "联网" }),
                                                                                            /*#__PURE__*/ _jsx(AgentWebModeControl, {
                                                                                                mode: agentWebMode,
                                                                                                nativeSearchActive: nativeWebSearchModelActive,
                                                                                                externalSearchConfigured: Boolean(state.settings.webSearchConfigured),
                                                                                                onChange: (mode)=>{
                                                                                                    setAgentWebModePreference(mode);
                                                                                                }
                                                                                            })
                                                                                        ]
                                                                                    }),
                                                                                    /*#__PURE__*/ _jsxs("section", {
                                                                                        className: "agent-composer-settings-section",
                                                                                        children: [
                                                                                            /*#__PURE__*/ _jsx("small", { children: "推理强度" }),
                                                                                            /*#__PURE__*/ _jsx(AgentReasoningControl, {
                                                                                                value: agentReasoningEffort,
                                                                                                modelId: activeAgentModelId,
                                                                                                models: availableChatModels,
                                                                                                onModelChange: handleAgentModelChange,
                                                                                                onChange: (effort)=>handleAgentModelChange(activeAgentModelId, effort),
                                                                                                portalZIndex: 520,
                                                                                                className: "composer-reasoning"
                                                                                            })
                                                                                        ]
                                                                                    })
                                                                                ]
                                                                            })
                                                                        }),
                                                                    ]
                                                                }),
                                                                /*#__PURE__*/ _jsx(AgentQuickActions, {
                                                                    hasReferences: agentRefs.length > 0,
                                                                    referenceCount: agentRefs.length,
                                                                    referencesPending: agentRefs.some((ref)=>ref.pending),
                                                                    hasInput: Boolean(agentDraftValue.trim()),
                                                                    promptCanUndo: agentInputBeforeOptimization !== null,
                                                                    busy: activeAgentBusy,
                                                                    selectionActive: agentMessageSelectionActive,
                                                                    promptOptimizing: promptOptimizing,
                                                                    skillMenuOpen: agentSkillMenuOpen,
                                                                     showSkillButton: false,
                                                                    oneTakeDurationOpen: oneTakeDurationOpen,
                                                                    Icon: Icon,
                                                                    SkillIcon: SkillIcon,
                                                                    onToggleSkillMenu: ()=>agentSkillMenuOpen ? closeAgentSkillMenu() : openAgentSkillMenu(''),
                                                                    onReversePrompt: ()=>void reversePromptFromReferences(),
                                                                    onOpenOneTake: ()=>setOneTakeDurationOpen(true),
                                                                    onConfirmOneTake: (duration)=>{
                                                                        setOneTakeDurationOpen(false);
                                                                        void reversePromptFromReferences(duration);
                                                                    },
                                                                    onCancelOneTake: ()=>setOneTakeDurationOpen(false),
                                                                    onUndoPrompt: undoAgentPromptOptimization,
                                                                    onOptimizePrompt: ()=>void optimizeAgentPrompt()
                                                                })
                                                            ]
                                                        }),
                                                        /*#__PURE__*/ _jsx(AgentComposerModelPicker, {
                                                            health: state.agentHealth || [],
                                                            defaultProviderId: state.settings.defaultProviderId,
                                                            defaultProviderName: defaultProvider?.name,
                                                            chat: {
                                                                models: availableChatModels,
                                                                value: activeAgentModelId,
                                                                defaultModelId: state.settings.agentModelId,
                                                                automaticHint: agentModelId !== 'auto' && activeAgentModelId === 'auto' ? '此对话保存的模型暂不可用，当前使用自动选择' : undefined,
                                                                onChange: handleAgentModelChange
                                                            },
                                                            image: {
                                                                models: availableAgentImageModels,
                                                                value: activeAgentImageModelId,
                                                                capability: agentCreativeCapability,
                                                                defaultModelId: state.settings.defaultImageModelId,
                                                                automaticHint: agentCreativeCapability === 'edit' ? '自动选择支持改图的模型' : '自动选择支持生图的模型',
                                                                onChange: setAgentImageModelId
                                                            }
                                                        }),
                                                        /*#__PURE__*/ _jsx(AgentSendButton, {
                                                                    busy: activeAgentBusy,
                                                                    disabled: Boolean(sendHold) || !agentDraftValue.trim() && !agentFiles.length && !agentRefs.length || agentMessageSelectionActive || agentRefs.some((ref)=>ref.pending) || agentTranscriptionSelection.requiresSelection,
                                                                    title: sendHold || (activeAgentBusy ? '排队发送' : agentMessageSelectionMode ? '请先完成或取消删除选择' : shareSelectionMode ? '请先完成或取消分享选择' : agentRefs.some((ref)=>ref.pending) ? '参考图准备完成后才能发送' : agentTranscriptionSelection.requiresSelection ? '请先选择转写方式' : '发送'),
                                                                    Icon: Icon,
                                                                    onSend: ()=>void sendAgent(),
                                                                    onStop: ()=>void stopAgent(),
                                                                    state: activeAssistantRunStatus?.state,
                                                                    onPause: ()=>void controlActiveAssistantRun('pause'),
                                                                    onResume: ()=>void controlActiveAssistantRun('resume')
                                                        })
                                                    ]
                                                }),
                                                activeMcpMessage && /*#__PURE__*/ _jsx(AgentMcpDetailDock, {
                                                    tools: activeMcpMessage.mcpTools,
                                                    Icon: Icon,
                                                    onClose: ()=>setActiveMcpMessageId(null)
                                                })
                                            ]
                                        })
                                    })
                                ]
                            }),
                            section === 'agent' && /*#__PURE__*/ _jsx(AgentContextDock, {
                                activeChatId: activeChatId,
                                activeAgentBusy: activeAgentBusy,
                                memorySummary: validConversationMemory(chatMemoryRef.current.get(activeChatId), messages)?.summary || '',
                                persona: activeChatId ? (chatSessions.find((session)=>session.id === activeChatId)?.persona || '') : '',
                                agentPersonaDraft: agentPersonaDraft,
                                hasMessages: messages.length > 0,
                                shareSelectionMode: shareSelectionMode,
                                shareBusy: shareBusy,
                                selectedShareGroups: selectedShareGroups.size,
                                selectableShareGroups: selectableShareGroups.length,
                                allShareGroupsSelected: allShareGroupsSelected,
                                selectedShareMessages: selectedShareMessages.length,
                                hasPendingMessages: messages.some((message)=>message.pending),
                                Icon: Icon,
                                onSaveMemory: saveAgentMemory,
                                onSavePersona: saveAgentPersona,
                                onBeginShareSelection: beginShareSelection,
                                onToggleAllShareGroups: toggleAllShareGroups,
                                onClearShareGroupSelection: clearShareGroupSelection,
                                onResetShareSelection: resetShareSelection,
                                onShareConversation: ()=>void shareConversation()
                            }),
                            section === 'angle' && /*#__PURE__*/ _jsx(AngleConsole, {
                                theme: theme,
                                reference: angleReference,
                                initialCamera: angleCameraSeed,
                                initialNote: angleNoteSeed,
                                initialCameraStart: angleCameraStartSeed,
                                models: availableEditModels,
                                defaultProviderId: state.settings.defaultProviderId,
                                defaultProviderName: defaultProvider?.name,
                                defaultModelId: state.settings.defaultImageModelId,
                                results: angleResults,
                                busy: angleBusy,
                                openResultId: angleResultOpenRequest,
                                suppressAutoOpenId: angleSuppressAutoOpenId,
                                onResultOpened: (id)=>{
                                    markHistoryNoticeSeen();
                                    setAngleResultOpenRequest(null);
                                    setAngleResultToast((current)=>current?.id === id ? null : current);
                                },
                                onReferenceFiles: (files)=>{
                                    void addReferences(files, 'angle');
                                },
                                onExit: ()=>{
                                    setAngleSuppressAutoOpenId(null);
                                    setSection(lastNonAngleSectionRef.current);
                                },
                                onRemoveReference: ()=>{
                                    setAngleReference(null);
                                    setAngleCameraSeed(null);
                                    setAngleCameraStartSeed(null);
                                    setAngleResults([]);
                                    setAngleSuppressAutoOpenId(null);
                                },
                                onBrowseHistory: ()=>{ setRecordTab('works'); setSection('history'); },
                                onGenerate: submitAngleGeneration,
                                onOpenResult: (item)=>openViewer(item),
                                onDownloadResult: (item)=>downloadImage(item.url, `SANMAO-${item.id}.png`),
                                onDownloadShare: (item)=>downloadShareImage(item).catch((error)=>notify(error instanceof Error ? error.message : '分享版下载失败')),
                                onNotify: notify
                            }),
                            section === 'video' && /*#__PURE__*/ _jsx(VideoStudio, {
                                models: availableVideoModels,
                                providers: state.providers,
                                defaultModelId: state.settings.defaultVideoModelId,
                                promptPrefill: videoPromptPrefill,
                                onPromptPrefillConsumed: ()=>setVideoPromptPrefill(null),
                                taskPrefill: videoTaskPrefill,
                                onTaskPrefillConsumed: ()=>setVideoTaskPrefill(null),
                                durationPrefill: videoDurationPrefill,
                                onDurationPrefillConsumed: ()=>setVideoDurationPrefill(null),
                                mediaPrefill: videoMediaPrefill,
                                mediaPrefillToken: videoMediaPrefillToken,
                                onMediaPrefillConsumed: ()=>setVideoMediaPrefill(null),
                                agentAvailable: availableChatModels.length > 0,
                                agentModelId: activeAgentModelId,
                                onOpenModels: ()=>setSection('models'),
                                onOpenProviders: ()=>setSection('providers'),
                                onNotify: notify
                            }),
                            section === 'audio' && /*#__PURE__*/ _jsx(CangyuanMediaStudio, {
                                onOpenModels: ()=>setSection('models'),
                                onNotify: notify
                            }),
                            section === 'generate' && /*#__PURE__*/ _jsxs("section", {
                                className: "generate-page",
                                children: [
                                    /*#__PURE__*/ _jsxs("form", {
                                        className: `generate-panel surface ${generateUpscaleMode ? 'upscale-mode' : ''}`,
                                        onSubmit: submitGenerate,
                                        onPaste: (e)=>{
                                            const files = clipboardImageFiles(e.clipboardData);
                                            if (files.length) {
                                                e.preventDefault();
                                                void addReferences(files, 'generate');
                                                notify(`已从剪贴板添加 ${files.length} 张参考图`);
                                            }
                                        },
                                        onDragOver: (e)=>e.preventDefault(),
                                        onDrop: (e)=>{
                                            e.preventDefault();
                                            if (e.dataTransfer.files?.length) void addReferences(e.dataTransfer.files, 'generate');
                                        },
                                        children: [
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "panel-title",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        children: [
                                                            /*#__PURE__*/ _jsx("span", {
                                                                children: "创作设置"
                                                            }),
                                                            /*#__PURE__*/ _jsx("small", {
                                                                children: "添加参考图时会自动尝试图片编辑/参考图接口"
                                                            })
                                                        ]
                                                    }),
                                                    generateUpscaleMode ? /*#__PURE__*/ _jsx("span", {
                                                        className: "mode-badge",
                                                        children: "图片超分"
                                                    }) : generateRefs.length ? /*#__PURE__*/ _jsx("span", {
                                                        className: "mode-badge",
                                                        children: "参考图模式"
                                                    }) : /*#__PURE__*/ _jsx("span", {
                                                        className: "mode-badge neutral",
                                                        children: "文本生图"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "field-block prompt-field",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "prompt-field-head",
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                className: "prompt-field-label",
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: generateUpscaleMode ? '可选说明' : '提示词'
                                                                    }),
                                                                    !generateUpscaleMode && generatePromptBeforeOptimization !== null && /*#__PURE__*/ _jsx("small", {
                                                                        children: "已保留原文"
                                                                    }),
                                                                    generateDraftStatus === 'checking' && /*#__PURE__*/ _jsx("small", {
                                                                        role: "status",
                                                                        "aria-live": "polite",
                                                                        children: "正在恢复草稿"
                                                                    }),
                                                                    generateDraftStatus === 'saved' && /*#__PURE__*/ _jsx("small", {
                                                                        role: "status",
                                                                        "aria-live": "polite",
                                                                        children: "草稿已保存"
                                                                    }),
                                                                    generateDraftStatus === 'error' && /*#__PURE__*/ _jsx("small", {
                                                                        role: "status",
                                                                        "aria-live": "polite",
                                                                        title: "浏览器会话存储不可用，请保持当前页面以免丢失提示词",
                                                                        children: "草稿未保存"
                                                                    })
                                                                ]
                                                            }),
                                                            !generateUpscaleMode && /*#__PURE__*/ _jsxs("div", {
                                                                className: "prompt-field-actions",
                                                                children: [
                                                                    generatePromptBeforeOptimization !== null && /*#__PURE__*/ _jsx("button", {
                                                                        type: "button",
                                                                        className: "prompt-undo",
                                                                        onClick: undoGeneratePromptOptimization,
                                                                        children: "撤销"
                                                                    }),
                                                                    generatePrompt.trim() && /*#__PURE__*/ _jsxs("button", {
                                                                        type: "button",
                                                                        className: "prompt-optimize",
                                                                        "aria-busy": generatePromptOptimizing,
                                                                        disabled: generatePromptOptimizing,
                                                                        onClick: ()=>void optimizeGeneratePrompt(),
                                                                        children: [
                                                                            /*#__PURE__*/ _jsx(Icon, {
                                                                                name: "agent",
                                                                                size: 13
                                                                            }),
                                                                            /*#__PURE__*/ _jsx("span", {
                                                                                children: generatePromptOptimizing ? '润色中…' : 'AI 润色'
                                                                            })
                                                                        ]
                                                                    })
                                                                ]
                                                            })
                                                        ]
                                                    }),
                                                    generateDraftReferencesNoticeVisible && !generateRefs.length && !generateMask && /*#__PURE__*/ _jsxs("div", {
                                                        className: "image-draft-notice",
                                                        role: "status",
                                                        children: [
                                                            /*#__PURE__*/ _jsx("span", {
                                                                children: "已恢复提示词和工作流；上次参考图或蒙版未保存，请重新添加。"
                                                            }),
                                                            /*#__PURE__*/ _jsx("button", {
                                                                type: "button",
                                                                onClick: dismissGenerateDraftReferencesNotice,
                                                                children: "知道了"
                                                            })
                                                        ]
                                                    }),
                                                     /*#__PURE__*/ _jsx(ReferenceMentionEditor, {
                                                         ref: generatePromptRef,
                                                         value: generatePrompt,
                                                         references: referenceMentionOptions(generateRefs),
                                                         readOnly: generatePromptOptimizing,
                                                         placeholder: generateUpscaleMode ? 'SeedVR2 超分不会根据提示词修改画面…' : '详细描述主体、场景、构图、光线、风格和需要避免的内容…',
                                                         className: "generate-prompt-mention-editor",
                                                         menuClassName: "generate-mention-menu",
                                                         ariaLabel: "生图提示词",
                                                         onChange: (value)=>{
                                                             setGeneratePrompt(value);
                                                             setGeneratePromptBeforeOptimization(null);
                                                         },
                                                         transformPastedText: (value)=>replaceNaturalReferenceLabels(value, generateRefs).value
                                                     }),
                                                    generatePrompt && /*#__PURE__*/ _jsx("button", {
                                                        type: "button",
                                                        className: "prompt-clear",
                                                        title: "清空提示词",
                                                        onClick: ()=>{
                                                            setGeneratePrompt('');
                                                            setGeneratePromptBeforeOptimization(null);
                                                        },
                                                        children: "清空"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsx(CreativeReferenceStrip, {
                                                refs: generateRefs,
                                                Icon,
                                                onAdd: (files)=>void addReferences(files, 'generate'),
                                                onPasteClick: ()=>void pasteClipboardImages('generate'),
                                                onLocalUpscale: toggleLocalUpscaleMode,
                                                localUpscaleActive: generateUpscaleMode,
                                                onRemove: (id)=>{
                                                    dismissGenerateDraftReferencesNotice();
                                                    setGenerateRefs((old)=>old.filter((x)=>x.id !== id));
                                                    if (generateMask?.referenceId === id) setGenerateMask(null);
                                                },
                                                onReorder: (fromIndex, toIndex)=>setGenerateRefs((old)=>reorderCreativeReferences(old, fromIndex, toIndex)),
                                                onClear: ()=>{
                                                    dismissGenerateDraftReferencesNotice();
                                                    setGenerateRefs([]);
                                                    setGenerateMask(null);
                                                }
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "reference-tools",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("button", {
                                                        type: "button",
                                                        className: `ghost-button mask-button ${generateMask ? 'active' : ''}`,
                                disabled: generateRefs.length !== 1 || generateRefs[0]?.kind !== 'image' || !creativeReferenceUrl(generateRefs[0]) || generateRefs.some((ref)=>ref.pending),
                                title: generateRefs.some((ref)=>ref.pending) ? '参考图准备完成后才能使用局部编辑' : generateRefs.length !== 1 || generateRefs[0]?.kind !== 'image' ? '局部编辑仅支持 1 张图片参考' : undefined,
                                onClick: ()=>generateRefs.length === 1 && generateRefs[0]?.kind === 'image' && creativeReferenceUrl(generateRefs[0]) && !generateRefs[0]?.pending ? setMaskEditorOpen(true) : notify(generateRefs.length !== 1 || generateRefs[0]?.kind !== 'image' ? '局部编辑仅支持 1 张图片参考' : '参考图正在准备，请稍候片刻'),
                                                        children: [
                                                            "▧ ",
                                                            generateMask ? '局部编辑范围已设置' : '局部编辑',
                                                            generateMask && /*#__PURE__*/ _jsx("i", {})
                                                        ]
                                                    }),
                                                    generateMask && /*#__PURE__*/ _jsx("button", {
                                                        type: "button",
                                                        className: "mask-remove",
                                                        onClick: ()=>{
                                                            setGenerateMask(null);
                                                            notify('局部编辑范围已移除');
                                                        },
                                                        children: "移除"
                                                    }),
                                                    /*#__PURE__*/ _jsx("small", {
                                                        className: generateRefs.length && (generateRefs.length !== 1 || generateRefs[0]?.kind !== 'image') ? 'mask-hint warning' : 'mask-hint',
                                                        children: generateRefs.some((ref)=>ref.pending) ? '参考图正在准备，完成后即可提交' : generateRefs.length !== 1 || generateRefs[0]?.kind !== 'image' ? '局部编辑仅支持 1 张图片参考' : generateMask ? '编辑范围内会生成新内容' : '可选：指定只修改参考图的局部区域'
                                                    })
                                                ]
                                            }),
                                            generateUpscaleMode && /*#__PURE__*/ _jsxs("div", {
                                                className: "upscale-workbench",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "upscale-workbench-head",
                                                        children: [
                                                            /*#__PURE__*/ _jsx("strong", {
                                                                children: "图片超分参数"
                                                            }),
                                                            /*#__PURE__*/ _jsx("small", {
                                                                children: `${selectedUpscaleModel?.displayName || '超分模型'} 将使用第一张本地图片作为输入。`
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "settings-grid upscale-settings-grid",
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                className: "field-block",
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "模型"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx(ModelPicker, {
                                                                        models: availableUpscaleModels,
                                                                        value: generateUpscaleModelId,
                                                                        capability: "upscale",
                                                                        defaultProviderId: state.settings.defaultProviderId,
                                                                        defaultProviderName: defaultProvider?.name,
                                                                        onChange: handleUpscaleModelChange
                                                                    })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                className: "field-block",
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "放大倍率"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx(Dropdown, {
                                                                        value: String(generateUpscaleScale),
                                                                        options: (selectedUpscaleModel?.scales || upscaleScales).map((scale)=>({
                                                                                value: String(scale),
                                                                                label: `${scale}×`
                                                                            })),
                                                                        onChange: (value)=>{
                                                                            setGenerateUpscaleScale(Number(value));
                                                                            setGenerateUpscaleTarget('auto');
                                                                        }
                                                                    })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                className: "field-block",
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "目标尺寸"
                                                                    }),
                                                                    /*#__PURE__*/ _jsxs("div", {
                                                                        className: "upscale-target-readout",
                                                                        children: [
                                                                            /*#__PURE__*/ _jsxs("small", {
                                                                                children: [
                                                                                    /*#__PURE__*/ _jsx("i", {
                                                                                        children: "原图"
                                                                                    }),
                                                                                    /*#__PURE__*/ _jsx("b", {
                                                                                        children: generateUpscaleSourceSize ? `${generateUpscaleSourceSize.width}×${generateUpscaleSourceSize.height}` : '读取中…'
                                                                                    })
                                                                                ]
                                                                            }),
                                                                            /*#__PURE__*/ _jsx("em", {
                                                                                children: /*#__PURE__*/ _jsx(Icon, { name: "rightArrow", size: 16 })
                                                                            }),
                                                                            /*#__PURE__*/ _jsxs("strong", {
                                                                                children: [
                                                                                    /*#__PURE__*/ _jsx("i", {
                                                                        children: "输出"
                                                                                    }),
                                                                                    /*#__PURE__*/ _jsx("b", {
                                                                                        children: generateUpscaleTargetPreview ? `${generateUpscaleTargetPreview.width}×${generateUpscaleTargetPreview.height}` : '计算中…'
                                                                                    })
                                                                                ]
                                                                            })
                                                                        ]
                                                                    })
                                                                ]
                                                            }),
                                                            !selectedUpscaleIsCloud && /*#__PURE__*/ _jsxs("label", {
                                                                className: "field-block",
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "随机种子"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("input", {
                                                                        type: "number",
                                                                        min: "0",
                                                                        max: "2147483647",
                                                                        value: generateUpscaleSeed,
                                                                        onChange: (e)=>setGenerateUpscaleSeed(Math.max(0, Number(e.target.value) || 0))
                                                                    })
                                                                ]
                                                            }),
                                                            !selectedUpscaleIsCloud && /*#__PURE__*/ _jsxs("div", {
                                                                className: "field-block",
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "颜色校正"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx(Dropdown, {
                                                                        value: generateUpscaleColorCorrection,
                                                                        options: [
                                                                            {
                                                                                value: 'wavelet',
                                                                                label: 'wavelet · 接近原图'
                                                                            },
                                                                            {
                                                                                value: 'none',
                                                                                label: '关闭'
                                                                            }
                                                                        ],
                                                                        onChange: (value)=>setGenerateUpscaleColorCorrection(value)
                                                                    })
                                                                ]
                                                            }),
                                                            !selectedUpscaleIsCloud && /*#__PURE__*/ _jsxs("div", {
                                                                className: "field-block",
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "缩放算法"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx(Dropdown, {
                                                                        value: generateUpscaleAlgorithm,
                                                                        options: [
                                                                            {
                                                                                value: 'lanczos',
                                                                                label: 'lanczos · 锐利'
                                                                            },
                                                                            {
                                                                                value: 'bicubic',
                                                                                label: 'bicubic · 平滑'
                                                                            },
                                                                            {
                                                                                value: 'nearest',
                                                                                label: 'nearest · 像素'
                                                                            }
                                                                        ],
                                                                        onChange: (value)=>setGenerateUpscaleAlgorithm(value)
                                                                    })
                                                                ]
                                                            }),
                                                            selectedUpscaleOption?.outputFormats && /*#__PURE__*/ _jsxs("div", {
                                                                className: "field-block",
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "输出格式"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx(Dropdown, {
                                                                        value: generateUpscaleOutputFormat,
                                                                        options: cloudUpscaleFormatOptions.filter((option)=>selectedUpscaleOption.outputFormats.includes(option.value)),
                                                                        onChange: (value)=>setGenerateUpscaleOutputFormat(value)
                                                                    })
                                                                ]
                                                            }),
                                                            selectedUpscaleOption?.outputQuality && generateUpscaleOutputFormat === 'jpg' && /*#__PURE__*/ _jsxs("label", {
                                                                className: "field-block",
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "JPG 质量"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("input", {
                                                                        type: "number",
                                                                        min: selectedUpscaleOption.outputQuality.min,
                                                                        max: selectedUpscaleOption.outputQuality.max,
                                                                        step: "1",
                                                                        value: generateUpscaleOutputQuality,
                                                                        onChange: (e)=>setGenerateUpscaleOutputQuality(Math.max(selectedUpscaleOption.outputQuality.min, Math.min(selectedUpscaleOption.outputQuality.max, Number(e.target.value) || selectedUpscaleOption.outputQuality.default)))
                                                                    })
                                                                ]
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "upscale-reference-note",
                                                        children: [
                                                            /*#__PURE__*/ _jsx(Icon, {
                                                                name: "image",
                                                                size: 15
                                                            }),
                                                            /*#__PURE__*/ _jsx("span", {
                                                                children: generateRefs.length ? '已上传本地图片；超分时使用第 1 张参考图。' : '请先在上方上传一张本地图片。'
                                                            })
                                                        ]
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: `settings-grid generate-primary-settings ${generateAdvancedOpen ? 'advanced-open' : 'advanced-closed'}`,
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "field-block",
                                                        children: [
                                                            /*#__PURE__*/ _jsx("span", {
                                                                children: "图片模型"
                                                            }),
                                                            /*#__PURE__*/ _jsx(ModelPicker, {
                                                                models: generateMask && availableEditModels.length
                                                                    ? availableEditModels
                                                                    : generateRefs.some((reference)=>reference.kind === 'image' && creativeReferenceUrl(reference))
                                                                        ? availableReferenceGenerationModels
                                                                        : availableGenerationModels,
                                                                value: generateModelId,
                                                                capability: generateMask && availableEditModels.length
                                                                    ? "edit"
                                                                    : generateRefs.some((reference)=>reference.kind === 'image' && creativeReferenceUrl(reference))
                                                                        ? "reference"
                                                                        : "generate",
                                                                defaultProviderId: state.settings.defaultProviderId,
                                                                defaultProviderName: defaultProvider?.name,
                                                                defaultModelId: state.settings.defaultImageModelId,
                                                                onChange: setGenerateModelId
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "field-block",
                                                        children: [
                                                            /*#__PURE__*/ _jsx("span", {
                                                                children: "质量"
                                                            }),
                                                            /*#__PURE__*/ _jsx(Dropdown, {
                                                                value: quality,
                                                                options: qualityOptions,
                                                                onChange: (v)=>setQuality(v)
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "field-block",
                                                        children: [
                                                            /*#__PURE__*/ _jsx("span", {
                                                                children: "出图格式"
                                                            }),
                                                            /*#__PURE__*/ _jsx(Dropdown, {
                                                                value: outputFormat,
                                                                options: [
                                                                    {
                                                                        value: 'png',
                                                                        label: 'PNG · 无损'
                                                                    },
                                                                    {
                                                                        value: 'jpeg',
                                                                        label: 'JPEG · 体积更小'
                                                                    },
                                                                    {
                                                                        value: 'webp',
                                                                        label: 'WebP · 适合网页'
                                                                    }
                                                                ],
                                                                onChange: (v)=>setOutputFormat(v)
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "field-block",
                                                        children: [
                                                            /*#__PURE__*/ _jsx("span", {
                                                                children: "背景限制"
                                                            }),
                                                            /*#__PURE__*/ _jsx(Dropdown, {
                                                                value: backgroundMode,
                                                                options: [
                                                                    {
                                                                        value: 'auto',
                                                                        label: '自动'
                                                                    },
                                                                    {
                                                                        value: 'api-transparent',
                                                                        label: 'API 透明',
                                                                        meta: '不支持 Image 2 系列'
                                                                    },
                                                                    {
                                                                        value: 'local-transparent',
                                                                        label: '本地透明',
                                                                        meta: '自动去白底，输出 PNG'
                                                                    },
                                                                    {
                                                                        value: 'opaque',
                                                                        label: '不透明'
                                                                    }
                                                                ],
                                                                onChange: (v)=>{
                                                                    const next = v;
                                                                    setBackgroundMode(next);
                                                                    if (next === 'api-transparent' || next === 'local-transparent') setOutputFormat('png');
                                                                }
                                                            })
                                                        ]
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("button", {
                                                type: "button",
                                                className: `advanced-settings-toggle ${generateAdvancedOpen ? 'active' : ''}`,
                                                "aria-expanded": generateAdvancedOpen,
                                                onClick: ()=>setGenerateAdvancedOpen((value)=>!value),
                                                children: [
                                                    /*#__PURE__*/ _jsx("span", {
                                                        children: generateAdvancedOpen ? '收起更多参数' : '更多参数'
                                                    }),
                                                    /*#__PURE__*/ _jsx("small", {
                                                        children: generateAdvancedOpen ? '质量、格式、背景限制' : '质量、格式、背景限制'
                                                    }),
                                                    /*#__PURE__*/ _jsx(Icon, {
                                                        name: "chevron",
                                                        size: 14
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "field-block resolution-field",
                                                children: [
                                                    /*#__PURE__*/ _jsx("span", {
                                                        children: "尺寸与分辨率"
                                                    }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        ref: sizeTabsRef,
                                                        className: "size-mode-tabs",
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("button", {
                                                                type: "button",
                                                                className: sizeDrawer === 'ratio' ? 'active' : '',
                                                                onClick: ()=>{
                                                                    const rect = sizeTabsRef.current?.getBoundingClientRect();
                                                                    if (rect) setSizeMenuStyle({
                                                                        left: rect.left,
                                                                        width: rect.width,
                                                                        bottom: Math.max(8, window.innerHeight - rect.top + 6)
                                                                    });
                                                                    setSizeDrawer(sizeDrawer === 'ratio' ? null : 'ratio');
                                                                },
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("strong", {
                                                                        children: "比例"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("small", {
                                                                        children: selectedRatioLabel
                                                                    })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsxs("button", {
                                                                type: "button",
                                                                className: sizeDrawer === 'resolution' ? 'active' : '',
                                                                onClick: ()=>{
                                                                    const rect = sizeTabsRef.current?.getBoundingClientRect();
                                                                    if (rect) setSizeMenuStyle({
                                                                        left: rect.left,
                                                                        width: rect.width,
                                                                        bottom: Math.max(8, window.innerHeight - rect.top + 6)
                                                                    });
                                                                    setSizeDrawer(sizeDrawer === 'resolution' ? null : 'resolution');
                                                                },
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("strong", {
                                                                        children: "分辨率"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("small", {
                                                                        children: sizeMode === 'custom' ? `${customWidth}×${customHeight}` : sizeTier.toUpperCase()
                                                                    })
                                                                ]
                                                            })
                                                        ]
                                                    })
                                                ]
                                            }),
                                            sizeDrawer && /*#__PURE__*/ _jsx("div", {
                                                className: "size-drawer-backdrop",
                                                style: sizeMenuStyle,
                                                children: /*#__PURE__*/ _jsxs("div", {
                                                    className: "size-drawer",
                                                    onClick: (e)=>e.stopPropagation(),
                                                    children: [
                                                        /*#__PURE__*/ _jsxs("div", {
                                                            className: "size-drawer-head",
                                                            children: [
                                                                /*#__PURE__*/ _jsxs("div", {
                                                                    children: [
                                                                        /*#__PURE__*/ _jsx("span", {
                                                                            children: sizeDrawer === 'ratio' ? '画布比例' : '输出分辨率'
                                                                        }),
                                                                        /*#__PURE__*/ _jsx("strong", {
                                                                            children: sizeDrawer === 'ratio' ? selectedRatioLabel : sizeMode === 'custom' ? `${customWidth}×${customHeight}` : sizeTier.toUpperCase()
                                                                        })
                                                                    ]
                                                                }),
                                                                /*#__PURE__*/ _jsx("button", {
                                                                    type: "button",
                                                                    className: "icon-button",
                                                                    onClick: ()=>setSizeDrawer(null),
                                                                    children: /*#__PURE__*/ _jsx(Icon, {
                                                                        name: "close",
                                                                        size: 16
                                                                    })
                                                                })
                                                            ]
                                                        }),
                                                        sizeDrawer === 'ratio' ? /*#__PURE__*/ _jsxs("div", {
                                                            className: "dimension-ratios drawer-options",
                                                            children: [
                                                                /*#__PURE__*/ _jsx("span", {
                                                                    children: "选择比例"
                                                                }),
                                                                ratios.map((item)=>/*#__PURE__*/ _jsxs("button", {
                                                                        type: "button",
                                                                        className: ratio === item ? 'active' : '',
                                                                        onClick: ()=>{
                                                                            setRatio(item);
                                                                            setSizeMode('system');
                                                                            if (item !== '自定义') setSizeDrawer(null);
                                                                        },
                                                                        children: [
                                                                            /*#__PURE__*/ _jsx("strong", {
                                                                                children: item === '自动' && effectiveAutoRatio !== '自动' ? `自动 · ${effectiveAutoRatio}` : item
                                                                            }),
                                                                            /*#__PURE__*/ _jsx("small", {
                                                                                children: item === '自动' && effectiveAutoRatio !== '自动' ? '按第 1 张参考图匹配' : ratioDescriptions[item] || '模型自选'
                                                                            })
                                                                        ]
                                                                    }, item)),
                                                                ratio === '自定义' && /*#__PURE__*/ _jsxs("div", {
                                                                    className: "custom-ratio-card drawer-custom-size",
                                                                    children: [
                                                                        /*#__PURE__*/ _jsxs("div", {
                                                                            className: "custom-size-row",
                                                                            children: [
                                                                                /*#__PURE__*/ _jsxs("label", {
                                                                                    children: [
                                                                                        /*#__PURE__*/ _jsx("span", {
                                                                                            children: "比例宽"
                                                                                        }),
                                                                                        /*#__PURE__*/ _jsx("input", {
                                                                                            type: "number",
                                                                                            min: "1",
                                                                                            value: customRatioWidth,
                                                                                            inputMode: "numeric",
                                                                                            onChange: (e)=>setCustomRatioWidth(Math.max(1, Number(e.target.value) || 1))
                                                                                        })
                                                                                    ]
                                                                                }),
                                                                                /*#__PURE__*/ _jsx("b", {
                                                                                    children: ":"
                                                                                }),
                                                                                /*#__PURE__*/ _jsxs("label", {
                                                                                    children: [
                                                                                        /*#__PURE__*/ _jsx("span", {
                                                                                            children: "比例高"
                                                                                        }),
                                                                                        /*#__PURE__*/ _jsx("input", {
                                                                                            type: "number",
                                                                                            min: "1",
                                                                                            value: customRatioHeight,
                                                                                            inputMode: "numeric",
                                                                                            onChange: (e)=>setCustomRatioHeight(Math.max(1, Number(e.target.value) || 1))
                                                                                        })
                                                                                    ]
                                                                                }),
                                                                                /*#__PURE__*/ _jsx("small", {
                                                                                    children: "1K / 2K / 4K 会按此比例自动计算尺寸。"
                                                                                })
                                                                            ]
                                                                        }),
                                                                        /*#__PURE__*/ _jsxs("button", {
                                                                            type: "button",
                                                                            className: "primary-small custom-size-confirm",
                                                                            onClick: ()=>{
                                                                                setSizeMode('system');
                                                                                setSizeDrawer(null);
                                                                            },
                                                                            children: [
                                                                                "使用 ",
                                                                                customRatioWidth,
                                                                                ":",
                                                                                customRatioHeight
                                                                            ]
                                                                        })
                                                                    ]
                                                                })
                                                            ]
                                                        }) : /*#__PURE__*/ _jsxs("div", {
                                                            className: "resolution-drawer-content",
                                                            children: [
                                                                /*#__PURE__*/ _jsxs("div", {
                                                                    className: "resolution-tiers drawer-options",
                                                                    children: [
                                                                        /*#__PURE__*/ _jsx("span", {
                                                                            children: "预设分辨率"
                                                                        }),
                                                                        sizeTiers.map((item)=>{
                                                                            const resolvedRatio = ratio === '自动' ? effectiveAutoRatio : ratio;
                                                                            const dimensions = presetDimensions(resolvedRatio, item.value, customRatioWidth, customRatioHeight);
                                                                            return /*#__PURE__*/ _jsxs("button", {
                                                                                type: "button",
                                                                                className: sizeMode === 'system' && sizeTier === item.value ? 'active' : '',
                                                                                onClick: ()=>{
                                                                                    setSizeTier(item.value);
                                                                                    setSizeMode('system');
                                                                                    setSizeDrawer(null);
                                                                                },
                                                                                children: [
                                                                                    /*#__PURE__*/ _jsx("strong", {
                                                                                        children: item.label
                                                                                    }),
                                                                                    /*#__PURE__*/ _jsx("small", {
                                                                                        children: resolvedRatio === '自动' ? `自动比例 · 长边约 ${item.longEdge}` : `${dimensions.width}×${dimensions.height}`
                                                                                    })
                                                                                ]
                                                                            }, item.value);
                                                                        })
                                                                    ]
                                                                }),
                                                                /*#__PURE__*/ _jsxs("div", {
                                                                    className: "custom-size-card drawer-custom-size",
                                                                    children: [
                                                                        /*#__PURE__*/ _jsxs("div", {
                                                                            className: "custom-size-row",
                                                                            children: [
                                                                                /*#__PURE__*/ _jsxs("label", {
                                                                                    children: [
                                                                                        /*#__PURE__*/ _jsx("span", {
                                                                                            children: "宽度（px）"
                                                                                        }),
                                                                                        /*#__PURE__*/ _jsx("input", {
                                                                                            type: "number",
                                                                                            min: "1",
                                                                                            value: customWidth,
                                                                                            inputMode: "numeric",
                                                                                            onChange: (e)=>setCustomWidth(Number(e.target.value) || 0)
                                                                                        })
                                                                                    ]
                                                                                }),
                                                                                /*#__PURE__*/ _jsx("b", {
                                                                                    children: "\xd7"
                                                                                }),
                                                                                /*#__PURE__*/ _jsxs("label", {
                                                                                    children: [
                                                                                        /*#__PURE__*/ _jsx("span", {
                                                                                            children: "高度（px）"
                                                                                        }),
                                                                                        /*#__PURE__*/ _jsx("input", {
                                                                                            type: "number",
                                                                                            min: "1",
                                                                                            value: customHeight,
                                                                                            inputMode: "numeric",
                                                                                            onChange: (e)=>setCustomHeight(Number(e.target.value) || 0)
                                                                                        })
                                                                                    ]
                                                                                }),
                                                                                /*#__PURE__*/ _jsx("small", {
                                                                                    children: "可输入任意正整数尺寸，不再限制固定倍数。"
                                                                                })
                                                                            ]
                                                                        }),
                                                                        /*#__PURE__*/ _jsx("button", {
                                                                            type: "button",
                                                                            className: "primary-small custom-size-confirm",
                                                                            disabled: customWidth < 1 || customHeight < 1,
                                                                            onClick: ()=>{
                                                                                setSizeMode('custom');
                                                                                setSizeDrawer(null);
                                                                            },
                                                                            children: "使用自定义尺寸"
                                                                        })
                                                                    ]
                                                                })
                                                            ]
                                                        })
                                                    ]
                                                })
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "count-row",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        children: [
                                                            /*#__PURE__*/ _jsx("span", {
                                                                children: "生成数量"
                                                            }),
                                                            /*#__PURE__*/ _jsx("small", {
                                                                children: "一次最多 8 张，并行生成，哪张先完成就先显示"
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "stepper",
                                                        children: [
                                                            /*#__PURE__*/ _jsx("button", {
                                                                type: "button",
                                                                onClick: ()=>setCount((v)=>Math.max(1, v - 1)),
                                                                "aria-label": "减少生成数量",
                                                                children: /*#__PURE__*/ _jsx(Icon, { name: "minus", size: 16 })
                                                            }),
                                                            /*#__PURE__*/ _jsx("strong", {
                                                                children: count
                                                            }),
                                                            /*#__PURE__*/ _jsx("button", {
                                                                type: "button",
                                                                onClick: ()=>setCount((v)=>Math.min(8, v + 1)),
                                                                "aria-label": "增加生成数量",
                                                                children: /*#__PURE__*/ _jsx(Icon, { name: "plus", size: 16 })
                                                            })
                                                        ]
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "generate-submit-sticky",
                                                children: [
                                                    /*#__PURE__*/ _jsx("button", {
                                                        className: "primary-action",
                                                        disabled: !generateUpscaleMode && !generatePrompt.trim() || !availableImageModels.length || generateRefs.some((ref)=>ref.pending),
                                                        children: generateBusy ? /*#__PURE__*/ _jsxs(_Fragment, {
                                                            children: [
                                                                /*#__PURE__*/ _jsx(Icon, {
                                                                    name: "plus",
                                                                    size: 17
                                                                }),
                                                                "继续生成 \xb7 ",
                                                                activeGenerateTasks.length,
                                                                " 个进行中"
                                                            ]
                                                        }) : /*#__PURE__*/ _jsxs(_Fragment, {
                                                            children: [
                                                                /*#__PURE__*/ _jsx(Icon, {
                                                                    name: "image",
                                                                    size: 17
                                                                }),
                                                                generateRefs.some((ref)=>ref.pending) ? '参考图准备中…' : generateUpscaleMode ? `开始 ${generateUpscaleScale}× 超分` : generateRefs.length ? '基于参考图生成' : '开始生成'
                                                            ]
                                                        })
                                                    }),
                                                    generateBusy ? /*#__PURE__*/ _jsx("small", {
                                                        className: "generate-timing active",
                                                        children: "无需等待，可继续修改参数并提交下一轮"
                                                    }) : generateRefs.some((ref)=>ref.pending) ? /*#__PURE__*/ _jsx("small", {
                                                        className: "generate-timing active",
                                                        children: "图片已显示，正在完成提交前的格式准备"
                                                    }) : lastGenerateInfo && /*#__PURE__*/ _jsx("small", {
                                                        className: "generate-timing",
                                                        children: lastGenerateInfo
                                                    }),
                                                    !availableImageModels.length && /*#__PURE__*/ _jsx("button", {
                                                        type: "button",
                                                        className: "inline-link",
                                                        onClick: ()=>setSection('models'),
                                                        children: "还没有图片模型，去模型库选择 →"
                                                    })
                                                ]
                                            })
                                        ]
                                    }),
                                    /*#__PURE__*/ _jsxs("section", {
                                        className: "result-panel surface",
                                        children: [
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "panel-title",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        children: [
                                                             /*#__PURE__*/ _jsx("span", {
                                                                 children: activeGenerateTasks.length ? "当前创作" : "最近结果"
                                                             }),
                                                             /*#__PURE__*/ _jsx("small", {
                                                                 children: generateTasks.length ? `${generateTasks.length} 轮任务 · ${activeGenerateTasks.length} 个进行中 · ${generateTaskView === 'all' ? '显示全部轮次' : activeGenerateTasks.length ? '优先显示进行中' : '显示最新一轮'}` : lastGenerateInfo || '生成后会自动保存到“创作记录”'
                                                            })
                                                        ]
                                                    }),
                                                     (resultItems.length > 0 || generateTasks.length > 0) && /*#__PURE__*/ _jsxs("div", {
                                                         className: "panel-title-actions",
                                                         children: [
                                                             generateTasks.length > 1 && /*#__PURE__*/ _jsxs("div", {
                                                                 className: "generation-view-switch",
                                                                 "aria-label": "结果轮次范围",
                                                                 children: [
                                                                     /*#__PURE__*/ _jsx("button", {
                                                                         type: "button",
                                                                         className: generateTaskView === 'current' ? 'active' : '',
                                                                         "aria-pressed": generateTaskView === 'current',
                                                                         onClick: ()=>setGenerateTaskView('current'),
                                                                         children: activeGenerateTasks.length ? `正在创作 ${activeGenerateTasks.length}` : '最新一轮'
                                                                     }),
                                                                     /*#__PURE__*/ _jsx("button", {
                                                                         type: "button",
                                                                         className: generateTaskView === 'all' ? 'active' : '',
                                                                         "aria-pressed": generateTaskView === 'all',
                                                                         onClick: ()=>setGenerateTaskView('all'),
                                                                         children: `全部 ${generateTasks.length}`
                                                                     })
                                                                 ]
                                                             }),
                                                             /*#__PURE__*/ _jsx("button", {
                                                                className: "ghost-button",
                                                                onClick: ()=>{
                                                                    setGenerateTasks([]);
                                                                    setResultItems([]);
                                                                    setLastGenerateInfo('');
                                                                },
                                                                children: "清空结果"
                                                            }),
                                                            /*#__PURE__*/ _jsxs("button", {
                                                                className: "ghost-button",
                                                                onClick: ()=>{ setRecordTab('works'); setSection('history'); },
                                                                children: [
                                                                    /*#__PURE__*/ _jsx(Icon, {
                                                                        name: "history",
                                                                        size: 15
                                                                    }),
                                                                    "查看全部历史"
                                                                ]
                                                            })
                                                        ]
                                                    })
                                                ]
                                            }),
                                             generateTasks.length ? /*#__PURE__*/ _jsx("div", {
                                                 className: "generation-task-list",
                                                 children: visibleGenerateTasks.map((task)=>{
                                                     const taskIndex = generateTasks.findIndex((candidate)=>candidate.id === task.id);
                                                     return /*#__PURE__*/ _jsxs("section", {
                                                         className: `generation-task-group ${task.status} tone-${taskIndex % 6}`,
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("header", {
                                                                className: "generation-task-head",
                                                                children: [
                                                                    /*#__PURE__*/ _jsxs("div", {
                                                                        children: [
                                                                            /*#__PURE__*/ _jsxs("b", {
                                                                                children: [
                                                                                    "第 ",
                                                                                     generateTasks.length - taskIndex,
                                                                                    " 轮"
                                                                                ]
                                                                            }),
                                                                            /*#__PURE__*/ _jsx("strong", {
                                                                                children: task.prompt
                                                                            }),
                                                                            /*#__PURE__*/ _jsx("small", {
                                                                                children: task.info
                                                                            })
                                                                        ]
                                                                    }),
                                                                    /*#__PURE__*/ _jsxs("div", {
                                                                        children: [
                                                                            /*#__PURE__*/ _jsx("span", {
                                                                                className: `generation-task-status ${task.status}`,
                                                                                children: task.status === 'pending' ? /*#__PURE__*/ _jsxs(_Fragment, {
                                                                                    children: [
                                                                                        /*#__PURE__*/ _jsx("i", {
                                                                                            className: "mini-loader"
                                                                                        }),
                                                                                        "进行中"
                                                                                    ]
                                                                                }) : task.status === 'success' ? '已完成' : task.providerPossiblyAccepted ? '待核对' : task.cancelled ? '已取消' : task.interrupted ? '已中断' : '部分失败'
                                                                            }),
                                                                            /*#__PURE__*/ _jsx("time", {
                                                                                children: ((task.status === 'pending' ? generateClock : task.completedAt || generateClock) - task.startedAt) / 1000 < 0.1 ? '0.1s' : `${(((task.status === 'pending' ? generateClock : task.completedAt || generateClock) - task.startedAt) / 1000).toFixed(1)}s`
                                                                            }),
                                                                            task.request && /*#__PURE__*/ _jsx("button", {
                                                                                type: "button",
                                                                                className: "task-restore-button",
                                                                                onClick: ()=>restoreGenerateTask(task),
                                                                                children: "恢复参数"
                                                                            }),
                                                                            task.status === 'pending' && task.mode === 'upscale' && task.upscaleTaskId && /*#__PURE__*/ _jsx("button", {
                                                                                type: "button",
                                                                                className: "task-cancel-button",
                                                                                title: "停止跟踪这条任务",
                                                                                onClick: ()=>void cancelGenerateTask(task),
                                                                                children: "停止跟踪"
                                                                            }),
                                                                            task.status === 'error' && isGenerateRetryBlocked(task) && !isEditorImageTask(task) && /*#__PURE__*/ _jsx("button", {
                                                                                type: "button",
                                                                                className: "task-retry-button",
                                                                                disabled: Boolean(task.checkingAcceptedGeneration),
                                                                                onClick: ()=>void checkAcceptedGenerateTask(task),
                                                                                children: task.checkingAcceptedGeneration ? '正在核对…' : task.resultRecoveryRequired ? '找回原结果' : '核对任务记录'
                                                                            }),
                                                                            task.request && task.status === 'error' && !isGenerateRetryBlocked(task) && /*#__PURE__*/ _jsxs("button", {
                                                                                type: "button",
                                                                                className: "task-retry-button",
                                                                                onClick: ()=>void retryGenerateTask(task),
                                                                                children: [
                                                                                    isEditorImageTask(task) && editorTaskAction(task) === 'recover-result' ? '找回原结果' : isEditorImageTask(task) && editorTaskAction(task) === 'check-record' ? '重新读取记录' : '重试',
                                                                                    isEditorImageTask(task) && editorTaskAction(task) !== 'retry' ? '' : task.items.length > 0 && task.items.length < task.expectedCount ? `剩余 ${task.expectedCount - task.items.length} 张` : '本轮'
                                                                                ]
                                                                            })
                                                                        ]
                                                                    })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                className: `result-grid ${task.status === 'pending' ? 'task-loading-results' : 'task-result-grid'}`,
                                                                children: [
                                                                    task.items.map((item)=>/*#__PURE__*/ _jsx(ImageCard, {
                                                                            Icon,
                                                                            sourceLabel: gallerySourceLabel,
                                                                            item: item,
                                                                            onOpenAngle: ()=>void openAngleConsole(item),
                                                                            onOpenOutpaint: ()=>openOutpaintEditor(item),
                                                                            previousItem: getGalleryParent(item),
                                                                            onPreview: ()=>openViewer(item),
                                                                            onLayers: ()=>openImageLayerWorkbench(item),
                                                                            onEdit: ()=>openEdit(item),
                                                                            onUpscale: ()=>openUpscale(item),
                                                                            onReuse: ()=>reuseItem(item),
                                                                            onReference: ()=>useAsReference(item),
                                                                            onPushVideo: ()=>pushToVideo(item),
                                                                            onCompare: ()=>openCompare(item),
                                                                            onReversePrompt: ()=>reversePrompt(item),
                                                                            onFavorite: ()=>void toggleFavorite(item),
                                                                            onDownload: ()=>void downloadImage(item.url, `SANMAO-${item.id}.png`),
                                                                            onDelete: ()=>askDeleteItems([
                                                                                    item.id
                                                                                ])
                                                                        }, item.id)),
                                                                    task.status === 'pending' && Array.from({
                                                                        length: Math.max(0, task.expectedCount - task.items.length)
                                                                    }, (_, imageIndex)=>/*#__PURE__*/ _jsxs("article", {
                                                                            className: "loading-card",
                                                                            children: [
                                                                                /*#__PURE__*/ _jsxs("div", {
                                                                                    className: "loading-stage",
                                                                                    children: [
                                                                                        /*#__PURE__*/ _jsx("span", {
                                                                                            className: "loading-orb"
                                                                                        }),
                                                                                        /*#__PURE__*/ _jsxs("small", {
                                                                                            children: [
                                                                                                "等待第 ",
                                                                                                task.items.length + imageIndex + 1,
                                                                                                " / ",
                                                                                                task.expectedCount,
                                                                                                " 张返回"
                                                                                            ]
                                                                                        })
                                                                                    ]
                                                                                }),
                                                                                /*#__PURE__*/ _jsxs("div", {
                                                                                    className: "loading-card-body",
                                                                                    children: [
                                                                                        /*#__PURE__*/ _jsx("strong", {
                                                                                            children: "正在生成图片"
                                                                                        }),
                                                                                        /*#__PURE__*/ _jsx("small", {
                                                                                            children: "哪张先完成就先显示"
                                                                                        })
                                                                                    ]
                                                                                })
                                                                            ]
                                                                        }, `loading-${imageIndex}`))
                                                                ]
                                                            }),
                                                            task.status === 'error' && /*#__PURE__*/ _jsxs("div", {
                                                                className: "generation-task-error",
                                                                children: [
                                                                    /*#__PURE__*/ _jsx(Icon, {
                                                                        name: "close",
                                                                        size: 18
                                                                    }),
                                                                    /*#__PURE__*/ _jsxs("div", {
                                                                        children: [
                                                                            /*#__PURE__*/ _jsx("strong", {
                                                                                children: task.providerPossiblyAccepted ? '任务状态待核对' : task.cancelled ? '本轮任务已取消' : task.interrupted ? '本轮任务已中断' : '本轮部分生成失败'
                                                                            }),
                                                                            /*#__PURE__*/ _jsx("small", {
                                                                                children: task.resultRecoveryRequired ? '原任务已返回图片，但本机图库保存未完成；可找回原结果，不会再次调用模型。' : task.providerPossiblyAccepted && task.providerResultWithheld ? '服务商已返回图片，但蒙版保护失败，结果未应用；请先恢复参数修正蒙版。' : task.providerPossiblyAccepted ? `服务商可能已接收${task.unconfirmedTaskIds?.length > 1 ? ` ${task.unconfirmedTaskIds.length} 项` : ''}任务，结果待核对。核对前不会重提，避免重复调用。` : task.cancelled ? '任务已停止，已返回的图片仍会保留。' : task.interrupted ? '页面状态中断，可恢复参数后重新提交。' : task.items.length ? `${task.items.length} / ${task.expectedCount} 张已完成，可重试失败部分。` : '未收到可用图片，请检查模型连接或稍后重试。'
                                                                            }),
                                                                            task.error && /*#__PURE__*/ _jsxs("details", {
                                                                                className: "generation-error-details",
                                                                                children: [
                                                                                    /*#__PURE__*/ _jsx("summary", {
                                                                                        children: "查看技术详情"
                                                                                    }),
                                                                                    /*#__PURE__*/ _jsx("p", {
                                                                                        children: task.error
                                                                                    })
                                                                                ]
                                                                            })
                                                                        ]
                                                                    })
                                                                ]
                                                            })
                                                        ]
                                                     }, task.id);
                                                 })
                                             }) : resultItems.length ? /*#__PURE__*/ _jsx("div", {
                                                className: `result-grid ${resultItems.length === 1 ? 'featured-results' : ''}`,
                                                children: resultItems.map((item)=>/*#__PURE__*/ _jsx(ImageCard, {
                                                        Icon,
                                                        sourceLabel: gallerySourceLabel,
                                                        item: item,
                                                        onOpenAngle: ()=>void openAngleConsole(item),
                                                        onOpenOutpaint: ()=>openOutpaintEditor(item),
                                                        previousItem: getGalleryParent(item),
                                                        onPreview: ()=>openViewer(item),
                                                        onLayers: ()=>openImageLayerWorkbench(item),
                                                        onEdit: ()=>openEdit(item),
                                                        onUpscale: ()=>openUpscale(item),
                                                        onReuse: ()=>reuseItem(item),
                                                        onReference: ()=>useAsReference(item),
                                                        onPushVideo: ()=>pushToVideo(item),
                                                        onCompare: ()=>openCompare(item),
                                                        onReversePrompt: ()=>reversePrompt(item),
                                                        onFavorite: ()=>void toggleFavorite(item),
                                                        onDownload: ()=>void downloadImage(item.url, `SANMAO-${item.id}.png`),
                                                        onDelete: ()=>askDeleteItems([
                                                                item.id
                                                            ])
                                                    }, item.id))
                                            }) : /*#__PURE__*/ _jsxs("div", {
                                                className: "empty-result",
                                                children: [
                                                    /*#__PURE__*/ _jsx(WorkspaceEmptyArt, { kind: "image" }),
                                                    /*#__PURE__*/ _jsx("h2", {
                                                        children: "生成结果会出现在这里"
                                                    }),
                                                    /*#__PURE__*/ _jsx("p", {
                                                        children: "可连续提交任务。结果按批次分组，自动保存到创作记录。"
                                                    })
                                                ]
                                            })
                                        ]
                                    })
                                ]
                            }),
                            maskEditorOpen && generateRefs[0] && /*#__PURE__*/ _jsx(LocalEditEditor, {
                                imageUrl: creativeReferenceUrl(generateRefs[0]),
                                initialMaskDataUrl: generateMask?.referenceId === generateRefs[0].id ? generateMask.dataUrl : undefined,
                                initialPrompt: generatePrompt,
                                initialAnnotations: generateMask?.referenceId === generateRefs[0].id ? generateMask.annotations || [] : [],
                                initialFeather: generateMask?.referenceId === generateRefs[0].id ? generateMask.feather || 0 : 0,
                initialMoveGuide: Boolean(generateMask?.sourceImageDataUrl || generateMask?.legacyMoveTargetsProtected),
                                onCancel: ()=>setMaskEditorOpen(false),
                                onApply: (dataUrl, coverage, prompt, annotations, feather, moveSourceMaskDataUrl)=>{
                                    setGenerateMask({
                                        referenceId: generateRefs[0].id,
                                        dataUrl,
                                        coverage,
                                        annotations,
                                        feather,
                                        ...(moveSourceMaskDataUrl ? { moveSourceMaskDataUrl } : {})
                                    });
                                    setGenerateModelId((current)=>current === 'auto' || availableEditModels.some((model)=>model.id === current) ? current : 'auto');
                                    setGeneratePrompt(prompt);
                                    setMaskEditorOpen(false);
                                    notify(`局部编辑范围已设置（覆盖 ${Math.round(coverage * 100)}%），生成时会一并提交给服务商`);
                                }
                            }),
                            section === 'history' && recordTab === 'works' && /*#__PURE__*/ _jsxs("section", {
                                className: "history-page",
                                children: [
                                    /*#__PURE__*/ _jsxs("div", {
                                        className: "history-toolbar surface",
                                        children: [
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "record-tab-switcher",
                                                role: "tablist",
                                                "aria-label": "创作记录视图",
                                                children: [
                                                    /*#__PURE__*/ _jsx("button", { type: "button", role: "tab", "aria-selected": recordTab === 'works', className: recordTab === 'works' ? 'active' : '', onClick: ()=>{ setRecordTab('works'); setSection('history'); void refreshGallery(); void refreshVideoTasks(); void refreshGenerationLogs(); }, children: "作品" }),
                                                    /*#__PURE__*/ _jsx("button", { type: "button", role: "tab", "aria-selected": recordTab === 'tasks', className: recordTab === 'tasks' ? 'active' : '', onClick: ()=>{ setRecordTab('tasks'); setSection('logs'); markLogErrorNoticeSeen(); }, children: "任务" })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "search-box",
                                                children: [
                                                    /*#__PURE__*/ _jsx(Icon, {
                                                        name: "search",
                                                        size: 17
                                                    }),
                                                    /*#__PURE__*/ _jsx("input", {
                                                        value: historySearch,
                                                        onChange: (e)=>setHistorySearch(e.target.value),
                                                        placeholder: "搜索提示词或模型…"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsx("div", {
                                                className: "media-filter-chips",
                                                children: [
                                                    ['all', '全部作品'],
                                                    ['image', '图片'],
                                                    ['video', '视频'],
                                                    ['audio', '音频']
                                                ].map(([value, label])=>/*#__PURE__*/ _jsx("button", { type: "button", className: historyMediaFilter === value ? 'active' : '', "aria-pressed": historyMediaFilter === value, onClick: ()=>setHistoryMediaFilter(value), children: label }, value))
                                            }),
                                            /*#__PURE__*/ _jsx("div", {
                                                className: "filter-chips",
                                                children: [
                                                    [
                                                        'all',
                                                        '全部'
                                                    ],
                                                    [
                                                        'favorite',
                                                        '收藏'
                                                    ],
                                                    [
                                                        'generate',
                                                        '直接生成'
                                                    ],
                                                    [
                                                        'agent',
                                                        '助手生成'
                                                    ],
                                                    [
                                                        'edit',
                                                        '图片修改'
                                                    ],
                                                    [
                                                        'canvas',
                                                        '画布生成'
                                                    ],
                                                    [
                                                        'upscale',
                                                        '高清放大'
                                                    ]
                                                ].map(([value, label])=>/*#__PURE__*/ _jsx("button", {
                                                        className: historyFilter === value ? 'active' : '',
                                                        onClick: ()=>setHistoryFilter(value),
                                                        children: label
                                                    }, value))
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "history-controls",
                                                children: [
                                                    /*#__PURE__*/ _jsx("button", {
                                                        className: selectionMode ? 'ghost-button active' : 'ghost-button',
                                                        onClick: ()=>{
                                                            setSelectionMode((v)=>!v);
                                                            setSelectedHistory(new Set());
                                                        },
                                                        children: selectionMode ? '退出多选' : '批量选择'
                                                    }),
                                                    /*#__PURE__*/ _jsx(Dropdown, {
                                                        value: pageSizeMode === 'auto' ? 'auto' : String(pageSize),
                                                        options: pageSizeOptions,
                                                        onChange: (v)=>{
                                                            if (v === 'auto') {
                                                                setPageSizeMode('auto');
                                                                try {
                                                                    localStorage.setItem(HISTORY_PAGE_SIZE_MODE_STORAGE_KEY, 'auto');
                                                                } catch  {}
                                                                return;
                                                            }
                                                            const n = Number(v);
                                                            setPageSizeMode('manual');
                                                            setPageSize(n);
                                                            try {
                                                                localStorage.setItem(HISTORY_PAGE_SIZE_MODE_STORAGE_KEY, 'manual');
                                                                localStorage.setItem(HISTORY_PAGE_SIZE_STORAGE_KEY, v);
                                                            } catch  {}
                                                        },
                                                        className: "page-size-dropdown"
                                                    })
                                                ]
                                            })
                                        ]
                                    }),
                                    selectionMode && /*#__PURE__*/ _jsxs("div", {
                                        className: "batch-bar",
                                        children: [
                                            /*#__PURE__*/ _jsxs("span", {
                                                children: [
                                                    "已选择 ",
                                                    selectedHistory.size,
                                                    " 张"
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                children: [
                                                    /*#__PURE__*/ _jsxs("button", {
                                                        disabled: !selectedHistory.size,
                                                        onClick: ()=>{
                                                            for (const id of selectedHistory){
                                                                const item = gallery.find((x)=>x.id === id);
                                                                if (item) void downloadImage(item.url, `SANMAO-${item.id}.png`);
                                                            }
                                                        },
                                                        children: [
                                                            /*#__PURE__*/ _jsx(Icon, {
                                                                name: "download",
                                                                size: 15
                                                            }),
                                                            "逐张下载"
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsxs("button", {
                                                        className: "push-video-batch",
                                                        disabled: !selectedHistory.size,
                                                        onClick: ()=>pushSelectedToVideo(),
                                                        children: [
                                                            /*#__PURE__*/ _jsx(Icon, {
                                                                name: "video",
                                                                size: 15
                                                            }),
                                                            "推送到视频"
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsxs("button", {
                                                        className: "danger",
                                                        disabled: !selectedHistory.size,
                                                        onClick: ()=>askDeleteItems([
                                                                ...selectedHistory
                                                            ]),
                                                        children: [
                                                            /*#__PURE__*/ _jsx(Icon, {
                                                                name: "trash",
                                                                size: 15
                                                            }),
                                                            "删除所选"
                                                        ]
                                                    })
                                                ]
                                            })
                                        ]
                                    }),
                                    /*#__PURE__*/ _jsx(GenerationLogAudioWorks, { logs: visibleAudioLogs }),
                                    hasVisibleVideoWorks && /*#__PURE__*/ _jsxs("section", {
                                        className: "creative-record-group",
                                        children: [
                                            /*#__PURE__*/ _jsxs("div", { className: "creative-record-group-heading", children: [
                                                /*#__PURE__*/ _jsx("div", { children: [/*#__PURE__*/ _jsx("strong", { children: "视频作品" }), /*#__PURE__*/ _jsx("small", { children: `已完成的视频会自动保存在这里 · 每页 ${effectiveVideoPageSize} 项` })] }),
                                                /*#__PURE__*/ _jsx("span", { children: `${videoTotal} 段` })
                                            ] }),
                                            /*#__PURE__*/ _jsx("div", { className: "creative-video-grid", ref: videoGridRef, style: videoGridColumnCount ? { gridTemplateColumns: `repeat(${videoGridColumnCount}, minmax(0, 1fr))` } : undefined, children: visibleVideoTasks.map((task)=>/*#__PURE__*/ _jsx(VideoRecordCard, { task, onNotify: notify, onRestore: ()=>restoreVideoTask(task), onDelete: ()=>askDeleteVideoTask(task), onSaveLocally: ()=>saveVideoTaskLocally(task), onCancel: ()=>patchVideoTask(task, 'cancel'), onRetry: ()=>patchVideoTask(task, 'retry') }, task.id)) }),
                                            /*#__PURE__*/ _jsxs("div", { className: "pagination creative-video-pagination", children: [
                                                /*#__PURE__*/ _jsxs("span", { children: ["共 ", videoTotal, " 段 · 第 ", visibleVideoPage, " / ", videoTotalPages, " 页"] }),
                                                /*#__PURE__*/ _jsxs("div", { children: [
                                                    /*#__PURE__*/ _jsx("button", { type: "button", disabled: visibleVideoPage <= 1, "aria-label": "上一页视频作品", onClick: ()=>{ const next = Math.max(1, visibleVideoPage - 1); setVideoPage(next); void refreshVideoTasks(next); }, children: /*#__PURE__*/ _jsx(Icon, { name: "left", size: 16 }) }),
                                                    Array.from({ length: Math.min(5, videoTotalPages) }, (_, i)=>{
                                                        const start = Math.max(1, Math.min(visibleVideoPage - 2, videoTotalPages - 4));
                                                        const p = start + i;
                                                        return p <= videoTotalPages ? /*#__PURE__*/ _jsx("button", { type: "button", className: visibleVideoPage === p ? 'active' : '', "aria-label": `第 ${p} 页视频作品`, onClick: ()=>{ setVideoPage(p); void refreshVideoTasks(p); }, children: p }, p) : null;
                                                    }),
                                                    /*#__PURE__*/ _jsx("button", { type: "button", disabled: visibleVideoPage >= videoTotalPages, "aria-label": "下一页视频作品", onClick: ()=>{ const next = Math.min(videoTotalPages, visibleVideoPage + 1); setVideoPage(next); void refreshVideoTasks(next); }, children: /*#__PURE__*/ _jsx(Icon, { name: "right", size: 16 }) })
                                                ] })
                                            ] })
                                        ]
                                    }),
                                    filteredGallery.length ? /*#__PURE__*/ _jsxs(_Fragment, {
                                        children: [
                                            /*#__PURE__*/ _jsx("div", {
                                                className: "history-grid",
                                                ref: historyGridRef,
                                                style: historyGridColumnCount ? { gridTemplateColumns: `repeat(${historyGridColumnCount}, minmax(0, 1fr))` } : undefined,
                                                children: pagedGallery.map((item, index)=>/*#__PURE__*/ _jsx(ImageCard, {
                                                        Icon,
                                                        sourceLabel: gallerySourceLabel,
                                                        item: item,
                                                        onOpenAngle: ()=>void openAngleConsole(item),
                                                        onOpenOutpaint: ()=>openOutpaintEditor(item),
                                                        priority: index < 4,
                                                        previousItem: getGalleryParent(item),
                                                        selectionMode: selectionMode,
                                                        selected: selectedHistory.has(item.id),
                                                        onSelect: ()=>setSelectedHistory((old)=>{
                                                                const next = new Set(old);
                                                                if (next.has(item.id)) next.delete(item.id);
                                                                else next.add(item.id);
                                                                return next;
                                                            }),
                                                        onPreview: ()=>openViewer(item),
                                                        onLayers: ()=>openImageLayerWorkbench(item),
                                                        onEdit: ()=>openEdit(item),
                                                        onUpscale: ()=>openUpscale(item),
                                                        onReuse: ()=>reuseItem(item),
                                                        onReference: ()=>useAsReference(item),
                                                        onPushVideo: ()=>pushToVideo(item),
                                                        onCompare: ()=>openCompare(item),
                                                        onReversePrompt: ()=>reversePrompt(item),
                                                        onFavorite: ()=>void toggleFavorite(item),
                                                        onDownload: ()=>void downloadImage(item.url, `SANMAO-${item.id}.png`),
                                                        onDelete: ()=>askDeleteItems([
                                                                item.id
                                                            ])
                                                    }, item.id))
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "pagination",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("span", {
                                                        children: [
                                                            "共 ",
                                                            filteredGallery.length,
                                                            " 张 \xb7 第 ",
                                                            Math.min(page, totalPages),
                                                            " / ",
                                                            totalPages,
                                                            " 页"
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        children: [
                                                            /*#__PURE__*/ _jsx("button", {
                                                                disabled: page <= 1,
                                                                onClick: ()=>setPage((v)=>Math.max(1, v - 1)),
                                                                children: /*#__PURE__*/ _jsx(Icon, {
                                                                    name: "left",
                                                                    size: 16
                                                                })
                                                            }),
                                                            Array.from({
                                                                length: Math.min(5, totalPages)
                                                            }, (_, i)=>{
                                                                const start = Math.max(1, Math.min(page - 2, totalPages - 4));
                                                                const p = start + i;
                                                                return p <= totalPages ? /*#__PURE__*/ _jsx("button", {
                                                                    className: page === p ? 'active' : '',
                                                                    onClick: ()=>setPage(p),
                                                                    children: p
                                                                }, p) : null;
                                                            }),
                                                            /*#__PURE__*/ _jsx("button", {
                                                                disabled: page >= totalPages,
                                                                onClick: ()=>setPage((v)=>Math.min(totalPages, v + 1)),
                                                                children: /*#__PURE__*/ _jsx(Icon, {
                                                                    name: "right",
                                                                    size: 16
                                                                })
                                                            })
                                                        ]
                                                    })
                                                ]
                                            })
                                        ]
                                    }) : hasCreativeRecords ? null : /*#__PURE__*/ _jsxs("div", {
                                        className: "history-empty",
                                        children: [
                                            /*#__PURE__*/ _jsx(WorkspaceEmptyArt, { kind: "history" }),
                                            /*#__PURE__*/ _jsx("h2", {
                                                children: gallery.length || videoTasks.length ? '没有符合条件的作品' : '还没有创作记录'
                                            }),
                                            /*#__PURE__*/ _jsx("p", {
                                                    children: gallery.length ? '换个关键词或筛选条件试试。' : '每次生图、助手生成、画布生成、图片修改和高清放大都会自动保存在这个浏览器里。'
                                            }),
                                            !gallery.length && /*#__PURE__*/ _jsxs("div", {
                                                className: "history-empty-actions",
                                                children: [
                                                    /*#__PURE__*/ _jsx("button", {
                                                        className: "primary-action compact",
                                                        onClick: ()=>setSection('agent'),
                                                        children: "让助手帮我生成"
                                                    }),
                                                    /*#__PURE__*/ _jsx("button", {
                                                        className: "secondary-action",
                                                        onClick: ()=>setSection('generate'),
                                                        children: "直接开始生图"
                                                    })
                                                ]
                                            })
                                        ]
                                    })
                                ]
                            }),
                            videoReferenceQueue.length > 0 && (section === 'generate' || (section === 'history' && recordTab === 'works')) && /*#__PURE__*/ _jsxs("div", {
                                className: "video-reference-dock",
                                children: [
                                    /*#__PURE__*/ _jsxs("div", {
                                        className: "video-reference-dock-thumbs",
                                        children: [
                                            videoReferenceQueue.slice(0, 4).map((queued, index)=>/*#__PURE__*/ _jsx("img", {
                                                src: queued.url,
                                                alt: "参考图 " + (index + 1)
                                            }, queued.id)),
                                            videoReferenceQueue.length > 4 && /*#__PURE__*/ _jsx("span", {
                                                className: "video-reference-dock-label",
                                                children: "+" + (videoReferenceQueue.length - 4)
                                            })
                                        ]
                                    }),
                                    /*#__PURE__*/ _jsxs("div", {
                                        className: "video-reference-dock-meta",
                                        children: [
                                            /*#__PURE__*/ _jsx("strong", {
                                                children: videoReferenceQueue.length + " 张"
                                            }),
                                            /*#__PURE__*/ _jsx("span", {
                                                children: "视频参考"
                                            })
                                        ]
                                    }),
                                    /*#__PURE__*/ _jsxs("button", {
                                        className: "video-reference-dock-go",
                                        onClick: ()=>{
                                            void goVideoFromQueue();
                                        },
                                        children: [
                                            /*#__PURE__*/ _jsx(Icon, {
                                                name: "video",
                                                size: 14
                                            }),
                                            /*#__PURE__*/ _jsx("span", {
                                                children: "去视频生成"
                                            }),
                                            /*#__PURE__*/ _jsxs("b", {
                                                children: [
                                                    videoReferenceQueue.length,
                                                    " 张"
                                                ]
                                            })
                                        ]
                                    }),
                                    /*#__PURE__*/ _jsx("button", {
                                        type: "button",
                                        className: "video-reference-dock-clear",
                                        onClick: clearVideoQueue,
                                        title: "清空已添加的视频参考图",
                                        "aria-label": "清空已添加的视频参考图",
                                        children: /*#__PURE__*/ _jsx("span", {
                                            "aria-hidden": "true",
                                            children: /*#__PURE__*/ _jsx(Icon, { name: "close", size: 16 })
                                        })
                                    })
                                ]
                            }),
                            section === 'logs' && recordTab === 'tasks' && /*#__PURE__*/ _jsxs("section", {
                                className: "history-page logs-page",
                                children: [
                                    /*#__PURE__*/ _jsxs("div", {
                                        className: "history-toolbar surface logs-toolbar",
                                        children: [
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "record-tab-switcher",
                                                role: "tablist",
                                                "aria-label": "创作记录视图",
                                                children: [
                                                    /*#__PURE__*/ _jsx("button", { type: "button", role: "tab", "aria-selected": recordTab === 'works', className: recordTab === 'works' ? 'active' : '', onClick: ()=>{ setRecordTab('works'); setSection('history'); void refreshGallery(); void refreshVideoTasks(); void refreshGenerationLogs(); }, children: "作品" }),
                                                    /*#__PURE__*/ _jsx("button", { type: "button", role: "tab", "aria-selected": recordTab === 'tasks', className: recordTab === 'tasks' ? 'active' : '', onClick: ()=>{ setRecordTab('tasks'); setSection('logs'); }, children: "任务" })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "log-toolbar-copy",
                                                children: [
                                                    /*#__PURE__*/ _jsx("strong", {
                                                        children: "任务日志"
                                                    }),
                                                    /*#__PURE__*/ _jsx("small", {
                                                        children: "查看对话和媒体生成进度"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "log-toolbar-controls",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("label", {
                                                        className: "log-search-box",
                                                        children: [
                                                            /*#__PURE__*/ _jsx(Icon, {
                                                                name: "search",
                                                                size: 14
                                                            }),
                                                            /*#__PURE__*/ _jsx("input", {
                                                                value: logSearch,
                                                                onChange: (e)=>setLogSearch(e.target.value),
                                                                placeholder: "搜索提示词、模型、服务商或任务类型",
                                                                "aria-label": "搜索任务日志"
                                                            }),
                                                            logSearch && /*#__PURE__*/ _jsx("button", {
                                                                type: "button",
                                                                className: "log-search-clear",
                                                                onClick: ()=>setLogSearch(''),
                                                                "aria-label": "清除搜索",
                                                                children: /*#__PURE__*/ _jsx(Icon, { name: "close", size: 16 })
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsx("div", {
                                                        className: "media-filter-chips compact",
                                                        children: [
                                                            ['all', '全部'],
                                                            ['image', '图片'],
                                                            ['video', '视频'],
                                                            ['audio', '音频'],
                                                            ['llm', 'LLM']
                                                        ].map(([value, label])=>/*#__PURE__*/ _jsx("button", { type: "button", className: historyMediaFilter === value ? 'active' : '', "aria-pressed": historyMediaFilter === value, onClick: ()=>setHistoryMediaFilter(value), children: label }, value))
                                                    }),
                                                     /*#__PURE__*/ _jsx("div", {
                                                         className: "filter-chips log-filters",
                                                        children: [
                                                            [
                                                                'all',
                                                                '全部'
                                                            ],
                                                            [
                                                                'pending',
                                                                '进行中'
                                                            ],
                                                            [
                                                                'success',
                                                                '成功'
                                                            ],
                                                            [
                                                                'error',
                                                                '失败'
                                                            ]
                                                        ].map(([value, label])=>/*#__PURE__*/ _jsxs("button", {
                                                                className: logFilter === value ? 'active' : '',
                                                                onClick: ()=>setLogFilter(value),
                                                                children: [
                                                                    label,
                                                                    /*#__PURE__*/ _jsx("b", {
                                                                        children: value === 'all' ? generationLogs.length : generationLogs.filter((log)=>log.status === value).length
                                                                    })
                                                                ]
                                                             }, value))
                                                     }),
                                                     /*#__PURE__*/ _jsx("button", {
                                                         type: "button",
                                                         className: `ghost-button log-failure-first ${logFailureFirst ? 'active' : ''}`,
                                                         "aria-pressed": logFailureFirst,
                                                         onClick: ()=>setLogFailureFirst((value)=>!value),
                                                         children: "失败优先"
                                                     }),
                                                     /*#__PURE__*/ _jsx("button", {
                                                        className: "ghost-button log-refresh-button",
                                                        onClick: ()=>void refreshGenerationLogs(),
                                                        children: "刷新"
                                                    })
                                                ]
                                            })
                                        ]
                                    }),
                                    /*#__PURE__*/ _jsxs("div", {
                                        className: "log-summary-grid",
                                        children: [
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "log-summary-card total",
                                                children: [
                                                    /*#__PURE__*/ _jsx("span", {
                                                        children: "全部任务"
                                                    }),
                                                    /*#__PURE__*/ _jsx("strong", {
                                                        children: logSummary.total
                                                    }),
                                                    /*#__PURE__*/ _jsx("small", {
                                                        children: "服务端日志"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "log-summary-card pending",
                                                children: [
                                                    /*#__PURE__*/ _jsx("span", {
                                                        children: "进行中"
                                                    }),
                                                    /*#__PURE__*/ _jsx("strong", {
                                                        children: logSummary.pending
                                                    }),
                                                    /*#__PURE__*/ _jsx("small", {
                                                        children: logSummary.pending ? "后台持续生成" : "当前队列为空"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "log-summary-card success",
                                                children: [
                                                    /*#__PURE__*/ _jsx("span", {
                                                        children: "成功率"
                                                    }),
                                                    /*#__PURE__*/ _jsxs("strong", {
                                                        children: [
                                                            logSummary.successRate,
                                                            "%"
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsxs("small", {
                                                        children: [
                                                            logSummary.success,
                                                            " 次成功"
                                                        ]
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "log-summary-card duration",
                                                children: [
                                                    /*#__PURE__*/ _jsx("span", {
                                                        children: "平均耗时"
                                                    }),
                                                    /*#__PURE__*/ _jsx("strong", {
                                                        children: logSummary.averageDuration
                                                    }),
                                                    /*#__PURE__*/ _jsx("small", {
                                                        children: "已完成任务"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "log-summary-card error",
                                                children: [
                                                    /*#__PURE__*/ _jsx("span", {
                                                        children: "失败"
                                                    }),
                                                    /*#__PURE__*/ _jsx("strong", {
                                                        children: logSummary.error
                                                    }),
                                                    /*#__PURE__*/ _jsx("small", {
                                                        children: logSummary.error ? "建议检查详情" : "状态很稳定"
                                                    })
                                                ]
                                            })
                                        ]
                                    }),
                                    !filteredGenerationLogs.length ? /*#__PURE__*/ _jsxs("div", {
                                        className: "history-empty",
                                        children: [
                                            /*#__PURE__*/ _jsx(WorkspaceEmptyArt, { kind: "logs" }),
                                            /*#__PURE__*/ _jsx("h2", {
                                                children: generationLogs.length ? '没有符合条件的任务' : '还没有生成任务'
                                            }),
                                            /*#__PURE__*/ _jsx("p", {
                                                children: generationLogs.length ? '切换媒体类型或状态筛选后查看其他任务。' : '任务提交后会立即显示在这里。'
                                            })
                                        ]
                                    }) : /*#__PURE__*/ _jsxs(_Fragment, {
                                        children: [
                                            /*#__PURE__*/ _jsx("div", {
                                                className: "log-list",
                                                children: pagedGenerationLogs.map((log)=>/*#__PURE__*/ _jsxs("article", {
                                                        className: `log-row surface ${log.status}`,
                                                        children: [
                                                            generationMediaKind(log) === 'video' && log.videoUrls?.length ? /*#__PURE__*/ _jsx("div", {
                                                                className: "log-preview log-video-preview",
                                                                children: /*#__PURE__*/ _jsx("video", { src: log.videoUrls[0], controls: true, playsInline: true, preload: "metadata" })
                                                            }) : log.imageUrls?.length ? /*#__PURE__*/ _jsx("div", {
                                                                className: "log-preview",
                                                                children: log.imageUrls.slice(0, 3).map((url, index)=>/*#__PURE__*/ _jsx("a", {
                                                                        href: url,
                                                                        target: "_blank",
                                                                        rel: "noreferrer",
                                                                        onClick: ()=>markHistoryNoticeSeen(),
                                                                        children: /*#__PURE__*/ _jsx("img", {
                                                                            src: url,
                                                                            alt: `生成结果 ${index + 1}`
                                                                        })
                                                                    }, `${url}-${index}`))
                                                                }) : /*#__PURE__*/ _jsx("div", {
                                                                className: "log-preview-placeholder",
                                                                children: log.status === 'pending' ? /*#__PURE__*/ _jsx("span", {
                                                                    className: "loading-orb log-loading-orb"
                                                                }) : /*#__PURE__*/ _jsx(Icon, {
                                                                    name: generationMediaKind(log) === 'video' ? 'video' : generationMediaKind(log) === 'audio' ? 'audio' : generationMediaKind(log) === 'llm' ? 'agent' : 'image',
                                                                    size: 18
                                                                })
                                                            }),
                                                            /*#__PURE__*/ _jsx("div", {
                                                                className: "log-status",
                                                                children: log.status === 'pending' ? '进行中' : log.status === 'success' ? '成功' : '失败'
                                                            }),
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                className: "log-main",
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("strong", {
                                                                        children: generationLogTitle(log)
                                                                    }),
                                                                    /*#__PURE__*/ _jsxs("small", {
                                                                        children: [
                                                                            generationLogSourceLabel(log),
                                                                            " \xb7 ",
                                                                            log.modelName || '自动选择模型',
                                                                            " \xb7 ",
                                                                            log.providerName || '等待服务商响应'
                                                                        ]
                                                                    }),
                                                                    log.status === 'pending' && /*#__PURE__*/ _jsx("small", {
                                                                        className: "log-pending-note",
                                                                        children: "任务正在后台生成，可继续提交其他任务"
                                                                    }),
                                                                    log.error && /*#__PURE__*/ _jsx("small", {
                                                                        className: "log-error",
                                                                        children: "生成失败 · 查看详情了解原因"
                                                                    })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                className: "log-meta",
                                                                children: [
                                                                    /*#__PURE__*/ _jsxs("span", {
                                                                        className: "log-meta-chip log-count-chip",
                                                                        children: [
                                                                            generationMediaKind(log) === 'llm' ? (log.llmCallCount || 0) : generationMediaKind(log) === 'video' ? (log.videoUrls?.length || (log.status === 'pending' ? 1 : 0)) : generationMediaKind(log) === 'audio' ? 1 : log.status === 'pending' ? log.count ?? 1 : log.imageCount ?? 0,
                                                                            generationMediaKind(log) === 'llm' ? ' 次调用' : generationMediaKind(log) === 'video' ? ' 段视频' : generationMediaKind(log) === 'audio' ? ' 段音频' : log.references?.length ? ` 张 · 参考图 ${log.references.length}` : " 张"
                                                                        ]
                                                                    }),
                                                                    /*#__PURE__*/ _jsxs("span", {
                                                                        className: `log-meta-chip log-duration-chip ${log.status === 'pending' ? 'pending' : logDurationTone(log.durationMs)}`,
                                                                        children: [
                                                                            "⏱ ",
                                                                            log.status === 'pending' ? `${Math.max(.1, (generateClock - new Date(log.createdAt).getTime()) / 1000).toFixed(1)}s` : log.durationMs ? `${(log.durationMs / 1000).toFixed(1)}s` : '—'
                                                                        ]
                                                                    }),
                                                                    /*#__PURE__*/ _jsxs("span", {
                                                                        className: "log-meta-chip log-size-chip",
                                                                        children: [
                                                                            generationMediaKind(log) === 'llm' ? `任务 · ${log.task || '普通对话'} · 联网 ${log.webSearchStatus || '未检索'}` : generationMediaKind(log) === 'video' ? `${log.operation === 'edit' ? '编辑' : log.operation === 'extend' ? '扩展' : '生成'} · ${log.resolution || '自动分辨率'}` : generationMediaKind(log) === 'audio' ? '音频 · 参数详情' : logResolutionLabel(log, logImageSpecs[log.id]),
                                                                            generationMediaKind(log) === 'image' && " · ",
                                                                            generationMediaKind(log) === 'image' && logOutputSizeLabel(log, logImageSpecs[log.id]),
                                                                            generationMediaKind(log) === 'image' && " · ",
                                                                            generationMediaKind(log) === 'image' && logAspectRatioLabel(log, logImageSpecs[log.id])
                                                                        ]
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("time", {
                                                                        children: new Date(log.createdAt).toLocaleString('zh-CN', {
                                                                            hour12: false
                                                                        })
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("button", {
                                                                        className: "log-detail-button",
                                                                        onClick: ()=>setSelectedLog(log),
                                                                        children: "查看详情"
                                                                    })
                                                                ]
                                                            })
                                                        ]
                                                    }, log.id))
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "pagination",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("span", {
                                                        children: [
                                                            "共 ",
                                                            filteredGenerationLogs.length,
                                                            " 条 \xb7 第 ",
                                                            Math.min(logPage, logTotalPages),
                                                            " / ",
                                                            logTotalPages,
                                                            " 页"
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        children: [
                                                            /*#__PURE__*/ _jsx("button", {
                                                                disabled: logPage <= 1,
                                                                onClick: ()=>setLogPage((value)=>Math.max(1, value - 1)),
                                                                children: /*#__PURE__*/ _jsx(Icon, {
                                                                    name: "left",
                                                                    size: 16
                                                                })
                                                            }),
                                                            Array.from({
                                                                length: Math.min(5, logTotalPages)
                                                            }, (_, index)=>{
                                                                const start = Math.max(1, Math.min(logPage - 2, logTotalPages - 4));
                                                                const pageNumber = start + index;
                                                                return pageNumber <= logTotalPages ? /*#__PURE__*/ _jsx("button", {
                                                                    className: logPage === pageNumber ? 'active' : '',
                                                                    onClick: ()=>setLogPage(pageNumber),
                                                                    children: pageNumber
                                                                }, pageNumber) : null;
                                                            }),
                                                            /*#__PURE__*/ _jsx("button", {
                                                                disabled: logPage >= logTotalPages,
                                                                onClick: ()=>setLogPage((value)=>Math.min(logTotalPages, value + 1)),
                                                                children: /*#__PURE__*/ _jsx(Icon, {
                                                                    name: "right",
                                                                    size: 16
                                                                })
                                                            })
                                                        ]
                                                    })
                                                ]
                                            })
                                        ]
                                    })
                                ]
                            }),
                            section === 'settings' && /*#__PURE__*/ _jsx("section", {
                                className: "settings-page",
                                children: _jsx(SettingsWorkspace, {
                                    agentCapabilities: _jsx(AgentCapabilitiesSettings, {
                                        policy: state.settings.mcpApprovalPolicy || 'trusted',
                                        busy: agentApprovalPolicyBusy,
                                        disabled: activeAgentBusy,
                                        onChange: setAgentApprovalPolicyPreference
                                    }),
                                    preferences: _jsxs(_Fragment, { children: [_jsxs("section", {
                                        id: "settings-appearance",
                                        className: "settings-card surface",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "settings-card-head",
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "界面外观"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("h2", {
                                                                        children: "主题模式"
                                                                    })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsx(Icon, {
                                                                name: theme === 'light' ? 'sun' : 'moon',
                                                                size: 18
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsx("p", {
                                                        className: "settings-card-note",
                                                        children: "选择适合当前工作环境的界面颜色。"
                                                    }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "settings-theme-options",
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("button", {
                                                                type: "button",
                                                                className: theme === 'light' ? 'active' : '',
                                                                "aria-pressed": theme === 'light',
                                                                onClick: ()=>setThemePreference('light'),
                                                                children: [
                                                                    /*#__PURE__*/ _jsx(Icon, {
                                                                        name: "sun",
                                                                        size: 17
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "浅色"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("small", {
                                                                        children: "明亮清晰"
                                                                    })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsxs("button", {
                                                                type: "button",
                                                                className: theme === 'dark' ? 'active' : '',
                                                                "aria-pressed": theme === 'dark',
                                                                onClick: ()=>setThemePreference('dark'),
                                                                children: [
                                                                    /*#__PURE__*/ _jsx(Icon, {
                                                                        name: "moon",
                                                                        size: 17
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "深色"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("small", {
                                                                        children: "适合夜间"
                                                                    })
                                                                ]
                                                            })
                                                        ]
                                                    })
                                                ]
                                            }), _jsxs("section", {
                                                className: "settings-card surface",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "settings-card-head",
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "通知"
                                                                    }),
                                                                     /*#__PURE__*/ _jsx("h2", {
                                                                         children: "任务结果提示音"
                                                                    })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsxs("label", {
                                                                className: `settings-switch ${taskSoundEnabled ? 'on' : ''}`,
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("input", {
                                                                        type: "checkbox",
                                                                        checked: taskSoundEnabled,
                                                                        role: "switch",
                                                                         "aria-label": "任务结果提示音",
                                                                        "aria-checked": taskSoundEnabled,
                                                                        onChange: (e)=>setTaskSoundPreference(e.target.checked)
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("span", {})
                                                                ]
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsx("p", {
                                                        className: "settings-card-note",
                                                         children: "任务成功或失败时播放提示音；取消任务不会提示。默认开启，可随时关闭。"
                                                    }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "settings-option-row",
                                                        children: [
                                                            /*#__PURE__*/ _jsx("span", {
                                                                className: taskSoundEnabled ? 'settings-state on' : 'settings-state',
                                                                children: taskSoundEnabled ? '已开启' : '已关闭'
                                                            }),
                                                            /*#__PURE__*/ _jsx("button", {
                                                                type: "button",
                                                                className: "ghost-button",
                                                                 onClick: ()=>taskSoundEnabled ? taskResultSoundPlayer.preview() : notify('请先打开任务结果提示音'),
                                                                children: "试听音效"
                                                            })
                                                        ]
                                                    })
                                                ]
                                            })] }),
                                    network: _jsxs("section", {
                                                id: "settings-search",
                                                className: "settings-card surface settings-search-api",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "settings-card-head",
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "联网搜索"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("h2", {
                                                                        children: "搜索服务"
                                                                    })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsx(Icon, {
                                                                name: "globe",
                                                                size: 18
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsxs(_Fragment, { children: [ _jsx("p", { className: "settings-card-note", children: "优先使用模型原生联网；不可用时自动回退到外部搜索。AnySearch 和百度千帆的 Key 分开保存，可以同时配置；保存或清除一项不会覆盖另一项。" }), _jsxs("details", { className: "settings-help-details", children: [ _jsx("summary", { children: "搜索优先级与 Key 配置" }), _jsx("p", { children: "联网搜索支持模型原生搜索、AnySearch 和百度千帆。当前模型带“原生联网”能力时会优先调用模型自身搜索；原生搜索失败、限流或无结果时自动回退外部搜索 API。没有原生搜索能力的模型直接使用已配置的外部搜索服务。AnySearch 需要 API Key，可通过环境变量 ANYSEARCH_API_KEY 或页面加密保存；百度千帆 Key 也会加密保存在本机服务端，或使用 QIANFAN_API_KEY。两项页面保存的 Key 独立存在。" }) ] }) ] }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "settings-api-grid",
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("label", {
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "服务商"
                                                                    }),
                                                                    /*#__PURE__*/ _jsxs("div", {
                                                                        className: `settings-provider-select ${webSearchProviderMenuOpen ? 'open' : ''}`,
                                                                        ref: webSearchProviderMenuRef,
                                                                        children: [
                                                                            /*#__PURE__*/ _jsxs("button", {
                                                                                type: "button",
                                                                                className: "settings-provider-trigger",
                                                                                disabled: webSearchApiBusy,
                                                                                "aria-haspopup": "listbox",
                                                                                "aria-expanded": webSearchProviderMenuOpen,
                                                                                onClick: ()=>setWebSearchProviderMenuOpen((value)=>!value),
                                                                                children: [
                                                                                    /*#__PURE__*/ _jsx("span", {
                                                                                        className: "settings-provider-logo",
                                                                                        children: webSearchAnySearchSelected ? "A" : "百"
                                                                                    }),
                                                                                    /*#__PURE__*/ _jsxs("span", {
                                                                                        className: "settings-provider-copy",
                                                                                        children: [
                                                                                            /*#__PURE__*/ _jsx("strong", {
                                                                                                children: webSearchAnySearchSelected ? "AnySearch" : "百度千帆"
                                                                                            }),
                                                                                            /*#__PURE__*/ _jsx("small", {
                                                                                                children: selectedWebSearchConfigured ? "Key 已配置" : "需要 API Key"
                                                                                            })
                                                                                        ]
                                                                                    }),
                                                                                    /*#__PURE__*/ _jsx("span", {
                                                                                        className: "settings-provider-chevron",
                                                                                        children: /*#__PURE__*/ _jsx(Icon, { name: "chevron", size: 16 })
                                                                                    })
                                                                                ]
                                                                            }),
                                                                            webSearchProviderMenuOpen && /*#__PURE__*/ _jsxs("div", {
                                                                                className: "settings-provider-menu",
                                                                                role: "listbox",
                                                                                children: [
                                                                                    /*#__PURE__*/ _jsxs("button", {
                                                                                        type: "button",
                                                                                        role: "option",
                                                                                        disabled: webSearchApiBusy,
                                                                                        "aria-selected": webSearchAnySearchSelected,
                                                                                        className: `settings-provider-option ${webSearchAnySearchSelected ? 'selected' : ''}`,
                                                                                        onClick: ()=>{
                                                                                            setWebSearchApiProvider('anysearch');
                                                                                            setWebSearchApiKey('');
                                                                                            setWebSearchApiResult('');
                                                                                            setWebSearchProviderMenuOpen(false);
                                                                                        },
                                                                                        children: [
                                                                                            /*#__PURE__*/ _jsx("span", {
                                                                                                className: "settings-provider-logo anysearch",
                                                                                                children: "A"
                                                                                            }),
                                                                                            /*#__PURE__*/ _jsxs("span", {
                                                                                                className: "settings-provider-option-copy",
                                                                                                children: [
                                                                                                    /*#__PURE__*/ _jsx("strong", {
                                                                                                        children: "AnySearch"
                                                                                                    }),
                                                                                                    /*#__PURE__*/ _jsx("small", {
                                                                                                        children: webSearchAnySearchKeyConfigured ? "主源 · Key 已配置" : "主源 · 未配置"
                                                                                                    })
                                                                                                ]
                                                                                            }),
                                                                                            webSearchAnySearchSelected && /*#__PURE__*/ _jsx("span", {
                                                                                                className: "settings-provider-check",
                                                                                                children: /*#__PURE__*/ _jsx(Icon, { name: "check", size: 16 })
                                                                                            })
                                                                                        ]
                                                                                    }),
                                                                                    /*#__PURE__*/ _jsxs("button", {
                                                                                        type: "button",
                                                                                        role: "option",
                                                                                        disabled: webSearchApiBusy,
                                                                                        "aria-selected": !webSearchAnySearchSelected,
                                                                                        className: `settings-provider-option ${!webSearchAnySearchSelected ? 'selected' : ''}`,
                                                                                        onClick: ()=>{
                                                                                            setWebSearchApiProvider('baidu-qianfan');
                                                                                            setWebSearchApiKey('');
                                                                                            setWebSearchApiResult('');
                                                                                            setWebSearchProviderMenuOpen(false);
                                                                                        },
                                                                                        children: [
                                                                                            /*#__PURE__*/ _jsx("span", {
                                                                                                className: "settings-provider-logo qianfan",
                                                                                                children: "百"
                                                                                            }),
                                                                                            /*#__PURE__*/ _jsxs("span", {
                                                                                                className: "settings-provider-option-copy",
                                                                                                children: [
                                                                                                    /*#__PURE__*/ _jsx("strong", {
                                                                                                        children: "百度千帆"
                                                                                                    }),
                                                                                                    /*#__PURE__*/ _jsx("small", {
                                                                                                        children: webSearchQianfanKeyConfigured ? "备用源 · Key 已配置" : "备用源 · 未配置"
                                                                                                    })
                                                                                                ]
                                                                                            }),
                                                                                            !webSearchAnySearchSelected && /*#__PURE__*/ _jsx("span", {
                                                                                                className: "settings-provider-check",
                                                                                                children: /*#__PURE__*/ _jsx(Icon, { name: "check", size: 16 })
                                                                                            })
                                                                                        ]
                                                                                    })
                                                                                ]
                                                                            })
                                                                        ]
                                                                    })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsxs("label", {
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "API Key"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("input", {
                                                                        type: "password",
                                                                        autoComplete: "off",
                                                                        disabled: webSearchApiBusy,
                                                                        value: webSearchApiKey,
                                                                        onChange: (e)=>{
                                                                            setWebSearchApiKey(e.target.value);
                                                                            setWebSearchApiResult('');
                                                                        },
                                                                        placeholder: webSearchAnySearchSelected
                                                                            ? selectedWebSearchConfigured ? `已配置${selectedWebSearchStoredConfigured ? '本机保存' : '环境变量'} Key，留空保持不变` : '粘贴 AnySearch API Key，可加密保存（也可使用 ANYSEARCH_API_KEY）'
                                                                        : selectedWebSearchConfigured ? `已配置${selectedWebSearchStoredConfigured ? '本机保存' : '环境变量'} Key，留空保持不变` : '粘贴百度千帆控制台 API Key（通常以 bce-v3/ 开头）'
                                                                    })
                                                                ]
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "settings-api-actions",
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                className: "settings-api-help",
                                                                children: [
                                                                    /*#__PURE__*/ _jsxs("a", {
                                                                        className: "primary-small settings-api-apply",
                                                                        href: webSearchApiKeyUrl,
                                                                        target: "_blank",
                                                                        rel: "noreferrer",
                                                                        children: [_jsx(Icon, { name: "upRight", size: 15 }), webSearchAnySearchSelected ? " 获取 AnySearch API Key" : " 获取百度千帆 API Key"]
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        className: "settings-api-help-copy",
                                                                        children: webSearchApiKeyGuide
                                                                    })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsx("span", {
                                                                className: "settings-api-env-hint",
                                                                children: selectedWebSearchConfigured ? selectedWebSearchStoredConfigured ? "本机已加密保存，可测试或更新" : "环境变量已配置，可测试连接" : "Key 会单独加密保存在本机服务端"
                                                            }),
                                                            /*#__PURE__*/ _jsx("button", {
                                                                type: "button",
                                                                className: "secondary-action compact",
                                                                disabled: webSearchApiBusy || !webSearchApiKey.trim() && !selectedWebSearchConfigured,
                                                                onClick: ()=>void testWebSearchApiConnection(),
                                                                children: webSearchApiBusy ? '测试中…' : webSearchApiKey.trim() ? `测试并保存${webSearchAnySearchSelected ? ' AnySearch' : '百度千帆'}` : '测试已保存的连接'
                                                            }),
                                                            /*#__PURE__*/ _jsx("button", {
                                                                type: "button",
                                                                className: "primary-small",
                                                                disabled: webSearchApiBusy || !webSearchApiKey.trim(),
                                                                onClick: ()=>void saveWebSearchApi(),
                                                                children: webSearchApiBusy ? '保存中…' : `保存${webSearchAnySearchSelected ? ' AnySearch' : '百度千帆'}`
                                                            }),
                                                            selectedWebSearchStoredConfigured && /*#__PURE__*/ _jsx("button", {
                                                                type: "button",
                                                                className: "ghost-button",
                                                                disabled: webSearchApiBusy,
                                                                onClick: ()=>void saveWebSearchApi(true),
                                                                children: "清除页面保存的 Key"
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsx("div", {
                                                        role: "status",
                                                        className: `settings-api-status ${webSearchApiResultOk ? 'ok' : ''}`,
                                                        children: webSearchApiResult || (webSearchAnySearchSelected
                                                            ? selectedWebSearchConfigured ? webSearchQianfanKeyConfigured ? 'AnySearch 已配置为主源；失败、限流或无结果时自动切换百度千帆' : 'AnySearch 已配置为主源；百度千帆尚未配置备用 Key' : 'AnySearch 尚未配置，请保存 Key 或设置 ANYSEARCH_API_KEY；百度千帆配置不受影响'
                                                            : selectedWebSearchConfigured ? webSearchAnySearchKeyConfigured ? '百度千帆已配置为备用源；AnySearch 可用时优先使用 AnySearch' : '百度千帆已配置为外部搜索源；AnySearch 配置不受影响' : '当前未配置百度千帆，请粘贴 Key 保存，或设置 QIANFAN_API_KEY；AnySearch 配置不受影响')
                                                    })
                                                ]
                                            }),
                                    storage: _jsx(ImageStorageSettings, {
                                        path: storagePath,
                                        savedPath: state.settings?.mediaStoragePath || '',
                                        legacyStorage: state.settings?.mediaStorageUsesLegacyPaths === true,
                                        busy: storageBusy,
                                        directoryName: localDirectoryName,
                                        onPathChange: setStoragePath,
                                        onSave: saveStoragePath,
                                        onOpen: openImageStorageDirectory,
                                        onPickDirectory: pickStorageDirectory,
                                        onChooseDirectory: chooseLocalDirectory,
                                        onClearDirectory: stopLocalDirectorySave
                                    }),
                                    backup: _jsxs("section", {
                                                id: "settings-backup",
                                                className: "settings-card surface settings-backup",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "settings-card-head",
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "本地数据"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("h2", {
                                                                        children: "备份与恢复"
                                                                    })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsx(Icon, {
                                                                name: "folder",
                                                                size: 18
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsx("p", {
                                                        className: "settings-card-note",
                                                         children: "完整备份可用于迁移，包含接口配置、密钥、日志、历史、媒体、任务、MCP 配置和已安装技能。自动快照用于本机恢复：新版通常保留最近 3 个恢复点，媒体去重，不含已安装技能和附件。"
                                                    }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "settings-backup-summary",
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("span", {
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("b", {
                                                                        children: gallery.length
                                                                    }),
                                                                    " 张历史索引"
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsxs("span", {
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("b", {
                                                                        children: chatSessions.length
                                                                    }),
                                                                    " 段对话"
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsxs("span", {
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("b", {
                                                                        children: generationLogs.length
                                                                    }),
                                                                    " 条近期日志"
                                                                ]
                                                            })
                                                        ]
                                                    }),
                                                     /*#__PURE__*/ _jsxs("div", {
                                                         className: "settings-backup-summary",
                                                         children: [
                                                             /*#__PURE__*/ _jsxs("span", {
                                                                 children: [
                                                                     "图片 ",
                                                                     /*#__PURE__*/ _jsx("b", {
                                                                         children: formatStorageBytes(storageUsage?.images?.bytes)
                                                                     })
                                                                 ]
                                                             }),
                                                             /*#__PURE__*/ _jsxs("span", {
                                                                 children: [
                                                                     "视频 ",
                                                                     /*#__PURE__*/ _jsx("b", {
                                                                         children: formatStorageBytes(storageUsage?.videos?.bytes)
                                                                     })
                                                                 ]
                                                             }),
                                                             /*#__PURE__*/ _jsxs("span", {
                                                                 children: [
                                                                     "音频 ",
                                                                     /*#__PURE__*/ _jsx("b", {
                                                                         children: formatStorageBytes(storageUsage?.audio?.bytes)
                                                                     })
                                                                 ]
                                                             }),
                                                             /*#__PURE__*/ _jsxs("span", {
                                                                 children: [
                                                                     "日志 ",
                                                                     /*#__PURE__*/ _jsx("b", {
                                                                         children: formatStorageBytes(storageUsage?.logs?.bytes)
                                                                     })
                                                                 ]
                                                             }),
                                                             /*#__PURE__*/ _jsxs("span", {
                                                                 children: [
                                                                     "自动快照 ",
                                                                     /*#__PURE__*/ _jsx("b", {
                                                                         children: localSnapshots.length
                                                                     }),
                                                                     " 份"
                                                                 ]
                                                             }),
                                                             /*#__PURE__*/ _jsxs("span", {
                                                                 children: [
                                                                     "备份目录占用 ",
                                                                     /*#__PURE__*/ _jsx("b", {
                                                                         children: typeof storageUsage?.snapshots?.bytes === 'number' ? formatStorageBytes(storageUsage.snapshots.bytes) : '—'
                                                                     })
                                                                 ]
                                                             }),
                                                         ]
                                                     }),
                                                     /*#__PURE__*/ _jsx("small", {
                                                         className: "settings-backup-latest",
                                                         children: localSnapshots[0] ? `最近快照归档 ${new Date(localSnapshots[0].createdAt).toLocaleString()} · ${formatStorageBytes(localSnapshots[0].bytes)}` : '尚无自动快照'
                                                     }),
                                                     localSnapshots[0]?.skippedMediaCount ? /*#__PURE__*/ _jsx("small", {
                                                         className: "settings-backup-warning",
                                                         children: `最近快照跳过了 ${localSnapshots[0].skippedMediaCount} 个媒体文件；如需完整恢复，请使用完整备份。`
                                                     }) : null,
                                                     /*#__PURE__*/ _jsxs("div", {
                                                         className: "settings-backup-actions",
                                                        children: [
                                                            /*#__PURE__*/ _jsx("button", {
                                                                type: "button",
                                                                className: "primary-small",
                                                                disabled: backupBusy,
                                                                onClick: ()=>void exportLocalBackup('content'),
                                                                children: backupBusy ? '处理中…' : '导出内容备份'
                                                            }),
                                                            /*#__PURE__*/ _jsx("button", {
                                                                type: "button",
                                                                className: "ghost-button",
                                                                disabled: backupBusy,
                                                                onClick: ()=>{
                                                                    if (window.confirm('完整加密备份会包含可迁移的 API Key 主密钥。请确认你会安全保存备份文件和密码。')) void exportLocalBackup('complete');
                                                                },
                                                                children: '导出完整加密备份'
                                                            }),
                                                            /*#__PURE__*/ _jsx("button", {
                                                                type: "button",
                                                                className: "ghost-button",
                                                                disabled: backupBusy,
                                                                onClick: ()=>backupInputRef.current?.click(),
                                                             children: "从备份恢复"
                                                             }),
                                                             /*#__PURE__*/ _jsx("button", {
                                                                 type: "button",
                                                                 className: "ghost-button",
                                                                 disabled: backupBusy,
                                                                 onClick: ()=>void createManualSnapshot(),
                                                                 children: "立即创建快照"
                                                             }),
                                                             /*#__PURE__*/ _jsx("button", {
                                                                 type: "button",
                                                                 className: "ghost-button",
                                                                 disabled: backupBusy || !localSnapshots.length,
                                                                 onClick: ()=>{
                                                                     const latest = localSnapshots[0];
                                                                     if (!latest) return;
                                                                     setConfirmState({
                                                                         title: '恢复最近自动快照？',
                                                                         text: '当前服务端配置和日志会被快照覆盖；快照中未包含的媒体不会被自动删除。快照若显示跳过了媒体文件，它不等同于完整灾难恢复备份。恢复前会再创建一个保护快照。',
                                                                         danger: true,
                                                                         confirmText: '确认恢复',
                                                                         action: ()=>restoreLocalSnapshotByName(latest.name)
                                                                     });
                                                                 },
                                                                 children: "恢复最近快照"
                                                             }),
                                                             /*#__PURE__*/ _jsx("input", {
                                                                hidden: true,
                                                                ref: backupInputRef,
                                                                type: "file",
                                                                 accept: ".json,.sanmao.json,.tar.gz,.sanmao-backup.tar.gz,.sanmao-backup,application/json,application/gzip,application/octet-stream",
                                                                onChange: (event)=>{
                                                                    const file = event.target.files?.[0];
                                                                    if (file) void prepareRestoreBackup(file);
                                                                }
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsx("small", {
                                                        className: "settings-backup-warning",
                                                         children: "新内容备份不导出已保存的接口凭据或 MCP 配置；完整备份可包含这两项。两种备份都用独立密码加密，请妥善保存文件和密码。"
                                                    })
                                                ]
                                            }),
                                    maintenance: _jsxs(_Fragment, { children: [_jsx(RuntimeServiceControl, {}), _jsxs("section", {
                                                id: "settings-maintenance",
                                                className: "settings-card surface settings-danger",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "settings-card-head",
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", {
                                                                        children: "本地数据"
                                                                    }),
                                                                    /*#__PURE__*/ _jsx("h2", {
                                                                        children: "日志管理"
                                                                    })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsx(Icon, {
                                                                name: "trash",
                                                                size: 18
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsx("p", {
                                                        className: "settings-card-note",
                                                         children: "建议定期清理长期不用的服务端日志；只清理日志不会删除图片，选择删除图片时会先移入本地回收站并保留 7 天。"
                                                    }),
                                                     /*#__PURE__*/ _jsxs("div", {
                                                         className: "settings-cleanup-actions",
                                                         children: [
                                                             /*#__PURE__*/ _jsx("button", {
                                                                 className: "ghost-button",
                                                                 disabled: cleanupBusy,
                                                                 onClick: ()=>void previewCleanupGenerationLogs(90, true),
                                                                 children: "预览清理占用"
                                                             }),
                                                            /*#__PURE__*/ _jsx("button", {
                                                                className: "ghost-button",
                                                                disabled: cleanupBusy,
                                                                onClick: ()=>askCleanupGenerationLogs(90, false),
                                                                children: "清理 90 天前日志"
                                                            }),
                                                            /*#__PURE__*/ _jsx("button", {
                                                                className: "ghost-button",
                                                                disabled: cleanupBusy,
                                                                onClick: ()=>askCleanupGenerationLogs(90, true),
                                                                children: "清理日志及图片"
                                                            }),
                                                            /*#__PURE__*/ _jsx("button", {
                                                                className: "ghost-button danger-text-button",
                                                                disabled: cleanupBusy,
                                                                onClick: ()=>askCleanupGenerationLogs(undefined, false),
                                                                children: "清空全部日志"
                                                            }),
                                                            /*#__PURE__*/ _jsx("button", {
                                                                className: "primary-small",
                                                                onClick: ()=>{
                                                                    setRecordTab('tasks');
                                                                    setSection('logs');
                                                                    void refreshGenerationLogs();
                                                                },
                                                                children: "查看生成任务"
                                                            })
                                                        ]
                                                    })
                                                ]
                                            })] })
                                })
                            }),
                            section === 'providers' && (adminRequired && !isAdmin ? /*#__PURE__*/ _jsx(AdminLogin, {
                                password: adminPassword,
                                busy: adminBusy,
                                Icon: Icon,
                                onPasswordChange: setAdminPassword,
                                onSubmit: loginAdmin
                            }) : /*#__PURE__*/ _jsxs("section", {
                                className: "management-page",
                                children: [
                                    /*#__PURE__*/ _jsxs("div", {
                                        className: "management-head",
                                        children: [
                                            /*#__PURE__*/ _jsxs("div", {
                                                children: [
                                                    /*#__PURE__*/ _jsx("h1", {
                                                        children: "接口服务商"
                                                    }),
                                                    /*#__PURE__*/ _jsx("p", {
                                                        children: "添加服务商后，填入密钥并测试连接。"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "management-actions",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("button", {
                                                        className: "primary-small",
                                                        onClick: openAddProvider,
                                                        children: [
                                                            /*#__PURE__*/ _jsx(Icon, {
                                                                name: "plus",
                                                                size: 15
                                                            }),
                                                            "添加接口服务"
                                                        ]
                                                    }),
                                                    adminRequired && /*#__PURE__*/ _jsx("button", {
                                                        className: "ghost-button",
                                                        onClick: ()=>void logoutAdmin(),
                                                        children: "退出管理"
                                                    })
                                                ]
                                            })
                                        ]
                                    }),
                                    providerModalOpen && typeof document !== 'undefined' && /*#__PURE__*/ createPortal(/*#__PURE__*/ _jsx("div", {
                                        className: "provider-editor-backdrop",
                                        onMouseDown: (event)=>{
                                            if (event.target === event.currentTarget) closeProviderEditor();
                                        },
                                        children: /*#__PURE__*/ _jsxs("form", {
                                        role: "dialog",
                                        "aria-modal": true,
                                        "aria-labelledby": "provider-editor-title",
                                        className: "provider-form surface provider-simple-form provider-modal-form",
                                        onSubmit: saveProvider,
                                        children: [
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "form-heading",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        children: [
                                                            /*#__PURE__*/ _jsx("span", {
                                                                className: providerEditId ? 'editing-form-label' : '',
                                                                children: providerEditId ? `正在编辑 · ${providerForm.name}` : state.providers.length ? '新增连接' : '快速接入'
                                                            }),
                                                            /*#__PURE__*/ _jsx("h2", {
                                                                id: "provider-editor-title",
                                                                children: providerEditId ? `${providerForm.name} 的服务配置` : '选择平台并连接'
                                                            }),
                                                            /*#__PURE__*/ _jsx("p", {
                                                                children: "你只需要选择服务商、粘贴必要信息并点击连接，系统会自动测试接口和读取模型。"
                                                            }),
                                                            !state.providers.length && /*#__PURE__*/ _jsx("button", {
                                                                type: "button",
                                                                className: "secondary-action compact",
                                                                onClick: ()=>{
                                                                    closeProviderEditor();
                                                                    setSection('agent');
                                                                },
                                                                children: "稍后设置，进入 Agent"
                                                            })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsx("button", {
                                                        type: "button",
                                                        className: "icon-button",
                                                        onClick: closeProviderEditor,
                                                        children: /*#__PURE__*/ _jsx(Icon, {
                                                            name: "close",
                                                            size: 16
                                                        })
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsx(ProviderPlatformPicker, {
                                                presets: providerPresets.filter((preset)=>preset.showInPicker !== false || Boolean(providerEditId && preset.value === providerForm.platform)),
                                                selectedPlatform: providerForm.platform,
                                                Icon: Icon,
                                                onSelect: applyProviderPreset
                                            }),

                                            /*#__PURE__*/ _jsx(ProviderPresetSummary, {
                                                preset: selectedProviderPreset,
                                                Icon: Icon
                                            }),

                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "provider-fields provider-simple-fields",
                                                children: [
                                                    /*#__PURE__*/ _jsx(ProviderConnectionFields, {
                                                        name: providerForm.name,
                                                        baseUrl: providerForm.baseUrl,
                                                        apiKey: providerForm.apiKey,
                                                        platform: providerForm.platform,
                                                        needsBaseUrl: selectedProviderPreset.needsBaseUrl,
                                                        presetBaseUrl: selectedProviderPreset.baseUrl,
                                                        editing: Boolean(providerEditId),
                                                        videoBaseUrl: providerForm.videoBaseUrl,
                                                        savedBaseUrl: state.providers.find((provider)=>provider.id === providerEditId)?.baseUrl || '',
                                                        savedVideoBaseUrl: state.providers.find((provider)=>provider.id === providerEditId)?.videoBaseUrl || '',
                                                        savedKeyMasked: state.providers.find((provider)=>provider.id === providerEditId)?.maskedKey || '',
                                                        testResult: providerTestResult,
                                                        onNameChange: (value)=>setProviderForm((old)=>({ ...old, name: value })),
                                                        onBaseUrlChange: (value)=>{
                                                            setProviderTestResult('');
                                                            setProviderForm((old)=>({ ...old, baseUrl: value }));
                                                        },
                                                        onApiKeyChange: (value)=>{
                                                            setProviderTestResult('');
                                                            setProviderForm((old)=>({ ...old, apiKey: value }));
                                                        },
                                                        onUseDomesticEndpoint: ()=>applyProviderPreset('agnes')
                                                    }),
                                                    /*#__PURE__*/ _jsxs("label", {
                                                        className: "wide provider-creative-task-toggle",
                                                        children: [
                                                            /*#__PURE__*/ _jsx("input", { type: "checkbox", checked: providerForm.creativeTaskProtocol === 'cangyuan-creative-v1', onChange: (event)=>setProviderForm((old)=>({ ...old, creativeTaskProtocol: event.target.checked ? 'cangyuan-creative-v1' : '' })) }),
                                                            /*#__PURE__*/ _jsxs("span", { children: [
                                                                "音乐与三维任务接口",
                                                                /*#__PURE__*/ _jsx("small", { children: "仅对实现兼容异步任务协议的服务商启用" })
                                                            ] })
                                                        ]
                                                    }),
                                                     false && /*#__PURE__*/ _jsxs("div", {
                                                        className: "wide provider-video-settings",
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                className: "provider-video-settings-head",
                                                                children: [
                                                                    /*#__PURE__*/ _jsx("span", { children: "视频接口（可选）" }),
                                                                    /*#__PURE__*/ _jsx("small", { children: "图片和 Agent 配置不受影响；65535 可直接使用原生任务接口。" })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                className: "provider-video-fields",
                                                                children: [
                                                                    /*#__PURE__*/ _jsxs("label", { children: [
                                                                        /*#__PURE__*/ _jsx("span", { children: "传输方式" }),
                                                                        /*#__PURE__*/ _jsx(SelectMenu, { value: providerForm.videoTransport || '', onChange: (value)=>setProviderForm({ ...providerForm, videoTransport: value }), options: [
                                                                            { value: '', label: "未启用视频", description: "暂不启用视频生成" },
                                                                            { value: "native-task", label: "原生异步任务 · 65535", description: "适用于 /v1/tasks 异步接口" },
                                                                            { value: "openai-videos", label: "OpenAI 兼容 · /v1/videos", description: "适用于兼容视频任务接口" },
                                                                            { value: "jimeng-cli", label: "即梦画布 CLI · 本地调用", description: "优先使用官方 dreamina-canvas，兼容旧 dreamina" }
                                                                        ], ariaLabel: "视频传输方式" })
                                                                    ] }),
                                                                    /*#__PURE__*/ _jsxs("label", { children: [
                                                                        /*#__PURE__*/ _jsx("span", { children: "独立视频 Key（可选）" }),
                                                                        /*#__PURE__*/ _jsx("input", { type: "password", autoComplete: "off", value: providerForm.videoApiKey || '', onChange: (e)=>setProviderForm({ ...providerForm, videoApiKey: e.target.value }), placeholder: "留空复用主 API Key" })
                                                                    ] }),
                                                                     /*#__PURE__*/ _jsxs("label", { children: [
                                                                         /*#__PURE__*/ _jsx("span", { children: "视频 API 地址（可选）" }),
                                                                         /*#__PURE__*/ _jsx("input", { value: providerForm.videoBaseUrl || '', onChange: (e)=>setProviderForm({ ...providerForm, videoBaseUrl: e.target.value }), placeholder: "65535 会自动使用 task-api 地址" })
                                                                     ] }),
                                                                     /*#__PURE__*/ _jsxs("label", { children: [
                                                                         /*#__PURE__*/ _jsx("span", { children: "生成路径（可选）" }),
                                                                         /*#__PURE__*/ _jsx("input", { value: providerForm.videoGenerationPath || '', onChange: (e)=>setProviderForm({ ...providerForm, videoGenerationPath: e.target.value }), placeholder: "/v1/videos" })
                                                                     ] }),
                                                                     /*#__PURE__*/ _jsxs("label", { children: [
                                                                         /*#__PURE__*/ _jsx("span", { children: "任务状态路径（可选）" }),
                                                                         /*#__PURE__*/ _jsx("input", { value: providerForm.videoTaskStatusPath || '', onChange: (e)=>setProviderForm({ ...providerForm, videoTaskStatusPath: e.target.value }), placeholder: "/v1/videos/{id} 或 /v1/tasks/{id}" })
                                                                     ] }),
                                                                     /*#__PURE__*/ _jsxs("label", { children: [
                                                                         /*#__PURE__*/ _jsx("span", { children: "任务提交路径（可选）" }),
                                                                         /*#__PURE__*/ _jsx("input", { value: providerForm.videoTaskPath || '', onChange: (e)=>setProviderForm({ ...providerForm, videoTaskPath: e.target.value }), placeholder: "/v1/tasks" })
                                                                     ] }),
                                                                     /*#__PURE__*/ _jsxs("label", { children: [
                                                                         /*#__PURE__*/ _jsx("span", { children: "视频模型路径（可选）" }),
                                                                         /*#__PURE__*/ _jsx("input", { value: providerForm.videoModelsPath || '', onChange: (e)=>setProviderForm({ ...providerForm, videoModelsPath: e.target.value }), placeholder: "/v1/models" })
                                                                     ] }),
                                                                     /*#__PURE__*/ _jsxs("label", { children: [
                                                                         /*#__PURE__*/ _jsx("span", { children: "即梦 CLI 路径（可选）" }),
                                                                         /*#__PURE__*/ _jsx("input", { value: providerForm.jimengCliPath || '', onChange: (e)=>setProviderForm({ ...providerForm, jimengCliPath: e.target.value }), placeholder: "dreamina-canvas.cmd 或 dreamina-canvas" })
                                                                    ] })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsx("small", { className: "provider-video-hint", children: "即梦画布 CLI 会按官方模型列表读取动态时长；应用不会自动执行远程安装脚本。" }),
                                                            providerForm.videoTransport === 'jimeng-cli' && /*#__PURE__*/ _jsxs("div", {
                                                                className: "jimeng-login-panel",
                                                                children: [
                                                                    /*#__PURE__*/ _jsxs("div", {
                                                                        className: "jimeng-login-head",
                                                                        children: [
                                                                            /*#__PURE__*/ _jsxs("div", { children: [
                                                                                /*#__PURE__*/ _jsx("strong", { children: "即梦 CLI 登录" }),
                                                                                /*#__PURE__*/ _jsx("small", { children: providerEditId ? "无需把账号密码交给应用，使用官方设备授权登录。" : "先保存服务配置，再开始设备授权登录。" })
                                                                            ] }),
                                                                            /*#__PURE__*/ _jsxs("a", { href: "https://bytedance.larkoffice.com/wiki/FVTwwm0bGiishxkKOoScdHR2nsg", target: "_blank", rel: "noreferrer", children: ["官方安装与登录说明 ", _jsx(Icon, { name: "upRight", size: 15 })] })
                                                                        ]
                                                                    }),
                                                                    /*#__PURE__*/ _jsxs("div", {
                                                                        className: "jimeng-login-actions",
                                                                        children: [
                                                                            /*#__PURE__*/ _jsx("button", { type: "button", className: "secondary-action", disabled: !providerEditId || jimengLogin.status === 'inspecting', onClick: () => void jimengLoginAction('inspect'), children: jimengLogin.status === 'inspecting' ? "检测中…" : "检测 CLI" }),
                                                                            /*#__PURE__*/ _jsx("button", { type: "button", className: "secondary-action", disabled: !providerEditId || jimengLogin.status === 'starting', onClick: () => void jimengLoginAction('start'), children: jimengLogin.status === 'starting' ? "获取授权码…" : "开始即梦登录" })
                                                                        ]
                                                                    }),
                                                                    jimengLogin.version && /*#__PURE__*/ _jsx("small", { className: "jimeng-login-note success", children: `已检测到 ${jimengLogin.version}` }),
                                                                    jimengLogin.verificationUri && /*#__PURE__*/ _jsxs("div", { className: "jimeng-login-code-card", children: [
                                                                        /*#__PURE__*/ _jsxs("div", { children: [
                                                                            /*#__PURE__*/ _jsx("span", { children: "1 · 打开授权页面" }),
                                                                            /*#__PURE__*/ _jsx("a", { href: jimengLogin.verificationUri, target: "_blank", rel: "noreferrer", children: jimengLogin.verificationUri })
                                                                        ] }),
                                                                        /*#__PURE__*/ _jsxs("div", { children: [
                                                                            /*#__PURE__*/ _jsx("span", { children: "2 · 输入授权码" }),
                                                                            /*#__PURE__*/ _jsx("b", { children: jimengLogin.userCode || "—" })
                                                                        ] }),
                                                                        /*#__PURE__*/ _jsx("button", { type: "button", className: "primary-action compact", disabled: jimengLogin.status === 'checking', onClick: () => void jimengLoginAction('check'), children: jimengLogin.status === 'checking' ? "检查中…" : "检查授权" })
                                                                    ] }),
                                                                     jimengLogin.message && /*#__PURE__*/ _jsx("small", { className: `jimeng-login-note ${jimengLogin.status === 'authorized' ? 'success' : ''}`, children: jimengLogin.message }),
                                                                     /*#__PURE__*/ _jsx(JimengAccountSummary, { account: jimengLogin.account, checkedAt: jimengLogin.accountCheckedAt, error: jimengLogin.accountError, loading: jimengLogin.status === 'accounting', onRefresh: providerEditId ? () => void jimengLoginAction('refresh-account') : undefined }),
                                                                     jimengLogin.error && /*#__PURE__*/ _jsx("small", { className: "jimeng-login-note error", children: jimengLogin.error })
                                                                ]
                                                            })
                                                        ]
                                                    })
                                                ]
                                            }),
                                            providerTestResult && /*#__PURE__*/ _jsx(ProviderConnectionResult, {
                                                resultRef: providerTestResultRef,
                                                succeeded: providerTestSucceeded,
                                                message: providerTestResult
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "form-actions provider-simple-actions",
                                                children: [
                                                    /*#__PURE__*/ _jsx("button", {
                                                        type: "button",
                                                        className: "secondary-action",
                                                        disabled: providerBusy || providerTestBusy || providerForm.videoTransport !== 'jimeng-cli' && (!providerForm.baseUrl.trim() || !providerForm.apiKey.trim() && !providerEditId),
                                                        onClick: ()=>void testProvider(),
                                                        children: providerTestBusy ? '正在测试…' : '只测试连接'
                                                    }),
                                                    /*#__PURE__*/ _jsx("button", {
                                                        className: "primary-action compact",
                                                        disabled: providerBusy || providerTestBusy || providerForm.videoTransport !== 'jimeng-cli' && (!providerForm.baseUrl.trim() || !providerForm.apiKey.trim() && !providerEditId),
                                                        children: providerBusy ? '正在测试并连接…' : providerEditId ? '测试并保存' : '测试并连接'
                                                    })
                                                ]
                                            })
                                        ]
                                    })
                                    }), document.body),
                                    /*#__PURE__*/ _jsx(ProviderListToolbar, {
                                        search: providerSearch,
                                        visibleCount: visibleProviders.length,
                                        totalCount: manageableProviders.length,
                                        Icon: Icon,
                                        onSearchChange: setProviderSearch
                                    }),
                                    visibleProviders.length ? /*#__PURE__*/ _jsx(ProviderList, {
                                        providers: visibleProviders,
                                        logoFor: (platform) => getProviderPreset(platform).logo,
                                        editingProviderId: providerEditId,
                                        syncingProviderId: syncingId,
                                        Icon: Icon,
                                        onToggleModelLibrary: toggleProviderModelLibrary,
                                        onOpenManualModelDialog: openManualModelDialog,
                                        onOpenEdit: openEditProvider,
                                        onSync: syncProvider,
                                        onDelete: askDeleteProvider
                                    }) : !manageableProviders.length ? /*#__PURE__*/ _jsxs("div", {
                                        className: "provider-search-empty surface",
                                        children: [
                                            /*#__PURE__*/ _jsx(Icon, {
                                                name: "plus",
                                                size: 22
                                            }),
                                            /*#__PURE__*/ _jsx("strong", {
                                                children: "还没有添加接口服务商"
                                            }),
                                            /*#__PURE__*/ _jsx("span", {
                                                children: "添加并测试连接后，即可读取它提供的模型。"
                                            }),
                                            /*#__PURE__*/ _jsx("button", {
                                                type: "button",
                                                className: "ghost-button",
                                                onClick: openAddProvider,
                                                children: "添加接口服务"
                                            })
                                        ]
                                    }) : /*#__PURE__*/ _jsxs("div", {
                                        className: "provider-search-empty surface",
                                        children: [
                                            /*#__PURE__*/ _jsx(Icon, {
                                                name: "search",
                                                size: 22
                                            }),
                                            /*#__PURE__*/ _jsx("strong", {
                                                children: "没有找到匹配的接口服务商"
                                            }),
                                            /*#__PURE__*/ _jsx("span", {
                                                children: "可尝试搜索服务商名称、平台或接口地址。"
                                            }),
                                            /*#__PURE__*/ _jsx("button", {
                                                type: "button",
                                                className: "ghost-button",
                                                onClick: ()=>setProviderSearch(''),
                                                children: "清空搜索"
                                            })
                                        ]
                                    }),
                                    /*#__PURE__*/ _jsx(JimengProviderCard, {
                                        providers: state.providers,
                                        onStateChanged: setState,
                                        onNotify: notify
                                    }),
                                    /*#__PURE__*/ _jsx(UpscaleConnectionGuide, {
                                        connections: state.upscaleConnections || [],
                                        onStateChanged: setState,
                                        onNotify: notify
                                    })
                                ]
                            })),
                            section === 'models' && (adminRequired && !isAdmin ? /*#__PURE__*/ _jsx(AdminLogin, {
                                password: adminPassword,
                                busy: adminBusy,
                                Icon: Icon,
                                onPasswordChange: setAdminPassword,
                                onSubmit: loginAdmin
                            }) : /*#__PURE__*/ _jsxs("section", {
                                className: "management-page models-page",
                                children: [
                                    /*#__PURE__*/ _jsxs("div", {
                                        className: "management-head",
                                        children: [
                                            /*#__PURE__*/ _jsxs("div", {
                                                children: [
                                                    /*#__PURE__*/ _jsx("h1", {
                                                        children: "模型库"
                                                    }),
                                                    /*#__PURE__*/ _jsx("p", {
                                                        children: "勾选模型后，即可在对应工作台使用。"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "management-actions",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("button", {
                                                        className: "ghost-button",
                                                        onClick: ()=>setSection('providers'),
                                                        children: [
                                                            /*#__PURE__*/ _jsx(Icon, {
                                                                name: "plug",
                                                                size: 15
                                                            }),
                                                            "管理接口服务"
                                                        ]
                                                    }),
                                                    adminRequired && /*#__PURE__*/ _jsx("button", {
                                                        className: "ghost-button",
                                                        onClick: ()=>void logoutAdmin(),
                                                        children: "退出管理"
                                                    })
                                                ]
                                            })
                                        ]
                                    }),
                                    /*#__PURE__*/ _jsxs("div", {
                                        className: "default-models surface",
                                        children: [
                                            /*#__PURE__*/ _jsxs("div", {
                                                children: [
                                                    /*#__PURE__*/ _jsxs("span", { children: [/*#__PURE__*/ _jsx(Icon, { name: "agent", size: 16 }), "默认助手模型"] }),
                                                    /*#__PURE__*/ _jsx(ModelPicker, {
                                                        models: availableChatModels,
                                                        value: state.settings.agentModelId || 'auto',
                                                        capability: "chat",
                                                        defaultProviderId: state.settings.defaultProviderId,
                                                        defaultModelId: state.settings.agentModelId,
                                                        triggerLabelMode: "model",
                                                        onChange: (value)=>void patchSettings({
                                                                agentModelId: value === 'auto' ? null : value
                                                            }),
                                                        placeholder: "选择对话模型"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                children: [
                                                    /*#__PURE__*/ _jsxs("span", { children: [/*#__PURE__*/ _jsx(Icon, { name: "image", size: 16 }), "默认图片模型"] }),
                                                    /*#__PURE__*/ _jsx(ModelPicker, {
                                                        models: availableGenerationModels,
                                                        value: state.settings.defaultImageModelId || 'auto',
                                                        capability: "generate",
                                                        defaultProviderId: state.settings.defaultProviderId,
                                                        defaultModelId: state.settings.defaultImageModelId,
                                                        triggerLabelMode: "model",
                                                        onChange: (value)=>void patchSettings({
                                                                defaultImageModelId: value === 'auto' ? null : value
                                                            }),
                                                        placeholder: "选择生图模型"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                children: [
                                                    /*#__PURE__*/ _jsxs("span", { children: [/*#__PURE__*/ _jsx(Icon, { name: "video", size: 16 }), "默认视频模型"] }),
                                                    /*#__PURE__*/ _jsx(ModelPicker, {
                                                        models: availableVideoModels,
                                                        value: state.settings.defaultVideoModelId || 'auto',
                                                        capability: "video-generate",
                                                        defaultProviderId: state.settings.defaultProviderId,
                                                        defaultModelId: state.settings.defaultVideoModelId,
                                                        triggerLabelMode: "model",
                                                        onChange: (value)=>void patchSettings({ defaultVideoModelId: value === 'auto' ? null : value }),
                                                        placeholder: "选择视频模型"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "model-library-default-provider",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("span", { children: [/*#__PURE__*/ _jsx(Icon, { name: "plug", size: 16 }), "默认厂商"] }),
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        children: [
                                                            /*#__PURE__*/ _jsx(ModelLibraryProviderPicker, {
                                                                value: state.settings.defaultProviderId,
                                                                providers: state.providers.filter((provider)=>isProviderModelLibraryEnabled(provider)).sort((left, right)=>left.name.localeCompare(right.name, 'zh-CN')).map((provider)=>({
                                                                    id: provider.id,
                                                                    name: provider.name,
                                                                    availableModelCount: activeProviderModels.filter((model)=>model.providerId === provider.id && model.enabled && model.published).length
                                                                })),
                                                                onChange: (value)=>void patchSettings({ defaultProviderId: value })
                                                            }),
                                                            /*#__PURE__*/ _jsx("small", {
                                                                children: "仅在自动选择模型时优先使用该厂商。"
                                                            })
                                                        ]
                                                    })
                                                ]
                                            })
                                        ]
                                    }),
                                    /*#__PURE__*/ _jsxs("div", {
                                        className: "model-library-jev surface",
                                        children: [
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "model-library-jev-copy",
                                                children: [
                                                    /*#__PURE__*/ _jsxs("div", {
                                                        className: "model-library-jev-title",
                                                        children: [
                                                            /*#__PURE__*/ _jsx("strong", { children: "JEV 智能路由" }),
                                                            /*#__PURE__*/ _jsx("span", { className: intentClassifierModel ? "ready" : "offline", children: intentClassifierModel ? "已启用" : "未启用" })
                                                        ]
                                                    }),
                                                    /*#__PURE__*/ _jsx("p", { children: intentClassifierModel ? `当前使用 ${intentClassifierModel.rawId}，仅在歧义意图、视频下载和 Canvas 参考图判定时调用。明确请求会直接执行。` : "启用模型库中的 jev-1.14 后，助手会在歧义请求和 Canvas 参考图场景提供更准确的意图判定；明确请求不会增加额外调用。" }),
                                                    /*#__PURE__*/ _jsx("small", { children: "JEV 是内部路由模型，不会出现在普通对话模型选择中。不可用时系统会回退到当前助手模型。" })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsx("div", {
                                                className: "model-library-jev-action",
                                                children: availableIntentClassifiers.length ? /*#__PURE__*/ _jsx(Dropdown, {
                                                    value: state.settings.intentClassifierModelId || availableIntentClassifiers[0].id,
                                                    options: [{ value: '', label: "自动选择", meta: "优先使用已启用的 jev-1.14" }, ...availableIntentClassifiers.map((model)=>({ value: model.id, label: model.rawId, meta: model.providerName }))],
                                                    onChange: (value)=>void patchSettings({ intentClassifierModelId: value || null }),
                                                    placeholder: "选择 JEV"
                                                }) : /*#__PURE__*/ _jsx("button", {
                                                    type: "button",
                                                    className: "ghost-button",
                                                    onClick: ()=>setModelSearch('jev-1.14'),
                                                    children: "在模型列表中查找 jev-1.14"
                                                })
                                            })
                                        ]
                                    }),
                                    /*#__PURE__*/ _jsxs("div", {
                                        className: "model-toolbar surface",
                                        children: [
                                            /*#__PURE__*/ _jsxs("div", {
                                                className: "search-box",
                                                children: [
                                                    /*#__PURE__*/ _jsx(Icon, {
                                                        name: "search",
                                                        size: 17
                                                    }),
                                                    /*#__PURE__*/ _jsx("input", {
                                                        value: modelSearch,
                                                        onChange: (e)=>setModelSearch(e.target.value),
                                                        placeholder: "搜索模型名称…"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsx(Dropdown, {
                                                value: modelProviderFilter,
                                                options: [
                                                    {
                                                        value: 'all',
                                                        label: '全部接口服务'
                                                    },
                                                     ...state.providers.filter((p)=>isProviderModelLibraryEnabled(p)).map((p)=>({
                                                             value: p.id,
                                                             label: p.name,
                                                             meta: `${activeProviderModels.filter((m)=>m.providerId === p.id).length} 个模型`
                                                         }))
                                                ],
                                                onChange: setModelProviderFilter,
                                                menuClassName: "model-library-provider-filter-menu",
                                                 className: "provider-filter"
                                             }),
                                             /*#__PURE__*/ _jsx("div", {
                                                 className: "model-quick-filters",
                                                 "aria-label": "模型快捷筛选",
                                                 children: [
                                                     ['all', '全部'],
                                                     ['enabled', '已启用'],
                                                     ['favorite', '收藏'],
                                                     ['recent', '最近使用']
                                                 ].map(([value, label])=>/*#__PURE__*/ _jsxs("button", {
                                                         type: "button",
                                                         className: modelQuickFilter === value ? 'active' : '',
                                                         "aria-pressed": modelQuickFilter === value,
                                                         onClick: ()=>setModelQuickFilter(value),
                                                         children: [
                                                             label,
                                                             /*#__PURE__*/ _jsx("b", { children: modelQuickCounts[value] })
                                                         ]
                                                     }, value))
                                             }),
                                             /*#__PURE__*/ _jsxs("div", {
                                                className: "model-count",
                                                children: [
                                                    "已启用 ",
                                                    /*#__PURE__*/ _jsx("strong", {
                                                    children: activeProviderModels.filter((model)=>model.enabled && model.published).length
                                                    }),
                                                    " / ",
                                                     activeProviderModels.length
                                                ]
                                            })
                                        ]
                                    }),
                                    /*#__PURE__*/ _jsxs("div", {
                                        className: "model-bulk-actions surface",
                                        children: [
                                            /*#__PURE__*/ _jsxs("span", {
                                                children: [
                                                    "当前范围 ",
                                                    /*#__PURE__*/ _jsx("strong", { children: visibleModels.length }),
                                                    " 个 · 可启用 ",
                                                    /*#__PURE__*/ _jsx("strong", { children: bulkModelCounts.enabled }),
                                                    " · 可停用 ",
                                                    /*#__PURE__*/ _jsx("strong", { children: bulkModelCounts.disabled }),
                                                    bulkModelCounts.unclassified ? ` · 未分类 ${bulkModelCounts.unclassified} 个将跳过` : ''
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("div", {
                                                children: [
                                                    /*#__PURE__*/ _jsx("button", {
                                                        type: "button",
                                                        disabled: bulkModelBusy || !bulkModelCounts.enabled,
                                                        onClick: ()=>askBulkModelState(true),
                                                        children: `启用当前筛选 (${bulkModelCounts.enabled})`
                                                    }),
                                                    /*#__PURE__*/ _jsx("button", {
                                                        type: "button",
                                                        className: "danger",
                                                        disabled: bulkModelBusy || !bulkModelCounts.disabled,
                                                        onClick: ()=>askBulkModelState(false),
                                                        children: `停用当前筛选 (${bulkModelCounts.disabled})`
                                                    })
                                                ]
                                            })
                                        ]
                                    }),
                                    !activeProviderModels.length ? /*#__PURE__*/ _jsxs("div", {
                                        className: "history-empty",
                                        children: [
                                            /*#__PURE__*/ _jsx("div", {
                                                className: "empty-icon",
                                                children: /*#__PURE__*/ _jsx(Icon, {
                                                    name: "model",
                                                    size: 28
                                                })
                                            }),
                                            /*#__PURE__*/ _jsx("h2", {
                                                 children: modelLibraryEmptyState.title
                                            }),
                                            /*#__PURE__*/ _jsx("p", {
                                                 children: modelLibraryEmptyState.description
                                            }),
                                            /*#__PURE__*/ _jsx("button", {
                                                className: "primary-action compact",
                                                onClick: ()=>setSection('providers'),
                                                children: modelLibraryEmptyState.actionLabel
                                            })
                                        ]
                                    }) : /*#__PURE__*/ _jsxs(_Fragment, {
                                        children: [
                                            /*#__PURE__*/ _jsx("div", {
                                                className: "model-kind-tabs surface",
                                                role: "group",
                                                "aria-label": "按模型用途筛选",
                                                children: [
                                                    [
                                                        'all',
                                                        '全部模型'
                                                    ],
                                                    [
                                                        'chat',
                                                        '对话模型'
                                                    ],
                                                    [
                                                        'image',
                                                        '图片模型'
                                                    ],
                                                    [
                                                        'video',
                                                        '视频模型'
                                                    ],
                                                    [
                                                        'speech',
                                                        '配音'
                                                    ],
                                                    [
                                                        'music',
                                                        '音乐'
                                                    ],
                                                    [
                                                        'sound-effect',
                                                        '音效'
                                                    ],
                                                    [
                                                        'transcription',
                                                        '语音转写'
                                                    ],
                                                    [
                                                        'conversation',
                                                        '音频对话'
                                                    ],
                                                    [
                                                        '3d',
                                                        '三维模型'
                                                    ],
                                                    [
                                                        'unknown',
                                                        '未分类'
                                                    ]
                                                ].map(([kind, label])=>/*#__PURE__*/ _jsxs("button", {
                                                        className: modelKindFilter === kind ? 'active' : '',
                                                        "aria-pressed": modelKindFilter === kind,
                                                        onClick: ()=>setModelKindFilter(kind),
                                                        children: [
                                                            /*#__PURE__*/ _jsx("span", {
                                                                children: label
                                                            }),
                                                            /*#__PURE__*/ _jsx("b", {
                                                                children: modelKindCounts[kind]
                                                            })
                                                        ]
                                                    }, kind))
                                            }),
                                            !visibleModels.length ? /*#__PURE__*/ _jsxs("div", {
                                                className: "history-empty compact-empty",
                                                children: [
                                                    /*#__PURE__*/ _jsx("div", {
                                                        className: "empty-icon",
                                                        children: /*#__PURE__*/ _jsx(Icon, {
                                                            name: "search",
                                                            size: 25
                                                        })
                                                    }),
                                                    /*#__PURE__*/ _jsx("h2", {
                                                        children: "没有符合条件的模型"
                                                    }),
                                                    /*#__PURE__*/ _jsx("p", {
                                                        children: "换个服务商、关键词或分类试试。"
                                                    })
                                                ]
                                            }) : /*#__PURE__*/ _jsx("div", {
                                                className: "model-groups",
                                                children: modelProviderGroups.map(([providerId, group])=>{
                                                    const expanded = isModelLibraryGroupExpanded(providerId, modelGroupFilters, expandedModelProviders, modelProviderGroupExpansion);
                                                    const groupKindSummary = [
                                                        group.some((model)=>model.kind === 'chat') ? '对话' : '',
                                                        group.some((model)=>model.kind === 'image') ? '图片' : '',
                                                        group.some((model)=>model.kind === 'video') ? '视频' : '',
                                                        group.some((model)=>modelMatchesLibraryCategory(model, 'speech')) ? '配音' : '',
                                                        group.some((model)=>modelMatchesLibraryCategory(model, 'music')) ? '音乐' : '',
                                                        group.some((model)=>modelMatchesLibraryCategory(model, 'sound-effect')) ? '音效' : '',
                                                        group.some((model)=>modelMatchesLibraryCategory(model, 'transcription')) ? '转写' : '',
                                                        group.some((model)=>modelMatchesLibraryCategory(model, 'conversation')) ? '音频对话' : '',
                                                        group.some((model)=>model.kind === '3d') ? '三维' : '',
                                                        group.some((model)=>model.kind === 'unknown') ? '待归类' : ''
                                                    ].filter(Boolean).join(' · ');
                                                    return /*#__PURE__*/ _jsxs("section", {
                                                        className: `model-group ${expanded ? 'expanded' : ''}`,
                                                        children: [
                                                            /*#__PURE__*/ _jsxs("div", {
                                                                className: "model-group-head",
                                                                role: "button",
                                                                tabIndex: 0,
                                                                "aria-expanded": expanded,
                                                                onClick: ()=>toggleModelProviderGroup(providerId),
                                                                onKeyDown: (event)=>{
                                                                    if (event.key === 'Enter' || event.key === ' ') {
                                                                        event.preventDefault();
                                                                        toggleModelProviderGroup(providerId);
                                                                    }
                                                                },
                                                                children: [
                                                                    /*#__PURE__*/ _jsxs("div", {
                                                                        children: [
                                                                            /*#__PURE__*/ _jsx(Icon, { name: "model", size: 18 }),
                                                                            /*#__PURE__*/ _jsx("h2", {
                                                                                children: group[0].providerName
                                                                            }),
                                                                            /*#__PURE__*/ _jsx("p", {
                                                                                children: groupKindSummary
                                                                            })
                                                                        ]
                                                                    }),
                                                                    /*#__PURE__*/ _jsxs("span", {
                                                                        children: [
                                                                            group.length,
                                                                            " 个 \xb7 ",
                                                                            group.filter((model)=>model.enabled && model.published).length,
                                                                            " 个已启用"
                                                                        ]
                                                                    }),
                                                                    /*#__PURE__*/ _jsx(Icon, { name: "chevron", size: 18 })
                                                                ]
                                                            }),
                                                            /*#__PURE__*/ _jsx("div", {
                                                                className: "model-cards",
                                                                children: expanded && group.map(renderModelCard)
                                                            })
                                                        ]
                                                    }, providerId);
                                                })
                                            })
                                        ]
                                    }),
                                    activeProviderModels.length > 0 && /*#__PURE__*/ _jsxs("nav", {
                                        className: "model-page-scroll-nav",
                                        "aria-label": "模型库页面导航",
                                        children: [
                                            /*#__PURE__*/ _jsxs("button", {
                                                type: "button",
                                                onClick: ()=>scrollModelLibrary('top'),
                                                title: "跳到顶部",
                                                "aria-label": "跳到模型库顶部",
                                                children: [
                                                    /*#__PURE__*/ _jsx("b", {
                                                        "aria-hidden": "true",
                                                        children: /*#__PURE__*/ _jsx(Icon, { name: "up", size: 16 })
                                                    }),
                                                    /*#__PURE__*/ _jsx("span", {
                                                        children: "顶部"
                                                    })
                                                ]
                                            }),
                                            /*#__PURE__*/ _jsxs("button", {
                                                type: "button",
                                                onClick: ()=>scrollModelLibrary('bottom'),
                                                title: "跳到底部",
                                                "aria-label": "跳到模型库底部",
                                                children: [
                                                    /*#__PURE__*/ _jsx("b", {
                                                        "aria-hidden": "true",
                                                        children: /*#__PURE__*/ _jsx(Icon, { name: "chevron", size: 16 })
                                                    }),
                                                    /*#__PURE__*/ _jsx("span", {
                                                        children: "底部"
                                                    })
                                                ]
                                            })
                                        ]
                                    })
                                ]
                            }))
                        ]
                    })
                ]
            }),
            selectedLog && /*#__PURE__*/ _jsx("div", {
                className: "log-detail-backdrop",
                onClick: ()=>setSelectedLog(null),
                children: /*#__PURE__*/ _jsxs("aside", {
                    className: "log-detail-panel",
                    onClick: (e)=>e.stopPropagation(),
                    children: [
                        /*#__PURE__*/ _jsxs("div", {
                            className: "log-detail-head",
                            children: [
                                /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("span", {
                                            children: "生成任务详情"
                                        }),
                                        /*#__PURE__*/ _jsx("h2", {
                                                        children: selectedLog.status === 'pending' ? (generationLogIsLlm(selectedLog) ? 'LLM 处理中' : '正在生成') : selectedLog.status === 'success' ? (generationLogIsLlm(selectedLog) ? 'LLM 完成' : '生成成功') : (generationLogIsLlm(selectedLog) ? 'LLM 失败' : '生成失败')
                                        })
                                    ]
                                }),
                                /*#__PURE__*/ _jsx("button", {
                                    className: "icon-button",
                                    onClick: ()=>setSelectedLog(null),
                                    children: /*#__PURE__*/ _jsx(Icon, {
                                        name: "close"
                                    })
                                })
                            ]
                        }),
                        /*#__PURE__*/ _jsxs("div", {
                            className: "log-detail-status",
                            children: [
                                /*#__PURE__*/ _jsx("b", {
                                    className: selectedLog.status,
                                    children: selectedLog.status === 'pending' ? '进行中' : selectedLog.status === 'success' ? '成功' : '失败'
                                }),
                                /*#__PURE__*/ _jsx("span", {
                                    children: new Date(selectedLog.createdAt).toLocaleString('zh-CN', {
                                        hour12: false
                                    })
                                })
                            ]
                        }),
                        generationMediaKind(selectedLog) === 'video' && selectedLog.videoUrls?.length ? /*#__PURE__*/ _jsx("div", {
                            className: "log-detail-video",
                            children: /*#__PURE__*/ _jsx("video", { src: selectedLog.videoUrls[0], controls: true, playsInline: true, preload: "metadata" })
                        }) : generationMediaKind(selectedLog) === 'audio' && selectedLog.audioUrl ? /*#__PURE__*/ _jsx(GenerationLogAudioPlayer, { src: selectedLog.audioUrl, title: "生成的音频" }) : selectedLog.imageUrls?.length ? /*#__PURE__*/ _jsx("div", {
                            className: "log-detail-images",
                            children: selectedLog.imageUrls.map((url, index)=>/*#__PURE__*/ _jsx("a", {
                                    href: url,
                                    target: "_blank",
                                    rel: "noreferrer",
                                    onClick: ()=>markHistoryNoticeSeen(),
                                    children: /*#__PURE__*/ _jsx("img", {
                                        src: url,
                                        alt: `生成结果 ${index + 1}`
                                    })
                                }, `${url}-${index}`))
                        }) : /*#__PURE__*/ _jsxs("div", {
                            className: `log-detail-empty ${selectedLog.status === 'pending' ? 'pending' : ''}`,
                            children: [
                                selectedLog.status === 'pending' ? /*#__PURE__*/ _jsx("span", {
                                    className: "loading-orb"
                                }) : /*#__PURE__*/ _jsx(Icon, {
                                    name: generationMediaKind(selectedLog) === 'video' ? 'video' : generationMediaKind(selectedLog) === 'audio' ? 'audio' : generationMediaKind(selectedLog) === 'llm' ? 'agent' : 'image',
                                    size: 24
                                }),
                                /*#__PURE__*/ _jsx("span", {
                                    children: selectedLog.status === 'pending' ? `${generationMediaLabel(generationMediaKind(selectedLog))}${generationMediaKind(selectedLog) === 'llm' ? '处理中' : '生成中'}，完成后会自动更新` : `没有可预览的${generationMediaLabel(generationMediaKind(selectedLog))}`
                                })
                            ]
                        }),
                        selectedLog.references?.length ? /*#__PURE__*/ _jsxs("section", {
                            className: "log-detail-references",
                            children: [
                                /*#__PURE__*/ _jsx("h3", {
                                    children: `本次参考图（按提交顺序 · ${selectedLog.references.length} 张）`
                                }),
                                /*#__PURE__*/ _jsx("div", {
                                    className: "log-reference-list",
                                    children: selectedLog.references.map((reference, index)=>/*#__PURE__*/ _jsxs("a", {
                                        href: reference.url || undefined,
                                        target: reference.url ? "_blank" : undefined,
                                        rel: reference.url ? "noreferrer" : undefined,
                                        className: reference.url ? '' : 'unavailable',
                                        children: [
                                            reference.url ? /*#__PURE__*/ _jsx("img", {
                                                src: reference.url,
                                                alt: `参考图 ${index + 1}`
                                            }) : /*#__PURE__*/ _jsx("span", {
                                                className: "log-reference-placeholder",
                                                children: "—"
                                            }),
                                            /*#__PURE__*/ _jsxs("span", {
                                                children: [
                                                    /*#__PURE__*/ _jsx("b", {
                                                        children: `图 ${index + 1}`
                                                    }),
                                                    /*#__PURE__*/ _jsx("small", {
                                                        children: reference.name
                                                    })
                                                ]
                                            })
                                        ]
                                    }, `${reference.url}-${index}`))
                                })
                            ]
                        }) : null,
                        /*#__PURE__*/ _jsxs("dl", {
                            className: "log-detail-fields",
                            children: [
                                /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", {
                                            children: "提示词"
                                        }),
                                        /*#__PURE__*/ _jsxs("dd", {
                                            className: "log-detail-prompt",
                                            children: [
                                                /*#__PURE__*/ _jsx("span", {
                                                    children: selectedLog.prompt || '未填写'
                                                }),
                                                /*#__PURE__*/ _jsxs("button", {
                                                    type: "button",
                                                    className: "log-copy-prompt",
                                                    disabled: !selectedLog.prompt,
                                                    onClick: ()=>void copyPrompt(selectedLog.prompt),
                                                    children: [
                                                        /*#__PURE__*/ _jsx(Icon, {
                                                            name: "copy",
                                                            size: 14
                                                        }),
                                                        "复制提示词"
                                                    ]
                                                })
                                            ]
                                        })
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", {
                                            children: "模型"
                                        }),
                                        /*#__PURE__*/ _jsx("dd", {
                                            children: selectedLog.modelName || (selectedLog.status === 'pending' ? '自动选择中' : '未指定')
                                        })
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", {
                                            children: "服务商"
                                        }),
                                        /*#__PURE__*/ _jsx("dd", {
                                            children: selectedLog.providerName || (selectedLog.status === 'pending' ? '等待响应' : '未指定')
                                        })
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", {
                                            children: "类型"
                                        }),
                                        /*#__PURE__*/ _jsx("dd", {
                                            children: generationLogSourceLabel(selectedLog)
                                        })
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", {
                                            children: "耗时"
                                        }),
                                        /*#__PURE__*/ _jsx("dd", {
                                            children: selectedLog.status === 'pending' ? `${Math.max(.1, (generateClock - new Date(selectedLog.createdAt).getTime()) / 1000).toFixed(1)} 秒（进行中）` : selectedLog.durationMs ? `${(selectedLog.durationMs / 1000).toFixed(1)} 秒` : '—'
                                        })
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", {
                                            children: generationMediaKind(selectedLog) === 'llm' ? "模型调用" : generationMediaKind(selectedLog) === 'video' ? "视频数量" : generationMediaKind(selectedLog) === 'audio' ? "音频数量" : "图片数量"
                                        }),
                                        /*#__PURE__*/ _jsx("dd", {
                                            children: generationMediaKind(selectedLog) === 'llm' ? `${selectedLog.llmCallCount || 0} 次 · ${selectedLog.responseChars || 0} 字响应` : generationMediaKind(selectedLog) === 'video' ? `${selectedLog.videoUrls?.length || (selectedLog.status === 'pending' ? 1 : 0)} 段` : generationMediaKind(selectedLog) === 'audio' ? '1 段' : selectedLog.status === 'pending' ? `预计 ${selectedLog.count ?? 1} 张` : `${selectedLog.imageCount ?? 0} 张`
                                        })
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", {
                                            children: generationMediaKind(selectedLog) === 'audio' ? "音色" : "分辨率"
                                        }),
                                        /*#__PURE__*/ _jsx("dd", {
                                            children: generationMediaKind(selectedLog) === 'llm' ? `任务：${selectedLog.task || '普通对话'} · 联网：${selectedLog.webSearchStatus || '未检索'}` : generationMediaKind(selectedLog) === 'video' ? (selectedLog.resolution || '自动') : generationMediaKind(selectedLog) === 'audio' ? generationLogParameterRows(selectedLog)[0]?.value : logResolutionLabel(selectedLog, logImageSpecs[selectedLog.id])
                                        })
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", {
                                            children: generationMediaKind(selectedLog) === 'llm' ? "LLM 任务类型"
                                                : generationMediaKind(selectedLog) === 'video' ? "视频比例"
                                                : generationMediaKind(selectedLog) === 'audio' ? "输出格式" : "图片尺寸"
                                        }),
                                        /*#__PURE__*/ _jsx("dd", {
                                            children: generationMediaKind(selectedLog) === 'llm' ? generationLogSourceLabel(selectedLog) : generationMediaKind(selectedLog) === 'video' ? (selectedLog.aspectRatio || '自动') : generationMediaKind(selectedLog) === 'audio' ? generationLogParameterRows(selectedLog)[1]?.value : logOutputSizeLabel(selectedLog, logImageSpecs[selectedLog.id])
                                        })
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", {
                                            children: generationMediaKind(selectedLog) === 'llm' ? "联网状态" : generationMediaKind(selectedLog) === 'video' ? "视频操作" : generationMediaKind(selectedLog) === 'audio' ? "语速" : "图片比例"
                                        }),
                                        /*#__PURE__*/ _jsx("dd", {
                                            children: generationMediaKind(selectedLog) === 'llm' ? (selectedLog.webSearchStatus || '未检索') : generationMediaKind(selectedLog) === 'video' ? (selectedLog.operation === 'edit' ? '编辑' : selectedLog.operation === 'extend' ? '扩展' : '生成') : generationMediaKind(selectedLog) === 'audio' ? generationLogParameterRows(selectedLog)[2]?.value : logAspectRatioLabel(selectedLog, logImageSpecs[selectedLog.id])
                                        })
                                    ]
                                }),
                                ...generationLogParameterRows(selectedLog).slice(generationMediaKind(selectedLog) === 'audio' ? 3 : 0).map((parameter) => /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", { children: parameter.label }),
                                        /*#__PURE__*/ _jsx("dd", { children: parameter.value })
                                    ]
                                }, `${selectedLog.id}-${parameter.label}`)),
                                selectedLog.storagePath && /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", {
                                            children: "存储路径"
                                        }),
                                        /*#__PURE__*/ _jsx("dd", {
                                            children: selectedLog.storagePath
                                        })
                                    ]
                                }),
                                selectedLog.providerTaskId && /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", { children: "服务商任务 ID" }),
                                        /*#__PURE__*/ _jsx("dd", { children: selectedLog.providerTaskId })
                                    ]
                                }),
                                typeof selectedLog.costUsd === 'number' && /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", { children: "费用" }),
                                        /*#__PURE__*/ _jsx("dd", { children: `$${selectedLog.costUsd.toFixed(4)}` })
                                    ]
                                }),
                                selectedLog.error && /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("dt", {
                                            children: "错误信息"
                                        }),
                                        /*#__PURE__*/ _jsx("dd", {
                                            className: "log-error",
                                            children: selectedLog.error
                                        })
                                    ]
                                })
                            ]
                        }),
                        /*#__PURE__*/ _jsx(GenerationLogRestoreAction, {
                            log: selectedLog,
                            videoTasks,
                            canRestoreImage: canRestoreGenerationLogContext(selectedLog),
                            onRestoreImage: ()=>restoreGenerationLogContext(selectedLog),
                            onAcceptedImageRecoveryComplete: ()=>refreshGenerationLogs({ syncNotice: false }),
                            onRestoreVideo: (task)=>{
                                setSelectedLog(null);
                                restoreVideoTask(task);
                            }
                        }, selectedLog.id)
                    ]
                })
            }),
            viewerItem && /*#__PURE__*/ _jsx("div", {
                className: `viewer-backdrop ${viewerExpanded ? 'is-expanded' : ''}`,
                onClick: ()=>setViewerId(null),
                children: /*#__PURE__*/ _jsxs("div", {
                    className: `viewer ${viewerExpanded ? 'is-expanded' : ''}`,
                    onClick: (e)=>e.stopPropagation(),
                    children: [
                        /*#__PURE__*/ _jsxs("div", {
                            className: "viewer-top",
                            children: [
                                /*#__PURE__*/ _jsxs("div", {
                                    children: [
                                        /*#__PURE__*/ _jsx("strong", {
                                            children: viewerItem.modelName || '生成图片'
                                        }),
                                        /*#__PURE__*/ _jsxs("small", {
                                            children: [
                                                viewerItem.localFileName ? '本地图片' : gallerySourceLabel(viewerItem.source),
                                                " \xb7 ",
                                                viewerItem.outputSize || viewerItem.aspectRatio || '自动',
                                                " \xb7 ",
                                                formatTime(viewerItem.createdAt)
                                            ]
                                        })
                                    ]
                                }),
                                /*#__PURE__*/ _jsxs("div", {
                                    className: "viewer-top-actions",
                                    children: [
                                        /*#__PURE__*/ _jsxs("div", {
                                            className: "zoom-controls",
                                            children: [
                                                /*#__PURE__*/ _jsx("button", {
                                                    title: "缩小",
                                                    onClick: ()=>adjustViewerZoom(viewerZoom - 0.1),
                                                    children: /*#__PURE__*/ _jsx(Icon, {
                                                        name: "zoomOut",
                                                        size: 16
                                                    })
                                                }),
                                                /*#__PURE__*/ _jsxs("span", {
                                                    className: "zoom-readout",
                                                    children: [
                                                        Math.round(viewerZoom * 100),
                                                        "%"
                                                    ]
                                                }),
                                                /*#__PURE__*/ _jsx("button", {
                                                    className: "zoom-reset",
                                                    title: "恢复原比例",
                                                    onClick: resetViewerView,
                                                    children: "原比例"
                                                }),
                                                /*#__PURE__*/ _jsx("button", {
                                                    title: "放大",
                                                    onClick: ()=>adjustViewerZoom(viewerZoom + 0.1),
                                                    children: /*#__PURE__*/ _jsx(Icon, {
                                                        name: "zoomIn",
                                                        size: 16
                                                    })
                                                })
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsx("button", {
                                            type: "button",
                                            className: "icon-button viewer-fullscreen-button",
                                            title: viewerExpanded ? "退出全屏查看" : "全屏查看",
                                            "aria-label": viewerExpanded ? "退出全屏查看" : "全屏查看",
                                            "aria-pressed": viewerExpanded,
                                            onClick: ()=>setViewerExpanded((value)=>!value),
                                            children: /*#__PURE__*/ _jsx(Icon, {
                                                name: viewerExpanded ? "shrink" : "full",
                                                size: 16
                                            })
                                        }),
                                        /*#__PURE__*/ _jsx("button", {
                                            className: "icon-button",
                                            onClick: ()=>setViewerId(null),
                                            children: /*#__PURE__*/ _jsx(Icon, {
                                                name: "close"
                                            })
                                        })
                                    ]
                                })
                            ]
                        }),
                        /*#__PURE__*/ _jsxs("div", {
                            className: "viewer-stage-wrap",
                            children: [
                                /*#__PURE__*/ _jsxs("div", {
                                    className: `viewer-stage ${viewerZoom > 1 ? 'can-drag' : ''} ${viewerDragging ? 'dragging' : ''}`,
                                    ref: viewerStageRef,
                                    onWheel: handleViewerWheel,
                                    onPointerDown: handleViewerPointerDown,
                                    onPointerMove: handleViewerPointerMove,
                                    onPointerUp: handleViewerPointerUp,
                                    onPointerCancel: handleViewerPointerUp,
                                    children: [
                                        /*#__PURE__*/ _jsx("div", {
                                            className: "viewer-canvas",
                                            children: /*#__PURE__*/ _jsx("img", {
                                                draggable: false,
                                                src: viewerItem.url,
                                                alt: viewerItem.prompt,
                                                onLoad: (e)=>setViewerImageSize({
                                                        width: e.currentTarget.naturalWidth,
                                                        height: e.currentTarget.naturalHeight
                                                    }),
                                                style: viewerDisplaySize.width ? {
                                                    width: viewerDisplaySize.width,
                                                    height: viewerDisplaySize.height,
                                                    transform: `translate3d(${viewerPan.x}px, ${viewerPan.y}px, 0)`
                                                } : undefined
                                            })
                                        }),
                                        /*#__PURE__*/ _jsxs("div", {
                                            className: "wheel-tip",
                                            children: [
                                                "滚轮缩放",
                                                viewerZoom > 1 ? ' · 按住图片拖动查看' : '',
                                                " \xb7 点击百分比恢复完整画面"
                                            ]
                                        })
                                    ]
                                }),
                                viewerItems.length > 1 && /*#__PURE__*/ _jsxs(_Fragment, {
                                    children: [
                                        /*#__PURE__*/ _jsx("button", {
                                            className: "viewer-nav prev",
                                            disabled: viewerIndex <= 0,
                                            onClick: ()=>openViewer(viewerItems[Math.max(0, viewerIndex - 1)] || viewerItem),
                                            children: /*#__PURE__*/ _jsx(Icon, {
                                                name: "left"
                                            })
                                        }),
                                        /*#__PURE__*/ _jsx("button", {
                                            className: "viewer-nav next",
                                            disabled: viewerIndex >= viewerItems.length - 1,
                                            onClick: ()=>openViewer(viewerItems[Math.min(viewerItems.length - 1, viewerIndex + 1)] || viewerItem),
                                            children: /*#__PURE__*/ _jsx(Icon, {
                                                name: "right"
                                            })
                                        })
                                    ]
                                })
                            ]
                        }),
                        /*#__PURE__*/ _jsxs("div", {
                            className: "viewer-info",
                            children: [
                                /*#__PURE__*/ _jsx("p", {
                                    children: viewerItem.prompt
                                }),
                                viewerItem.revisedPrompt && viewerItem.revisedPrompt !== viewerItem.prompt && /*#__PURE__*/ _jsxs("details", {
                                    children: [
                                        /*#__PURE__*/ _jsx("summary", {
                                            children: "查看模型改写后的提示词"
                                        }),
                                        /*#__PURE__*/ _jsx("p", {
                                            children: viewerItem.revisedPrompt
                                        })
                                    ]
                                }),
                                viewerItem.thoughtSummary && /*#__PURE__*/ _jsxs("details", {
                                    children: [
                                        /*#__PURE__*/ _jsx("summary", {
                                            children: "查看思考摘要"
                                        }),
                                        /*#__PURE__*/ _jsx("p", {
                                            children: viewerItem.thoughtSummary
                                        })
                                    ]
                                }),
                                viewerReferences.length ? /*#__PURE__*/ _jsxs("section", {
                                    className: "viewer-reference-panel",
                                    children: [
                                        /*#__PURE__*/ _jsxs("div", {
                                            className: "viewer-reference-head",
                                            children: [
                                                /*#__PURE__*/ _jsx("strong", {
                                                    children: `参考图（按提交顺序 · ${viewerReferences.length} 张）`
                                                }),
                                                /*#__PURE__*/ _jsx("small", {
                                                    children: "分享版会包含全部参考图"
                                                })
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsx("div", {
                                            className: "viewer-reference-list",
                                            children: viewerReferences.map((reference, index)=>/*#__PURE__*/ _jsxs("a", {
                                                href: reference.url,
                                                target: "_blank",
                                                rel: "noreferrer",
                                                title: reference.name,
                                                children: [
                                                    /*#__PURE__*/ _jsx("img", {
                                                        src: reference.url,
                                                        alt: `参考图 ${index + 1}`
                                                    }),
                                                    /*#__PURE__*/ _jsxs("span", {
                                                        children: [
                                                            /*#__PURE__*/ _jsx("b", {
                                                                children: `图 ${index + 1}`
                                                            }),
                                                            /*#__PURE__*/ _jsx("small", {
                                                                children: reference.name
                                                            })
                                                        ]
                                                    })
                                                ]
                                            }, `${reference.url}-${index}`))
                                        })
                                    ]
                                }) : null,
                                /*#__PURE__*/ _jsxs("div", {
                                    className: "viewer-actions",
                                    children: [
                                        viewerParentItem && /*#__PURE__*/ _jsxs("button", {
                                            type: "button",
                                            className: "compare-primary",
                                            onClick: ()=>openCompare(viewerItem),
                                            children: [
                                                /*#__PURE__*/ _jsx(Icon, {
                                                    name: "compare",
                                                    size: 15
                                                }),
                                                "前后对比"
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("button", {
                                            type: "button",
                                            className: "angle-viewer-action",
                                            onClick: ()=>{
                                                void openAngleConsole(viewerItem);
                                                setViewerId(null);
                                            },
                                            children: [
                                                /*#__PURE__*/ _jsx(Icon, {
                                                    name: "adjust",
                                                    size: 15
                                                }),
                                                "调整角度"
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("button", {
                                            type: "button",
                                            onClick: (event)=>{
                                                event.preventDefault();
                                                event.stopPropagation();
                                                openEdit(viewerItem);
                                            },
                                            children: [
                                                /*#__PURE__*/ _jsx(Icon, {
                                                    name: "edit",
                                                    size: 15
                                                }),
                                                "修改"
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("button", {
                                            type: "button",
                                            className: "upscale-primary",
                                            onClick: (event)=>{
                                                event.preventDefault();
                                                event.stopPropagation();
                                                openUpscale(viewerItem);
                                            },
                                            children: [
                                                /*#__PURE__*/ _jsx(Icon, {
                                                    name: "upscale",
                                                    size: 15
                                                }),
                                                "高清放大"
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("button", {
                                            type: "button",
                                            className: "reference-primary",
                                            onClick: ()=>useAsReference(viewerItem),
                                            children: [
                                                /*#__PURE__*/ _jsx(Icon, {
                                                    name: "image",
                                                    size: 15
                                                }),
                                                "作为参考图"
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("button", {
                                            type: "button",
                                            onClick: (event)=>{
                                                event.preventDefault();
                                                event.stopPropagation();
                                                reuseItem(viewerItem);
                                            },
                                            children: [
                                                /*#__PURE__*/ _jsx(Icon, {
                                                    name: "reuse",
                                                    size: 15
                                                }),
                                                "用此参数再生成"
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("button", {
                                            type: "button",
                                            className: "copy-prompt-primary",
                                            disabled: !viewerItem.prompt?.trim(),
                                            onClick: ()=>void copyPrompt(viewerItem.prompt || ''),
                                            children: [
                                                /*#__PURE__*/ _jsx(Icon, {
                                                    name: "copy",
                                                    size: 15
                                                }),
                                                "复制提示词"
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("button", {
                                            type: "button",
                                            className: "download-primary",
                                            onClick: ()=>void downloadImage(viewerItem.url, `SANMAO-${viewerItem.id}.png`),
                                            children: [
                                                /*#__PURE__*/ _jsx(Icon, {
                                                    name: "download",
                                                    size: 15
                                                }),
                                                "下载原图"
                                            ]
                                        }),
                                        viewerItem.layerSet?.layers?.length ? /*#__PURE__*/ _jsx("button", {
                                            type: "button",
                                            className: "image-layer-card-action",
                                            onClick: ()=>openImageLayerWorkbench(viewerItem),
                                            children: `查看 ${viewerItem.layerSet.layers.length} 个图层`
                                        }) : null,
                                        /*#__PURE__*/ _jsxs("button", {
                                            type: "button",
                                            className: "download-share-primary",
                                            onClick: ()=>void downloadShareImage(viewerItem).catch((error)=>notify(error instanceof Error ? error.message : '分享版下载失败')),
                                            children: [
                                                /*#__PURE__*/ _jsx(Icon, {
                                                    name: "download",
                                                    size: 15
                                                }),
                                                "下载分享版"
                                            ]
                                        }),
                                        /*#__PURE__*/ _jsxs("button", {
                                            type: "button",
                                            className: "danger",
                                            onClick: ()=>askDeleteItems([
                                                    viewerItem.id
                                                ]),
                                            children: [
                                                /*#__PURE__*/ _jsx(Icon, {
                                                    name: "trash",
                                                    size: 15
                                                }),
                                                "删除"
                                            ]
                                        })
                                    ]
                                })
                            ]
                        })
                    ]
                })
            }),
            compareState && /*#__PURE__*/ _jsx(CompareViewer, {
                item: compareState.item,
                source: compareState.source,
                parent: compareState.parent,
                Icon,
                onClose: ()=>setCompareState(null)
            }),
            editor && /*#__PURE__*/ _jsx(EditorModal, {
                editor: editor,
                editModelOptions: availableEditModels,
                upscaleModelOptions: availableUpscaleModels,
                defaultUpscaleModel: defaultUpscaleModel,
                defaultProviderId: state.settings.defaultProviderId,
                defaultProviderName: defaultProvider?.name,
                defaultImageModelId: state.settings.defaultImageModelId,
                upscaleSourceSize: upscaleSourceSize,
                upscaleTargetPreview: upscaleTargetPreview,
                onChange: (next)=>setEditor(next),
                onClose: ()=>{
                    setEditorMaskOpen(false);
                    setEditor(null);
                },
                onLocalEdit: ()=>setEditorMaskOpen(true),
                onOpenProviders: ()=>{
                    setEditorMaskOpen(false);
                    setEditor(null);
                    setSection('providers');
                },
                onSubmit: runEditor
            }),
            editorMaskOpen && editor?.mode === 'edit' && /*#__PURE__*/ _jsx(LocalEditEditor, {
                imageUrl: editor.item.url,
                initialMaskDataUrl: editor.mask || undefined,
                initialPrompt: editor.prompt,
                initialAnnotations: editor.annotations || [],
                initialFeather: editor.feather || 0,
                initialMoveGuide: Boolean(editor.sourceImageDataUrl || editor.legacyMoveTargetsProtected),
                onCancel: ()=>setEditorMaskOpen(false),
                onApply: (dataUrl, coverage, prompt, annotations, feather, moveSourceMaskDataUrl)=>{
                    setEditor((current)=>current ? {
                            ...current,
                            mask: dataUrl,
                            prompt,
                            annotations,
                            feather,
                            sourceImageDataUrl: undefined,
                            moveSourceMaskDataUrl: moveSourceMaskDataUrl || undefined,
                            sourceUrl: undefined
                        } : current);
                    setEditorMaskOpen(false);
                    notify(`局部编辑范围已设置${coverage ? `（覆盖 ${Math.round(coverage * 100)}%）` : ''}，提交修改时会一并发送`);
                }
            }),
            selectionPush && section === 'agent' && /*#__PURE__*/ _jsx(AgentSelectionPush, {
                selection: selectionPush,
                availableVideoModelCount: availableVideoModels.length,
                Icon: Icon,
                onPushImage: (navigate)=>pushTextToGenerate(selectionPush.text, navigate),
                onPushVideo: (navigate)=>pushTextToVideo(selectionPush.text, navigate)
            }),
            supportOpen && typeof document !== 'undefined' && /*#__PURE__*/ createPortal(/*#__PURE__*/ _jsx(SupportModal, {
                tab: supportTab,
                Icon: Icon,
                onTabChange: setSupportTab,
                onClose: ()=>setSupportOpen(false),
                onCopyGroup: async ()=>{
                    try {
                        await navigator.clipboard.writeText('1104660815');
                        notify('QQ群号已复制：1104660815');
                    } catch {
                        notify('QQ群：1104660815');
                    }
                },
                onCopyWechat: copyAuthorWechat
            }), document.body),
            sharePreview && typeof document !== 'undefined' && /*#__PURE__*/ createPortal(/*#__PURE__*/ _jsx(SharePreviewModal, {
                preview: sharePreview,
                Icon: Icon,
                onClose: ()=>setSharePreview(null),
                onDownload: downloadSharePreview
            }), document.body),
            manualModelProvider && /*#__PURE__*/ _jsx(ManualModelDialog, {
                providerName: manualModelProvider.name,
                form: manualModelForm,
                busy: manualModelBusy,
                Icon: Icon,
                onChange: (patch)=>setManualModelForm((current)=>({ ...current, ...patch })),
                onClose: ()=>setManualModelProvider(null),
                onSubmit: addManualModel
            }),
            confirmState && /*#__PURE__*/ _jsx(ConfirmDialog, {
                state: confirmState,
                Icon: Icon,
                onClose: ()=>setConfirmState(null),
                onConfirm: async ()=>{
                    const action = confirmState.action;
                    setConfirmState(null);
                    await action();
                }
            }),
             outpaintEditor && /*#__PURE__*/ _jsx(OutpaintEditor, {
                 item: outpaintEditor.item,
                 model: selectedGenerateModel?.capabilities.includes('generate') ? selectedGenerateModel : defaultImageModel || availableGenerationModels[0] || null,
                 onClose: ()=>setOutpaintEditor(null),
                 onApply: publishOutpaintReference,
                 onApplyLocal: saveLocalImageEdit,
                 onNotify: notify
             }),
             chatFilePreview && typeof document !== 'undefined' && /*#__PURE__*/ createPortal(/*#__PURE__*/ _jsx(ChatFilePreviewDialog, {
                 file: chatFilePreview,
                 Icon,
                 kind: isVideoChatFile(chatFilePreview) ? 'video' : isPdfChatFile(chatFilePreview) ? 'pdf' : 'html',
                 onClose: ()=>setChatFilePreview(null)
             }), document.body),
             messageReferencePreview && typeof document !== 'undefined' && /*#__PURE__*/ createPortal(/*#__PURE__*/ _jsx(MessageReferencePreviewModal, {
                preview: {
                    ...messageReferencePreview,
                    url: creativeReferenceUrl(messageReferencePreview)
                },
                Icon,
                onClose: ()=>setMessageReferencePreview(null)
            }), document.body),
            angleOpenBusy && /*#__PURE__*/ _jsxs("div", {
                className: "angle-open-loading",
                role: "status",
                "aria-live": "polite",
                children: [
                    /*#__PURE__*/ _jsx("span", {
                        className: "mini-loader"
                    }),
                    /*#__PURE__*/ _jsxs("div", {
                        children: [
                            /*#__PURE__*/ _jsx("strong", {
                                children: "正在打开角度控制台"
                            }),
                            /*#__PURE__*/ _jsx("small", {
                                children: "正在准备参考图，请稍候…"
                            })
                        ]
                    })
                ]
            }),
            angleResultToast && /*#__PURE__*/ _jsxs("div", {
                className: "angle-result-toast",
                role: "status",
                "aria-live": "polite",
                children: [
                    /*#__PURE__*/ _jsx("span", {
                        className: "angle-result-toast-mark",
                        children: /*#__PURE__*/ _jsx(Icon, { name: "check", size: 16 })
                    }),
                    /*#__PURE__*/ _jsxs("div", {
                        children: [
                            /*#__PURE__*/ _jsx("strong", {
                                children: "角度结果已生成"
                            }),
                            /*#__PURE__*/ _jsx("small", {
                                children: "你的图已经生好了，可继续调整或查看结果。"
                            })
                        ]
                    }),
                    /*#__PURE__*/ _jsx("button", {
                        type: "button",
                        onClick: openAngleResultFromToast,
                        children: "查看结果"
                    }),
                    /*#__PURE__*/ _jsx("button", {
                        type: "button",
                        className: "angle-result-toast-close",
                        onClick: ()=>setAngleResultToast(null),
                        "aria-label": "关闭提醒",
                        children: "\xd7"
                    })
                ]
            }),
            imageLayerWorkbenchItem && /*#__PURE__*/ _jsx(ImageLayerWorkbench, {
                key: imageLayerWorkbenchItem.id,
                item: imageLayerWorkbenchItem,
                onClose: ()=>setImageLayerWorkbenchItem(null),
                onNotify: notify
            }),
            toast && /*#__PURE__*/ _jsx("div", {
                className: "toast",
                children: toast
            })
        ]
    });
}
