# Google OAuth setup for Calendar Builder (AWS Cognito + SST)

This guide walks through creating the Google OAuth 2.0 client and wiring it into SST (`sst.config.ts`).

## 1. Create the Google OAuth client
1. Open the [Google Cloud Console](https://console.cloud.google.com/) and select or create a project.
2. Go to **Google Auth platform** (or **APIs & Services → OAuth consent screen**) and configure the consent screen:
   - App name: `Calendar Builder`
   - User support email & developer contact email: your email
   - Audience: **External** (while in Testing, add test users' Gmail addresses; publish to Production when ready for any Google user to sign in and wait for Cognito `approved` group membership).
3. Go to **Clients** (or **Credentials → Create Credentials → OAuth client ID**):
   - Application type: **Web application**
   - Name: `Calendar Builder Cognito`
   - **Authorized JavaScript origins**:
     - `https://calendar-builder-beta.auth.us-east-1.amazoncognito.com` (for `production` stage)
     - For another stage (e.g. `dev`), use `https://calendar-builder-beta-<stage>.auth.us-east-1.amazoncognito.com`
   - **Authorized redirect URIs**:
     - `https://calendar-builder-beta.auth.us-east-1.amazoncognito.com/oauth2/idpresponse` (for `production` stage)
     - For another stage (e.g. `dev`), use `https://calendar-builder-beta-<stage>.auth.us-east-1.amazoncognito.com/oauth2/idpresponse`
4. Copy the **Client ID** and **Client secret**.

## 2. Set the SST secrets
Never commit the client ID or secret. Set them in SST for the stage you are deploying (for example `production` or `dev`):

```bash
npx sst secret set GoogleClientId "<your-google-client-id>" --stage production
npx sst secret set GoogleClientSecret "<your-google-client-secret>" --stage production
```

## 3. Deploy with SST
```bash
npx sst deploy --stage production
```

## 4. Approve a user
Anyone can sign in with Google, but `POST /api/uploads` and `POST /api/generate` return `403` until the user is added to the `approved` group in the Cognito User Pool (`userPoolId` from `sst deploy` output):

```bash
aws cognito-idp admin-add-user-to-group \
  --user-pool-id <userPoolId> \
  --username <cognito-username> \
  --group-name approved \
  --region us-east-1
```

After being added, the user must **Sign out** and **Sign in** again so their ID token includes `cognito:groups: ["approved"]`.
