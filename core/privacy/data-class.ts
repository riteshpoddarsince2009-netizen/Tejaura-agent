import {
  inspectSensitiveData,
  type SensitiveDataCategory,
} from './sensitive-data-guard.ts';

export const DATA_CLASSES = ['A', 'B', 'C', 'D'] as const;
export type DataClass = (typeof DATA_CLASSES)[number];

export interface DataClassification {
  data_class: DataClass;
  reasons: string[];
  sensitive_categories: SensitiveDataCategory[];
}

const CLASS_D_CATEGORIES = new Set<SensitiveDataCategory>([
  'credential',
  'card_number',
  'cvv',
  'upi_pin',
  'upi_id',
  'bank_account',
  'ifsc',
  'aadhaar',
  'pan',
  'date_of_birth',
]);

const CLASS_C_CATEGORIES = new Set<SensitiveDataCategory>(['email', 'phone', 'address']);

const CLASS_C_TERMS =
  /\b(customer|client|order|refund|invoice|payment|patient|employee|applicant|candidate|tenant|landlord|complaint|ticket|contract|legal|medical|salary|address)\b/i;

export function isDataClass(value: unknown): value is DataClass {
  return typeof value === 'string' && (DATA_CLASSES as readonly string[]).includes(value);
}

export function parseDataClass(value: unknown): DataClass | null {
  return isDataClass(value) ? value : null;
}

export function dataClassAllowsExternal(dataClass: DataClass | null | undefined): boolean {
  return dataClass === 'A' || dataClass === 'B';
}

/**
 * Deterministic fail-closed classifier. It only returns A when a caller
 * explicitly declares it; otherwise private content becomes C or D.
 */
export function classifyData(text: unknown): DataClassification {
  const value = typeof text === 'string' ? text : '';
  const inspection = inspectSensitiveData(value);
  const reasons: string[] = [];
  const categories = inspection.categories;

  if (categories.some((category) => CLASS_D_CATEGORIES.has(category))) {
    reasons.push('financial, credential, or government-identity data detected');
    return { data_class: 'D', reasons, sensitive_categories: categories };
  }

  if (categories.some((category) => CLASS_C_CATEGORIES.has(category))) {
    reasons.push('personal contact or address data detected');
    return { data_class: 'C', reasons, sensitive_categories: categories };
  }

  if (CLASS_C_TERMS.test(value)) {
    reasons.push('customer, employee, legal, or transaction context detected');
    return { data_class: 'C', reasons, sensitive_categories: categories };
  }

  reasons.push('no private-data markers detected');
  return { data_class: 'B', reasons, sensitive_categories: categories };
}

export function dataClassBlockedMessage(
  dataClass: DataClass | null | undefined,
  providerName: string,
): string {
  const label = dataClass ?? 'unclassified';
  return (
    `Data class ${label} cannot be sent to external provider "${providerName}". ` +
    'Classes C and D must stay on a local model provider.'
  );
}
