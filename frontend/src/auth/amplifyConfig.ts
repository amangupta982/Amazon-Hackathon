import { Amplify } from 'aws-amplify';

const userPoolId = import.meta.env.VITE_COGNITO_USER_POOL_ID as
  | string
  | undefined;
const userPoolClientId = import.meta.env.VITE_COGNITO_CLIENT_ID as
  | string
  | undefined;

export const isCognitoConfigured = Boolean(userPoolId && userPoolClientId);

export function configureAmplify(): void {
  if (!isCognitoConfigured || !userPoolId || !userPoolClientId) {
    return;
  }

  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId,
        userPoolClientId,
        loginWith: {
          email: true,
        },
      },
    },
  });
}
