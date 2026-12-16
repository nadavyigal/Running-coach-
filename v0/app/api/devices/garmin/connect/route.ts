import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { withApiSecurity, ApiRequest } from '@/lib/security.middleware';
import { GARMIN_CONNECT_DISABLED_MESSAGE, isGarminConnectEnabled } from '@/lib/server/garmin-connect-gate';
import { resolveGarminOAuthClientId } from '@/lib/server/garmin-credentials';
import { GARMIN_OAUTH_AUTHORIZE_URL } from '@/lib/server/garmin-endpoints';
import { generateSignedState, generateCodeVerifier, generateCodeChallenge } from '../oauth-state';
import { blockGarminConnectFlow } from '@/lib/server/garmin-route-guard';
import { requireApiUser } from '@/lib/api-auth';
import { getGarminAccountForAuthUser } from '@/lib/server/garmin-oauth-store';
import { GARMIN_RETURN_FLAGS, returnFlagForNativeUri, type GarminReturnFlag } from '@/lib/garmin/oauth-return';
import { resolveRegisteredGarminRedirectUri } from '@/lib/server/garmin-redirect';

// POST - Initiate Garmin OAuth 2.0 PKCE flow (SECURED)
async function handleGarminConnect(req: ApiRequest) {
  const blocked = blockGarminConnectFlow()
  if (blocked) return blocked

  try {
    if (!isGarminConnectEnabled()) {
      logger.warn('Garmin connect blocked by GARMIN_CONNECT_ENABLED feature flag');
      return NextResponse.json({
        success: false,
        error: GARMIN_CONNECT_DISABLED_MESSAGE
      }, { status: 503 });
    }

    const auth = await requireApiUser(req);
    if (auth.response) return auth.response;

    // The account comes from the session. userId, authUserId and profileId in the body are ignored.
    const { redirectUri } = await req.json();
    const account = await getGarminAccountForAuthUser(auth.user.id);
    if (!account) {
      return NextResponse.json({
        success: false,
        error: 'CoachRunner profile not found'
      }, { status: 404 });
    }

    // Security: Validate and sanitize redirectUri
    if (redirectUri && typeof redirectUri !== 'string') {
      return NextResponse.json({
        success: false,
        error: 'Invalid redirect URI'
      }, { status: 400 });
    }

    const envRedirectUri = process.env.GARMIN_OAUTH_REDIRECT_URI?.trim();
    const requestRedirectUri = typeof redirectUri === 'string' ? redirectUri.trim() : '';
    const origin = req.headers.get('origin')?.trim();
    const fallbackRedirectUri = origin ? `${origin}/garmin/callback` : '';
    const resolvedRedirectUri = requestRedirectUri || envRedirectUri || fallbackRedirectUri;

    logger.info('Garmin connect: redirect URI resolution', {
      envRedirectUri: envRedirectUri ?? '(not set)',
      requestRedirectUri: requestRedirectUri || '(not set)',
      origin: origin ?? '(not set)',
      fallbackRedirectUri: fallbackRedirectUri || '(not set)',
      resolvedRedirectUri: resolvedRedirectUri || '(none)',
    });

    if (!resolvedRedirectUri) {
      logger.error('Garmin redirect URI not configured');
      return NextResponse.json({
        success: false,
        error: 'Service configuration error'
      }, { status: 503 });
    }

    let parsedRedirectUri: URL;
    try {
      parsedRedirectUri = new URL(resolvedRedirectUri);
    } catch {
      return NextResponse.json({
        success: false,
        error: 'Invalid redirect URI'
      }, { status: 400 });
    }

    if (!['https:', 'http:', 'runsmart:'].includes(parsedRedirectUri.protocol)) {
      return NextResponse.json({
        success: false,
        error: 'Invalid redirect URI protocol'
      }, { status: 400 });
    }

    // Native app: Garmin only accepts the registered HTTPS redirect. Send Garmin
    // there and let the callback page relay code + state to an allowlisted app URL.
    let returnFlag: GarminReturnFlag = GARMIN_RETURN_FLAGS.web;
    let oauthRedirectUri = parsedRedirectUri.toString();
    if (parsedRedirectUri.protocol === 'runsmart:') {
      const nativeFlag = returnFlagForNativeUri(parsedRedirectUri.toString());
      const registeredRedirectUri = resolveRegisteredGarminRedirectUri(req.url);
      if (!nativeFlag) {
        return NextResponse.json({
          success: false,
          error: 'Invalid redirect URI'
        }, { status: 400 });
      }
      if (!registeredRedirectUri) {
        logger.error('Garmin registered HTTPS redirect URI could not be resolved');
        return NextResponse.json({
          success: false,
          error: 'Service configuration error'
        }, { status: 503 });
      }
      returnFlag = nativeFlag;
      oauthRedirectUri = registeredRedirectUri;
    }


    let clientId: string;
    try {
      const credentials = resolveGarminOAuthClientId();
      clientId = credentials.clientId;
      logger.info('Garmin connect: OAuth credential mode resolved', {
        credentialMode: credentials.mode,
      });
    } catch (credentialError) {
      logger.error('Garmin client ID not configured or not allowed', {
        error: credentialError instanceof Error ? credentialError.message : 'unknown',
      });
      return NextResponse.json({
        success: false,
        error: 'Service configuration error'
      }, { status: 503 });
    }

    // PKCE: code_verifier travels only inside the encrypted state; code_challenge goes to Garmin
    const codeVerifier = generateCodeVerifier();
    const codeChallenge = await generateCodeChallenge(codeVerifier);

    // The state is AES-256-GCM encrypted (see oauth-state.ts)
    const state = generateSignedState(
      account.userId,
      oauthRedirectUri,
      codeVerifier,
      auth.user.id,
      account.profileId,
      returnFlag
    );

    // Garmin Connect OAuth 2.0 PKCE authorization URL
    // Ref: https://developerportal.garmin.com/sites/default/files/OAuth2PKCE_1.pdf
    const authUrl = new URL(GARMIN_OAUTH_AUTHORIZE_URL);
    authUrl.searchParams.append('client_id', clientId);
    authUrl.searchParams.append('response_type', 'code');
    authUrl.searchParams.append('redirect_uri', oauthRedirectUri);
    // NOTE: Garmin OAuth2 PKCE does not use a scope parameter in the authorization request.
    // Data access is controlled via API Configuration in the Garmin Developer Portal.
    // Ref: https://developerportal.garmin.com/sites/default/files/OAuth2PKCE_2.pdf
    authUrl.searchParams.append('state', state);
    authUrl.searchParams.append('code_challenge', codeChallenge);
    authUrl.searchParams.append('code_challenge_method', 'S256');

    return NextResponse.json({
      success: true,
      authUrl: authUrl.toString()
    });

  } catch (error) {
    logger.error('Garmin OAuth initiation error:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to initiate Garmin connection'
    }, { status: 500 });
  }
}

export const POST = withApiSecurity(handleGarminConnect);
