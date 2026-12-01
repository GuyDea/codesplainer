import { describe, expect, it } from 'vitest';
import { humanizeSlug, isSlugLabel, type KnowledgeEntry } from '@codesplainer/shared';
import { labelResolver } from '../src/stories/labels';
import { AT, chapter, story } from './story-fixtures';

const entry = (key: string, label: string): KnowledgeEntry => ({
  id: `e-${key}`,
  key,
  label,
  level: 'used',
  status: 'confirmed',
  createdAt: AT,
  updatedAt: AT,
  evidence: [],
});

describe('slug labels', () => {
  it.each([
    ['http-api', 'http-api', true],
    ['zod', 'zod', true],
    ['task-list-workers', 'task_list_workers', true],
    ['react', 'React', false],
    ['http-api', 'HTTP/REST APIs', false],
    ['tcp', 'Server-Sent Events', false],
    ['utf-8', 'UTF-8', false],
    ['sha-256', 'SHA-256', false],
    ['wi-fi', 'Wi-Fi', false],
    ['x-frame-options', 'X-Frame-Options', false],
    ['utf-8', 'utf-8', true],
    ['sha', 'sha-256', true],
  ])('%s / %s → %s', (key, label, slug) => {
    expect(isSlugLabel(key, label)).toBe(slug);
  });

  it('humanizes', () => {
    expect(humanizeSlug('placeholder-entry')).toBe('placeholder entry');
    expect(humanizeSlug('Queued_status')).toBe('Queued status');
  });
});

describe('labelResolver', () => {
  const s = story({
    chapters: [
      chapter({ explains: [{ key: 'job-queue', label: 'Job queues' }] }),
      chapter({ explains: [{ key: 'sse', label: 'sse' }] }),
    ],
  });
  const label = labelResolver(s, [entry('http-api', 'HTTP/REST APIs'), entry('sse', 'sse')]);

  it('profile first, then the story, then the slug in words; real labels and keys stay', () => {
    expect(label({ key: 'http-api', label: 'http-api' })).toEqual({
      key: 'http-api',
      label: 'HTTP/REST APIs',
    });
    expect(label({ key: 'job-queue', label: 'job-queue' }).label).toBe('Job queues');
    expect(label({ key: 'placeholder-entry', label: 'placeholder-entry' }).label).toBe(
      'placeholder entry',
    );
    expect(label({ key: 'sse', label: 'sse' }).label).toBe('sse');
    expect(label({ key: 'utf-8', label: 'UTF-8' }).label).toBe('UTF-8');
    expect(label({ key: 'wi-fi', label: 'Wi-Fi' }).label).toBe('Wi-Fi');
    const real = { key: 'http-api', label: 'Web APIs', level: 'used' as const };
    expect(label(real)).toBe(real);
  });
});
