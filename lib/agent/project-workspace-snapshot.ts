import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import {
  AGENT_PROJECT_WORKSPACE_REVIEW_MAX_FILE_BYTES,
  AGENT_PROJECT_WORKSPACE_REVIEW_MAX_FILES,
  AGENT_PROJECT_WORKSPACE_REVIEW_MAX_TOTAL_BYTES,
  AGENT_PROJECT_WORKSPACE_SENSITIVE_PATH_PART_SOURCE,
  AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_ENTRIES,
  AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_FILE_BYTES,
  AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_FILES,
  AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_TOTAL_BYTES,
  readAgentProjectWorkspaceReviewSnapshot,
  type AgentProjectWorkspaceReviewSnapshot,
  type AgentProjectWorkspaceSnapshot,
} from '@/packages/contracts/project-terminal';
import type { ProjectTerminalSandboxRunner } from './project-terminal-sandbox';
import { validateAuthorizedDirectory } from './project-typecheck';

const WORKSPACE_SNAPSHOT_EXCLUDED_DIRECTORIES = new Set([
  '.data', '.git', '.next', '.turbo', '.cache', '.sanmao-agent-python-deps',
  '.venv', 'venv', '.npm', '.yarn', '.gradle', '.output', '.parcel-cache', '.pytest_cache',
  '__pycache__', 'build', 'node_modules', 'bower_components', 'coverage', 'dist',
  'out', 'target', 'vendor', 'playwright-report', 'test-results',
]);

type SnapshotReaderDependencies = {
  listAuthorizedRoots(): readonly string[];
  runSandboxedCommand: ProjectTerminalSandboxRunner;
  platform: NodeJS.Platform;
};

export function createProjectWorkspaceSnapshotReader(dependencies: SnapshotReaderDependencies) {
  const snapshot = async (directory: string, includeText: boolean): Promise<AgentProjectWorkspaceReviewSnapshot | null> => {
    const checked = validateAuthorizedDirectory(directory, dependencies.listAuthorizedRoots());
    if (!checked.ok || checked.directory !== directory) return null;
    const directoryKey = createHash('sha256')
      .update(dependencies.platform === 'win32' ? path.resolve(checked.directory).toLowerCase() : path.resolve(checked.directory))
      .digest('hex');
    const script = [
      "const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib')",
      `const maxFiles=${AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_FILES},maxEntries=${AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_ENTRIES},maxFile=${AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_FILE_BYTES},maxTotal=${AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_TOTAL_BYTES},maxReviewFiles=${AGENT_PROJECT_WORKSPACE_REVIEW_MAX_FILES},maxReviewFile=${AGENT_PROJECT_WORKSPACE_REVIEW_MAX_FILE_BYTES},maxReviewTotal=${AGENT_PROJECT_WORKSPACE_REVIEW_MAX_TOTAL_BYTES},maxOutput=44000,includeText=${includeText ? 'true' : 'false'},excluded=new Set(${JSON.stringify([...WORKSPACE_SNAPSHOT_EXCLUDED_DIRECTORIES])}),sensitivePart=new RegExp(${JSON.stringify(AGENT_PROJECT_WORKSPACE_SENSITIVE_PATH_PART_SOURCE)},'iu')`,
      `const key='${directoryKey}',files=[],contents=[];let complete=true,total=0,reviewTotal=0,contentsTruncated=false,visitedEntries=0,stopped=false`,
      "function visit(dir,rel,depth){if(stopped)return;if(depth>32){complete=false;return}let handle;try{handle=fs.opendirSync(dir)}catch{complete=false;return}let reachedEnd=false;try{for(;;){let entry;try{entry=handle.readSync()}catch{complete=false;break}if(entry===null){reachedEnd=true;break}visitedEntries++;if(visitedEntries>maxEntries){complete=false;stopped=true;break}const name=entry.name,child=path.join(dir,name),relative=rel?path.join(rel,name):name;if(entry.isDirectory()){const lower=name.toLowerCase();if(!excluded.has(lower)&&!lower.startsWith('.next-')&&!sensitivePart.test(name))visit(child,relative,depth+1);if(stopped)break;continue}if(!entry.isFile()){if(entry.isSymbolicLink())complete=false;continue}if(relative.split(/[\\/]/u).some(part=>sensitivePart.test(part)))continue;if(files.length>=maxFiles){complete=false;stopped=true;break}try{const before=fs.lstatSync(child);if(!before.isFile()||before.isSymbolicLink()||before.size>maxFile||relative.length>640||total+before.size>maxTotal){complete=false;continue}const body=fs.readFileSync(child),after=fs.lstatSync(child);if(!after.isFile()||after.isSymbolicLink()||after.size!==before.size||after.mtimeMs!==before.mtimeMs)complete=false;if(body.length>maxFile||total+body.length>maxTotal){complete=false;continue}total+=body.length;const filePath=relative.split(path.sep).join('/');files.push({path:filePath,digest:crypto.createHash('sha256').update(body).digest('hex'),size:body.length});if(includeText){if(body.length>maxReviewFile||contents.length>=maxReviewFiles||reviewTotal+body.length>maxReviewTotal||body.includes(0)){contentsTruncated=true;continue}const text=body.toString('utf8');if(!Buffer.from(text,'utf8').equals(body)){contentsTruncated=true;continue}reviewTotal+=body.length;contents.push({path:filePath,content:text})}}catch{complete=false}}}finally{if(!reachedEnd){try{handle.closeSync()}catch{complete=false}}}}",
      "visit(process.cwd(),'',0);files.sort((a,b)=>a.path.localeCompare(b.path));contents.sort((a,b)=>a.path.localeCompare(b.path));",
      "let payload={snapshot:{version:1,directoryKey:key,complete,files},contents,contentsTruncated};let zipped=zlib.gzipSync(JSON.stringify(payload));while(zipped.length>maxOutput&&(contents.length||files.length)){if(contents.length){contents.pop();contentsTruncated=true}else{files.splice(Math.max(1,Math.ceil(files.length/10)));complete=false}payload={snapshot:{version:1,directoryKey:key,complete,files},contents,contentsTruncated};zipped=zlib.gzipSync(JSON.stringify(payload))}process.stdout.write(zipped.toString('base64'))",
    ].join(';');
    const command = `node -e "eval(Buffer.from('${Buffer.from(script).toString('base64')}','base64').toString())"`;
    try {
      const result = await dependencies.runSandboxedCommand({ command, directory: checked.directory }, {
        id: includeText ? 'agent-workspace-review-snapshot' : 'agent-workspace-snapshot',
        label: includeText ? '只读工作区差异快照' : '只读工作区快照', readOnly: true, timeoutMs: 120_000,
      });
      if (result.state !== 'succeeded' || result.outputTruncated || !result.stdout.trim()) return null;
      const value: unknown = JSON.parse(gunzipSync(Buffer.from(result.stdout.trim(), 'base64')).toString('utf8'));
      const review = readAgentProjectWorkspaceReviewSnapshot(value);
      return review?.snapshot.directoryKey === directoryKey ? review : null;
    } catch { return null; }
  };

  return {
    snapshotWorkspace: async (directory: string): Promise<AgentProjectWorkspaceSnapshot | null> =>
      (await snapshot(directory, false))?.snapshot || null,
    snapshotWorkspaceForReview: (directory: string): Promise<AgentProjectWorkspaceReviewSnapshot | null> => snapshot(directory, true),
  };
}
