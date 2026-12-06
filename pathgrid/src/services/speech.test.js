import {
  isSpeechSupported, loadReadAloud, saveReadAloud, speak, stopSpeaking,
} from './speech';

afterEach(() => {
  delete window.speechSynthesis;
  delete window.SpeechSynthesisUtterance;
  window.localStorage.clear();
});

test('without the Web Speech API nothing is spoken and nothing breaks', () => {
  expect(isSpeechSupported()).toBe(false);
  expect(speak('Turn left')).toBe(false);
  expect(() => stopSpeaking()).not.toThrow();
});

test('speaking interrupts the previous instruction', () => {
  const engine = { speak: jest.fn(), cancel: jest.fn() };
  window.speechSynthesis = engine;
  window.SpeechSynthesisUtterance = function Utterance(text) { this.text = text; };
  expect(isSpeechSupported()).toBe(true);
  expect(speak('Turn left toward the Library')).toBe(true);
  expect(engine.cancel).toHaveBeenCalled();
  expect(engine.speak).toHaveBeenCalledWith(expect.objectContaining({ text: 'Turn left toward the Library', lang: 'en' }));
  expect(speak('')).toBe(false);
});

test('the read-aloud choice is remembered on this device', () => {
  expect(loadReadAloud()).toBe(false);
  saveReadAloud(true);
  expect(loadReadAloud()).toBe(true);
  saveReadAloud(false);
  expect(loadReadAloud()).toBe(false);
});
