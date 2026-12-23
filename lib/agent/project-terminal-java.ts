import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';

const MAX_PIN_FILE_BYTES = 128 * 1024;
export type JavaToolchainRequest = { featureVersion?: string };

export function javaInvocationFor(command: string) {
  const match = /^\s*(java|javac|jar|javadoc|jshell|keytool)(?:\.exe)?(?=\s|$)/iu.exec(command);
  return match ? { commandName: match[1].toLowerCase() } : null;
}

function readSmallProjectFile(directory: string, filename: string) {
  try {
    const fullPath = path.join(directory, filename), info = lstatSync(fullPath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_PIN_FILE_BYTES) return null;
    return readFileSync(fullPath, 'utf8');
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return undefined;
    return null;
  }
}

function featureVersion(value: string) {
  const normalized = value.trim().replace(/^(?:temurin|jdk|java)[-@]?/iu, '');
  const match = /^(?:1\.)?(\d{1,3})(?:\.\d+(?:\.\d+)?(?:[+_-][A-Za-z0-9.+_-]+)?)?$/u.exec(normalized);
  return match ? String(Number(match[1])) : null;
}

export function javaToolchainRequest(directory: string, command: string): JavaToolchainRequest | null {
  if (!javaInvocationFor(command) || /[;&|<>`]|\$\(/u.test(command)) return null;
  const pins: string[] = [];
  for (const name of ['.java-version', '.tool-versions']) {
    const text = readSmallProjectFile(directory, name);
    if (text === null) return null;
    if (text === undefined) continue;
    const line = name === '.tool-versions'
      ? text.split(/\r?\n/u).find((item) => /^\s*java\s+/iu.test(item))?.replace(/^\s*java\s+/iu, '')
      : text.trim();
    if (!line) { if (name === '.java-version') return null; continue; }
    const version = featureVersion(line.split(/\s+/u)[0]);
    if (!version) return null;
    pins.push(version);
  }
  const pom = readSmallProjectFile(directory, 'pom.xml');
  if (pom === null) return null;
  if (pom) {
    const clean = pom.replace(/<!--[\s\S]*?-->/gu, '');
    for (const match of clean.matchAll(/<maven\.compiler\.(?:release|source|target)\s*>\s*([^<]+)\s*<\s*\/maven\.compiler\.(?:release|source|target)\s*>/giu)) {
      const version = featureVersion(match[1]);
      if (!version) return null;
      pins.push(version);
    }
  }
  for (const name of ['build.gradle', 'build.gradle.kts']) {
    const text = readSmallProjectFile(directory, name);
    if (text === null) return null;
    if (!text) continue;
    const clean = text.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/[^\r\n]*/gu, '');
    const versions = [
      ...[...clean.matchAll(/JavaLanguageVersion\.of\(\s*['"]?(\d{1,3})['"]?\s*\)/giu)].map((item) => item[1]),
      ...[...clean.matchAll(/(?:sourceCompatibility|targetCompatibility)\s*=\s*(?:JavaVersion\.VERSION_(?:1_(\d{1,2})|(\d{1,3}))|['"](\d{1,3})['"]|(\d{1,3}))/giu)].map((item) => item[1] || item[2] || item[3] || item[4]),
    ];
    for (const value of versions) { const version = featureVersion(value); if (!version) return null; pins.push(version); }
  }
  const unique = [...new Set(pins)];
  return unique.length > 1 ? null : unique.length === 1 ? { featureVersion: unique[0] } : {};
}

export function javaToolchainMissing(command: string, output: string) {
  const invocation = javaInvocationFor(command);
  if (!invocation) return false;
  const executable = invocation.commandName;
  const diagnostic = String(output || '');
  const escapedExecutable = executable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `(?:\\b${escapedExecutable}(?:\\.exe)?\\s*:\\s*(?:command )?not found\\b|['"]?${escapedExecutable}(?:\\.exe)?['"]? is not recognized as (?:the name of )?(?:a cmdlet|an internal or external command)|CommandNotFoundException)`,
    'iu',
  ).test(diagnostic);
}
