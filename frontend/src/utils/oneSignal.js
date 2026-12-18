import OneSignal from 'react-onesignal';

let initialization;
let initializedAppId;
let loggedInUserId;

export async function initializeOneSignal(appId, userId) {
  if (!appId) return null;
  if (initializedAppId && initializedAppId !== appId) {
    throw new Error('OneSignal was initialized with a different app ID.');
  }
  if (!initialization) {
    initializedAppId = appId;
    initialization = OneSignal.init({
      appId,
      serviceWorkerPath: '/OneSignalSDKWorker.js',
      serviceWorkerParam: { scope: '/' },
    }).then(() => OneSignal).catch((error) => {
      initialization = undefined;
      initializedAppId = undefined;
      throw error;
    });
  }
  const sdk = await initialization;
  const externalId = String(userId);
  if (loggedInUserId !== externalId) {
    await sdk.login(externalId);
    loggedInUserId = externalId;
  }
  return sdk;
}

export async function logoutOneSignal() {
  if (!initialization || !loggedInUserId) return;
  const sdk = await initialization;
  await sdk.logout();
  loggedInUserId = undefined;
}
