import { describe, expect, it } from 'vitest';
import {
  askQuestions,
  parseChoices,
  questionAnswers,
  serializeChoices,
  toggleOption,
  toggleOther,
} from './askQuestions.ts';

const input = {
  questions: [
    {
      question: 'Which build?',
      header: 'Build',
      options: [
        { label: 'Debug', description: 'With logging' },
        { label: 'Release', description: '' },
      ],
      multiSelect: false,
    },
    {
      question: 'Which checks?',
      header: 'Checks',
      options: [
        { label: 'Lint', description: '' },
        { label: 'Tests', description: '' },
      ],
      multiSelect: true,
    },
  ],
};

describe('questionAnswers', () => {
  it('answers each question: one label, several joined in option order, or Other', () => {
    const questions = askQuestions(input);
    if (!questions) throw new Error('no questions');
    const [build, checks] = questions;
    if (!build || !checks) throw new Error('two questions expected');
    let first = toggleOption(build, { picked: [], other: null }, 'Debug');
    first = toggleOption(build, first, 'Release');
    let second = toggleOption(checks, { picked: [], other: null }, 'Tests');
    second = toggleOption(checks, second, 'Lint');
    expect(questionAnswers(questions, [first, second])).toEqual({
      'Which build?': 'Release',
      'Which checks?': 'Lint, Tests',
    });

    first = { ...toggleOther(build, first), other: ' Profile build ' };
    second = { ...toggleOther(checks, second), other: 'Bench' };
    expect(questionAnswers(questions, [first, second])).toEqual({
      'Which build?': 'Profile build',
      'Which checks?': 'Lint, Tests, Bench',
    });
    // A question with nothing chosen holds back the answers.
    expect(questionAnswers(questions, [first, { picked: [], other: '  ' }])).toBeNull();
  });

  it('keeps choices in a draft across a reload', () => {
    const choices = [
      { picked: ['Debug'], other: null },
      { picked: [], other: 'Bench' },
    ];
    expect(parseChoices(serializeChoices(choices), 2)).toEqual(choices);
    expect(serializeChoices(parseChoices('', 2))).toBe('');
  });
});
