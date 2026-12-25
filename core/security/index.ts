export {
  validateSecurityConfig,
  validateIdentityStoreSnapshot,
} from './validate-security-config.ts';
export type {
  EncryptedEnvelope,
  IdentityStoreSnapshot,
  SecurityConfig,
  StoredMfaFactor,
  StoredOwnerAccount,
  StoredPasskeyCredential,
  StoredRecoveryCode,
  StoredSessionRecord,
  TejauraRole,
} from './validate-security-config.ts';

export {
  constantTimeEqualStrings,
  decryptAes256Gcm,
  deriveAes256Key,
  encryptAes256Gcm,
  enforceHttpsTransport,
  generateOpaqueToken,
  hashSecretArgon2id,
  sha256Hex,
  validatePasswordStrength,
  verifySecretArgon2id,
} from './crypto-utils.ts';
export type {
  PasswordValidationResult,
  TransportCheckInput,
  TransportCheckResult,
} from './crypto-utils.ts';

export {
  fenceUntrustedContent,
  fenceUntrustedSources,
  scanUntrustedContent,
} from './untrusted-content.ts';
export type {
  FenceUntrustedContentOptions,
  FencedUntrustedContent,
  FencedUntrustedSource,
  UntrustedContentScan,
  UntrustedSourceInput,
} from './untrusted-content.ts';

export {
  runEccSecurityScan,
  type EccSecurityScanInput,
  type EccSecurityScanReport,
  type SecurityScanFinding,
} from './ecc-security-scanner.ts';
