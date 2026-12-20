// Extends app.json per EAS build profile (staging vs production).
const PRODUCTION_URL_FALLBACK = 'https://api.meandmech.ungakadaidigital.com';

module.exports = ({ config }) => {
  const isStaging = process.env.APP_VARIANT === 'staging';
  const baseUrl = config.extra && config.extra.apiBaseUrl;
  const apiBaseUrl = process.env.API_BASE_URL || baseUrl;
  const onEasBuild = !!process.env.EAS_BUILD_PROFILE;

  if (onEasBuild) {
    if (!/^https:\/\/[^/\s]+/.test(apiBaseUrl || '')) {
      throw new Error(
        `API_BASE_URL is not a valid https URL for EAS profile "${process.env.EAS_BUILD_PROFILE}": ${apiBaseUrl}`,
      );
    }
    if (isStaging && (apiBaseUrl === baseUrl || apiBaseUrl === PRODUCTION_URL_FALLBACK)) {
      throw new Error('A staging build must not use the production API URL');
    }
  }

  return {
    ...config,
    name: isStaging ? 'Me & Mech (Staging)' : config.name,
    scheme: isStaging ? 'meandmech-staging' : config.scheme,
    android: {
      ...config.android,
      package: isStaging ? `${config.android.package}.staging` : config.android.package,
    },
    extra: {
      ...config.extra,
      apiBaseUrl,
      appVariant: isStaging ? 'staging' : 'production',
    },
  };
};
