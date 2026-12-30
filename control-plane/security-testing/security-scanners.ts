import type {
  SecurityScanner,
  SecurityScannerFinding,
  SecurityScannerInput,
  SecurityScannerResult,
} from "./security-scope-types.ts";

export class MockSecurityScanner implements SecurityScanner {
  readonly providerId = "mock_security_scanner_v1";
  readonly calls: SecurityScannerInput[] = [];
  private readonly findings: SecurityScannerFinding[];

  constructor(findings: SecurityScannerFinding[] = []) {
    this.findings = findings;
  }

  async scan(input: SecurityScannerInput): Promise<SecurityScannerResult> {
    this.calls.push(input);
    return { ok: true, findings: this.findings };
  }
}

export class UnavailableSecurityScanner implements SecurityScanner {
  readonly providerId = "security_scanner_unavailable";

  async scan(): Promise<SecurityScannerResult> {
    return {
      ok: false,
      code: "SCANNER_NOT_CONFIGURED",
      error: "No authorized security scanner is configured.",
    };
  }
}
