/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    return {
      name: 'calendars',
      removal: input?.stage === 'production' ? 'retain' : 'remove',
      protect: ['production'].includes(input?.stage),
      home: 'aws',
      providers: {
        aws: {
          region: 'us-east-1',
        },
      },
    };
  },

  async run() {
    const googleClientId = new sst.Secret('GoogleClientId');
    const googleClientSecret = new sst.Secret('GoogleClientSecret');

    const site = new sst.aws.StaticSite('Web', {
      build: {
        command: 'node scripts/build-site.mjs',
        output: 'dist-site',
      },
      assets: {
        purge: false,
      },
    });

    const allowedOrigins = [site.url, 'http://localhost:3000'];

    const bucket = new sst.aws.Bucket('CalendarBucket', {
      cors: {
        allowOrigins: allowedOrigins,
        allowMethods: ['GET', 'POST', 'PUT', 'HEAD'],
        allowHeaders: ['*'],
        exposeHeaders: ['ETag'],
        maxAge: '1 hour',
      },
      lifecycle: [
        { id: 'expire-uploads', prefix: 'uploads/', expiresIn: '1 day' },
        { id: 'expire-pdfs', prefix: 'pdfs/', expiresIn: '30 days' },
      ],
    });

    const userPool = new sst.aws.CognitoUserPool('UserPool', {
      usernames: ['email'],
    });

    const googleProvider = userPool.addIdentityProvider('Google', {
      type: 'google',
      details: {
        authorize_scopes: 'openid email profile',
        client_id: googleClientId.value,
        client_secret: googleClientSecret.value,
      },
      attributes: {
        email: 'email',
        email_verified: 'email_verified',
        username: 'sub',
      },
    });

    const domainPrefix =
      $app.stage === 'production'
        ? 'calendar-builder-beta'
        : `calendar-builder-beta-${$app.stage}`;

    const userPoolDomain = new aws.cognito.UserPoolDomain('UserPoolDomain', {
      domain: domainPrefix,
      userPoolId: userPool.id,
    });

    new aws.cognito.UserGroup('ApprovedGroup', {
      name: 'approved',
      userPoolId: userPool.id,
      description: 'Manually approved users allowed to generate calendars',
    });

    const callbackUrl = $interpolate`${site.url}/`;
    const userPoolClient = userPool.addClient('WebClient', {
      providers: [googleProvider.providerName],
      callbackUrls: [callbackUrl, 'http://localhost:3000/'],
      transform: {
        client: {
          allowedOauthFlows: ['code'],
          allowedOauthScopes: ['openid', 'email', 'profile'],
          logoutUrls: [callbackUrl, 'http://localhost:3000/'],
          generateSecret: false,
          supportedIdentityProviders: [googleProvider.providerName],
        },
      },
    });

    const region = aws.getRegionOutput().region;
    const cognitoDomain = $interpolate`https://${userPoolDomain.domain}.auth.${region}.amazoncognito.com`;

    const api = new sst.aws.ApiGatewayV2('Api', {
      cors: {
        allowOrigins: allowedOrigins,
        allowMethods: ['GET', 'POST', 'OPTIONS'],
        allowHeaders: ['authorization', 'content-type'],
      },
    });

    const authorizer = api.addAuthorizer({
      name: 'CognitoJwt',
      jwt: {
        issuer: $interpolate`https://cognito-idp.${region}.amazonaws.com/${userPool.id}`,
        audiences: [userPoolClient.id],
      },
    });

    api.route('GET /api/health', {
      handler: 'src/lambda/catalog.health',
      memory: '128 MB',
      timeout: '5 seconds',
    });

    api.route('GET /api/catalog', {
      handler: 'src/lambda/catalog.catalog',
      copyFiles: [{ from: 'formats', to: 'formats' }],
      memory: '128 MB',
      timeout: '5 seconds',
    });

    api.route(
      'POST /api/uploads',
      {
        handler: 'src/lambda/uploads.handler',
        link: [bucket],
        environment: {
          BUCKET_NAME: bucket.name,
        },
        concurrency: { reserved: 5 },
        memory: '256 MB',
        timeout: '15 seconds',
      },
      {
        auth: {
          jwt: {
            authorizer: authorizer.id,
          },
        },
      },
    );

    api.route(
      'POST /api/generate',
      {
        handler: 'src/lambda/generate.handler',
        link: [bucket],
        environment: {
          BUCKET_NAME: bucket.name,
        },
        copyFiles: [
          { from: 'formats', to: 'formats' },
          { from: 'fonts', to: 'fonts' },
        ],
        concurrency: { reserved: 5 },
        memory: '1024 MB',
        timeout: '30 seconds',
      },
      {
        auth: {
          jwt: {
            authorizer: authorizer.id,
          },
        },
      },
    );

    new aws.s3.BucketObjectv2('SiteConfig', {
      bucket: site.nodes.assets!.name,
      key: 'config.json',
      contentType: 'application/json',
      cacheControl: 'no-cache, no-store, must-revalidate',
      content: $jsonStringify({
        apiUrl: $interpolate`${api.url}/api`,
        cognitoDomain,
        cognitoClientId: userPoolClient.id,
        redirectUri: callbackUrl,
      }),
    });

    return {
      siteUrl: site.url,
      apiUrl: api.url,
      cognitoDomain,
      cognitoClientId: userPoolClient.id,
      userPoolId: userPool.id,
      bucketName: bucket.name,
    };
  },
});
