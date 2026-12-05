// jest-dom adds custom jest matchers for asserting on DOM nodes.
// allows you to do things like:
// expect(element).toHaveTextContent(/react/i)
// learn more: https://github.com/testing-library/jest-dom
import '@testing-library/jest-dom';
import { configure } from '@testing-library/react';
import { TextDecoder, TextEncoder } from 'util';

// Keep tests hermetic: CRA loads pathgrid/.env for `npm test` too, which would
// point the suite at the real Firebase project. Tests that need a "configured"
// Firebase mock services/firebase explicitly.
Object.keys(process.env)
  .filter((key) => key.startsWith('REACT_APP_FIREBASE_'))
  .forEach((key) => { delete process.env[key]; });

// React Router v7 needs TextEncoder/TextDecoder, which CRA's jsdom (Jest 27)
// does not provide.
if (typeof global.TextEncoder === 'undefined') global.TextEncoder = TextEncoder;
if (typeof global.TextDecoder === 'undefined') global.TextDecoder = TextDecoder;

// jsdom has no canvas implementation and logs "Not implemented" errors when
// getContext() is called. Components already handle a null context, so stub
// it to keep test output clean.
HTMLCanvasElement.prototype.getContext = () => null;

// Admin editor tests drive the whole app through many role queries; under the
// parallel full-suite run they can exceed the defaults (5 s per test, 1 s per
// findBy*/waitFor). Generous but bounded, so a real hang still fails.
jest.setTimeout(15000);
configure({ asyncUtilTimeout: 3000 });
