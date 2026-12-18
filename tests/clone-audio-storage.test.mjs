import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const projectRoot = process.cwd();

test('克隆任务把媒体设置中的音频目录传给配音存储', async () => {
  const dataDirectory = await mkdtemp(path.join(tmpdir(), 'clone-audio-storage-'));
  const audioStoragePath = path.join(dataDirectory, 'media-library', 'audio');
  const jobId = 'clone-audio-storage-test';
  const timeline = { duration: 2, fps: 30, aspect: '9:16', clips: [], tracks: [] };
  let job = {
    id: jobId,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    stage: 'queued',
    progress: 0,
    message: 'queued',
    reference: { name: 'reference.mp4', url: 'https://example.test/reference.mp4', seconds: 2, kind: 'video' },
    assets: [],
    planConfirmed: true,
    options: {
      brief: 'test', maxShots: 1, maxSeconds: 10, aspect: '9:16', voice: '',
      preserveReferenceTiming: true, preserveReferenceAudio: false,
    },
    capabilities: {
      vision: false, speech: false, offlineSpeech: false, image: false, video: false,
      referenceImages: false, referenceVideo: false, firstFrame: false, referenceAudio: false,
    },
    warnings: [],
    models: {},
    shots: [{
      index: 0, start: 0, end: 2, visual: 'A reference shot', line: 'A spoken line', prompt: '',
      strategy: 'reference', imageUrl: '/api/storage/file?name=reference.png', status: 'done',
    }],
    referenceAnalysis: {
      version: 1, duration: 2, sampleTimes: [], method: 'fallback',
      transcriptData: { text: '', segments: [], words: [] }, visualSystems: [],
    },
    blueprint: {
      version: 1, sourceVideo: { name: 'reference.mp4', url: 'https://example.test/reference.mp4', seconds: 2, kind: 'video' },
      assets: [], shots: [], visualBible: {}, components: [],
      createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(),
    },
    timeline,
  };
  const savedPaths = [];
  const publicState = { settings: { audioStoragePath, imageStoragePath: '', videoStoragePath: '' } };
  const module = (file) => path.resolve(projectRoot, file);
  const load = createTsRequire(projectRoot, {
    [module('lib/data-paths')]: { resolveLocalDataDir: () => dataDirectory },
    [module('lib/audio-storage')]: {
      getDefaultAudioStoragePath: () => audioStoragePath,
      persistAudioBuffer: async (_buffer, _contentType, configuredPath) => {
        savedPaths.push(configuredPath);
        return { url: '/api/storage/audio/generated.wav' };
      },
    },
    [module('lib/image-storage')]: {
      persistGeneratedImages: async () => [], persistImageBuffer: async () => ({ url: '' }),
      resolveStoredFileWithFallback: () => null,
    },
    [module('lib/providers')]: {
      chatCompletion: async () => ({}), editImage: async () => ({}), generateImage: async () => ({}),
      imageDownloadAuth: () => ({}),
    },
    [module('lib/store')]: {
      getPublicState: async () => publicState,
      getRuntimeCloneVideoModel: async () => null,
      getRuntimeImageGenerationModel: async () => null,
      getRuntimeVisionModel: async () => null,
    },
    [module('lib/signed-media')]: { getPublicMediaTransportStatusLive: async () => ({ mode: 'unavailable' }) },
    [module('lib/video-storage')]: {
      persistVideoBuffer: async () => ({ url: '' }), resolveStoredVideoFileWithFallback: () => null,
    },
    [module('lib/video-task-output')]: { videoTaskOutputUrl: () => '' },
    [module('lib/video-model-limits')]: { getVideoModelLimits: () => ({}) },
    [module('lib/video-platform')]: { requiresPublicMediaRelay: () => false },
    [module('apps/worker/video-task')]: {
      runVideoGeneration: async () => null, refreshVideoTask: async () => null,
    },
    [module('lib/clone/chat')]: {
      askText: async () => '', chatText: async () => '', parseJsonBlock: () => null,
    },
    [module('lib/clone/media')]: {
      probeMediaSeconds: async () => 2,
      extractSpeechAudio: async () => null,
      extractReferenceAudioTrack: async () => null,
    },
    [module('lib/clone/asr')]: {
      transcribeLocalAudio: async () => ({ words: [] }),
      transcribeReferenceAudio: async () => ({ transcript: null, error: '' }),
    },
    [module('lib/clone/ocr')]: {
      localOcrAvailable: () => false, mergeOcrText: () => [], ocrImageFile: async () => [], ocrPosition: () => null,
    },
    [module('lib/clone/plan')]: {
      buildBlueprintComponents: () => [],
      buildTimeline: () => timeline,
      cloneStageProgress: () => 0.2,
      round3: (value) => Math.round(value * 1000) / 1000,
    },
    [module('lib/clone/offline-speech')]: {
      offlineSpeechSupported: () => true,
      synthesizeOfflineSpeech: async () => ({ buffer: Buffer.from('audio'), contentType: 'audio/wav', voice: 'System' }),
    },
    [module('lib/clone/speech')]: {
      audioExtension: () => 'wav', resolveSpeechRuntime: async () => null,
      synthesizeSpeech: async () => { throw new Error('online speech should not be used'); },
    },
    [module('lib/clone/assemble')]: {
      assembleCloneVideo: async () => ({ url: '/api/storage/video?name=output.mp4', mime: 'video/mp4', warnings: [] }),
    },
    [module('lib/clone/store')]: {
      findCloneJob: async (id) => id === jobId ? job : null,
      listCloneJobs: async () => [],
      touchCloneJob: async () => job,
      updateCloneJob: async (id, patch) => {
        if (id !== jobId) return null;
        job = { ...job, ...patch };
        return job;
      },
    },
    [module('lib/clone/task-runtime')]: { canResumeCloneJob: () => true },
    [module('lib/canvas/video-editor')]: { normalizeVideoEditorState: (state) => state },
  });
  const pipeline = load('./lib/clone/pipeline');
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(Buffer.from('reference video'));
  try {
    const result = await pipeline.runCloneJob(jobId);
    assert.equal(result.stage, 'done', result.error);
    assert.deepEqual(savedPaths, [audioStoragePath]);
  } finally {
    globalThis.fetch = previousFetch;
    await rm(dataDirectory, { recursive: true, force: true });
  }
});
