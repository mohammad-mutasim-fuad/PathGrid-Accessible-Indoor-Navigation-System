/**
 * Abuse protection with Firebase App Check.
 *
 * App Check attaches a short-lived token to every Firestore request proving
 * it comes from this web app (checked with reCAPTCHA, invisibly, with no
 * puzzle for visitors). Once enforcement is switched on in the Firebase
 * console, scripts and other sites can no longer read or write the
 * database with the project's public config.
 *
 * Configuration (pathgrid/.env, see .env.example):
 *   REACT_APP_APPCHECK_SITE_KEY      reCAPTCHA site key; App Check stays off without it
 *   REACT_APP_APPCHECK_PROVIDER      'recaptcha-v3' (default) or 'recaptcha-enterprise'
 *   REACT_APP_APPCHECK_DEBUG_TOKEN   development only: a debug token registered in the
 *                                    console (or 'true' to have one printed), so localhost
 *                                    keeps working once enforcement is on. Ignored in
 *                                    production builds so it can never ship to the live site.
 */
import { initializeAppCheck, ReCaptchaEnterpriseProvider, ReCaptchaV3Provider } from 'firebase/app-check';

export const APP_CHECK_PROVIDERS = Object.freeze(['recaptcha-v3', 'recaptcha-enterprise']);

/**
 * App Check settings from environment variables, or null when it is off.
 * @param {Record<string, string|undefined>} env usually process.env
 * @returns {{ siteKey: string, provider: string, debugToken: string|boolean|null }|null}
 */
export const readAppCheckConfig = (env) => {
  const siteKey = (env.REACT_APP_APPCHECK_SITE_KEY ?? '').trim();
  if (!siteKey) return null;
  const requested = (env.REACT_APP_APPCHECK_PROVIDER ?? '').trim().toLowerCase();
  const provider = APP_CHECK_PROVIDERS.includes(requested) ? requested : 'recaptcha-v3';
  const rawDebug = (env.REACT_APP_APPCHECK_DEBUG_TOKEN ?? '').trim();
  let debugToken = null;
  if (rawDebug && env.NODE_ENV !== 'production') debugToken = rawDebug === 'true' ? true : rawDebug;
  return { siteKey, provider, debugToken };
};

/** 'off' (not configured), 'on', or 'error' (configured but could not start). */
let status = 'off';

export const getAppCheckStatus = () => status;

/**
 * Starts App Check for a Firebase app. Must run before Firestore sends its
 * first request. Never throws: if App Check cannot start, the app keeps
 * working (and requests fail only once enforcement is on), with a warning.
 *
 * @param {import('firebase/app').FirebaseApp} app
 * @param {ReturnType<typeof readAppCheckConfig>} config
 * @returns {import('firebase/app-check').AppCheck|null}
 */
export const startAppCheck = (app, config) => {
  if (!app || !config) {
    status = 'off';
    return null;
  }
  try {
    if (config.debugToken && typeof window !== 'undefined') {
      // Read by the App Check SDK on start-up; see the console's "Manage debug tokens".
      window.FIREBASE_APPCHECK_DEBUG_TOKEN = config.debugToken;
    }
    const Provider = config.provider === 'recaptcha-enterprise' ? ReCaptchaEnterpriseProvider : ReCaptchaV3Provider;
    const appCheck = initializeAppCheck(app, {
      provider: new Provider(config.siteKey),
      isTokenAutoRefreshEnabled: true,
    });
    status = 'on';
    return appCheck;
  } catch (error) {
    status = 'error';
    // eslint-disable-next-line no-console
    console.warn('[PathGrid] App Check could not start; requests will be refused once it is enforced.', error);
    return null;
  }
};
