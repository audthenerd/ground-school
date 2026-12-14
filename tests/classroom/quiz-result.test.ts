import { describe, expect, it } from 'vitest';

import {
  DEFAULT_QUIZ_PASS_PERCENT,
  computeQuizResult,
  parsePassPercent,
  readPassPercent,
} from '@/lib/classroom/quiz-result';

describe('parsePassPercent', () => {
  it('accepts percentages from 0 to 100', () => {
    expect(parsePassPercent(0)).toBe(0);
    expect(parsePassPercent(80)).toBe(80);
    expect(parsePassPercent(100)).toBe(100);
  });

  it('rejects values outside 0-100 and non-numbers', () => {
    expect(parsePassPercent(-1)).toBeNull();
    expect(parsePassPercent(101)).toBeNull();
    expect(parsePassPercent('80')).toBeNull();
    expect(parsePassPercent(Number.NaN)).toBeNull();
  });
});

describe('readPassPercent', () => {
  it('defaults to 80 when unset, blank, or invalid', () => {
    expect(readPassPercent(undefined)).toBe(DEFAULT_QUIZ_PASS_PERCENT);
    expect(readPassPercent('  ')).toBe(80);
    expect(readPassPercent('abc')).toBe(80);
    expect(readPassPercent('-5')).toBe(80);
    expect(readPassPercent('101')).toBe(80);
  });

  it('reads a valid percentage', () => {
    expect(readPassPercent('70')).toBe(70);
    expect(readPassPercent('0')).toBe(0);
    expect(readPassPercent('100')).toBe(100);
  });
});

describe('computeQuizResult', () => {
  it('passes exactly at the threshold', () => {
    expect(computeQuizResult({ earned: 4, total: 5, passPercent: 80 })).toEqual({
      percent: 80,
      passed: true,
      passPercent: 80,
    });
  });

  it('fails below the threshold', () => {
    const result = computeQuizResult({ earned: 3, total: 5, passPercent: 80 });
    expect(result.percent).toBe(60);
    expect(result.passed).toBe(false);
  });

  it('does not round a near miss up into a pass', () => {
    const result = computeQuizResult({ earned: 79.96, total: 100, passPercent: 80 });
    expect(result.percent).toBe(80);
    expect(result.passed).toBe(false);
  });

  it('fails when the quiz has no points', () => {
    const result = computeQuizResult({ earned: 0, total: 0, passPercent: 0 });
    expect(result.percent).toBe(0);
    expect(result.passed).toBe(false);
  });

  it('clamps percentages to 0-100', () => {
    expect(computeQuizResult({ earned: 12, total: 10, passPercent: 80 }).percent).toBe(100);
    expect(computeQuizResult({ earned: -2, total: 10, passPercent: 80 }).percent).toBe(0);
  });
});
