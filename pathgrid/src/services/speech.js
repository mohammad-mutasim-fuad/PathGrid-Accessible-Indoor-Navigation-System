/**
 * Reading directions aloud with the browser's built-in speech synthesis
 * (Web Speech API). Works offline on most phones; quietly does nothing
 * where it is unavailable.
 */

const READ_ALOUD_KEY = 'pathgrid.readAloud';

const synth = () => (typeof window !== 'undefined' && window.speechSynthesis
  && typeof window.SpeechSynthesisUtterance === 'function' ? window.speechSynthesis : null);

export const isSpeechSupported = () => synth() !== null;

/** Speaks `text`, interrupting whatever was being read. */
export const speak = (text) => {
  const engine = synth();
  if (!engine || !text) return false;
  engine.cancel();
  const utterance = new window.SpeechSynthesisUtterance(text);
  utterance.lang = document.documentElement.lang || 'en';
  utterance.rate = 1;
  engine.speak(utterance);
  return true;
};

export const stopSpeaking = () => synth()?.cancel();

/** The visitor's "read aloud" choice, remembered on this device. */
export const loadReadAloud = () => {
  try {
    return window.localStorage.getItem(READ_ALOUD_KEY) === '1';
  } catch {
    return false;
  }
};

export const saveReadAloud = (value) => {
  try {
    window.localStorage.setItem(READ_ALOUD_KEY, value ? '1' : '0');
  } catch {
    // Storage unavailable (private mode): the choice lasts for this visit only.
  }
};
