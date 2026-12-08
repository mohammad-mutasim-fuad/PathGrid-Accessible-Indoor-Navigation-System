import { initializeAppCheck, ReCaptchaEnterpriseProvider, ReCaptchaV3Provider } from 'firebase/app-check';
import { getAppCheckStatus, readAppCheckConfig, startAppCheck } from './appCheck';

jest.mock('firebase/app-check', () => ({
  initializeAppCheck: jest.fn(() => ({ appCheck: true })),
  ReCaptchaV3Provider: jest.fn(function V3(key) { this.kind = 'v3'; this.key = key; }),
  ReCaptchaEnterpriseProvider: jest.fn(function Enterprise(key) { this.kind = 'enterprise'; this.key = key; }),
}));

const APP = { name: '[DEFAULT]' };

// CRA resets mock implementations before each test.
beforeEach(() => {
  initializeAppCheck.mockImplementation(() => ({ appCheck: true }));
  ReCaptchaV3Provider.mockImplementation(function V3(key) { this.kind = 'v3'; this.key = key; });
  ReCaptchaEnterpriseProvider.mockImplementation(function Enterprise(key) { this.kind = 'enterprise'; this.key = key; });
});

afterEach(() => {
  jest.clearAllMocks();
  delete window.FIREBASE_APPCHECK_DEBUG_TOKEN;
});

describe('readAppCheckConfig', () => {
  test('is off without a site key', () => {
    expect(readAppCheckConfig({})).toBeNull();
    expect(readAppCheckConfig({ REACT_APP_APPCHECK_SITE_KEY: '   ' })).toBeNull();
  });

  test('defaults to reCAPTCHA v3 and accepts Enterprise', () => {
    expect(readAppCheckConfig({ REACT_APP_APPCHECK_SITE_KEY: ' key ' }))
      .toEqual({ siteKey: 'key', provider: 'recaptcha-v3', debugToken: null });
    expect(readAppCheckConfig({ REACT_APP_APPCHECK_SITE_KEY: 'k', REACT_APP_APPCHECK_PROVIDER: 'reCAPTCHA-Enterprise' }).provider)
      .toBe('recaptcha-enterprise');
    expect(readAppCheckConfig({ REACT_APP_APPCHECK_SITE_KEY: 'k', REACT_APP_APPCHECK_PROVIDER: 'bogus' }).provider)
      .toBe('recaptcha-v3');
  });

  test('uses a debug token in development only', () => {
    const base = { REACT_APP_APPCHECK_SITE_KEY: 'k' };
    expect(readAppCheckConfig({ ...base, REACT_APP_APPCHECK_DEBUG_TOKEN: 'abc', NODE_ENV: 'development' }).debugToken).toBe('abc');
    expect(readAppCheckConfig({ ...base, REACT_APP_APPCHECK_DEBUG_TOKEN: 'true', NODE_ENV: 'development' }).debugToken).toBe(true);
    expect(readAppCheckConfig({ ...base, REACT_APP_APPCHECK_DEBUG_TOKEN: 'abc', NODE_ENV: 'production' }).debugToken).toBeNull();
  });
});

describe('startAppCheck', () => {
  test('stays off without config', () => {
    expect(startAppCheck(APP, null)).toBeNull();
    expect(initializeAppCheck).not.toHaveBeenCalled();
    expect(getAppCheckStatus()).toBe('off');
  });

  test('starts with reCAPTCHA v3 and automatic token refresh', () => {
    expect(startAppCheck(APP, { siteKey: 'site', provider: 'recaptcha-v3', debugToken: null })).toEqual({ appCheck: true });
    expect(ReCaptchaV3Provider).toHaveBeenCalledWith('site');
    expect(initializeAppCheck).toHaveBeenCalledWith(APP, {
      provider: expect.objectContaining({ kind: 'v3', key: 'site' }), isTokenAutoRefreshEnabled: true,
    });
    expect(getAppCheckStatus()).toBe('on');
    expect(window.FIREBASE_APPCHECK_DEBUG_TOKEN).toBeUndefined();
  });

  test('starts with Enterprise and sets a debug token before starting', () => {
    initializeAppCheck.mockImplementationOnce(() => {
      expect(window.FIREBASE_APPCHECK_DEBUG_TOKEN).toBe('dbg');
      return {};
    });
    startAppCheck(APP, { siteKey: 'site', provider: 'recaptcha-enterprise', debugToken: 'dbg' });
    expect(ReCaptchaEnterpriseProvider).toHaveBeenCalledWith('site');
  });

  test('a failure to start is reported, never thrown', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    initializeAppCheck.mockImplementationOnce(() => { throw new Error('already started'); });
    expect(startAppCheck(APP, { siteKey: 'site', provider: 'recaptcha-v3', debugToken: null })).toBeNull();
    expect(getAppCheckStatus()).toBe('error');
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/App Check could not start/), expect.any(Error));
    warn.mockRestore();
  });
});
