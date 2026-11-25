const CLOUD_CONFIG_STORAGE_KEY = "safehome_cloud_config";

const DEFAULT_CLOUD_CONFIG = Object.freeze({
  profile: "development",
  cloudEnvId: "",
  containerService: "local-flask",
  httpBaseUrl: "",
  localHttpBaseUrl: "http://127.0.0.1:5000",
  transport: "local-http",
  useLocalHttp: true,
});

const DEVELOPMENT_CLOUD_TARGET = Object.freeze({
  profile: "development",
  cloudEnvId: "prod-d3gl35otiaa7c8d24",
  containerService: "flask-gh3l",
  httpBaseUrl: "https://flask-gh3l-261352-9-1436233118.sh.run.tcloudbase.com",
  localHttpBaseUrl: "http://127.0.0.1:5000",
  transport: "cloud-container",
  useLocalHttp: false,
});

const PRODUCTION_CLOUD_TARGET = Object.freeze({
  profile: "production",
  cloudEnvId: "prod-d3gl35otiaa7c8d24",
  containerService: "flask-gh3l",
  httpBaseUrl: "https://flask-gh3l-261352-9-1436233118.sh.run.tcloudbase.com",
  localHttpBaseUrl: "",
  transport: "cloud-container",
  useLocalHttp: false,
});

function configError(detail) {
  const error = new Error("连接配置不可用，请在调试页检查目标后重试。");
  error.code = "cloud_config_invalid";
  error.userMessage = "连接配置不可用，请检查配置后重试。";
  error.detail = detail;
  error.recoverable = true;
  return error;
}

function getMiniProgramEnvVersion(envVersionOverride) {
  if (typeof envVersionOverride === "string" && envVersionOverride.trim()) {
    return envVersionOverride.trim().toLowerCase();
  }
  try {
    if (typeof wx !== "undefined" && typeof wx.getAccountInfoSync === "function") {
      const accountInfo = wx.getAccountInfoSync();
      const envVersion = accountInfo && accountInfo.miniProgram && accountInfo.miniProgram.envVersion;
      if (typeof envVersion === "string" && envVersion.trim()) {
        return envVersion.trim().toLowerCase();
      }
    }
  } catch (error) {
    // 非小程序运行环境（如 Node 单元测试）或低版本基础库回退为 develop
  }
  return "develop";
}

function readExtConfig() {
  try {
    if (typeof wx === "undefined" || !wx.getExtConfigSync) return {};
    const extConfig = wx.getExtConfigSync() || {};
    return extConfig.safehomeCloud || extConfig.cloudConfig || {};
  } catch (error) {
    throw configError("无法读取 extConfig");
  }
}

function readStorageConfig() {
  try {
    if (typeof wx === "undefined" || !wx.getStorageSync) return {};
    return wx.getStorageSync(CLOUD_CONFIG_STORAGE_KEY) || {};
  } catch (error) {
    throw configError("无法读取本地连接配置");
  }
}

function isLoopbackUrl(value) {
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(String(value || "").trim());
}

function isValidHttpsGatewayUrl(value) {
  const clean = String(value || "").trim();
  return /^https:\/\/[^/\s]+/i.test(clean) && !isLoopbackUrl(clean);
}

function normalizeNonDevelopConfig(config = {}, envVersion = "release") {
  const cloudEnvId = String(config.cloudEnvId || "").trim() || PRODUCTION_CLOUD_TARGET.cloudEnvId;
  const containerService = String(config.containerService || "").trim() || PRODUCTION_CLOUD_TARGET.containerService;
  const rawHttpBaseUrl = String(config.httpBaseUrl || "").trim().replace(/\/$/, "");
  const httpBaseUrl = isValidHttpsGatewayUrl(rawHttpBaseUrl)
    ? rawHttpBaseUrl
    : PRODUCTION_CLOUD_TARGET.httpBaseUrl;

  return {
    profile: envVersion === "trial" ? "trial" : "production",
    envVersion,
    cloudEnvId,
    containerService,
    httpBaseUrl,
    localHttpBaseUrl: "",
    transport: "cloud-container",
    useLocalHttp: false,
  };
}

function normalizeDevelopmentConfig(config = {}) {
  const transport = config.transport || (config.useLocalHttp === false ? "cloud-container" : "local-http");
  if (transport === "cloud-container") {
    const cloudEnvId = config.cloudEnvId || "";
    const containerService = config.containerService || "";
    if (
      cloudEnvId !== DEVELOPMENT_CLOUD_TARGET.cloudEnvId
      || containerService !== DEVELOPMENT_CLOUD_TARGET.containerService
    ) {
      throw configError("development 云目标未登记");
    }
    return {
      ...DEVELOPMENT_CLOUD_TARGET,
      envVersion: "develop",
    };
  }
  if (transport !== "local-http") {
    throw configError("development transport 不受支持");
  }
  const localHttpBaseUrl = config.localHttpBaseUrl || DEFAULT_CLOUD_CONFIG.localHttpBaseUrl;
  if (!isLoopbackUrl(localHttpBaseUrl)) {
    throw configError("development 本地 HTTP 必须使用 loopback 地址");
  }
  return {
    ...DEFAULT_CLOUD_CONFIG,
    envVersion: "develop",
    localHttpBaseUrl: localHttpBaseUrl.replace(/\/$/, ""),
  };
}

function normalizeCloudConfig(config = {}, envVersionOverride) {
  const envVersion = getMiniProgramEnvVersion(envVersionOverride || config.envVersion);
  if (envVersion === "trial" || envVersion === "release") {
    return normalizeNonDevelopConfig(config, envVersion);
  }
  return normalizeDevelopmentConfig(config);
}

function getCloudConfig(overrides = {}) {
  const safeOverrides = overrides && typeof overrides === "object" ? overrides : {};
  const envVersion = getMiniProgramEnvVersion(safeOverrides.envVersion);
  if (envVersion === "trial" || envVersion === "release") {
    // 体验版与正式版禁止使用本地回环配置，忽略本地调试缓存中的 local-http 开关。
    return normalizeNonDevelopConfig({
      ...readExtConfig(),
      ...safeOverrides,
    }, envVersion);
  }
  return normalizeDevelopmentConfig({
    ...readExtConfig(),
    ...readStorageConfig(),
    ...safeOverrides,
  });
}

function saveCloudConfig(config = {}) {
  const nextConfig = normalizeCloudConfig(config);
  if (typeof wx !== "undefined" && wx.setStorageSync) {
    wx.setStorageSync(CLOUD_CONFIG_STORAGE_KEY, nextConfig);
  }
  return nextConfig;
}

function migrateLegacyCloudConfig() {
  return false;
}

module.exports = {
  CLOUD_CONFIG_STORAGE_KEY,
  DEFAULT_CLOUD_CONFIG,
  DEVELOPMENT_CLOUD_TARGET,
  PRODUCTION_CLOUD_TARGET,
  getMiniProgramEnvVersion,
  getCloudConfig,
  saveCloudConfig,
  migrateLegacyCloudConfig,
};
